// The May 6, 2023 election of the odd-year drainage districts and the May 4, 2024 uniform election
// of the water district boards, from the Secretary of State's Important Election Dates page as it
// stood in February 2024 (a Wayback Machine copy of its own page, capture 20240203163620, D-955:
// the page now carries the 2026 to 2028 dates).
import type { RulesFixture } from '../../../types.ts';
import { MUD_DIRECTORS, ODD_YEAR_DRAINAGE_DIRECTORS } from './offices.ts';

const MAY_2023 =
  'May 6, 2023 - Uniform Election Date … First Day to File for Place on General Election Ballot (for local political subdivisions ONLY)1 | Wednesday, January 18, 2023 … Last Day to File for Place on General Election Ballot (for local political subdivisions ONLY)2 | Friday, February 17, 2023 at 5:00 p.m.';
const MAY_2024 =
  'Saturday, May 4, 2024 – Uniform Election Date (Limited) … First Day to File for a Place on the General Election Ballot (Local Non-County Political Subdivisions Only)1 | Wednesday, January 17, 2024 … Last Day to File for a Place on the General Election Ballot (Local Non-County Political Subdivisions Only)2 | Friday, February 16, 2024 at 5:00 p.m.';

export const fixture: RulesFixture = {
  state: 'TX',
  source: {
    title:
      'Texas Secretary of State: Important Election Dates (web.archive.org capture 20240203163620)',
    url: 'https://www.sos.texas.gov/elections/voter/important-election-dates.shtml',
    retrievedOn: '2026-12-09',
    sha256: '61b0a3237adbf7ca1b6710d984ab3c188f1d0921a22970cb5d0b0323248b2c4d',
  },
  contests: [
    {
      id: 'tx-2023-may-odd-drainage-contests',
      office: ODD_YEAR_DRAINAGE_DIRECTORS,
      year: 2023,
      expect: [{ date: '2023-05-06', kind: 'general', party: null }],
      quote: 'May 6, 2023 - Uniform Election Date',
    },
    {
      id: 'tx-2024-may-water-district-contests',
      office: MUD_DIRECTORS,
      year: 2024,
      expect: [{ date: '2024-05-04', kind: 'general', party: null }],
      quote: 'Saturday, May 4, 2024 – Uniform Election Date (Limited)',
    },
  ],
  cases: [
    {
      id: 'tx-2023-may-odd-drainage',
      office: ODD_YEAR_DRAINAGE_DIRECTORS,
      contest: { date: '2023-05-06', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2023-01-18',
          closesOn: '2023-02-17',
          closesTime: '17:00',
        },
      ],
      quote: MAY_2023,
    },
    {
      id: 'tx-2024-may-water-district',
      office: MUD_DIRECTORS,
      contest: { date: '2024-05-04', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2024-01-17',
          closesOn: '2024-02-16',
          closesTime: '17:00',
        },
      ],
      quote: MAY_2024,
    },
  ],
};
