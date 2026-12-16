// The State Superintendent of Public Instruction's 2026 elections, from the State Election Board's
// 2026 statutory election dates and deadlines: the June 16 primary, the August 25 runoff primary,
// the November 3 general election and the April 1 to 3 filing period. The parties are the three
// the Board names as recognized for 2026 and 2027.
import type { RulesFixture } from '../../../types.ts';
import { SUPERINTENDENT } from './offices.ts';

const ELECTIONS =
  'June 16 (3rd Tuesday) Primary Election and Special Elections … August 25 (4th Tuesday) Runoff Primary Election and Special Elections … November 3 (1st Tuesday after 1st Monday) General Election and Special Elections';
const FILING = 'June 16 (3rd Tuesday) Primary Election and Special Elections … Primary Election - April 1 - 3';

export const fixture: RulesFixture = {
  state: 'OK',
  source: {
    title: '2026 Statutory Election Dates and Deadlines (Oklahoma State Election Board)',
    url: 'https://oklahoma.gov/elections/elections-results/next-election/2026-statutory-election-dates-and-deadlines.html',
    retrievedOn: '2026-12-14',
    sha256: '5a29f387edf79da1f6ae1f7b02f5e4146b7757022b68d77fbcc435770920c2ce',
  },
  contests: [
    {
      id: 'ok-2026-superintendent-contests',
      office: SUPERINTENDENT,
      year: 2026,
      expect: [
        { date: '2026-06-16', kind: 'primary', party: 'democratic' },
        { date: '2026-06-16', kind: 'primary', party: 'libertarian' },
        { date: '2026-06-16', kind: 'primary', party: 'republican' },
        { date: '2026-08-25', kind: 'primary_runoff', party: 'democratic' },
        { date: '2026-08-25', kind: 'primary_runoff', party: 'libertarian' },
        { date: '2026-08-25', kind: 'primary_runoff', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'ok-2026-superintendent-primary',
      office: SUPERINTENDENT,
      contest: { date: '2026-06-16', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', opensOn: '2026-04-01', closesOn: '2026-04-03' }],
      quote: FILING,
    },
    {
      id: 'ok-2026-superintendent-independent',
      office: SUPERINTENDENT,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'independent', opensOn: '2026-04-01', closesOn: '2026-04-03' }],
      quote: `${FILING} … November 3 (1st Tuesday after 1st Monday) General Election and Special Elections`,
    },
  ],
};
