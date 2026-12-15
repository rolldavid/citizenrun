// The 2026 elections of the county offices, as the Secretary of State's 2026 calendar publishes
// the primary and general election days (PIPE-rules-fixtures). A no-party county office files
// nothing for the general election (16.1-12-02, 16.1-12-02.2), so the year has no general case.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, electedYear } from './calendars.ts';
import { AUDITOR, COMMISSION, SHERIFF } from './offices.ts';

const CONTEST_QUOTE =
  "Primary Election Tuesday, June 9, 2026 Federal, Statewide, District, and County Office Primary … General Election Tuesday, November 3, 2026 Federal, Statewide, District, and County Office General";

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'nd-2026-county-commission-contests',
      office: COMMISSION,
      year: 2026,
      expect: electedYear('2026-06-09', '2026-11-03'),
      quote: CONTEST_QUOTE,
    },
    {
      id: 'nd-2026-county-auditor-contests',
      office: AUDITOR,
      year: 2026,
      expect: electedYear('2026-06-09', '2026-11-03'),
      quote: CONTEST_QUOTE,
    },
    {
      id: 'nd-2026-sheriff-contests',
      office: SHERIFF,
      year: 2026,
      expect: electedYear('2026-06-09', '2026-11-03'),
      quote: CONTEST_QUOTE,
    },
  ],
  cases: [],
};
