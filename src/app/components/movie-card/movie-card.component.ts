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
        @if (movie().vote_average) {
          <span class="card__rating" [class.card__rating--high]="(movie().vote_average ?? 0) >= 7.5">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.8l2.5 5.4 5.9.7-4.4 4 1.2 5.8L10 14.8l-5.2 2.9 1.2-5.8-4.4-4 5.9-.7z"/></svg>
            {{ movie().vote_average | number: '1.2-2' }}
          </span>
        }
      </div>
      <span class="card__title">{{ movie().title }}</span>
      <span class="card__meta">{{ year() || 'TBA' }}</span>
    </button>
  `,
  styleUrl: './movie-card.component.scss'
})
export class MovieCardComponent {
  movie = input.required<Movie>();
  rank = input<number | null>(null);
  picked = output<Movie>();

  year = computed(() => this.movie().release_date?.slice(0, 4));
}
