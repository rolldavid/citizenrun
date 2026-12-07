// Statute cases (D-967, D-969): the 2022 primary and general deadlines of the Council's ward
// seats, worked by hand from D.C. Code § 1-1001.08 and the write-in text of D.C. Law 23-192. The
// Board's 2022 calendars are no longer published on its host (the elections pages of each year
// give way to the current year's), so these dates are not published fixtures (D-380): each case is
// marked `statute_case: true` and kept apart from DC_STATEWIDE_FIXTURES.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { COUNCIL_WARD_A } from './offices.ts';

// § 1-1001.08(i)(2) and (i)(4): 90 and 115 days before the June 21, 2022 primary are Wednesday,
// March 23 and Saturday, February 26 (filed from Monday, February 28 under § 1-1021.01); the
// 144th day is Friday, January 28.
const WARD_PRIMARY =
  'Each individual in a primary election for candidate for the office of member of the Council (other than Chairman and at-large members) shall be nominated for such office by a petition filed with the Board not later than 90 days before the date of such primary election, and signed by at least 250 persons, or by 1 per centum of persons (whichever is less, in the ward from which such individual seeks election) who are duly registered in such ward under § 1-1001.07 and who are of the same political party as the nominee.';
const PETITION_WINDOW =
  'A nominating petition for a candidate in a primary election for any such office may not be circulated for signature before the 144th day preceding the date of such election and may not be filed with the Board before the 115th day preceding such date.';
// § 1-1001.08(j)(1): 90 and 144 days before the November 8, 2022 general are Wednesday, August 10
// and Friday, June 17.
const DIRECT =
  'Such person shall be nominated by petition: (A) Filed with the Board not less than 90 days before the date of such general election;';
const SIGNED =
  'No signatures on such a petition may be counted which have been made on such petition more than 144 days before the date of such election.';
// D.C. Law 23-192, § 2(g)(4): the third day after the primary (Friday, June 24, 2022) and the
// seventh day after the general (Tuesday, November 15, 2022), at 4:45 p.m.
const WRITE_IN_PRIMARY =
  '(ii) Strike the phrase "on the day following the date of the election" and insert the phrase "on the third day immediately following the date of the election" in its place.';
const WRITE_IN_GENERAL =
  "shall declare the candidate's candidacy not later than 4:45 p.m. on the seventh day immediately following the date of the election in which the candidate was a candidate on a form or forms prescribed by the Board.";

const CASES: readonly StatuteCase[] = [
  {
    id: 'dc-statewide-2022-statute-primary-council-ward',
    office: COUNCIL_WARD_A,
    contest: { date: '2022-06-21', kind: 'primary', party: 'democratic' },
    expect: [
      {
        track: 'party_primary',
        opensOn: '2022-02-28',
        petitionOpens: '2022-01-28',
        closesOn: '2022-03-23',
        petitionDue: '2022-03-23',
      },
      { track: 'write_in', closesOn: '2022-06-24', closesTime: '16:45' },
    ],
    quote: `${WARD_PRIMARY} ${PETITION_WINDOW} ${WRITE_IN_PRIMARY}`,
    statute_case: true,
  },
  {
    id: 'dc-statewide-2022-statute-general-council-ward',
    office: COUNCIL_WARD_A,
    contest: { date: '2022-11-08', kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        petitionOpens: '2022-06-17',
        closesOn: '2022-08-10',
        petitionDue: '2022-08-10',
      },
      { track: 'write_in', closesOn: '2022-11-15', closesTime: '16:45' },
    ],
    quote: `${DIRECT} ${SIGNED} ${WRITE_IN_GENERAL}`,
    statute_case: true,
  },
];

export const statuteCases: RulesFixture = {
  state: 'DC',
  source: {
    title:
      'Code of the District of Columbia, § 1-1001.08, on the Council of the District of Columbia law library (statute cases worked by hand)',
    url: 'https://code.dccouncil.gov/us/dc/council/code/sections/1-1001.08',
    retrievedOn: '2026-12-07',
    sha256: '6b830aa9f19e7ddfbdfa8a93b7335463d58b8d3a6f585c3fed29002628897749',
  },
  contests: [],
  cases: CASES,
};
