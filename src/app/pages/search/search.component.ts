import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  Injector,
  signal,
  viewChild
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Subject, catchError, debounceTime, distinctUntilChanged, map, of, switchMap, tap } from 'rxjs';
import { animate } from 'motion';

import {
  Movie,
  MovieDetails,
  MovieRecommenderService,
  TrendingWindow
} from '../../services/movie-recommender.service';
import { MovieCardComponent } from '../../components/movie-card/movie-card.component';
import { EASE_ENTER, RevealDirective, prefersReducedMotion } from '../../motion/reveal.directive';

@Component({
  selector: 'app-search',
  standalone: true,
  imports: [DecimalPipe, MovieCardComponent, RevealDirective],
  templateUrl: './search.component.html',
  styleUrl: './search.component.scss'
})
export class SearchComponent {
  private api = inject(MovieRecommenderService);
  private destroyRef = inject(DestroyRef);
  private injector = inject(Injector);

  private spotlightEl = viewChild<ElementRef<HTMLElement>>('spotlight');
  private searchInput = viewChild<ElementRef<HTMLInputElement>>('searchInput');

  // Trending
  readonly trendingWindow = signal<TrendingWindow>('week');
  readonly trending = signal<Movie[]>([]);
  readonly trendingLoading = signal(true);
  readonly trendingError = signal(false);
  private trendingReload = signal(0);
  private trendingRequest = computed(() => ({ window: this.trendingWindow(), n: this.trendingReload() }));
  readonly featured = computed(() => this.trending().find(m => m.backdrop_path) ?? null);
  readonly featuredList = computed(() => (this.featured() ? [this.featured()!] : []));

  // Search
  readonly query = signal('');
  readonly results = signal<Movie[]>([]);
  readonly searching = signal(false);
  readonly dropdownOpen = signal(false);
  readonly activeIndex = signal(-1);
  readonly showDropdown = computed(
    () => this.dropdownOpen() && this.query().trim().length >= 2
  );

  // Selection + recommendations
  readonly selected = signal<MovieDetails | null>(null);
  readonly selectedList = computed(() => (this.selected() ? [this.selected()!] : []));
  readonly recs = signal<Movie[]>([]);
  readonly recsLoading = signal(false);

  private genreNames = toSignal(this.api.genres$.pipe(catchError(() => of(new Map<number, string>()))), {
    initialValue: new Map<number, string>()
  });
  private select$ = new Subject<Movie>();
  readonly skeletons = Array.from({ length: 12 }, (_, i) => i);

  constructor() {
    toObservable(this.trendingRequest)
      .pipe(
        tap(() => {
          this.trendingLoading.set(true);
          this.trendingError.set(false);
        }),
        switchMap(({ window }) =>
          this.api.getTrendingMovies(window).pipe(
            catchError(() => {
              this.trendingError.set(true);
              return of([] as Movie[]);
            })
          )
        ),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(movies => {
        this.trending.set(movies);
        this.trendingLoading.set(false);
      });

    toObservable(this.query)
      .pipe(
        map(q => q.trim()),
        debounceTime(260),
        distinctUntilChanged(),
        tap(q => this.searching.set(q.length >= 2)),
        switchMap(q =>
          q.length < 2
            ? of([] as Movie[])
            : this.api.searchMovies(q).pipe(catchError(() => of([] as Movie[])))
        ),
        map(list => [...list].sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0)).slice(0, 7)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(list => {
        this.results.set(list);
        this.searching.set(false);
        if (list.length) this.revealDropdown();
        this.activeIndex.set(list.length ? 0 : -1);
      });

    this.select$
      .pipe(
        tap(movie => {
          // Show what we already know immediately; details fill in a moment later.
          this.selected.set(this.toDetailsStub(movie));
          this.recs.set([]);
          this.recsLoading.set(true);
          this.scrollToSpotlight();
        }),
        switchMap(movie =>
          this.api.getMovieDetails(movie.tmdb_id).pipe(
            catchError(() => of(null)),
            tap(details => details && this.selected.set(details)),
            switchMap(() => this.api.getRecommendations(movie.tmdb_id).pipe(catchError(() => of([] as Movie[]))))
          )
        ),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(recs => {
        this.recs.set(recs);
        this.recsLoading.set(false);
      });
  }

  // ---- Search box ----------------------------------------------------------

  onQuery(value: string) {
    this.query.set(value);
    this.dropdownOpen.set(true);
  }

  onKeydown(event: KeyboardEvent) {
    const list = this.results();
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        this.dropdownOpen.set(true);
        if (list.length) this.activeIndex.update(i => (i + 1) % list.length);
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (list.length) this.activeIndex.update(i => (i - 1 + list.length) % list.length);
        break;
      case 'Enter': {
        const pick = list[this.activeIndex()] ?? list[0];
        if (pick) {
          event.preventDefault();
          this.pick(pick);
        }
        break;
      }
      case 'Escape':
        this.dropdownOpen.set(false);
        break;
    }
  }

  clearQuery() {
    this.query.set('');
    this.results.set([]);
    this.searchInput()?.nativeElement.focus();
  }

  // ---- Selection -----------------------------------------------------------

  pick(movie: Movie) {
    this.dropdownOpen.set(false);
    this.query.set('');
    this.results.set([]);
    this.searchInput()?.nativeElement.blur();
    this.select$.next(movie);
  }

  clearSelection() {
    this.selected.set(null);
    this.recs.set([]);
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }

  retryTrending() {
    this.trendingReload.update(n => n + 1);
  }

  setWindow(w: TrendingWindow) {
    if (w !== this.trendingWindow()) this.trendingWindow.set(w);
  }

  // ---- Template helpers ----------------------------------------------------

  year(movie: Movie | null | undefined): string {
    return movie?.release_date?.slice(0, 4) ?? '';
  }

  runtime(minutes?: number): string {
    if (!minutes) return '';
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return h ? `${h}h ${m}m` : `${m}m`;
  }

  stagger(i: number): number {
    return Math.min(i, 12) * 0.035;
  }

  private toDetailsStub(movie: Movie): MovieDetails {
    const names = this.genreNames();
    return {
      ...movie,
      genres: (movie.genre_ids ?? []).map(id => names.get(id)).filter((g): g is string => !!g),
      cast: []
    };
  }

  /** The search sits low in the hero; nudge the page so the open list fits on screen. */
  private revealDropdown() {
    afterNextRender(
      () => {
        const input = this.searchInput()?.nativeElement;
        if (!input || document.activeElement !== input) return;
        const room = 380; // dropdown height + breathing space
        const overflow = input.getBoundingClientRect().bottom + room - window.innerHeight;
        if (overflow > 0) {
          window.scrollBy({ top: overflow, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
        }
      },
      { injector: this.injector }
    );
  }

  private scrollToSpotlight() {
    afterNextRender(
      () => {
        const el = this.spotlightEl()?.nativeElement;
        if (!el) return;
        const reduced = prefersReducedMotion();
        el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
        if (!reduced) {
          const poster = el.querySelector('.spot__poster');
          if (poster) animate(poster, { opacity: [0, 1], y: [24, 0], scale: [0.97, 1] }, { duration: 0.8, ease: EASE_ENTER });
        }
      },
      { injector: this.injector }
    );
  }
}
