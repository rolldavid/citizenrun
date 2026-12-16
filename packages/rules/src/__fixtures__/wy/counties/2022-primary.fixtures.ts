// The 2022 primary of 2022-08-16: the application for nomination's window of W.S. 22-5-209, 96 to
// 81 days before the primary (2022-05-12 to 2022-05-27), filed with the county clerk (22-5-206(b)),
// as the Secretary of State's calendar publishes it, for
// the three-member boards' group A seats, the five-member boards and every county officer.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { OFFICERS_YEAR, caseName } from './offices.ts';

const CONTEST = { date: '2022-08-16', kind: 'primary', party: 'republican' } as const;
const QUOTE =
  'Thu May 12, 2022 Candidate Filing - Primary Election (Begins; ends at 5:00 PM, Fri, May 27th) Candidate Filing - Applications for nomination for primary election. W.S. 22-5-209';

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2022,
  contests: [],
  cases: OFFICERS_YEAR.map((office) => ({
    id: `wy-2022-primary-${caseName(office)}-application`,
    office,
    contest: CONTEST,
    expect: [{ track: 'party_primary', opensOn: '2022-05-12', closesOn: '2022-05-27' }],
    quote: QUOTE,
  })),
};
