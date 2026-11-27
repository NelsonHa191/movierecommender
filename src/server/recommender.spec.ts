import { FilmFeatures, cosine, qualityPrior, rank, tokenize } from './recommender';

const film = (over: Partial<FilmFeatures> & { id: number }): FilmFeatures => ({
  title: `Film ${over.id}`,
  genres: [],
  keywords: [],
  cast: [],
  overview: '',
  voteAverage: 7,
  voteCount: 1000,
  ...over
});

const SCIFI = { id: 878, name: 'Science Fiction' };
const DRAMA = { id: 18, name: 'Drama' };
const COMEDY = { id: 35, name: 'Comedy' };
const NOLAN = { id: 525, name: 'Christopher Nolan' };

describe('recommender', () => {
  it('tokenizes plot text without stopwords and folds plurals', () => {
    expect(tokenize("The astronauts travel through a wormhole")).toEqual(['astronaut', 'travel', 'wormhole']);
  });

  it('cosine is 1 for identical bags and 0 for disjoint ones', () => {
    const a = new Map([['x', 1], ['y', 2]]);
    expect(cosine(a, new Map(a), new Map())).toBeCloseTo(1);
    expect(cosine(a, new Map([['z', 1]]), new Map())).toBe(0);
  });

  it('pulls ratings with few votes toward the prior', () => {
    expect(qualityPrior(10, 3)).toBeLessThan(qualityPrior(8.5, 20_000));
  });

  it('ranks a film sharing director, keywords and genres above an unrelated one', () => {
    const seed = film({
      id: 1,
      genres: [SCIFI, DRAMA],
      keywords: [{ id: 10, name: 'wormhole' }, { id: 11, name: 'space travel' }],
      director: NOLAN,
      overview: 'Explorers travel through a wormhole in space.'
    });
    const close = film({
      id: 2,
      genres: [SCIFI, DRAMA],
      keywords: [{ id: 10, name: 'wormhole' }],
      director: NOLAN,
      overview: 'A crew travels through space.'
    });
    const far = film({
      id: 3,
      genres: [COMEDY],
      keywords: [{ id: 99, name: 'wedding' }],
      overview: 'Two families plan a chaotic wedding.'
    });

    // Give the unrelated film the better TMDB rank: content should still win.
    const ranked = rank(seed, [
      { film: far, recRank: 0 },
      { film: close, recRank: 5 }
    ]);

    expect(ranked.map(r => r.id)).toEqual([2, 3]);
    expect(ranked[0].content).toBeGreaterThan(ranked[1].content);
    expect(ranked[0].reasons).toContain('Directed by Christopher Nolan');
  });

  it('explains a shared series first', () => {
    const seed = film({ id: 1, collectionId: 7, genres: [SCIFI] });
    const sequel = film({ id: 2, collectionId: 7, genres: [SCIFI] });
    expect(rank(seed, [{ film: sequel }])[0].reasons[0]).toBe('Same series');
  });
});
