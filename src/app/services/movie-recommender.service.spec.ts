import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { MovieRecommenderService } from './movie-recommender.service';

describe('MovieRecommenderService', () => {
  it('should be created', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
    expect(TestBed.inject(MovieRecommenderService)).toBeTruthy();
  });
});
