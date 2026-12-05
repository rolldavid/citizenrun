import type { RulesFixture } from '../../../types.ts';
import {
  GOVERNOR,
  REPRESENTATIVE,
  SENATOR_EVEN,
  SENATOR_ODD,
  US_REPRESENTATIVE,
} from './offices.ts';

// The Division of Elections' key dates for 2022, as the Marion County Election Commission
// publishes them.
const AUGUST =
  'Thursday, August 4, 2022 State and Federal Primary and State and County General Election Primary elections will be held for Governor, U.S. House of Representatives, Tennessee Senate (odd-numbered districts), and Tennessee House of Representatives.';
const NOVEMBER =
  'Tuesday, November 8, 2022 State and Federal General Election All candidates (including independents) for Governor, U.S. House of Representatives, Tennessee Senate (odd-numbered districts), and Tennessee House of Representatives must follow the qualifying dates for the August election.';
const PAPERS =
  'First Day to Pick Up Petitions Monday, February 7, 2022* * May be delayed for some offices until redistricting is completed Qualifying Deadline Thursday, April 7, 2022, 12:00 Noon Withdrawal Deadline Thursday, April 14, 2022, 12:00 Noon';

const CONTESTS = [
  { date: '2022-08-04', kind: 'primary', party: 'democratic' },
  { date: '2022-08-04', kind: 'primary', party: 'republican' },
  { date: '2022-11-08', kind: 'general', party: null },
] as const;
const PAPER_DATES = {
  petitionOpens: '2022-02-07',
  closesOn: '2022-04-07',
  closesTime: '12:00',
  withdrawalDeadline: '2022-04-14',
} as const;

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title: 'Key Dates for the 2022 Election Cycle',
    url: 'https://marionvotes.com/wp-content/uploads/2022/01/Key-Dates-2022.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'ee2f91472b705ec8c494c7adb8ea034ec77701111a6e39351ffd652cad7aaabe',
  },
  contests: [
    {
      id: 'tn-2022-governor-contests',
      office: GOVERNOR,
      year: 2022,
      expect: CONTESTS,
      quote: AUGUST,
    },
    {
      id: 'tn-2022-house-contests',
      office: REPRESENTATIVE,
      year: 2022,
      expect: CONTESTS,
      quote: AUGUST,
    },
    {
      id: 'tn-2022-senate-odd-contests',
      office: SENATOR_ODD,
      year: 2022,
      expect: CONTESTS,
      quote: AUGUST,
    },
    {
      id: 'tn-2022-senate-even-contests',
      office: SENATOR_EVEN,
      year: 2022,
      expect: [],
      quote: AUGUST,
    },
    {
      id: 'tn-2022-us-house-contests',
      office: US_REPRESENTATIVE,
      year: 2022,
      expect: CONTESTS,
      quote: AUGUST,
    },
  ],
  cases: [
    {
      id: 'tn-2022-house-primary',
      office: REPRESENTATIVE,
      contest: CONTESTS[0],
      expect: [{ track: 'party_primary', ...PAPER_DATES }],
      quote: PAPERS,
    },
    {
      id: 'tn-2022-governor-primary',
      office: GOVERNOR,
      contest: CONTESTS[1],
      expect: [{ track: 'party_primary', ...PAPER_DATES }],
      quote: PAPERS,
    },
    {
      id: 'tn-2022-us-house-primary',
      office: US_REPRESENTATIVE,
      contest: CONTESTS[1],
      expect: [{ track: 'party_primary', ...PAPER_DATES }],
      quote: PAPERS,
    },
    {
      id: 'tn-2022-house-independent',
      office: REPRESENTATIVE,
      contest: CONTESTS[2],
      expect: [{ track: 'independent', ...PAPER_DATES }],
      quote: NOVEMBER,
    },
    {
      id: 'tn-2022-governor-independent',
      office: GOVERNOR,
      contest: CONTESTS[2],
      expect: [{ track: 'independent', ...PAPER_DATES }],
      quote: NOVEMBER,
    },
  ],
};
