// The 2026 primary and general calendar of the Secretary of State's 2026 candidate's guide
// ("Important dates for 2026"), for a State Board of Education district on the 2026 list.
import type { RulesFixture } from '../../../types.ts';
import { STATE_BOARD_DISTRICT_2 } from './offices.ts';

const ELECTION_DATES =
  'Tuesday, March 3, 2026 Primary election day. [Sec. 41.007(a)] … Tuesday, May 26, 2026 Runoff primary election day. [Sec. 41.007(b)] … Tuesday, November 3, 2026 General election day. [Sec. 41.002]';
const NOVEMBER_8 =
  'Saturday, November 8, 2025 First day the Republican or Democratic Party candidate may file an application for a place on the primary ballot. [Sec. 172.023(b)] … First day independent candidates may file a declaration of intent to run. [Secs. 142.002(b)(2), 172.023]';
const DECEMBER_8 =
  'Monday, December 8, 2025 Last day Democratic or Republican Party candidates may file an application for a place on the primary ballot (6 p.m.). [Sec. 172.023(a)]';
const DECEMBER_8_INDEPENDENT =
  'Monday, December 8, 2025 Last day the county chairs may accept applications for the office of county or precinct chair (6 p.m.). [Sec. 172.023(a)] Last day independent candidates may file a declaration of intent to run (6 p.m.). [Secs. 142.002, 172.023(a)]';
const PETITIONS =
  'Wednesday, March 4, 2026 First day independent candidates for offices not involved in runoff primary election may collect signatures for petitions in connection with applications. [Sec. 142.009] … Thursday, June 25, 2026 Last day independent candidates may file applications and petitions (5 p.m.). [Sec. 142.006]';

export const fixture: RulesFixture = {
  state: 'TX',
  source: {
    title: 'Candidate’s Guide to Nomination and General Election for 2026',
    url: 'https://www.sos.texas.gov/elections/candidates-guide-2026',
    retrievedOn: '2026-12-09',
    sha256: '2bfe83be5597a0534f563cf2ee608615c710af0825c21cab264134b0f7a6e3e6',
  },
  contests: [
    {
      id: 'tx-2026-stateBoardDistrict2-contests',
      office: STATE_BOARD_DISTRICT_2,
      year: 2026,
      expect: [
        { date: '2026-03-03', kind: 'primary', party: 'democratic' },
        { date: '2026-03-03', kind: 'primary', party: 'republican' },
        { date: '2026-05-26', kind: 'primary_runoff', party: 'democratic' },
        { date: '2026-05-26', kind: 'primary_runoff', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: ELECTION_DATES,
    },
  ],
  cases: [
    {
      id: 'tx-2026-stateBoardDistrict2-party-primary',
      office: STATE_BOARD_DISTRICT_2,
      contest: { date: '2026-03-03', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2025-11-08',
          closesOn: '2025-12-08',
          closesTime: '18:00',
        },
      ],
      quote: `${NOVEMBER_8} … ${DECEMBER_8}`,
    },
    {
      id: 'tx-2026-stateBoardDistrict2-independent',
      office: STATE_BOARD_DISTRICT_2,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2025-11-08',
          closesOn: '2025-12-08',
          closesTime: '18:00',
          petitionOpens: '2026-03-04',
          petitionDue: '2026-06-25',
        },
      ],
      quote: `${NOVEMBER_8} … ${DECEMBER_8_INDEPENDENT} … ${PETITIONS}`,
    },
  ],
};
