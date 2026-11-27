import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  PLATFORM_ID,
  afterNextRender,
  computed,
  effect,
  inject,
  Injector,
  signal,
  viewChild
} from '@angular/core';
import { DecimalPipe, NgTemplateOutlet, isPlatformBrowser } from '@angular/common';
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
  imports: [DecimalPipe, NgTemplateOutlet, MovieCardComponent, RevealDirective],
  templateUrl: './search.component.html',
  styleUrl: './search.component.scss'
})
export class SearchComponent {
  private api = inject(MovieRecommenderService);
  private destroyRef = inject(DestroyRef);
  private injector = inject(Injector);
  private host = inject(ElementRef<HTMLElement>);
  private isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private spotlightEl = viewChild<ElementRef<HTMLElement>>('spotlight');
  private heroSearchEl = viewChild<ElementRef<HTMLElement>>('heroSearch');

  // Trending
  readonly trendingWindow = signal<TrendingWindow>('week');
  readonly trending = signal<Movie[]>([]);
  readonly trendingLoading = signal(true);
  readonly trendingError = signal(false);
  private trendingReload = signal(0);
  private trendingRequest = computed(() => ({ window: this.trendingWindow(), n: this.trendingReload() }));

  // Hero slideshow: the top trending films with a backdrop
  static readonly SLIDE_MS = 7000;
  readonly slides = computed(() => this.trending().filter(m => m.backdrop_path).slice(0, 5));
  readonly slideMs = SearchComponent.SLIDE_MS;
  readonly slideIndex = signal(0);
  readonly currentSlide = computed(() => this.slides()[this.slideIndex()] ?? null);
  readonly currentSlideList = computed(() => (this.currentSlide() ? [this.currentSlide()!] : []));
  private timedSlide = -1;
  private remainingMs = SearchComponent.SLIDE_MS;
  private pageHidden = signal(false);
  /** Never rotates: reduced motion asked for, or nothing to rotate. */
  readonly slidesStatic = computed(() => this.slides().length < 2 || prefersReducedMotion());
  /** Holds still while the visitor is typing a search or not looking at the hero. */
  readonly slidesPaused = computed(
    () =>
      this.slidesStatic() ||
      this.dropdownOpen() ||
      this.barVisible() ||
      this.pageHidden()
  );

  // Sticky search bar, shown once the hero search has scrolled off screen
  readonly barVisible = signal(false);

  // Search
  readonly query = signal('');
  readonly results = signal<Movie[]>([]);
  readonly searching = signal(false);
  readonly dropdownOpen = signal(false);
  readonly activeIndex = signal(-1);
  /** Which search box the visitor is using: the one in the hero or the sticky bar. */
  readonly activeSearch = signal<'hero' | 'bar'>('hero');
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
    // A new trending list starts the slideshow from the top.
    effect(() => {
      this.slides();
      this.slideIndex.set(0);
      this.timedSlide = -1;
    });

    // Advance the slideshow. A pause keeps the time already spent on the slide, so resuming
    // continues where it stopped (matching the progress bar, which freezes in place).
    effect(onCleanup => {
      const i = this.slideIndex();
      const paused = this.slidesPaused();
      if (!this.isBrowser) return;
      if (i !== this.timedSlide) {
        this.timedSlide = i;
        this.remainingMs = SearchComponent.SLIDE_MS;
      }
      if (paused) return;

      const started = performance.now();
      const timer = setTimeout(
        () => this.slideIndex.set((i + 1) % this.slides().length),
        this.remainingMs
      );
      onCleanup(() => {
        clearTimeout(timer);
        this.remainingMs = Math.max(0, this.remainingMs - (performance.now() - started));
      });
    });

    afterNextRender(() => {
      const onVisibility = () => this.pageHidden.set(document.hidden);
      document.addEventListener('visibilitychange', onVisibility);

      const target = this.heroSearchEl()?.nativeElement;
      const observer = new IntersectionObserver(([entry]) => {
        // Show the bar only once the hero search has gone off the top, not below the fold.
        this.barVisible.set(!entry.isIntersecting && entry.boundingClientRect.top < 0);
      });
      if (target) observer.observe(target);

      this.destroyRef.onDestroy(() => {
        document.removeEventListener('visibilitychange', onVisibility);
        observer.disconnect();
      });
    });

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

  onSearchFocus(where: 'hero' | 'bar') {
    this.activeSearch.set(where);
    this.dropdownOpen.set(true);
  }

  dropdownFor(where: 'hero' | 'bar'): boolean {
    return this.showDropdown() && this.activeSearch() === where;
  }

  /** "/" jumps to whichever search box is on screen. */
  @HostListener('document:keydown', ['$event'])
  onGlobalKey(event: KeyboardEvent) {
    if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
    const t = event.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    event.preventDefault();
    this.searchInputFor(this.barVisible() ? 'bar' : 'hero')?.focus();
  }

  goToSlide(i: number) {
    this.slideIndex.set(i);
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
    this.searchInputFor(this.activeSearch())?.focus();
  }

  // ---- Selection -----------------------------------------------------------

  pick(movie: Movie) {
    this.dropdownOpen.set(false);
    this.query.set('');
    this.results.set([]);
    (document.activeElement as HTMLElement | null)?.blur();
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

  /** Cards in the same row ripple in left to right as the row scrolls into view. */
  stagger(i: number): number {
    return (i % 6) * 0.05;
  }

  private searchInputFor(where: 'hero' | 'bar'): HTMLInputElement | null {
    return (this.host.nativeElement as HTMLElement).querySelector(`[data-search="${where}"] input`);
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
        // Only the hero box sits low on the screen; the sticky bar's list always fits.
        const input = this.searchInputFor('hero');
        if (this.activeSearch() !== 'hero' || !input || document.activeElement !== input) return;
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
