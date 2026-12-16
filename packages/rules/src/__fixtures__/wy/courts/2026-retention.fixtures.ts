// The 2026 judicial retention dates as the Secretary of State's 2025-2026 calendar printed them:
// the declarations of intent from Friday, May 1 to Monday, August 3; the general election,
// Tuesday, November 3. Six months before the general is Sunday, May 3, which W.S. 22-2-110(a)
// moves back to the Friday before: the newest calendar, and the rule's published roll (D-962).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { declarationCases, retentionContests } from './offices.ts';

const DATES = {
  year: 2026,
  general: '2026-11-03',
  opens: '2026-05-01',
  closes: '2026-08-03',
} as const;

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2026,
  contests: retentionContests(DATES, 'Tue Nov 3, 2026 GENERAL ELECTION (7am-7pm)'),
  cases: declarationCases(
    DATES,
    'Fri May 1, 2026 Declarations of Intent: Supreme Court Justices, District Court Judges, and Circuit Court Judges (Begins; ends Mon Aug 3)',
  ),
};
