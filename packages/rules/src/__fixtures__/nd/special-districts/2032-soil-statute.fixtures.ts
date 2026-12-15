// A statute case (D-969) for the supervisors' petition at the 2032 general election, worked by hand
// from 4.1-20-16; no 2032 calendar is published. The general election is Tuesday, 2 November 2032
// (1 November is the first Monday). Sixty-four days before is Monday, 30 August 2032, a business
// day: Labor Day falls on 6 September that year.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { SOIL_CHAPTER } from './calendars.ts';
import { SOIL_SUPERVISOR } from './offices.ts';

const PETITION =
  'The final filing date for nominating petitions is no later than four p.m. sixty-four days before the day of the election.';

const cases: readonly StatuteCase[] = [
  {
    id: 'nd-2032-general-soil-supervisors-statute',
    office: SOIL_SUPERVISOR,
    contest: { date: '2032-11-02', kind: 'general', party: null },
    expect: [{ track: 'nonpartisan', closesOn: '2032-08-30', petitionDue: '2032-08-30' }],
    quote: PETITION,
    statute_case: true,
  },
];

export const fixture: RulesFixture = { state: 'ND', source: SOIL_CHAPTER, contests: [], cases };
