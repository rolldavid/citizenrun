// The 2022 judicial retention dates as the Secretary of State's 2022 – 2023 calendar printed them:
// the declarations of intent from Monday, May 9 to Monday, August 8; the general election,
// Tuesday, November 8. The calendar's first day is the Monday after the Sunday six months before,
// earlier practice than W.S. 22-2-110(a) gives (D-962): only its last day is a case.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { declarationCases, retentionContests } from './offices.ts';

const DATES = { year: 2022, general: '2022-11-08', opens: null, closes: '2022-08-08' } as const;

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2022,
  contests: retentionContests(DATES, 'Tue Nov 8, 2022 GENERAL ELECTION (7am-7pm)'),
  cases: declarationCases(
    DATES,
    'Mon May 9, 2022 Declarations of Intent: Supreme Court Justices, District Court Judges, and Circuit Court Judges (Begins; ends Mon, Aug 8th)',
  ),
};
