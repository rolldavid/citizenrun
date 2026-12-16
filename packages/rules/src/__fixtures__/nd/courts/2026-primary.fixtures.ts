// The judicial offices' no-party primary of 2026-06-09, as the Secretary of State's 2026 calendar
// publishes the state candidates' petition window, withdrawal deadline and write-in certificate
// deadline (PIPE-rules-fixtures).
// January 1 was New Year's Day, so filing opened on Friday, January 2 (1-03-05).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { EAST_CENTRAL_1, SUPREME } from './offices.ts';

const TRACK_QUOTE =
  "Earliest Day to Begin Circulating Petitions Thursday, January 1, 2026 … Earliest Day to File Petitions Friday, January 2, 2026 … Last Day to File Petitions 4 p.m., Monday, April 6, 2026 … Last Day a Candidate May Withdraw 4 p.m., Wednesday, April 8, 2026 … Last Day to File for Write-In Candidacy 4 p.m., Tuesday, May 19, 2026";

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2026,
  contests: [],
  cases: [
    {
      id: 'nd-2026-primary-supreme-court-justice',
      office: SUPREME,
      contest: { date: '2026-06-09', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-01-02',
          closesOn: '2026-04-06',
          closesTime: '16:00',
          petitionOpens: '2026-01-01',
          petitionDue: '2026-04-06',
          withdrawalDeadline: '2026-04-08',
        },
        { track: 'write_in', closesOn: '2026-05-19', closesTime: '16:00' },
      ],
      quote: TRACK_QUOTE,
    },
    {
      id: 'nd-2026-primary-district-judge-east-central-1',
      office: EAST_CENTRAL_1,
      contest: { date: '2026-06-09', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-01-02',
          closesOn: '2026-04-06',
          closesTime: '16:00',
          petitionOpens: '2026-01-01',
          petitionDue: '2026-04-06',
          withdrawalDeadline: '2026-04-08',
        },
        { track: 'write_in', closesOn: '2026-05-19', closesTime: '16:00' },
      ],
      quote: TRACK_QUOTE,
    },
  ],
};
