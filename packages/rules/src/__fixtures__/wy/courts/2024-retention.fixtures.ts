// The 2024 judicial retention dates as the Secretary of State's calendar for January 2023 to the
// 2024 elections printed them: the declarations of intent from Monday, May 6 to Monday, August 5;
// the general election, Tuesday, November 5. The calendar's first day is the Monday after the
// Sunday six months before, earlier practice than W.S. 22-2-110(a) gives (D-962): only its last
// day is a case.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { declarationCases, retentionContests } from './offices.ts';

const DATES = { year: 2024, general: '2024-11-05', opens: null, closes: '2024-08-05' } as const;

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2024,
  contests: retentionContests(DATES, 'Tue Nov 5, 2024 GENERAL ELECTION (7am-7pm)'),
  cases: declarationCases(
    DATES,
    'Mon May 6, 2024 Declarations of Intent: Supreme Court Justices, District Court Judges, and Circuit Court Judges (Begins; ends Mon Aug 5)',
  ),
};
