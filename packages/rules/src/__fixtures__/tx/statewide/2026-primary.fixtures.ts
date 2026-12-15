// The 2026 candidate's guide: its offices up for election name the Commissioner of Agriculture and a
// Railroad Commissioner, and its important dates give the primaries, the general and the filing
// periods.
import type { RulesFixture } from '../../../types.ts';
import type { FixtureOfficeRef } from './offices.ts';
import { AGRICULTURE_COMMISSIONER, RAILROAD_COMMISSIONER } from './offices.ts';

/** Each party's primary, each party's runoff primary and the general, as the guide dates them. */
const CONTESTS = [
  { date: '2026-03-03', kind: 'primary', party: 'democratic' },
  { date: '2026-03-03', kind: 'primary', party: 'republican' },
  { date: '2026-05-26', kind: 'primary_runoff', party: 'democratic' },
  { date: '2026-05-26', kind: 'primary_runoff', party: 'republican' },
  { date: '2026-11-03', kind: 'general', party: null },
] as const;

const ELECTION_DATES =
  'Tuesday, March 3, 2026 Primary election day. [Sec. 41.007(a)] … Tuesday, May 26, 2026 Runoff primary election day. [Sec. 41.007(b)] … Tuesday, November 3, 2026 General election day. [Sec. 41.002]';
const NOVEMBER_8 =
  'Saturday, November 8, 2025 First day the Republican or Democratic Party candidate may file an application for a place on the primary ballot. [Sec. 172.023(b)] … First day independent candidates may file a declaration of intent to run. [Secs. 142.002(b)(2), 172.023]';
const DECEMBER_8 =
  'Monday, December 8, 2025 Last day Democratic or Republican Party candidates may file an application for a place on the primary ballot (6 p.m.). [Sec. 172.023(a)]';
const DECEMBER_8_INDEPENDENT =
  'Last day independent candidates may file a declaration of intent to run (6 p.m.). [Secs. 142.002, 172.023(a)]';
const INDEPENDENT = `${NOVEMBER_8} … ${DECEMBER_8_INDEPENDENT} … Wednesday, March 4, 2026 First day independent candidates for offices not involved in runoff primary election may collect signatures for petitions in connection with applications. [Sec. 142.009] … Thursday, June 25, 2026 Last day independent candidates may file applications and petitions (5 p.m.). [Sec. 142.006]`;

const OFFICES: readonly (readonly [string, FixtureOfficeRef, string])[] = [
  [
    'agriculture-commissioner',
    AGRICULTURE_COMMISSIONER,
    'Commissioner of Agriculture (statewide) 4 years',
  ],
  ['railroad-commissioner', RAILROAD_COMMISSIONER, 'Railroad Commissioner (statewide)'],
];

export const fixture: RulesFixture = {
  state: 'TX',
  source: {
    title: 'Candidate’s Guide to Nomination and General Election for 2026',
    url: 'https://www.sos.texas.gov/elections/candidates-guide-2026',
    retrievedOn: '2026-12-09',
    sha256: '2bfe83be5597a0534f563cf2ee608615c710af0825c21cab264134b0f7a6e3e6',
  },
  contests: OFFICES.map(([name, office, listed]) => ({
    id: `tx-statewide-2026-${name}-contests`,
    office,
    year: 2026,
    expect: CONTESTS,
    quote: `${listed} … ${ELECTION_DATES}`,
  })),
  cases: OFFICES.flatMap(([name, office]) => [
    {
      id: `tx-statewide-2026-${name}-party-primary`,
      office,
      contest: { date: '2026-03-03', kind: 'primary', party: 'democratic' } as const,
      expect: [
        {
          track: 'party_primary' as const,
          opensOn: '2025-11-08',
          closesOn: '2025-12-08',
          closesTime: '18:00',
        },
      ],
      quote: `${NOVEMBER_8} … ${DECEMBER_8}`,
    },
    {
      id: `tx-statewide-2026-${name}-independent`,
      office,
      contest: { date: '2026-11-03', kind: 'general', party: null } as const,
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
