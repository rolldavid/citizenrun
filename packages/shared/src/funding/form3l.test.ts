import { describe, expect, it } from 'vitest';
import { FIXTURE_FORM3L_THRESHOLDS, FORM3L_FILES } from './__fixtures__/m16-rows.ts';
import { FORM3L_THRESHOLD_CENTS_BY_YEAR } from './constants.ts';
import { form3lFacts } from './form3l.ts';

const T = FIXTURE_FORM3L_THRESHOLDS;
const file = (coverageFrom: string | null, coverageThrough: string | null) => ({
  coverageFrom,
  coverageThrough,
});

describe('form3lFacts', () => {
  it('the period spans the earliest start and the latest end', () => {
    const files = [file('2025-07-01', '2025-12-31'), file('2025-01-01', '2025-06-30')];
    expect(form3lFacts(files, T)).toEqual({
      periodFrom: '2025-01-01',
      periodTo: '2025-12-31',
      thresholdCents: 2_330_000,
    });
  });

  it('the threshold is the smallest of the years', () => {
    expect(form3lFacts(FORM3L_FILES, T)).toEqual({
      periodFrom: '2025-01-01',
      periodTo: '2026-06-30',
      thresholdCents: 2_330_000,
    });
    // The order of the filings does not matter.
    expect(form3lFacts([...FORM3L_FILES].reverse(), T)?.thresholdCents).toBe(2_330_000);
    expect(form3lFacts([file('2026-01-01', '2026-06-30')], T)?.thresholdCents).toBe(2_400_000);
  });

  it('the table in code is the default', () => {
    expect(form3lFacts([file('2024-01-01', '2024-06-30')])?.thresholdCents).toBe(
      FORM3L_THRESHOLD_CENTS_BY_YEAR[2024],
    );
  });

  it('a year with no threshold gives null', () => {
    expect(form3lFacts([file('2027-01-01', '2027-06-30')], T)).toBeNull();
    expect(form3lFacts([...FORM3L_FILES, file('2026-07-01', '2027-01-15')], T)).toBeNull();
  });

  it('a filing without dates gives null', () => {
    expect(form3lFacts([...FORM3L_FILES, file(null, '2026-06-30')], T)).toBeNull();
    expect(form3lFacts([...FORM3L_FILES, file('2026-01-01', null)], T)).toBeNull();
  });

  it('no filing gives null', () => {
    expect(form3lFacts([], T)).toBeNull();
    expect(form3lFacts([])).toBeNull();
  });
});
