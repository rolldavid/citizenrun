import { describe, expect, it } from 'vitest';
import { pivot, scale, termFactor } from './factors.ts';
import { impactLevel } from './impact-level.ts';
import { impact, impactForIssue, type UserIssue } from './impact.ts';

function expectNear(actual: number | null, expected: number): void {
  expect(actual).not.toBeNull();
  expect(Math.abs((actual ?? Number.NaN) - expected)).toBeLessThan(1e-9);
}

function issues(...ids: string[]): UserIssue[] {
  return ids.map((id) => ({ issueId: id.replace('*', ''), starred: id.endsWith('*') }));
}

function rel(entries: Record<string, 1 | 2 | 3>): ReadonlyMap<string, 1 | 2 | 3> {
  return new Map(Object.entries(entries));
}

const I8_ISSUES = issues(
  'rent-housing*',
  'utility-bills*',
  'data-centers-ai*',
  'climate',
  'wages-workers',
  'schools',
  'transit',
  'voting-access',
  'money-in-politics',
  'public-money',
);
const I8_RELEVANCE = rel({ 'rent-housing': 2, 'data-centers-ai': 2, climate: 1, transit: 1 });

describe('impact', () => {
  it.each([
    ['I1', issues('rent-housing*', 'schools'), rel({ 'rent-housing': 3 }), 0.8, 1, 1, 72.0],
    [
      'I2',
      issues('rent-housing*', 'transit'),
      rel({ 'rent-housing': 3, transit: 2 }),
      0.8,
      1,
      1,
      75.73333333333333,
    ],
    ['I3', issues('schools*', 'transit', 'climate'), rel({}), 1, 1, 1, 0],
    [
      'I4',
      issues('climate', 'transit', 'water-land'),
      rel({ climate: 1, transit: 1, 'water-land': 1 }),
      1,
      1,
      1.25,
      68.67129629629629,
    ],
    ['I5', issues('utility-bills*'), rel({ 'utility-bills': 3 }), 1, 1, 1.25, 100],
    [
      'I6',
      issues('schools', 'climate', 'transit'),
      rel({ schools: 3 }),
      0.5,
      0.75,
      1,
      26.249999999999993,
    ],
    ['I7', issues('schools'), rel({ schools: 1 }), 0.6, 1, 1, 13.999999999999996],
    ['I8', I8_ISSUES, I8_RELEVANCE, 0.75, 0.5, 0.75, 25.479999999999997],
    [
      'I9',
      issues('policing-justice'),
      rel({ 'policing-justice': 2 }),
      0.6,
      1,
      1.25,
      34.99999999999999,
    ],
  ] as const)('row %s', (_id, userIssues, relevance, s, p, t, expected) => {
    expectNear(impact(userIssues, relevance, s, p, t), expected);
  });

  it('row I10: rounds to 50 at a district of 52,300', () => {
    const s = scale(52_300, null);
    expectNear(s, 0.7148127111084093);
    expectNear(
      impact(issues('policing-justice'), rel({ 'policing-justice': 3 }), s, 1, 1),
      50.03688977758865,
    );
  });

  it('row I11: rounds to 51 at a district of 59,100', () => {
    const s = scale(59_100, null);
    expectNear(s, 0.7214484351101569);
    expectNear(
      impact(issues('policing-justice'), rel({ 'policing-justice': 3 }), s, 1, 1),
      50.50139045771098,
    );
  });

  it('row I12: an office not yet scored has no impact', () => {
    expect(impact(issues('schools'), rel({ schools: 3 }), null, 1, 1)).toBeNull();
    expect(impact(issues('schools'), rel({ schools: 3 }), 1, null, 1)).toBeNull();
    expect(impact(issues('schools'), rel({ schools: 3 }), 1, 1, null)).toBeNull();
  });

  it('a user with no issues has an impact of 0', () => {
    expect(impact([], rel({ schools: 3 }), 1, 1, 1)).toBe(0);
  });

  it('the issue order does not change the value beyond 1e-9', () => {
    expectNear(impact([...I8_ISSUES].reverse(), I8_RELEVANCE, 0.75, 0.5, 0.75), 25.479999999999997);
  });
});

describe('impact on built factors', () => {
  it.each([
    [
      'one decisive issue',
      issues('a'),
      rel({ a: 3 }),
      [1_000_000, null],
      ['sheriff', null, null],
      4,
      61.25,
      'high',
    ],
    [
      'capped at 100',
      issues('a*'),
      rel({ a: 3 }),
      [10_000_000, null],
      ['sheriff', null, null],
      6,
      100,
      'high',
    ],
    [
      'two issues, unknown scale',
      issues('a*', 'b'),
      rel({ a: 2, b: 1 }),
      [null, null],
      ['city-council', 7, 4],
      null,
      41.6,
      'medium',
    ],
    [
      'no relevance',
      issues('a*', 'b'),
      rel({}),
      [1_000_000, null],
      ['sheriff', null, null],
      4,
      0,
      'low',
    ],
    [
      'small place, short term',
      issues('a'),
      rel({ a: 3 }),
      [500, null],
      ['sheriff', null, null],
      2,
      26.25,
      'medium',
    ],
    [
      'a third of the board',
      issues('a'),
      rel({ a: 3 }),
      [100_000, null],
      ['city-council', 9, 3],
      4,
      39.375,
      'medium',
    ],
    [
      'under a third of the board',
      issues('a'),
      rel({ a: 3 }),
      [100_000, null],
      ['city-council', 9, 2],
      4,
      26.25,
      'medium',
    ],
    [
      'board size unknown',
      issues('a'),
      rel({ a: 3 }),
      [100_000, null],
      ['city-council', null, null],
      4,
      39.375,
      'medium',
    ],
    [
      'three issues',
      issues('a*', 'b', 'c'),
      rel({ a: 3, b: 2, c: 1 }),
      [25_000, null],
      ['sheriff', null, null],
      5,
      80.89412874107123,
      'high',
    ],
  ] as const)('%s', (_name, userIssues, relevance, population, office, term, expected, label) => {
    const value = impact(
      userIssues,
      relevance,
      scale(population[0], population[1]),
      pivot(office[0], office[1], office[2], 1),
      termFactor(term),
    );
    expectNear(value, expected);
    expect(impactLevel(value)).toBe(label);
  });

  it('three issues is within 1e-9 of the value given to nine places', () => {
    const value = impact(
      issues('a*', 'b', 'c'),
      rel({ a: 3, b: 2, c: 1 }),
      scale(25_000, null),
      pivot('sheriff', null, null, 1),
      termFactor(5),
    );
    expectNear(scale(25_000, null), 0.6747425010840047);
    expect(Math.abs((value ?? Number.NaN) - 80.894128741)).toBeLessThan(1e-9);
  });
});

describe('impactForIssue', () => {
  it.each([
    [2, 0.75, 1, 1, 45.0],
    [3, 1, 1, 1.25, 100],
    [0, 1, 1, 1, 0],
    [1, 0.5, 0.5, 0.75, 5.625],
    [3, 0.6, 0.75, 1, 40.5],
    [2, 1, 1, 1.25, 75],
    [1, 0.75, 1, 0.75, 16.875],
  ] as const)('relevance %s with S %s, P %s, T %s gives %s', (r, s, p, t, expected) => {
    expectNear(impactForIssue(r, s, p, t), expected);
  });

  it('returns null when a factor is not known', () => {
    expect(impactForIssue(3, null, 1, 1)).toBeNull();
    expect(impactForIssue(3, 1, null, 1)).toBeNull();
    expect(impactForIssue(3, 1, 1, null)).toBeNull();
  });

  it.each([1, 2, 3] as const)('it equals impact with one starred issue at relevance %s', (r) => {
    expectNear(
      impactForIssue(r, 0.7, 0.75, 1.125),
      impact(issues('a*'), rel({ a: r }), 0.7, 0.75, 1.125) ?? Number.NaN,
    );
  });
});
