// The May 2, 2026 uniform election of the water district boards and the May 1, 2027 election of
// the odd-year drainage districts, from the Secretary of State's Important Election Dates page.
import type { RulesFixture } from '../../../types.ts';
import { MUD_DIRECTORS, ODD_YEAR_DRAINAGE_DIRECTORS } from './offices.ts';

const MAY_2026 =
  'Saturday, May 2, 2026 – Uniform Election Date (Limited) … First Day to File for a Place on the General Election Ballot (Local Non-County Political Subdivisions Only)1 | Wednesday, January 14, 2026 … Last Day to File for a Place on the General Election Ballot (Local Non-County Political Subdivisions Only)2 | Friday, February 13, 2026 at 5:00 p.m.';
const MAY_2027 =
  'May 1, 2027 - Uniform Election Date … First Day to File for Place on General Election Ballot (for local political subdivisions ONLY)1 | Wednesday, January 13, 2027 … Last Day to File for Place on General Election Ballot (for local political subdivisions ONLY)2 | Friday, February 12, 2027 at 5:00 p.m.';

export const fixture: RulesFixture = {
  state: 'TX',
  source: {
    title: 'Texas Secretary of State: Important Election Dates',
    url: 'https://www.sos.texas.gov/elections/voter/important-election-dates.shtml',
    retrievedOn: '2026-12-09',
    sha256: 'cb4d22e63871ab35761e4f73958d8cd4398ab664578fbb1a3dd2c16ba7dcffd0',
  },
  contests: [
    {
      id: 'tx-2026-may-water-district-contests',
      office: MUD_DIRECTORS,
      year: 2026,
      expect: [{ date: '2026-05-02', kind: 'general', party: null }],
      quote: 'Saturday, May 2, 2026 – Uniform Election Date (Limited)',
    },
    {
      id: 'tx-2027-may-odd-drainage-contests',
      office: ODD_YEAR_DRAINAGE_DIRECTORS,
      year: 2027,
      expect: [{ date: '2027-05-01', kind: 'general', party: null }],
      quote: 'May 1, 2027 - Uniform Election Date',
    },
  ],
  cases: [
    {
      id: 'tx-2026-may-water-district',
      office: MUD_DIRECTORS,
      contest: { date: '2026-05-02', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-01-14',
          closesOn: '2026-02-13',
          closesTime: '17:00',
        },
      ],
      quote: MAY_2026,
    },
    {
      id: 'tx-2027-may-odd-drainage',
      office: ODD_YEAR_DRAINAGE_DIRECTORS,
      contest: { date: '2027-05-01', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2027-01-13',
          closesOn: '2027-02-12',
          closesTime: '17:00',
        },
      ],
      quote: MAY_2027,
    },
  ],
};
