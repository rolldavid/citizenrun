// The executive committees at the May 12, 2026 primary, from the Secretary of State's 2026
// Elections Calendar (revised July 27, 2026).
import type { RulesFixture } from '../../../types.ts';
import { KANAWHA_COUNTY_MEMBER, KANAWHA_STATE_MEMBER } from './offices.ts';

const ELECTED =
  '2026 Elections in West Virginia: PRIMARY ELECTION – May 12, 2026 … Races on the ballot in 2026: … - State Executive Committee … - County Executive Committee - District Executive Committee';
const DATES =
  'January 12 - January 31, 2026 Candidate Filing Period … Hours for in-person filing on the final day, January 31, 2026: • Secretary of State: 9:00 a.m. until 11:59 p.m. • County Clerk’s office: 9:00 a.m. until 12:00 p.m. … February 17, 2026 Last Day for Candidate to Withdraw from Primary Election';

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title: 'West Virginia Secretary of State, 2026 Elections Calendar, revised July 27, 2026',
    url: 'https://sos.wv.gov/media/467/download?inline=',
    retrievedOn: '2026-12-07',
    sha256: '7300cac51a622452919660a96e13abd37e6597b076894943e59d39b060cd5363',
  },
  contests: [
    {
      id: 'wv-2026-executive-committee-contests',
      office: KANAWHA_COUNTY_MEMBER,
      year: 2026,
      expect: [
        { date: '2026-05-12', kind: 'primary', party: 'democratic' },
        { date: '2026-05-12', kind: 'primary', party: 'republican' },
      ],
      quote: ELECTED,
    },
  ],
  cases: [
    {
      id: 'wv-2026-primary-state-committee-democratic',
      office: KANAWHA_STATE_MEMBER,
      contest: { date: '2026-05-12', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-01-12',
          closesOn: '2026-01-31',
          closesTime: '23:59',
          withdrawalDeadline: '2026-02-17',
        },
      ],
      quote: `${ELECTED} … ${DATES}`,
    },
    {
      id: 'wv-2026-primary-county-committee-republican',
      office: KANAWHA_COUNTY_MEMBER,
      contest: { date: '2026-05-12', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-01-12',
          closesOn: '2026-01-31',
          closesTime: '12:00',
          withdrawalDeadline: '2026-02-17',
        },
      ],
      quote: `${ELECTED} … ${DATES}`,
    },
  ],
};
