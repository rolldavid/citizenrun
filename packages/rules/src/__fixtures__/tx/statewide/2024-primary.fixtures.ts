// The 2024 primary and general election calendar, for the Railroad Commissioner elected that year.
// The Secretary of State's own page has been taken down; this is a Wayback Machine copy of it
// (capture 20240515194301, D-955).
import type { RulesFixture } from '../../../types.ts';
import { RAILROAD_COMMISSIONER } from './offices.ts';

/** Each party's primary, each party's runoff primary and the general, as the calendar dates them. */
const CONTESTS = [
  { date: '2024-03-05', kind: 'primary', party: 'democratic' },
  { date: '2024-03-05', kind: 'primary', party: 'republican' },
  { date: '2024-05-28', kind: 'primary_runoff', party: 'democratic' },
  { date: '2024-05-28', kind: 'primary_runoff', party: 'republican' },
  { date: '2024-11-05', kind: 'general', party: null },
] as const;

const ELECTION_DATES =
  'March 5, 2024 | Primary election day. TEC § 41.007(a). … May 28, 2024 | Runoff primary election day. TEC § 41.007(b). … November 5, 2024 | General election day. TEC § 41.002.';
const NOVEMBER_11 =
  'November 11, 2023 | First day the Republican or Democratic Party candidate may file an application for a place on the primary ballot. TEC § 172.023(b). … First day independent candidates may file a declaration of intent to run. TEC §§ 142.002(b), 172.023.';
const DECEMBER_11 =
  'December 11, 2023 | Last day Democratic or Republican Party candidates may file an application for a place on the primary ballot (6 p.m.). TEC § 172.023(a).';
const DECEMBER_11_INDEPENDENT =
  'Last day independent candidates may file a declaration of intent to run (6 p.m.). TEC §§ 142.002, 172.023(a).';
const INDEPENDENT = `${NOVEMBER_11} … ${DECEMBER_11_INDEPENDENT} … March 6, 2024 | First day independent candidates for offices not involved in runoff primary election may collect signatures for petitions in connection with applications. TEC § 142.009. … June 27, 2024 | Last day independent candidates may file applications and petitions (5 p.m.). TEC § 142.006.`;

export const fixture: RulesFixture = {
  state: 'TX',
  source: {
    title:
      'Important Dates for the Party Conventions, Primary Elections and General Election, 2024 (web.archive.org capture 20240515194301)',
    url: 'https://www.sos.texas.gov/elections/candidates/guide/2024/dates2024.shtml',
    retrievedOn: '2026-12-09',
    sha256: 'b99f274778d4e465e1f16eda6298174057d0396eaa451d937773c973b2212043',
  },
  contests: [
    {
      id: 'tx-statewide-2024-railroad-commissioner-contests',
      office: RAILROAD_COMMISSIONER,
      year: 2024,
      expect: CONTESTS,
      quote: ELECTION_DATES,
    },
  ],
  cases: [
    {
      id: 'tx-statewide-2024-railroad-commissioner-party-primary',
      office: RAILROAD_COMMISSIONER,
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
      id: 'tx-statewide-2024-railroad-commissioner-independent',
      office: RAILROAD_COMMISSIONER,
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
      quote: INDEPENDENT,
    },
  ],
};
