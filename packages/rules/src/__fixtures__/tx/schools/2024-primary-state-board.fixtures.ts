// The 2024 primary and general calendar of the Secretary of State's 2024 candidate's guide, for a
// State Board of Education district on the 2024 list. The page now answers 404; this is a Wayback
// Machine copy of the Secretary of State's own page (capture 20240301134016, D-955).
import type { RulesFixture } from '../../../types.ts';
import { STATE_BOARD_DISTRICT_1 } from './offices.ts';

const ELECTION_DATES =
  'March 5, 2024 | Primary election day. TEC § 41.007(a). … May 28, 2024 | Runoff primary election day. TEC § 41.007(b). … November 5, 2024 | General election day. TEC § 41.002.';
const NOVEMBER_11 =
  'November 11, 2023 | First day the Republican or Democratic Party candidate may file an application for a place on the primary ballot. TEC § 172.023(b). … First day independent candidates may file a declaration of intent to run. TEC §§ 142.002(b), 172.023.';
const DECEMBER_11 =
  'December 11, 2023 | Last day Democratic or Republican Party candidates may file an application for a place on the primary ballot (6 p.m.). TEC § 172.023(a).';
const DECEMBER_11_INDEPENDENT =
  'Last day independent candidates may file a declaration of intent to run (6 p.m.). TEC §§ 142.002, 172.023(a).';
const PETITIONS =
  'March 6, 2024 | First day independent candidates for offices not involved in runoff primary election may collect signatures for petitions in connection with applications. TEC § 142.009. … June 27, 2024 | Last day independent candidates may file applications and petitions (5 p.m.). TEC § 142.006.';

export const fixture: RulesFixture = {
  state: 'TX',
  source: {
    title:
      'Important Dates for the Party Conventions, Primary Elections and General Election, 2024 (web.archive.org capture 20240301134016)',
    url: 'https://www.sos.texas.gov/elections/candidates/guide/2024/dates2024.shtml',
    retrievedOn: '2026-12-09',
    sha256: '5ad9f3454596433ddebb320417f97d15616fb5a1f2e60818765a410b806f9306',
  },
  contests: [
    {
      id: 'tx-2024-stateBoardDistrict1-contests',
      office: STATE_BOARD_DISTRICT_1,
      year: 2024,
      expect: [
        { date: '2024-03-05', kind: 'primary', party: 'democratic' },
        { date: '2024-03-05', kind: 'primary', party: 'republican' },
        { date: '2024-05-28', kind: 'primary_runoff', party: 'democratic' },
        { date: '2024-05-28', kind: 'primary_runoff', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: ELECTION_DATES,
    },
  ],
  cases: [
    {
      id: 'tx-2024-stateBoardDistrict1-party-primary',
      office: STATE_BOARD_DISTRICT_1,
      contest: { date: '2024-03-05', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2023-11-11',
          closesOn: '2023-12-11',
          closesTime: '18:00',
        },
      ],
      quote: `${NOVEMBER_11} … ${DECEMBER_11}`,
    },
    {
      id: 'tx-2024-stateBoardDistrict1-independent',
      office: STATE_BOARD_DISTRICT_1,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2023-11-11',
          closesOn: '2023-12-11',
          closesTime: '18:00',
          petitionOpens: '2024-03-06',
          petitionDue: '2024-06-27',
        },
      ],
      quote: `${NOVEMBER_11} … ${DECEMBER_11} … ${DECEMBER_11_INDEPENDENT} … ${PETITIONS}`,
    },
  ],
};
