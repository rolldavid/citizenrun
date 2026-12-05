import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, REPRESENTATIVE, SENATOR_EVEN, SENATOR_ODD, US_SENATOR } from './offices.ts';

// The Division of Elections' key dates for 2026, as Greene County publishes them.
const AUGUST =
  'Thursday, August 6, 2026 - Primary and General Election Primary elections will be held for Governor, U.S. Senate, U.S. House, Tennessee Senate (odd- numbered districts), Tennessee House, and Republican and Democratic State Executive Committees.';
const NOVEMBER =
  'Tuesday, November 3, 2026 - State and Federal General Election All candidates (including independents) for Governor, U.S. Senate, U.S. House, Tennessee Senate (odd-numbered districts), and Tennessee House must follow the qualifying dates for the August election.';
const PAPERS =
  'First Day to Pick Up Petitions Friday, January 9, 2026 Qualifying Deadline* Tuesday, March 10, 2026,12:00 Noon * This qualifying deadline applies to primary and independent candidates for the offices on the August primary ballot. Withdrawal Deadline Tuesday, March 17, 2026, 12:00 Noon';

const CONTESTS = [
  { date: '2026-08-06', kind: 'primary', party: 'democratic' },
  { date: '2026-08-06', kind: 'primary', party: 'republican' },
  { date: '2026-11-03', kind: 'general', party: null },
] as const;
const PAPER_DATES = {
  petitionOpens: '2026-01-09',
  closesOn: '2026-03-10',
  closesTime: '12:00',
  withdrawalDeadline: '2026-03-17',
} as const;

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title: 'Key Dates for the 2026 Election Cycle',
    url: 'https://www.greenecountytngov.com/wp-content/uploads/2025/07/Key-Dates-2026_0.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'da71bab1f2fa547025aa7f9adb6160a4637c140b1061652043762f35080bd97c',
  },
  contests: [
    {
      id: 'tn-2026-governor-contests',
      office: GOVERNOR,
      year: 2026,
      expect: CONTESTS,
      quote: AUGUST,
    },
    {
      id: 'tn-2026-house-contests',
      office: REPRESENTATIVE,
      year: 2026,
      expect: CONTESTS,
      quote: AUGUST,
    },
    {
      id: 'tn-2026-senate-odd-contests',
      office: SENATOR_ODD,
      year: 2026,
      expect: CONTESTS,
      quote: AUGUST,
    },
    {
      id: 'tn-2026-senate-even-contests',
      office: SENATOR_EVEN,
      year: 2026,
      expect: [],
      quote: AUGUST,
    },
    {
      id: 'tn-2026-us-senate-contests',
      office: US_SENATOR,
      year: 2026,
      expect: CONTESTS,
      quote: AUGUST,
    },
  ],
  cases: [
    {
      id: 'tn-2026-house-primary',
      office: REPRESENTATIVE,
      contest: CONTESTS[0],
      expect: [{ track: 'party_primary', ...PAPER_DATES }],
      quote: PAPERS,
    },
    {
      id: 'tn-2026-governor-primary',
      office: GOVERNOR,
      contest: CONTESTS[1],
      expect: [{ track: 'party_primary', ...PAPER_DATES }],
      quote: PAPERS,
    },
    {
      id: 'tn-2026-senate-primary',
      office: SENATOR_ODD,
      contest: CONTESTS[1],
      expect: [{ track: 'party_primary', ...PAPER_DATES }],
      quote: PAPERS,
    },
    {
      id: 'tn-2026-us-senate-primary',
      office: US_SENATOR,
      contest: CONTESTS[0],
      expect: [{ track: 'party_primary', ...PAPER_DATES }],
      quote: PAPERS,
    },
    {
      id: 'tn-2026-house-independent',
      office: REPRESENTATIVE,
      contest: CONTESTS[2],
      expect: [{ track: 'independent', ...PAPER_DATES }],
      quote: NOVEMBER,
    },
    {
      id: 'tn-2026-governor-independent',
      office: GOVERNOR,
      contest: CONTESTS[2],
      expect: [{ track: 'independent', ...PAPER_DATES }],
      quote: NOVEMBER,
    },
    {
      id: 'tn-2026-senate-independent',
      office: SENATOR_ODD,
      contest: CONTESTS[2],
      expect: [{ track: 'independent', ...PAPER_DATES }],
      quote: NOVEMBER,
    },
    {
      id: 'tn-2026-us-senate-independent',
      office: US_SENATOR,
      contest: CONTESTS[2],
      expect: [{ track: 'independent', ...PAPER_DATES }],
      quote: NOVEMBER,
    },
  ],
};
