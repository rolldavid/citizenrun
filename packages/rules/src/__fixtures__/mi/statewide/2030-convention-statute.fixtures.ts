// Statute cases (D-967, D-969) for the papers of the Secretary of State's and the Attorney General's
// 2030 general, worked by hand from MCL 168.590c and 168.737a; the convention offices are elected
// only in gubernatorial years, and no published calendar of a third such year is in reach. The
// November election of 2030 is Tuesday 5 November (the first Monday is 4 November). The 110th day
// before it is Thursday 18 July (back to 31 October 5 days, 30 September 36, 31 August 66, 31 July
// 97, 18 July 110);
// the third day after is Sunday 21 July, so the withdrawal moves to Monday 22 July (MCL 168.13). The
// second Friday before the election is 25 October (the first is 1 November).
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { ATTORNEY_GENERAL, SECRETARY_OF_STATE } from './offices.ts';

const QUALIFYING =
  'A qualifying petition for an office elected at the general November election shall be filed not later than 4 p.m. of the one hundred-tenth day before the general election.';
const WRITE_IN =
  'The write-in candidate shall file the declaration of intent to be a write-in candidate with the filing official for that elective office on or before 4 p.m. on the second Friday immediately before the election.';
const GENERAL = { date: '2030-11-05', kind: 'general', party: null } as const;

const cases: readonly StatuteCase[] = [
  ['secretary-of-state', SECRETARY_OF_STATE] as const,
  ['attorney-general', ATTORNEY_GENERAL] as const,
].flatMap(([name, office]) => [
  {
    id: `mi-2030-${name}-independent-statute`,
    office,
    contest: GENERAL,
    expect: [
      {
        track: 'independent',
        closesOn: '2030-07-18',
        closesTime: '16:00',
        withdrawalDeadline: '2030-07-22',
      },
    ],
    quote: QUALIFYING,
    statute_case: true,
  },
  {
    id: `mi-2030-${name}-general-write-in-statute`,
    office,
    contest: GENERAL,
    expect: [{ track: 'write_in', closesOn: '2030-10-25', closesTime: '16:00' }],
    quote: WRITE_IN,
    statute_case: true,
  },
]);

export const fixture: RulesFixture = {
  state: 'MI',
  source: {
    title: 'Michigan Compiled Laws, section 168.590c (Michigan Legislature)',
    url: 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-168-590c',
    retrievedOn: '2026-12-14',
    sha256: '1ecb3dd02ae6a718a2a32d0fd3dc3b9853fdeae7ce53cb46bd003fb0002d8d95',
  },
  contests: [],
  cases,
};
