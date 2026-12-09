// The November 3, 2026 general election from Greenlee County's 2026 election dates: the window
// for special and school district candidates' nomination petitions and papers, from the 150th day
// (Saturday, June 6) to the 120th day (Monday, July 6) before the election (16-311(B)).
import type { RulesFixture } from '../../../types.ts';
import { FIRE_BOARD_MEMBER, HEALTH_CARE_DIRECTOR } from './offices.ts';

const WINDOW =
  'Nonpartisan Candidate Nomination Petitions & Papers (Special and School District Candidates) June 6, 2026 – July 6, 2026';
const ELECTION_DAY = 'GENERAL ELECTION DAY November 3, 2026';

const NOVEMBER_2026 = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title: 'Greenlee County, 2026 Election Dates',
    url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/2026-Election-Dates.pdf',
    retrievedOn: '2026-12-09',
    sha256: 'f9321c46b38de1ec2d467da80b22a8c79128793a5dc61c7e76032c2e30682d04',
  },
  contests: [
    {
      id: 'az-2026-contests-fireBoardMember',
      office: FIRE_BOARD_MEMBER,
      year: 2026,
      expect: [NOVEMBER_2026],
      quote: ELECTION_DAY,
    },
    {
      id: 'az-2026-contests-healthCareDirector',
      office: HEALTH_CARE_DIRECTOR,
      year: 2026,
      expect: [NOVEMBER_2026],
      quote: ELECTION_DAY,
    },
  ],
  cases: [
    {
      id: 'az-2026-general-fireBoardMember',
      office: FIRE_BOARD_MEMBER,
      contest: NOVEMBER_2026,
      expect: [{ track: 'nonpartisan', opensOn: '2026-06-06', closesOn: '2026-07-06' }],
      quote: WINDOW,
    },
    {
      id: 'az-2026-general-healthCareDirector',
      office: HEALTH_CARE_DIRECTOR,
      contest: NOVEMBER_2026,
      expect: [{ track: 'nonpartisan', opensOn: '2026-06-06', closesOn: '2026-07-06' }],
      quote: WINDOW,
    },
  ],
};
