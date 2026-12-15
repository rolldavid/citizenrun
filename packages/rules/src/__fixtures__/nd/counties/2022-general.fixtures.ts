// The 2022 elections of the county offices, as the Secretary of State's 2022 calendar publishes
// the primary and general election days (PIPE-rules-fixtures). A no-party county office files
// nothing for the general election (16.1-12-02, 16.1-12-02.2), so the year has no general case.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, electedYear } from './calendars.ts';
import { AUDITOR, COMMISSION, SHERIFF } from './offices.ts';

const CONTEST_QUOTE =
  "June Election .......................................................................................... Tuesday, June 14, 2022 Federal, Statewide, District, and County Office Primary … General Election .............................................................................. Tuesday, November 8, 2022";

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2022,
  contests: [
    {
      id: 'nd-2022-county-commission-contests',
      office: COMMISSION,
      year: 2022,
      expect: electedYear('2022-06-14', '2022-11-08'),
      quote: CONTEST_QUOTE,
    },
    {
      id: 'nd-2022-county-auditor-contests',
      office: AUDITOR,
      year: 2022,
      expect: electedYear('2022-06-14', '2022-11-08'),
      quote: CONTEST_QUOTE,
    },
    {
      id: 'nd-2022-sheriff-contests',
      office: SHERIFF,
      year: 2022,
      expect: electedYear('2022-06-14', '2022-11-08'),
      quote: CONTEST_QUOTE,
    },
  ],
  cases: [],
};
