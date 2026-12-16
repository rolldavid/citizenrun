import type { RulesFixture } from '../../../types.ts';
import { APPELLATE_OFFICES } from './offices.ts';

const NOVEMBER_8 =
  'Saturday, November 8, 2025 First day the Republican or Democratic Party candidate may file an application for a place on the primary ballot. [Sec. 172.023(b)]';
const NOVEMBER_8_INDEPENDENT =
  'First day independent candidates may file a declaration of intent to run. [Secs. 142.002(b)(2), 172.023]';
const DECEMBER_8 =
  'Monday, December 8, 2025 Last day Democratic or Republican Party candidates may file an application for a place on the primary ballot (6 p.m.). [Sec. 172.023(a)]';
const DECEMBER_8_INDEPENDENT =
  'Last day independent candidates may file a declaration of intent to run (6 p.m.). [Secs. 142.002, 172.023(a)]';
const PARTY_PRIMARY = `${NOVEMBER_8} … ${DECEMBER_8}`;
const INDEPENDENT = `Saturday, November 8, 2025 … ${NOVEMBER_8_INDEPENDENT} … Monday, December 8, 2025 … ${DECEMBER_8_INDEPENDENT} … Wednesday, March 4, 2026 First day independent candidates for offices not involved in runoff primary election may collect signatures for petitions in connection with applications. [Sec. 142.009] … Thursday, June 25, 2026 Last day independent candidates may file applications and petitions (5 p.m.). [Sec. 142.006]`;

const PRIMARY = { date: '2026-03-03', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'TX',
  source: {
    title: 'Candidate’s Guide to Nomination and General Election for 2026',
    url: 'https://www.sos.texas.gov/elections/candidates-guide-2026',
    retrievedOn: '2026-12-09',
    sha256: '2bfe83be5597a0534f563cf2ee608615c710af0825c21cab264134b0f7a6e3e6',
  },
  contests: [],
  cases: Object.entries(APPELLATE_OFFICES).flatMap(([name, office]) => [
    {
      id: `tx-2026-${name}-party-primary`,
      office,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary' as const,
          opensOn: '2025-11-08',
          closesOn: '2025-12-08',
          closesTime: '18:00',
        },
      ],
      quote: PARTY_PRIMARY,
    },
    {
      id: `tx-2026-${name}-independent`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent' as const,
          opensOn: '2025-11-08',
          closesOn: '2025-12-08',
          closesTime: '18:00',
          petitionOpens: '2026-03-04',
          petitionDue: '2026-06-25',
        },
      ],
      quote: INDEPENDENT,
    },
  ]),
};
