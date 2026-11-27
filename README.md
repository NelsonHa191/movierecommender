# Movie Recommender

Name one film you love and get a list of what to watch next. Search any title, pick it, and the app
shows its details alongside recommendations from [TMDB](https://www.themoviedb.org/), plus what's
trending today or this week.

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
  (`src/server.ts`), which add the key server-side and forward to TMDB. The key is read from the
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
| `src/server.ts` | Express server: TMDB proxy (holds the key), security headers, rate limit |
| `src/app/services/movie-recommender.service.ts` | Client for the `/api` proxy: search, trending, details + credits, recommendations |
| `src/app/pages/search/` | The page: hero search, spotlight, recommendations, trending |
| `src/app/components/movie-card/` | Poster card (rating to two decimals, hover lift and zoom) |
| `src/app/motion/reveal.directive.ts` | `appReveal`: one-shot Motion entrance, honours reduced motion |
| `src/styles.scss` | Design tokens, buttons, links |


## Deploying the server build

`npm run build` then `npm run serve:ssr:movie-recommender` serves on port 4000. Set
`TMDB_API_KEY` in the host's environment (it is a server-side secret; it must not be put in any
`src/` file). Angular only answers
requests for allow-listed hosts (`localhost` is set in `angular.json`); add your domain there under
`security.allowedHosts`, or set `NG_ALLOWED_HOSTS=yourdomain.com` on the host.
