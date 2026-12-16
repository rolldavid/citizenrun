// Statute cases (D-967, D-969) for the nominating petitions of the cities elected at the odd year
// general election in 2029 and 2033, worked by hand from MCL 168.644f(1) and 168.322a: 2025 is the
// one published notice in reach.
//
// 2029: the first Monday in August is 6 August, so the odd year primary is Tuesday 7 August;
// fifteen Tuesdays (105 days) before it is Tuesday 24 April, and the third day after is Friday
// 27 April. 2033: the first Monday in August is 1 August, so the primary is Tuesday 2 August; the
// petitions are due Tuesday 19 April and the withdrawal Friday 22 April.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { DETROIT_COUNCIL, SOURCE_MCL_168_644F, STATUTE } from './offices.ts';

const YEARS = [
  { year: 2029, primary: '2029-08-07', petition: '2029-04-24', withdrawal: '2029-04-27' },
  { year: 2033, primary: '2033-08-02', petition: '2033-04-19', withdrawal: '2033-04-22' },
] as const;

const cases: readonly StatuteCase[] = YEARS.map((y) => ({
  id: `mi-${String(y.year)}-detroit-council-nonpartisan-statute`,
  office: DETROIT_COUNCIL,
  contest: { date: y.primary, kind: 'primary', party: null },
  expect: [
    {
      track: 'nonpartisan',
      closesOn: y.petition,
      closesTime: '16:00',
      withdrawalDeadline: y.withdrawal,
    },
  ],
  quote: STATUTE.oddYearPetition,
  statute_case: true,
}));

export const fixture: RulesFixture = {
  state: 'MI',
  source: SOURCE_MCL_168_644F,
  contests: [],
  cases,
};
