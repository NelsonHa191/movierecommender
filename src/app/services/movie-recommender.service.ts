import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map, shareReplay } from 'rxjs';

export interface Movie {
  tmdb_id: number;
  title: string;
  release_date?: string;
  overview?: string;
  poster_path: string | null;
  backdrop_path: string | null;
  vote_average?: number;
  vote_count?: number;
  popularity?: number;
  genre_ids?: number[];
  /** Hybrid recommender score, 0-1 (only on recommendations). */
  match?: number;
  /** Why the model matched it, e.g. "Directed by Christopher Nolan". */
  reasons?: string[];
}

export interface MovieDetails extends Movie {
  genres: string[];
  runtime?: number;
  tagline?: string;
  director?: string;
  cast: string[];
}

export type TrendingWindow = 'day' | 'week';

/** Our own server's proxy (src/server/main.ts). The TMDB key never reaches the browser. */
const API = '/api';
const IMG = 'https://image.tmdb.org/t/p';

@Injectable({ providedIn: 'root' })
export class MovieRecommenderService {
  private http = inject(HttpClient);

  /** Genre id -> name, fetched once and cached for the session. */
  readonly genres$: Observable<Map<number, string>> = this.get<any>('/genres').pipe(
    map(res => new Map<number, string>(res.genres.map((g: any) => [g.id, g.name]))),
    shareReplay(1)
  );

  searchMovies(query: string): Observable<Movie[]> {
    return this.get<any>('/search', { q: query }).pipe(
      map(res => this.toMovies(res.results))
    );
  }

  getRecommendations(movieId: number): Observable<Movie[]> {
    return this.get<any>(`/movie/${movieId}/recommendations`).pipe(
      map(res => this.toMovies(res.results))
    );
  }

  getTrendingMovies(window: TrendingWindow = 'week'): Observable<Movie[]> {
    return this.get<any>(`/trending/${window}`).pipe(map(res => this.toMovies(res.results)));
  }

  getMovieDetails(movieId: number): Observable<MovieDetails> {
    return this.get<any>(`/movie/${movieId}`).pipe(
      map(m => ({
        ...this.toMovie(m),
        genres: (m.genres ?? []).map((g: any) => g.name),
        runtime: m.runtime || undefined,
        tagline: m.tagline || undefined,
        director: m.credits?.crew?.find((c: any) => c.job === 'Director')?.name,
        cast: (m.credits?.cast ?? []).slice(0, 5).map((c: any) => c.name)
      }))
    );
  }

  private get<T>(path: string, params: Record<string, string> = {}): Observable<T> {
    return this.http.get<T>(`${API}${path}`, { params });
  }

  private toMovies(results: any[] = []): Movie[] {
    return results.map(m => this.toMovie(m));
  }

  private toMovie(m: any): Movie {
    return {
      tmdb_id: m.id,
      title: m.title,
      release_date: m.release_date || undefined,
      overview: m.overview || undefined,
      poster_path: m.poster_path ? `${IMG}/w500${m.poster_path}` : null,
      backdrop_path: m.backdrop_path ? `${IMG}/w1280${m.backdrop_path}` : null,
      vote_average: m.vote_average,
      vote_count: m.vote_count,
      popularity: m.popularity,
      genre_ids: m.genre_ids,
      match: m.match,
      reasons: m.reasons
    };
  }
}
