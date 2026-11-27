# Movie Recommender

Name one film you love and get a list of what to watch next. Search any title, pick it, and the app
shows its details alongside ranked, explained recommendations, plus what's trending today or this week.
Film data comes from [TMDB](https://www.themoviedb.org/).

## How the recommender works

A hybrid model in [`src/server/recommender.ts`](src/server/recommender.ts), run on the server for
every pick:

1. **Candidates.** TMDB's audience-based *recommendations* and *similar* lists for the film you
   picked, merged (about 40 films).
2. **Features.** For the seed and every candidate: keywords, genres, people (director weighted
   double, cast weighted by billing), series, and plot words from the overview (stopwords removed,
   plurals folded).
3. **Content similarity.** Each feature field is a TF-IDF vector over the candidate pool, so rare
   overlaps ("wormhole") count more than common ones ("Drama"). The seed is compared with each
   candidate by cosine similarity per field, and the fields blend with fixed weights
   (keywords .30, genres .20, people .20, plot .20, series .10).
4. **Hybrid score.** `0.7 × content + 0.2 × TMDB audience rank + 0.1 × Bayesian rating prior`.
   The top 20 are shown with a match tier and the overlap that drove the match
   ("Directed by Christopher Nolan", "Also about wormhole and spacecraft").

The weights are hand-set, not learned; the next step would be collaborative filtering trained on
MovieLens ratings to replace TMDB as the candidate source.

Built with Angular 22 (standalone components, signals, new control flow) and
[Motion](https://motion.dev) for entrances and transitions. Visual direction lives in
[`DESIGN.md`](./DESIGN.md) (cinematic, dark, posters carry the colour).

## Run it

```bash
npm install
cp .env.example .env   # then put your TMDB key in .env
npm start              # http://localhost:4200
```

Get a key at <https://www.themoviedb.org/settings/api>.

## Security

- **The TMDB key never reaches the browser.** The app calls this server's `/api/*` routes
  (`src/server/main.ts`), which add the key server-side and forward to TMDB. The key is read from the
  `TMDB_API_KEY` environment variable (`.env` locally; your host's settings in production).
  `.env` is git-ignored: never commit it.
- The proxy only allows five read-only endpoints, validates every input, caches responses, and rate
  limits each visitor (90 requests a minute).
- Every response carries a strict Content-Security-Policy, HSTS, `X-Frame-Options: DENY`,
  `nosniff`, a referrer policy and a permissions policy.

## Build and test

```bash
npm run build
npm test
```

## Project layout

| Path | What it is |
|---|---|
| `src/server/main.ts` | Express server: TMDB proxy (holds the key), security headers, rate limit |
| `api/ssr.mjs`, `vercel.json` | Vercel deployment: one function runs the server build |
| `src/server/recommender.ts` | The hybrid recommender (TF-IDF + cosine, blended scoring, explanations) |
| `src/app/services/movie-recommender.service.ts` | Client for the `/api` proxy: search, trending, details + credits, recommendations |
| `src/app/pages/search/` | The page: hero search, spotlight, recommendations, trending |
| `src/app/components/movie-card/` | Poster card (rating to two decimals, hover lift and zoom) |
| `src/app/motion/reveal.directive.ts` | `appReveal`: one-shot Motion entrance, honours reduced motion |
| `src/styles.scss` | Design tokens, buttons, links |


## Deploying to Vercel

`vercel.json` builds the app, serves `dist/movie-recommender/browser` as static files, and sends every
other request to one function, `api/ssr.mjs`, which runs the server build (TMDB proxy, recommender,
pages).

1. Import the GitHub repo in Vercel. The settings come from `vercel.json`; leave the framework preset alone.
2. Settings → Environment Variables: `TMDB_API_KEY` = your TMDB key. Keep "Automatically expose
   System Environment Variables" on (the rate limiter reads `VERCEL`).
3. Redeploy after changing environment variables.

The site runs at <https://movierecommender-nelsonha.vercel.app>. That host and `localhost` are
allowed in `angular.json` (`security.allowedHosts`); any other hostname gets a 400. To serve another
domain, add it there or list it in the `NG_ALLOWED_HOSTS` environment variable (comma-separated).

To run the server build yourself: `npm run build`, then `npm run serve:ssr:movie-recommender`
(port 4000, reads `.env`).
