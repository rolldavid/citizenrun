// The 2026 primary of 2026-08-18: the application for nomination's window of W.S. 22-5-209, 96 to
// 81 days before the primary (2026-05-14 to 2026-05-29), filed with the county clerk (22-5-206(b)),
// as the Secretary of State's calendar publishes it, for
// the three-member boards' group A seats, the five-member boards and every county officer.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { OFFICERS_YEAR, caseName } from './offices.ts';

const CONTEST = { date: '2026-08-18', kind: 'primary', party: 'republican' } as const;
const QUOTE =
  'Thu May 14, 2026 Candidate Filing - Primary Election (Begins; ends at 5:00 PM, Fri, May 29) Candidate Filing - Applications for nomination for primary election. W.S. 22-5-209';

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2026,
  contests: [],
  cases: OFFICERS_YEAR.map((office) => ({
    id: `wy-2026-primary-${caseName(office)}-application`,
    office,
    contest: CONTEST,
    expect: [{ track: 'party_primary', opensOn: '2026-05-14', closesOn: '2026-05-29' }],
    quote: QUOTE,
  })),
};
