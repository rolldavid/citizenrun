// The 2024 elections of Supreme Court Seat C and the judicial filing period, as the Reno City
// Clerk's 2024 election page publishes them. The period opens on the first Monday in January,
// New Year's Day in 2024, which the page shows on the next business day.
import type { RulesFixture } from '../../../types.ts';
import { SUPREME_SEAT_C } from './offices.ts';

const ELECTIONS =
  'Primary Election: Tuesday, June 11, 2024. … General Election: Tuesday, November 5, 2024.';
const FILING = 'Judicial Candidate Filing: January 2 - January 12, 2024';

export const fixture: RulesFixture = {
  state: 'NV',
  source: {
    title: 'City of Reno, City Clerk, 2024 Election',
    url: 'https://www.reno.gov/government/departments/city-clerk/elections/2024-election.php',
    retrievedOn: '2026-12-08',
    sha256: '4c55ea853ba6202d160fb60a77a14864f95133a204ce96d430af792cc036678d',
  },
  contests: [
    {
      id: 'nv-2024-supreme-court-seat-c',
      office: SUPREME_SEAT_C,
      year: 2024,
      expect: [
        { date: '2024-06-11', kind: 'primary', party: null },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'nv-2024-supreme-court-seat-c-filing',
      office: SUPREME_SEAT_C,
      contest: { date: '2024-06-11', kind: 'primary', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2024-01-02', closesOn: '2024-01-12' }],
      quote: FILING,
    },
  ],
};
