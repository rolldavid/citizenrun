// The May 6, 2028 uniform election of the water district boards, from the Secretary of State's
// Important Election Dates page, which publishes it subject to the 2027 legislative session (D-380).
import type { RulesFixture } from '../../../types.ts';
import { MUD_DIRECTORS } from './offices.ts';

const MAY_2028 =
  'Saturday, May 6, 2028 – Uniform Election Date (Limited) These dates are subject to changes from the 2027 legislative session. … First Day to File for a Place on the General Election Ballot (Local Non-County Political Subdivisions Only)1 | Wednesday, January 19, 2028 … Last Day to File for a Place on the General Election Ballot (Local Non-County Political Subdivisions Only)2 | Friday, February 18, 2028 at 5:00 p.m.';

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
      id: 'tx-2028-may-water-district-contests',
      office: MUD_DIRECTORS,
      year: 2028,
      expect: [{ date: '2028-05-06', kind: 'general', party: null }],
      quote: 'Saturday, May 6, 2028 – Uniform Election Date (Limited)',
    },
  ],
  cases: [
    {
      id: 'tx-2028-may-water-district',
      office: MUD_DIRECTORS,
      contest: { date: '2028-05-06', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2028-01-19',
          closesOn: '2028-02-18',
          closesTime: '17:00',
        },
      ],
      quote: MAY_2028,
    },
  ],
};
