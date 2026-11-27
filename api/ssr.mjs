// Vercel function: runs the Angular server build (src/server/main.ts) for every request that
// isn't a static file: the /api/* TMDB proxy and recommender, and the app's pages.
// vercel.json rewrites everything that isn't a static file here.
export { reqHandler as default } from '../dist/movie-recommender/server/server.mjs';
