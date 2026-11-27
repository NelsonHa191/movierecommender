import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express, { NextFunction, Request, Response } from 'express';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Candidate, FilmFeatures, rank } from './recommender';

// Load secrets from a local .env file when present (never committed; see .env.example).
// In production, set TMDB_API_KEY in the host's environment settings instead.
if (existsSync('.env')) process.loadEnvFile('.env');

const serverDistFolder = dirname(fileURLToPath(import.meta.url));
const browserDistFolder = resolve(serverDistFolder, '../browser');

const app = express();
const angularApp = new AngularNodeAppEngine();

app.disable('x-powered-by');

// ---------------------------------------------------------------------------
// Security headers on every response
// ---------------------------------------------------------------------------

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  // Angular inlines component styles; Google Fonts serves the stylesheet.
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com',
  "img-src 'self' data: https://image.tmdb.org",
  // The browser only ever talks to this server, never to TMDB's API directly.
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

app.use((_req, res, next) => {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  next();
});

// ---------------------------------------------------------------------------
// TMDB proxy: the API key stays on the server
// ---------------------------------------------------------------------------

const TMDB = 'https://api.themoviedb.org/3';
const TMDB_TIMEOUT_MS = 8000;

/** Small in-memory cache so repeat requests don't spend the TMDB quota. */
const cache = new Map<string, { expires: number; body: unknown }>();
const CACHE_MAX = 500;

async function tmdb(path: string, params: Record<string, string>, ttlSeconds: number): Promise<unknown> {
  const apiKey = process.env['TMDB_API_KEY'];
  if (!apiKey) throw new ProxyError(500, 'Server is missing TMDB_API_KEY');

  const query = new URLSearchParams(params).toString();
  const cacheKey = `${path}?${query}`;
  const hit = cache.get(cacheKey);
  if (hit && hit.expires > Date.now()) return hit.body;

  const url = `${TMDB}${path}?${new URLSearchParams({ ...params, api_key: apiKey })}`;
  const upstream = await fetch(url, { signal: AbortSignal.timeout(TMDB_TIMEOUT_MS) }).catch(() => null);
  if (!upstream) throw new ProxyError(502, 'Movie service unavailable');
  if (upstream.status === 404) throw new ProxyError(404, 'Not found');
  if (!upstream.ok) throw new ProxyError(502, 'Movie service error');

  const body = await upstream.json();
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(cacheKey, { expires: Date.now() + ttlSeconds * 1000, body });
  return body;
}

class ProxyError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Per-IP fixed-window rate limit for the API routes. */
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 90;
const hits = new Map<string, { count: number; reset: number }>();

function rateLimit(req: Request, res: Response, next: NextFunction) {
  const now = Date.now();
  // On Vercel every request arrives through its proxy, so the socket address is Vercel's.
  // Vercel sets x-real-ip to the visitor's address (and overwrites any client-sent value).
  const forwarded = process.env['VERCEL'] ? req.headers['x-real-ip'] : undefined;
  const ip = (typeof forwarded === 'string' && forwarded) || req.ip || 'unknown';
  const entry = hits.get(ip);
  if (!entry || entry.reset < now) {
    if (hits.size > 10_000) hits.clear();
    hits.set(ip, { count: 1, reset: now + WINDOW_MS });
    return next();
  }
  if (++entry.count > MAX_PER_WINDOW) {
    res.setHeader('Retry-After', Math.ceil((entry.reset - now) / 1000));
    return res.status(429).json({ error: 'Too many requests' });
  }
  next();
}

const isMovieId = (v: string) => /^\d{1,10}$/.test(v);

const MOVIE_FIELDS = [
  'id', 'title', 'release_date', 'overview', 'poster_path', 'backdrop_path',
  'vote_average', 'vote_count', 'popularity', 'genre_ids'
];

function pick(obj: any, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (obj?.[k] !== undefined) out[k] = obj[k];
  return out;
}

/** Runs `fn` over `items` with at most `limit` in flight; results keep input order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** TMDB details (or a bare list entry, as a fallback) -> model features. */
function toFeatures(m: any): FilmFeatures {
  const director = m.credits?.crew?.find((c: any) => c.job === 'Director');
  return {
    id: m.id,
    title: m.title ?? '',
    genres: m.genres ?? (m.genre_ids ?? []).map((gid: number) => ({ id: gid, name: '' })),
    keywords: m.keywords?.keywords ?? [],
    director: director ? { id: director.id, name: director.name } : undefined,
    cast: (m.credits?.cast ?? []).map((c: any) => ({ id: c.id, name: c.name })),
    collectionId: m.belongs_to_collection?.id,
    overview: m.overview ?? '',
    voteAverage: m.vote_average ?? 0,
    voteCount: m.vote_count ?? 0
  };
}

/** Wraps a handler: validated input in, JSON out, errors never leak internals. */
const route =
  (handler: (req: Request) => Promise<{ body: unknown; maxAge: number }>) =>
  (req: Request, res: Response): void => {
    handler(req)
      .then(({ body, maxAge }) => {
        res.setHeader('Cache-Control', `public, max-age=${maxAge}`);
        res.json(body);
      })
      .catch(err => {
        const status = err instanceof ProxyError ? err.status : 500;
        if (status >= 500) console.error('[api]', req.path, err instanceof Error ? err.message : err);
        const message = status === 404 ? 'Not found' : status === 400 ? (err as Error).message : 'Something went wrong';
        res.status(status).json({ error: message });
      });
  };

const api = express.Router();
api.use(rateLimit);

api.get(
  '/trending/:window',
  route(async req => {
    const window = String(req.params['window']);
    if (window !== 'day' && window !== 'week') throw new ProxyError(400, 'window must be day or week');
    return { body: await tmdb(`/trending/movie/${window}`, {}, 600), maxAge: 300 };
  }),
);

api.get(
  '/search',
  route(async req => {
    const q = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
    if (q.length < 1 || q.length > 100) throw new ProxyError(400, 'q must be 1-100 characters');
    return { body: await tmdb('/search/movie', { query: q, include_adult: 'false' }, 3600), maxAge: 300 };
  }),
);

api.get(
  '/genres',
  route(async () => ({ body: await tmdb('/genre/movie/list', {}, 86_400), maxAge: 86_400 })),
);

/** Full TMDB details with credits and keywords (one cached request per film). */
const movieDetails = (id: number | string) =>
  tmdb(`/movie/${id}`, { append_to_response: 'credits,keywords' }, 86_400) as Promise<any>;

api.get(
  '/movie/:id',
  route(async req => {
    const id = String(req.params['id']);
    if (!isMovieId(id)) throw new ProxyError(400, 'invalid movie id');
    const m = await movieDetails(id);
    // Send the browser only what the page shows.
    const body = {
      ...pick(m, MOVIE_FIELDS),
      genres: m.genres ?? [],
      runtime: m.runtime,
      tagline: m.tagline,
      credits: {
        crew: (m.credits?.crew ?? []).filter((c: any) => c.job === 'Director').map((c: any) => pick(c, ['name', 'job'])),
        cast: (m.credits?.cast ?? []).slice(0, 5).map((c: any) => pick(c, ['name']))
      }
    };
    return { body, maxAge: 3600 };
  }),
);

/**
 * Hybrid recommendations: TMDB supplies audience-based candidates, our content model
 * (src/server/recommender.ts) re-ranks them and explains each match.
 */
api.get(
  '/movie/:id/recommendations',
  route(async req => {
    const id = String(req.params['id']);
    if (!isMovieId(id)) throw new ProxyError(400, 'invalid movie id');

    const [seedRaw, recs, similar] = await Promise.all([
      movieDetails(id),
      tmdb(`/movie/${id}/recommendations`, {}, 21_600) as Promise<any>,
      (tmdb(`/movie/${id}/similar`, {}, 21_600) as Promise<any>).catch(() => ({ results: [] }))
    ]);

    // Merge both lists, remembering each film's position in each.
    const pool = new Map<number, { listing: any; recRank?: number; similarRank?: number }>();
    (recs.results ?? []).forEach((m: any, i: number) => pool.set(m.id, { listing: m, recRank: i }));
    (similar.results ?? []).forEach((m: any, i: number) => {
      const entry = pool.get(m.id);
      if (entry) entry.similarRank = i;
      else pool.set(m.id, { listing: m, similarRank: i });
    });
    pool.delete(Number(id));
    const entries = [...pool.values()].filter(e => e.listing.poster_path);

    // Details for every candidate (keywords, cast, crew), a few at a time to respect TMDB's limits.
    const details = await mapLimit(entries, 8, e => movieDetails(e.listing.id).catch(() => null));

    const seed = toFeatures(seedRaw);
    const candidates: Candidate[] = entries.map((e, i) => ({
      film: toFeatures(details[i] ?? e.listing),
      recRank: e.recRank,
      similarRank: e.similarRank
    }));
    const byId = new Map(entries.map(e => [e.listing.id, e.listing]));

    const results = rank(seed, candidates)
      .slice(0, 20)
      .map(s => ({
        ...pick(byId.get(s.id), MOVIE_FIELDS),
        match: Math.round(s.score * 100) / 100,
        reasons: s.reasons
      }));

    return { body: { results }, maxAge: 3600 };
  }),
);

// Anything else under /api is not a page: answer 404 instead of rendering the app.
api.use((_req, res) => res.status(404).json({ error: 'Not found' }));

app.use('/api', api);

// ---------------------------------------------------------------------------
// Static files and the Angular app
// ---------------------------------------------------------------------------

app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
  }),
);

app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then(response => (response ? writeResponseToNodeResponse(response, res) : next()))
    .catch(next);
});

/**
 * Start the server if this module is the main entry point.
 * The server listens on the port defined by the `PORT` environment variable, or defaults to 4000.
 */
if (isMainModule(import.meta.url)) {
  if (!process.env['TMDB_API_KEY']) {
    console.warn('Warning: TMDB_API_KEY is not set; movie data requests will fail.');
  }
  const port = process.env['PORT'] || 4000;
  app.listen(port, () => {
    console.log(`Node Express server listening on http://localhost:${port}`);
  });
}

/**
 * The request handler used by the Angular CLI (dev-server and during build).
 */
export const reqHandler = createNodeRequestHandler(app);
