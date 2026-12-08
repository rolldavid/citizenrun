// The 2018 calendar: the gubernatorial primary on the last Tuesday in June and the general. Contests
// only: the federal holiday list the family test runs on starts in 2021, and no holiday list is
// extended back for a case (D-967).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2018 } from './calendars.ts';
import { GUBERNATORIAL_OFFICES, electedYear } from './offices.ts';

const DATES =
  'Tuesday, June 26, 2018 7 am to 8 pm Primary Election Gubernatorial Primary Election Day. Last Tuesday in June. Tuesday, November 06, 2018 7 am to 8 pm General Election Gubernatorial General Election Day. Tuesday after the first Monday in November.';

export const fixture: RulesFixture = {
  state: 'MD',
  source: CALENDAR_2018,
  contests: GUBERNATORIAL_OFFICES.map((office) => ({
    id: `md-2018-contests-${office.templateKey}`,
    office,
    year: 2018,
    expect: electedYear('2018-06-26', '2018-11-06'),
    quote: DATES,
  })),
  cases: [],
};
