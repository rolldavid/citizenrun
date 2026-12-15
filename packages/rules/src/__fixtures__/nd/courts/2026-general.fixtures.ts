// The judicial offices' 2026 elections, as the Secretary of State's 2026 calendar publishes the
// primary and general election days and the judicial offices on that year's ballot, and the
// general election's write-in certificate deadline (PIPE-rules-fixtures). A judgeship the
// calendar does not list has no contest that year. No-party offices have no independent
// nomination (16.1-12-02).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, electedYear } from './calendars.ts';
import { EAST_CENTRAL_10, SOUTH_CENTRAL_1, SOUTH_CENTRAL_6, SUPREME } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'nd-2026-supreme-court-justice-contests',
      office: SUPREME,
      year: 2026,
      expect: electedYear('2026-06-09', '2026-11-03'),
      quote: "Primary Election Tuesday, June 9, 2026 … General Election Tuesday, November 3, 2026 … Statewide Non-Partisan Offices Term … Justice of the Supreme Court … 10-Year Term",
    },
    {
      id: 'nd-2026-district-judge-east-central-10-contests',
      office: EAST_CENTRAL_10,
      year: 2026,
      expect: electedYear('2026-06-09', '2026-11-03'),
      quote: "Primary Election Tuesday, June 9, 2026 … General Election Tuesday, November 3, 2026 … Judicial District Judgeship Number 6 Year Term Unless Otherwise Noted … East Central 1, 5, 6, 7, 9, 10, 11 Unexpired 4-Year Term on Numbers 10 and 11",
    },
    {
      id: 'nd-2026-district-judge-south-central-6-contests',
      office: SOUTH_CENTRAL_6,
      year: 2026,
      expect: electedYear('2026-06-09', '2026-11-03'),
      quote: "Primary Election Tuesday, June 9, 2026 … General Election Tuesday, November 3, 2026 … Judicial District Judgeship Number 6 Year Term Unless Otherwise Noted … South Central 2, 6, 7, 8, 10 Unexpired 4-Year Term on Number 2",
    },
    {
      id: 'nd-2026-district-judge-south-central-1-contests',
      office: SOUTH_CENTRAL_1,
      year: 2026,
      expect: [],
      quote: "Primary Election Tuesday, June 9, 2026 … General Election Tuesday, November 3, 2026 … Judicial District Judgeship Number 6 Year Term Unless Otherwise Noted … South Central 2, 6, 7, 8, 10 Unexpired 4-Year Term on Number 2",
    },
  ],
  cases: [
    {
      id: 'nd-2026-general-supreme-court-justice',
      office: SUPREME,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2026-10-13', closesTime: '16:00' }],
      quote: "Last Day to File for Write-In Candidacy 4 p.m., Tuesday, October 13, 2026",
    },
    {
      id: 'nd-2026-general-district-judge-east-central-10',
      office: EAST_CENTRAL_10,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2026-10-13', closesTime: '16:00' }],
      quote: "Last Day to File for Write-In Candidacy 4 p.m., Tuesday, October 13, 2026",
    },
  ],
};
