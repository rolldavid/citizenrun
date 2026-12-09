// The November 5, 2024 general election from Greenlee County's 2024 election dates: the window
// for special and school district candidates' nomination petitions and papers, from the 150th day
// (Saturday, June 8) to the 120th day (Monday, July 8) before the election (16-311(B)).
import type { RulesFixture } from '../../../types.ts';
import { FIRE_BOARD_MEMBER, HOSPITAL_DIRECTOR } from './offices.ts';

const WINDOW =
  'Nonpartisan Candidate Nomination Petitions & Papers (Special and School District Candidates) June 8, 2024 – July 8, 2024';
const ELECTION_DAY = 'GENERAL ELECTION DAY November 5, 2024';

const NOVEMBER_2024 = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title: 'Greenlee County, 2024 Election Dates',
    url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/2024-Election-Dates.pdf',
    retrievedOn: '2026-12-09',
    sha256: 'e29c842789ee5e85e1b8aa69e3457cd3d4f126da1a1f454bb849481e736d1ad9',
  },
  contests: [
    {
      id: 'az-2024-contests-fireBoardMember',
      office: FIRE_BOARD_MEMBER,
      year: 2024,
      expect: [NOVEMBER_2024],
      quote: ELECTION_DAY,
    },
    {
      id: 'az-2024-contests-hospitalDirector',
      office: HOSPITAL_DIRECTOR,
      year: 2024,
      expect: [NOVEMBER_2024],
      quote: ELECTION_DAY,
    },
  ],
  cases: [
    {
      id: 'az-2024-general-fireBoardMember',
      office: FIRE_BOARD_MEMBER,
      contest: NOVEMBER_2024,
      expect: [{ track: 'nonpartisan', opensOn: '2024-06-08', closesOn: '2024-07-08' }],
      quote: WINDOW,
    },
    {
      id: 'az-2024-general-hospitalDirector',
      office: HOSPITAL_DIRECTOR,
      contest: NOVEMBER_2024,
      expect: [{ track: 'nonpartisan', opensOn: '2024-06-08', closesOn: '2024-07-08' }],
      quote: WINDOW,
    },
  ],
};
