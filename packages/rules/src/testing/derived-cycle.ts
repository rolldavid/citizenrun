// Test-only: the result-derived cycle the state tests set on an office (D-942), and what they read
// back from a module.
import type { DerivedCycle, OfficeRef, StateRules } from '../types.ts';

/** A fixture result's citation: no real certified result is quoted here. */
const FIXTURE_RESULT = {
  citation: 'Certified results, fixture general',
  sourceUrl: 'https://results.example.org/fixture-general',
  quote: 'Fixture Winner 1,000',
  validFrom: '2024-11-05',
  validTo: null,
} as const;

/** A cycle anchored on a fixture general of `first`, every `every` years. */
export function fixtureDerivedCycle(first: number, every: number): DerivedCycle {
  return { first, every, citation: FIXTURE_RESULT };
}

/**
 * Derived cycles a cited office is checked against: one on each side of a four-year cited cycle
 * and one in an odd year, so a derived cycle that leaked into a cited office's years would show.
 */
export const PROBE_CYCLES: readonly DerivedCycle[] = [
  fixtureDerivedCycle(2024, 4),
  fixtureDerivedCycle(2025, 4),
  fixtureDerivedCycle(2026, 4),
];

/** An office of `state` with the fields given and every other field null. */
export function fixtureRef(
  state: string,
  fields: Pick<
    OfficeRef,
    'templateKey' | 'officeTypeId' | 'jurisdictionKind' | 'schedule' | 'trackSet'
  > &
    Partial<OfficeRef>,
): OfficeRef {
  return {
    state,
    countyGeoid: null,
    partisan: null,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...fields,
  };
}

/** The office with `cycle` as its derived cycle. */
export function withDerivedCycle(office: OfficeRef, cycle: DerivedCycle): OfficeRef {
  return { ...office, derivedCycle: cycle };
}

/** The years among `years` in which the module gives the office a general. */
export function generalYears(
  rules: StateRules,
  office: OfficeRef,
  years: readonly number[],
): number[] {
  return years.filter((year) =>
    rules.contests({ office, year }).some((contest) => contest.kind === 'general'),
  );
}

/** The office's contests in each of `years`, for comparing an office with and without a cycle. */
export function contestsByYear(
  rules: StateRules,
  office: OfficeRef,
  years: readonly number[],
): ReturnType<StateRules['contests']>[] {
  return years.map((year) => rules.contests({ office, year }));
}
