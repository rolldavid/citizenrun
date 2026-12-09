// The 2022 elections of Supreme Court Seat A and Court of Appeals Department 1, and the judicial
// filing period the 2021 special session moved to March for 2022 only, as the Reno City Clerk's
// 2022 election page published them (a Wayback Machine copy of the removed page, D-955).
import type { RulesFixture } from '../../../types.ts';
import { APPEALS_DEPARTMENT_1, SUPREME_SEAT_A } from './offices.ts';

const ELECTIONS =
  'Primary Election: Tuesday, June 14, 2022 General Election: Tuesday, November 8, 2022';
const FILING =
  'Judicial & Non-Judicial Candidate Filing: March 7 - March 18, 2022 In a special Legislative session held on November 2021, both houses of the Legislature unanimously voted on AB1 which temporarily revised the deadline for candidacy filings for judicial offices.';

export const fixture: RulesFixture = {
  state: 'NV',
  source: {
    title: 'City of Reno, City Clerk, 2022 Election (web.archive.org capture 20250315231607)',
    url: 'https://www.reno.gov/government/departments/city-clerk/elections/2022-election',
    retrievedOn: '2026-12-08',
    sha256: '4953a9ca0299b16b2fb49d62ceabd80a042ce26f0f1c117b3d488db078990551',
  },
  contests: [
    {
      id: 'nv-2022-supreme-court-seat-a',
      office: SUPREME_SEAT_A,
      year: 2022,
      expect: [
        { date: '2022-06-14', kind: 'primary', party: null },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
    {
      id: 'nv-2022-court-of-appeals-department-1',
      office: APPEALS_DEPARTMENT_1,
      year: 2022,
      expect: [
        { date: '2022-06-14', kind: 'primary', party: null },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'nv-2022-court-of-appeals-department-1-filing',
      office: APPEALS_DEPARTMENT_1,
      contest: { date: '2022-06-14', kind: 'primary', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2022-03-07', closesOn: '2022-03-18' }],
      quote: FILING,
    },
  ],
};
