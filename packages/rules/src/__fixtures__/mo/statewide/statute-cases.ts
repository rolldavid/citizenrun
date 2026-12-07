// Statute cases (D-967, D-969): the 2022 write-in declaration deadline, worked by hand from RSMo
// 115.453(4) as in force from 7 November 2018. The Secretary of State's write-in information sheet
// for the 2022 general is no longer published on its host (each election's sheet gives way to the
// next one's), so the date is not a published fixture (D-380): the case is marked
// `statute_case: true` and kept apart from MO_STATEWIDE_FIXTURES.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { STATE_AUDITOR } from './offices.ts';

// The second Friday before Tuesday, November 8, 2022 is Friday, October 28 (11 days before).
const WRITE_IN =
  'except that, write-in votes shall be counted only for candidates for election to state or federal office who have filed a declaration of intent to be a write-in candidate for election to state or federal office with the secretary of state pursuant to section 115.353 prior to 5:00 p.m. on the second Friday immediately preceding the election day.';

const CASES: readonly StatuteCase[] = [
  {
    id: 'mo-2022-statute-general-state-auditor-write-in',
    office: STATE_AUDITOR,
    contest: { date: '2022-11-08', kind: 'general', party: null },
    expect: [{ track: 'write_in', closesOn: '2022-10-28', closesTime: '17:00' }],
    quote: WRITE_IN,
    statute_case: true,
  },
];

export const statuteCases: RulesFixture = {
  state: 'MO',
  source: {
    title:
      'Revised Statutes of Missouri, section 115.453, as in force from 7 November 2018 (statute cases worked by hand)',
    url: 'https://revisor.mo.gov/main/OneSection.aspx?section=115.453&bid=35783',
    retrievedOn: '2026-12-07',
    sha256: 'f53c8110dcac1a86df2f19e0785cbb6f97c76dca85797f8dead82502f12043b6',
  },
  contests: [],
  cases: CASES,
};
