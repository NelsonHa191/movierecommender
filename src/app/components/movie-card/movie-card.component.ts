import { Component, computed, input, output } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { Movie } from '../../services/movie-recommender.service';

@Component({
  selector: 'app-movie-card',
  standalone: true,
  imports: [DecimalPipe],
  template: `
    <button type="button" class="card" (click)="picked.emit(movie())" [attr.aria-label]="'Get recommendations like ' + movie().title">
      <div class="card__frame">
        @if (movie().poster_path) {
          <img class="card__img" [src]="movie().poster_path" [alt]="" loading="lazy" decoding="async" />
        } @else {
          <div class="card__fallback"><span>{{ movie().title }}</span></div>
        }
        @if (rank()) {
          <span class="card__rank">{{ rank() }}</span>
        }
        @if (tier(); as t) {
          <span class="card__match" [class]="'card__match card__match--' + t.key" [title]="'Model score ' + (movie().match | number: '1.2-2')">
            <span class="card__match-bar" aria-hidden="true"><span [style.transform]="'scaleX(' + t.fill + ')'"></span></span>
            {{ t.label }}
          </span>
        }
        @if (movie().vote_average) {
          <span class="card__rating" [class.card__rating--high]="(movie().vote_average ?? 0) >= 7.5">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.8l2.5 5.4 5.9.7-4.4 4 1.2 5.8L10 14.8l-5.2 2.9 1.2-5.8-4.4-4 5.9-.7z"/></svg>
            {{ movie().vote_average | number: '1.2-2' }}
          </span>
        }
      </div>
      <span class="card__title">{{ movie().title }}</span>
      <span class="card__meta">{{ year() || 'TBA' }}</span>
      @if (movie().reasons?.length) {
        <span class="card__reason">{{ movie().reasons![0] }}</span>
      }
    </button>
  `,
  styleUrl: './movie-card.component.scss'
})
export class MovieCardComponent {
  movie = input.required<Movie>();
  rank = input<number | null>(null);
  picked = output<Movie>();

  year = computed(() => this.movie().release_date?.slice(0, 4));

  /**
   * Score tiers. Raw scores top out well below 1 (only a film compared with itself scores 1),
   * so a tier reads more honestly than a percentage. Thresholds come from scores observed
   * across many seeds: same-series/same-director picks land above 0.5.
   */
  tier = computed(() => {
    const m = this.movie().match;
    if (m === undefined) return null;
    const fill = Math.min(1, m / 0.7);
    if (m >= 0.5) return { key: 'strong', label: 'Strong match', fill };
    if (m >= 0.32) return { key: 'good', label: 'Good match', fill };
    return { key: 'related', label: 'Related', fill };
  });
}
