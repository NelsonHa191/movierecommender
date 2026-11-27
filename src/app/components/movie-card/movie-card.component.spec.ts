import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MovieCardComponent } from './movie-card.component';

describe('MovieCardComponent', () => {
  let fixture: ComponentFixture<MovieCardComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [MovieCardComponent] }).compileComponents();
    fixture = TestBed.createComponent(MovieCardComponent);
    fixture.componentRef.setInput('movie', {
      tmdb_id: 1,
      title: 'Test Film',
      release_date: '2014-11-05',
      poster_path: null,
      backdrop_path: null,
      vote_average: 8.4567891
    });
    fixture.detectChanges();
  });

  it('shows the rating with exactly two decimals', () => {
    const rating = (fixture.nativeElement as HTMLElement).querySelector('.card__rating')!;
    expect(rating.textContent!.trim()).toBe('8.46');
  });

  it('shows the release year', () => {
    const meta = (fixture.nativeElement as HTMLElement).querySelector('.card__meta')!;
    expect(meta.textContent!.trim()).toBe('2014');
  });
});
