// A statute case (D-969) for the supervisors' petition at the 2030 general election, worked by hand
// from 4.1-20-16 and 1-03-05; no 2030 calendar is published. The general election is Tuesday,
// 5 November 2030 (16.1-13-01: 4 November is the first Monday). Sixty-four days before is Monday,
// 2 September 2030, Labor Day, so the petition is due on Tuesday, 3 September.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { SOIL_CHAPTER } from './calendars.ts';
import { SOIL_SUPERVISOR } from './offices.ts';

const PETITION =
  'The final filing date for nominating petitions is no later than four p.m. sixty-four days before the day of the election.';

const cases: readonly StatuteCase[] = [
  {
    id: 'nd-2030-general-soil-supervisors-statute',
    office: SOIL_SUPERVISOR,
    contest: { date: '2030-11-05', kind: 'general', party: null },
    expect: [{ track: 'nonpartisan', closesOn: '2030-09-03', petitionDue: '2030-09-03' }],
    quote: PETITION,
    statute_case: true,
  },
];

export const fixture: RulesFixture = { state: 'ND', source: SOIL_CHAPTER, contests: [], cases };
