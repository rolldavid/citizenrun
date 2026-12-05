import type { RulesFixture } from '../../../types.ts';
import {
  REPRESENTATIVE,
  SENATOR_EVEN,
  SENATOR_ODD,
  US_REPRESENTATIVE,
  US_SENATOR,
} from './offices.ts';

// The Division of Elections' key dates for 2024, as Greene County publishes them.
const AUGUST =
  'Thursday, August 1, 2024 State and Federal Primary and State and County General Election Primary elections will be held for U.S. Senate, U.S. House of Representatives, Tennessee Senate (even-numbered districts), and Tennessee House of Representatives.';
const NOVEMBER =
  'Tuesday, November 5, 2024 State and Federal General Election All candidates (including independents) for U.S. Senate, U.S. House of Representatives, Tennessee Senate (even-numbered districts), and Tennessee House of Representatives must follow the qualifying dates for the August election.';
const PAPERS =
  'First Day to Pick Up Petitions Monday, February 5, 2024 Qualifying Deadline Thursday, April 4, 2024, 12:00 Noon Withdrawal Deadline Thursday, April 11, 2024, 12:00 Noon';

const CONTESTS = [
  { date: '2024-08-01', kind: 'primary', party: 'democratic' },
  { date: '2024-08-01', kind: 'primary', party: 'republican' },
  { date: '2024-11-05', kind: 'general', party: null },
] as const;
const PAPER_DATES = {
  petitionOpens: '2024-02-05',
  closesOn: '2024-04-04',
  closesTime: '12:00',
  withdrawalDeadline: '2024-04-11',
} as const;

export const fixture: RulesFixture = {
  state: 'TN',
  source: {
    title: 'Key Dates for the 2024 Election Cycle',
    url: 'https://www.greenecountytngov.com/wp-content/uploads/2023/08/2024-Key-Dates.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'ca6227a2c4d997a67a852d33c1e38835b99d99036abe99b97d97517904cb1e37',
  },
  contests: [
    {
      id: 'tn-2024-house-contests',
      office: REPRESENTATIVE,
      year: 2024,
      expect: CONTESTS,
      quote: AUGUST,
    },
    {
      id: 'tn-2024-senate-even-contests',
      office: SENATOR_EVEN,
      year: 2024,
      expect: CONTESTS,
      quote: AUGUST,
    },
    {
      id: 'tn-2024-senate-odd-contests',
      office: SENATOR_ODD,
      year: 2024,
      expect: [],
      quote: AUGUST,
    },
    {
      id: 'tn-2024-us-senate-contests',
      office: US_SENATOR,
      year: 2024,
      expect: CONTESTS,
      quote: AUGUST,
    },
  ],
  cases: [
    {
      id: 'tn-2024-house-primary',
      office: REPRESENTATIVE,
      contest: CONTESTS[1],
      expect: [{ track: 'party_primary', ...PAPER_DATES }],
      quote: PAPERS,
    },
    {
      id: 'tn-2024-senate-primary',
      office: SENATOR_EVEN,
      contest: CONTESTS[0],
      expect: [{ track: 'party_primary', ...PAPER_DATES }],
      quote: PAPERS,
    },
    {
      id: 'tn-2024-us-senate-primary',
      office: US_SENATOR,
      contest: CONTESTS[1],
      expect: [{ track: 'party_primary', ...PAPER_DATES }],
      quote: PAPERS,
    },
    {
      id: 'tn-2024-us-house-primary',
      office: US_REPRESENTATIVE,
      contest: CONTESTS[0],
      expect: [{ track: 'party_primary', ...PAPER_DATES }],
      quote: PAPERS,
    },
    {
      id: 'tn-2024-house-independent',
      office: REPRESENTATIVE,
      contest: CONTESTS[2],
      expect: [{ track: 'independent', ...PAPER_DATES }],
      quote: NOVEMBER,
    },
    {
      id: 'tn-2024-senate-independent',
      office: SENATOR_EVEN,
      contest: CONTESTS[2],
      expect: [{ track: 'independent', ...PAPER_DATES }],
      quote: NOVEMBER,
    },
    {
      id: 'tn-2024-us-senate-independent',
      office: US_SENATOR,
      contest: CONTESTS[2],
      expect: [{ track: 'independent', ...PAPER_DATES }],
      quote: NOVEMBER,
    },
    {
      id: 'tn-2024-us-house-independent',
      office: US_REPRESENTATIVE,
      contest: CONTESTS[2],
      expect: [{ track: 'independent', ...PAPER_DATES }],
      quote: NOVEMBER,
    },
  ],
};
