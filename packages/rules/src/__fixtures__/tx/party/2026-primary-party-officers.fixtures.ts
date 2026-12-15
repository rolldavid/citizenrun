// County and precinct chairs at the March 3, 2026 general primary and its May 26 runoff, from the
// Secretary of State's candidate's guide for 2026.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, COUNTY_CHAIR, PRECINCT_CHAIR, PRIMARY_PARTIES } from './offices.ts';

const ELECTED =
  'Tuesday, March 3, 2026 Primary election day. [Sec. 41.007(a)] … Tuesday, May 26, 2026 Runoff primary election day. [Sec. 41.007(b)]';
const PRECINCT_CHAIR_FILING =
  'Precinct Chair The application (PDF) (PDF, opens in a new tab) must be filed between September 9, 2025 and 6:00 p.m. on Monday, December 8, 2025 .[Sec. 172.023]';
const COUNTY_CHAIR_FILING =
  'County Chair The application (PDF) (PDF, opens in a new tab) must be filed between November 8, 2025 and 6:00 p.m. on Monday, December 8, 2025 . [Sec. 172.023]';
const CLOSES =
  'Monday, December 8, 2025 Last day the county chairs may accept applications for the office of county or precinct chair (6 p.m.). [Sec. 172.023(a)]';

const CONTESTS = [
  ...PRIMARY_PARTIES.map((party) => ({ date: '2026-03-03', kind: 'primary', party }) as const),
  ...PRIMARY_PARTIES.map(
    (party) => ({ date: '2026-05-26', kind: 'primary_runoff', party }) as const,
  ),
];

export const fixture: RulesFixture = {
  state: 'TX',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'tx-2026-precinct-chair-contests',
      office: PRECINCT_CHAIR,
      year: 2026,
      expect: CONTESTS,
      quote: ELECTED,
    },
    {
      id: 'tx-2026-county-chair-contests',
      office: COUNTY_CHAIR,
      year: 2026,
      expect: CONTESTS,
      quote: ELECTED,
    },
  ],
  cases: PRIMARY_PARTIES.flatMap((party) => [
    {
      id: `tx-2026-${party}-precinct-chair`,
      office: PRECINCT_CHAIR,
      contest: { date: '2026-03-03', kind: 'primary', party },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2025-09-09',
          closesOn: '2025-12-08',
          closesTime: '18:00',
        },
      ],
      quote: `${PRECINCT_CHAIR_FILING} … ${CLOSES}`,
    },
    {
      id: `tx-2026-${party}-county-chair`,
      office: COUNTY_CHAIR,
      contest: { date: '2026-03-03', kind: 'primary', party },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2025-11-08',
          closesOn: '2025-12-08',
          closesTime: '18:00',
        },
      ],
      quote: `${COUNTY_CHAIR_FILING} … ${CLOSES}`,
    },
  ]),
};
