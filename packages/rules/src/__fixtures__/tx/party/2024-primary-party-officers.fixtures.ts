// County and precinct chairs at the March 5, 2024 general primary and its May 28 runoff, from the
// Secretary of State's 2024 calendar (an archived copy, D-955).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, COUNTY_CHAIR, PRECINCT_CHAIR, PRIMARY_PARTIES } from './offices.ts';

const ELECTED =
  'March 5, 2024 Primary election day. TEC § 41.007(a). … May 28, 2024 Runoff primary election day. TEC § 41.007(b).';
const PRECINCT_CHAIR_OPENS =
  'September 12, 2023 First day the county chairs may accept applications for a place on the ballot, for the office of precinct chair . TEC § 172.023(b).';
const COUNTY_CHAIR_OPENS =
  'November 11, 2023 First day the Republican or Democratic Party candidate may file an application for a place on the primary ballot. TEC § 172.023(b). First day the county chairs may accept applications for a place on the primary ballot for the office of county chair . TEC § 172.023(b).';
const CLOSES =
  'December 11, 2023 Last day Democratic or Republican Party candidates may file an application for a place on the primary ballot (6 p.m.). TEC § 172.023(a). … Last day the county chairs may accept applications for the office of county or precinct chair (6 p.m.). TEC § 172.023(a).';

const CONTESTS = [
  ...PRIMARY_PARTIES.map((party) => ({ date: '2024-03-05', kind: 'primary', party }) as const),
  ...PRIMARY_PARTIES.map(
    (party) => ({ date: '2024-05-28', kind: 'primary_runoff', party }) as const,
  ),
];

export const fixture: RulesFixture = {
  state: 'TX',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'tx-2024-precinct-chair-contests',
      office: PRECINCT_CHAIR,
      year: 2024,
      expect: CONTESTS,
      quote: ELECTED,
    },
    {
      id: 'tx-2024-county-chair-contests',
      office: COUNTY_CHAIR,
      year: 2024,
      expect: CONTESTS,
      quote: ELECTED,
    },
  ],
  cases: PRIMARY_PARTIES.flatMap((party) => [
    {
      id: `tx-2024-${party}-precinct-chair`,
      office: PRECINCT_CHAIR,
      contest: { date: '2024-03-05', kind: 'primary', party },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2023-09-12',
          closesOn: '2023-12-11',
          closesTime: '18:00',
        },
      ],
      quote: `${PRECINCT_CHAIR_OPENS} … ${CLOSES}`,
    },
    {
      id: `tx-2024-${party}-county-chair`,
      office: COUNTY_CHAIR,
      contest: { date: '2024-03-05', kind: 'primary', party },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2023-11-11',
          closesOn: '2023-12-11',
          closesTime: '18:00',
        },
      ],
      quote: `${COUNTY_CHAIR_OPENS} … ${CLOSES}`,
    },
  ]),
};
