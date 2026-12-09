// The November 8, 2022 general election from Greenlee County's 2022 election dates: the window
// for special and school district candidates' nomination petitions and papers. The calendar prints
// the window from June 13, the Monday after the 150th day (Saturday, June 11); 16-311(B) moves no
// first day, so the case states only the last day, the 120th day.
import type { RulesFixture } from '../../../types.ts';
import { FIRE_BOARD_MEMBER } from './offices.ts';

const WINDOW =
  'Nonpartisan Candidate Nomination Petitions & Papers (Special and School District Candidates) June 13, 2022 – July 11, 2022';
const ELECTION_DAY = 'GENERAL ELECTION DAY November 8, 2022';

const NOVEMBER_2022 = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title: 'Greenlee County, 2022 Election Dates',
    url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/2022-Election-Dates.pdf',
    retrievedOn: '2026-12-09',
    sha256: '10e40054710f3abe3c1674f837a59d0762fad4a134ff85b3288b417fbfaec0b3',
  },
  contests: [
    {
      id: 'az-2022-contests-fireBoardMember',
      office: FIRE_BOARD_MEMBER,
      year: 2022,
      expect: [NOVEMBER_2022],
      quote: ELECTION_DAY,
    },
  ],
  cases: [
    {
      id: 'az-2022-general-fireBoardMember',
      office: FIRE_BOARD_MEMBER,
      contest: NOVEMBER_2022,
      expect: [{ track: 'nonpartisan', closesOn: '2022-07-11' }],
      quote: WINDOW,
    },
  ],
};
