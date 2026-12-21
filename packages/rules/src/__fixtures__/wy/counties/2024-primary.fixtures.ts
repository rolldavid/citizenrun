// The 2024 primary of 2024-08-20: the application for nomination's window of W.S. 22-5-209, 96 to
// 81 days before the primary (2024-05-16 to 2024-05-31), filed with the county clerk (22-5-206(b)),
// as the Secretary of State's calendar publishes it, for
// the three-member boards' group B seat and the five-member boards.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { PRESIDENTIAL_YEAR, caseName } from './offices.ts';

const CONTEST = { date: '2024-08-20', kind: 'primary', party: 'republican' } as const;
const QUOTE =
  'Thu May 16, 2024 Candidate Filing - Primary Election (Begins; ends at 5:00 PM, Fri, May 31) Candidate Filing - Applications for nomination for primary election. W.S. 22-5-209';

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2024,
  contests: [],
  cases: PRESIDENTIAL_YEAR.map((office) => ({
    id: `wy-2024-primary-${caseName(office)}-application`,
    office,
    contest: CONTEST,
    expect: [{ track: 'party_primary', opensOn: '2024-05-16', closesOn: '2024-05-31' }],
    quote: QUOTE,
  })),
};
