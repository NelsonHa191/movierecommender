/**
 * Hybrid movie recommender.
 *
 * 1. Candidates come from TMDB's audience-based lists ("recommendations" and "similar").
 * 2. Each film becomes a set of feature fields: keywords, genres, people (director + top cast),
 *    collection (same series) and plot words from the overview.
 * 3. Every field is weighted with TF-IDF over the candidate pool, and the seed film is compared
 *    with each candidate by cosine similarity, field by field. The field scores blend into one
 *    content similarity, and the overlaps that drove it become human-readable reasons.
 * 4. The final score blends content similarity with TMDB's audience signal (how highly TMDB
 *    ranked the film for this seed) and a Bayesian quality prior on its rating.
 *
 * Pure functions only: no I/O, so it is easy to test.
 */

export interface FilmFeatures {
  id: number;
  title: string;
  genres: { id: number; name: string }[];
  keywords: { id: number; name: string }[];
  director?: { id: number; name: string };
  cast: { id: number; name: string }[];
  collectionId?: number;
  overview: string;
  voteAverage: number;
  voteCount: number;
}

export interface Candidate {
  film: FilmFeatures;
  /** 0-based position in TMDB's "recommendations" list, if present there. */
  recRank?: number;
  /** 0-based position in TMDB's "similar" list, if present there. */
  similarRank?: number;
}

export interface Scored {
  id: number;
  /** Final hybrid score, 0-1. */
  score: number;
  /** Content similarity alone, 0-1. */
  content: number;
  reasons: string[];
}

type Field = 'keywords' | 'genres' | 'people' | 'collection' | 'plot';

/** How much each kind of overlap matters to "this feels like that film". */
export const FIELD_WEIGHTS: Record<Field, number> = {
  keywords: 0.3,
  genres: 0.2,
  people: 0.2,
  plot: 0.2,
  collection: 0.1
};

/** Final blend. Content similarity leads; TMDB's audience signal and quality break ties. */
export const BLEND = { content: 0.7, audience: 0.2, quality: 0.1 };

const STOPWORDS = new Set(
  (
    'a about after again against all also an and any are as at be because been before being between ' +
    'both but by can could did do does doing down during each few for from further had has have having ' +
    'he her here hers him his how i if in into is it its itself just me more most my no nor not now of ' +
    'off on once only or other our out over own same she should so some such than that the their them ' +
    'then there these they this those through to too under until up very was we were what when where ' +
    'which while who whom why will with would you your one two three new life world find finds must ' +
    'becomes become years year young man woman story film movie get gets take takes make makes way ' +
    'back time first last own soon even yet begin begins discover discovers'
  ).split(' ')
);

type Bag = Map<string, number>;

/** Turns a film into one bag of tokens per field (token -> raw weight). */
export function featureBags(film: FilmFeatures): Record<Field, Bag> {
  const bag = (entries: [string, number][]): Bag => {
    const m: Bag = new Map();
    for (const [k, v] of entries) m.set(k, (m.get(k) ?? 0) + v);
    return m;
  };

  const people: [string, number][] = [];
  if (film.director) people.push([`d${film.director.id}`, 2]); // a shared director matters most
  film.cast.slice(0, 8).forEach((c, i) => people.push([`c${c.id}`, 1 / (1 + i * 0.25)])); // leads count more

  return {
    keywords: bag(film.keywords.map(k => [`k${k.id}`, 1])),
    genres: bag(film.genres.map(g => [`g${g.id}`, 1])),
    people: bag(people),
    collection: bag(film.collectionId ? [[`s${film.collectionId}`, 1]] : []),
    plot: bag(tokenize(film.overview).map(t => [t, 1]))
  };
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z']+/)
    .map(w => w.replace(/'s$|'/g, ''))
    .filter(w => w.length > 2 && !STOPWORDS.has(w))
    .map(w => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
}

/** Smoothed inverse document frequency over a set of bags. */
export function idf(bags: Bag[]): Map<string, number> {
  const df = new Map<string, number>();
  for (const b of bags) for (const t of b.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const n = bags.length;
  const out = new Map<string, number>();
  for (const [t, d] of df) out.set(t, Math.log((n + 1) / (d + 1)) + 1);
  return out;
}

export function cosine(a: Bag, b: Bag, weights: Map<string, number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const [t, v] of a) {
    const w = v * (weights.get(t) ?? 1);
    na += w * w;
    const bv = b.get(t);
    if (bv !== undefined) dot += w * bv * (weights.get(t) ?? 1);
  }
  for (const [t, v] of b) {
    const w = v * (weights.get(t) ?? 1);
    nb += w * w;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** Bayesian average of the rating, mapped to 0-1 (4/10 -> 0, 9/10 -> 1). */
export function qualityPrior(avg: number, count: number, m = 300, prior = 6.5): number {
  const bayes = (count * avg + m * prior) / (count + m);
  return Math.min(1, Math.max(0, (bayes - 4) / 5));
}

/** TMDB's own audience-based ranking for this seed, mapped to 0-1. */
export function audienceSignal(c: Candidate, listSize = 20): number {
  const fromRank = (r?: number) => (r === undefined ? 0 : 1 - r / listSize);
  const rec = fromRank(c.recRank);
  const sim = fromRank(c.similarRank) * 0.6;
  const both = c.recRank !== undefined && c.similarRank !== undefined ? 0.15 : 0;
  return Math.min(1, Math.max(rec, sim) + both);
}

export function rank(seed: FilmFeatures, candidates: Candidate[]): Scored[] {
  const seedBags = featureBags(seed);
  const candBags = candidates.map(c => featureBags(c.film));
  const fields = Object.keys(FIELD_WEIGHTS) as Field[];

  // IDF per field across the whole pool, so common tokens (e.g. "Drama") count less.
  const idfs = Object.fromEntries(
    fields.map(f => [f, idf([seedBags[f], ...candBags.map(b => b[f])])])
  ) as Record<Field, Map<string, number>>;

  // Only fields the seed actually has data for take part in the blend.
  const active = fields.filter(f => seedBags[f].size > 0);
  const totalWeight = active.reduce((s, f) => s + FIELD_WEIGHTS[f], 0) || 1;

  return candidates
    .map((c, i) => {
      const bags = candBags[i];
      const perField = Object.fromEntries(
        active.map(f => [f, cosine(seedBags[f], bags[f], idfs[f])])
      ) as Partial<Record<Field, number>>;

      const content = active.reduce((s, f) => s + FIELD_WEIGHTS[f] * (perField[f] ?? 0), 0) / totalWeight;
      const score =
        BLEND.content * content +
        BLEND.audience * audienceSignal(c) +
        BLEND.quality * qualityPrior(c.film.voteAverage, c.film.voteCount);

      return { id: c.film.id, score, content, reasons: explain(seed, c.film, idfs) };
    })
    .sort((a, b) => b.score - a.score);
}

/** The strongest overlaps between two films, in plain words. At most two. */
export function explain(
  seed: FilmFeatures,
  film: FilmFeatures,
  idfs: Record<Field, Map<string, number>>
): string[] {
  const reasons: string[] = [];

  if (seed.collectionId && seed.collectionId === film.collectionId) reasons.push('Same series');
  if (seed.director && film.director?.id === seed.director.id) {
    reasons.push(`Directed by ${seed.director.name}`);
  }

  const seedCast = new Set(seed.cast.slice(0, 8).map(c => c.id));
  const sharedCast = film.cast.slice(0, 8).filter(c => seedCast.has(c.id));
  if (sharedCast.length) {
    reasons.push(sharedCast.length === 1 ? `Stars ${sharedCast[0].name}` : `Stars ${sharedCast[0].name} and ${sharedCast[1].name}`);
  }

  const seedKw = new Set(seed.keywords.map(k => k.id));
  const sharedKw = film.keywords
    .filter(k => seedKw.has(k.id))
    .sort((a, b) => (idfs.keywords.get(`k${b.id}`) ?? 0) - (idfs.keywords.get(`k${a.id}`) ?? 0));
  if (sharedKw.length) {
    reasons.push(`Also about ${sharedKw.slice(0, 2).map(k => k.name).join(' and ')}`);
  }

  const seedGenres = new Set(seed.genres.map(g => g.id));
  const sharedGenres = film.genres.filter(g => seedGenres.has(g.id));
  if (sharedGenres.length >= 2) {
    reasons.push(`Same genres: ${sharedGenres.slice(0, 2).map(g => g.name).join(', ')}`);
  }

  return reasons.slice(0, 2);
}
