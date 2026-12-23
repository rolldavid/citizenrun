import { describe, expect, it } from 'vitest';
import type { OfficeLevel } from '../feed/candidate.ts';
import { eachZone, seededRandom } from '../testing/index.ts';
import {
  SEARCH_RERANK_FEATURES,
  isRerankHoldout,
  rerankBranch,
  searchRerankFeatures,
} from './rerank.ts';
import type { SearchRerankOffice, SearchRerankQuery } from './rerank.ts';

const OFFICE: SearchRerankOffice = {
  level: 'county',
  powerRelevance: 2,
  districtPopulation: 100_000,
  jurisdictionPopulation: 900_000,
};
const QUERY: SearchRerankQuery = {
  normalized: 'who sets my electric rates',
  loggedPowers: [
    { powerId: 'utility-rates', score: 0.62 },
    { powerId: 'zoning-land-use', score: 0.41 },
  ],
  officeCount: 12,
};

describe('searchRerankFeatures', () => {
  it('the worked example', () => {
    const features = searchRerankFeatures(OFFICE, 3, QUERY);
    expect(features).toEqual({
      rules_rank: 3,
      office_level: 1,
      power_match: 1,
      power_relevance: 2,
      log10_population: 5,
      best_power_score: 0.62,
      result_count: 12,
      question: 1,
    });
    expect(Object.keys(features)).toEqual([...SEARCH_RERANK_FEATURES]);
    expect([...SEARCH_RERANK_FEATURES]).toEqual([
      'rules_rank',
      'office_level',
      'power_match',
      'power_relevance',
      'log10_population',
      'best_power_score',
      'result_count',
      'question',
    ]);
  });

  it('population falls back and can be omitted', () => {
    const of = (districtPopulation: number | null, jurisdictionPopulation: number | null) =>
      searchRerankFeatures({ ...OFFICE, districtPopulation, jurisdictionPopulation }, 0, QUERY);
    expect(of(null, 1_000).log10_population).toBeCloseTo(3, 12);
    expect('log10_population' in of(null, null)).toBe(false);
    expect('log10_population' in of(0, 5_000)).toBe(false);
    expect('log10_population' in of(null, 0)).toBe(false);
  });

  it('an office holding none of the logged powers', () => {
    const features = searchRerankFeatures({ ...OFFICE, powerRelevance: null }, 0, QUERY);
    expect(features.power_match).toBe(0);
    expect(features.power_relevance).toBe(0);
  });

  it('no logged power', () => {
    const best = (scores: readonly number[]) =>
      searchRerankFeatures(OFFICE, 0, {
        ...QUERY,
        loggedPowers: scores.map((score, i) => ({ powerId: `power-${String(i)}`, score })),
      }).best_power_score;
    expect(best([])).toBe(0);
    expect(best([0.41, 0.62])).toBe(0.62);
  });

  it('level codes', () => {
    const levels: readonly OfficeLevel[] = ['local', 'county', 'state', 'federal', 'special'];
    expect(
      levels.map((level) => searchRerankFeatures({ ...OFFICE, level }, 0, QUERY).office_level),
    ).toEqual([0, 1, 2, 3, 4]);
  });

  it('a name query is not a question', () => {
    const features = searchRerankFeatures(OFFICE, 0, { ...QUERY, normalized: 'fixture county' });
    expect(features.question).toBe(0);
  });
});

describe('isRerankHoldout', () => {
  it('the holdout vectors', async () => {
    await eachZone(() => {
      const on = (normalized: string, at: string) => isRerankHoldout(normalized, new Date(at));
      expect(on('who sets my electric rates', '2027-03-05T12:00:00Z')).toBe(true);
      expect(on('who sets my electric rates', '2027-03-06T12:00:00Z')).toBe(false);
      expect(on('fixture county', '2027-03-03T12:00:00Z')).toBe(true);
      expect(on('fixture county', '2027-03-06T12:00:00Z')).toBe(false);
      expect(on('fixture city council', '2027-03-06T12:00:00Z')).toBe(true);
      // 23:30 in the east is the next day in UTC.
      expect(on('who sets my electric rates', '2027-03-05T23:30:00-05:00')).toBe(false);
      expect(on('fixture city council', '2027-03-05T23:30:00-05:00')).toBe(true);
    });
  });

  it('one search in five', () => {
    const random = seededRandom(20261116);
    const now = new Date('2027-03-05T12:00:00Z');
    const queries = Array.from({ length: 10_000 }, () => `fixture ${random().toString(36)}`);
    const answers = queries.map((query) => isRerankHoldout(query, now));
    const share = answers.filter(Boolean).length / answers.length;
    expect(share).toBeGreaterThan(0.185);
    expect(share).toBeLessThan(0.215);
    expect(queries.map((query) => isRerankHoldout(query, now))).toEqual(answers);
  });
});

describe('rerankBranch', () => {
  it('the branch order', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const scores = new Map([
      ['a', 0.1],
      ['b', 0.9],
      ['c', 0.5],
      ['d', 0.9],
    ]);
    expect(rerankBranch(ids, scores, new Set(['c']))).toEqual(['c', 'b', 'd', 'a']);
    scores.delete('d');
    expect(rerankBranch(ids, scores, new Set(['c']))).toEqual(['c', 'b', 'a', 'd']);
    expect(rerankBranch([], scores, new Set(['c']))).toEqual([]);
    expect(ids).toEqual(['a', 'b', 'c', 'd']);
  });

  it('unscored offices keep the rules order at the end of their group', () => {
    const scores = new Map([
      ['c', 0.2],
      ['e', -1],
    ]);
    expect(rerankBranch(['a', 'b', 'c', 'd', 'e'], scores, new Set(['d', 'e']))).toEqual([
      'e',
      'd',
      'c',
      'a',
      'b',
    ]);
    expect(rerankBranch(['b', 'a'], new Map(), new Set())).toEqual(['b', 'a']);
  });
});
