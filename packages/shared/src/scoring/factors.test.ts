import { describe, expect, it } from 'vitest';
import { pivot, scale, SINGLE_PERSON_OFFICE_TYPES, termFactor } from './factors.ts';

function expectNear(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThan(1e-9);
}

describe('scale', () => {
  it.each([
    ['row 1: 1,000 people', 1000, 5_000_000, 0.5],
    ['row 2: 10 million people', 10_000_000, 2000, 1.0],
    ['row 3: 100,000 people', 100_000, 2000, 0.75],
    ['row 4: under 1,000 people', 500, 2000, 0.5],
    ['row 5: over 10 million people', 50_000_000, 2000, 1.0],
    ['row 6: 31,623 people', 31_623, 2000, 0.6875003835064617],
    ['row 7: a district of 0 wins over the jurisdiction', 0, 2000, 0.5],
    ['row 8: the jurisdiction when the district is not known', null, 1_000_000, 0.875],
    ['row 9: no population known', null, null, 0.6],
    ['row 10: 2,500 people', 2500, 2000, 0.5497425010840047],
    ['10,000 people', 10_000, null, 0.625],
    ['20 million people', 20_000_000, null, 1.0],
    ['999 people', 999, null, 0.5],
  ] as const)('%s', (_name, district, jurisdiction, expected) => {
    expectNear(scale(district, jurisdiction), expected);
  });

  it('a negative population is refused', () => {
    expect(() => scale(-1, null)).toThrow(RangeError);
    expect(() => scale(null, -1)).toThrow(RangeError);
  });
});

describe('pivot', () => {
  it.each([
    ['row 1: a single-person type of unknown size', 'sheriff', null, null, 1.0],
    ['row 2: seats up make a majority', 'city-council', 7, 4, 1.0],
    ['row 3: seats up are at least a third', 'city-council', 7, 3, 0.75],
    ['row 4: seats up are under a third', 'city-council', 9, 2, 0.5],
    ['row 5: a board of unknown size', 'school-board', null, 3, 0.75],
    ['row 6: an unknown count of seats up', 'county-commission', 5, null, 0.75],
    ['row 7: exactly a third', 'city-council', 6, 2, 0.75],
    ['row 8: exactly half is not a majority', 'city-council', 6, 3, 0.75],
    ['row 9: a board type with body size 1', 'oil-gas-land-commission', 1, 1, 1.0],
    ['row 10: a majority of a commission', 'utility-commission', 5, 3, 1.0],
  ] as const)('%s', (_name, officeType, bodySize, seatsUp, expected) => {
    expect(pivot(officeType, bodySize, seatsUp, 1)).toBe(expected);
  });

  it('a single-person type with a known board size uses the board rules', () => {
    expect(pivot('county-clerk', 5, 3, 5)).toBe(1.0);
    expect(pivot('county-clerk', 5, 1, 5)).toBe(0.5);
    expect(pivot('township-officer', 5, 1, 5)).toBe(0.5);
  });

  it.each([
    ['us-president', 1, 1.0],
    ['us-vice-president', 1, 1.0],
    ['justice-of-the-peace', 1, 1.0],
    ['school-superintendent', 1, 1.0],
    ['township-officer', 1, 1.0],
    // Each judge of a court decides alone, however many it has.
    ['justice-of-the-peace', 3, 1.0],
    // Three seats under one title are a board of a size nobody stated.
    ['township-officer', 3, 0.75],
    // A template that leaves the size and the seats empty says that neither is known (D-1132).
    ['justice-of-the-peace', null, 0.75],
    ['school-superintendent', null, 0.75],
    ['township-officer', null, 0.75],
    // The types that never asked for a count keep their score.
    ['trial-judge', null, 1.0],
    // One seat, unless more people are on file than one: then nobody knows what the office is.
    ['mayor', 1, 1.0],
    ['mayor', null, 0.75],
    ['county-executive', 1, 1.0],
    ['county-executive', null, 0.75],
    ['city-officer', 3, 1.0],
  ] as const)('%s of unknown size with %s known seats', (officeType, seats, expected) => {
    expect(pivot(officeType, null, null, seats)).toBe(expected);
  });

  it('the single-person list has the twenty-two types', () => {
    expect([...SINGLE_PERSON_OFFICE_TYPES].sort()).toEqual([
      'attorney-general',
      'city-officer',
      'county-assessor',
      'county-clerk',
      'county-executive',
      'county-row-other',
      'county-treasurer',
      'district-attorney',
      'governor',
      'insurance-commissioner',
      'justice-of-the-peace',
      'labor-commissioner',
      'mayor',
      'school-superintendent',
      'secretary-of-state',
      'sheriff',
      'state-treasurer',
      'statewide-executive-other',
      'township-officer',
      'trial-judge',
      'us-president',
      'us-vice-president',
    ]);
  });
});

describe('termFactor', () => {
  it.each([
    [null, 1.0],
    [1, 0.75],
    [2, 0.75],
    [3, 0.75],
    [4, 1.0],
    [4.5, 1.125],
    [5, 1.25],
    [6, 1.25],
  ] as const)('a term of %s years gives %s', (years, expected) => {
    expect(termFactor(years)).toBe(expected);
  });
});
