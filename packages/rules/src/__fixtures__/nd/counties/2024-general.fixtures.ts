// The 2024 elections of the county offices, as the Secretary of State's 2024 calendar publishes
// the primary and general election days (PIPE-rules-fixtures). A no-party county office files
// nothing for the general election (16.1-12-02, 16.1-12-02.2), so the year has no general case.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, electedYear } from './calendars.ts';
import { COMMISSION } from './offices.ts';

const CONTEST_QUOTE =
  "June Election .......................................................................................... Tuesday, June 11, 2024 Federal, Statewide, District, and County Office Primary … General Election .............................................................................. Tuesday, November 5, 2024";

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'nd-2024-county-commission-contests',
      office: COMMISSION,
      year: 2024,
      expect: electedYear('2024-06-11', '2024-11-05'),
      quote: CONTEST_QUOTE,
    },
  ],
  cases: [],
};
