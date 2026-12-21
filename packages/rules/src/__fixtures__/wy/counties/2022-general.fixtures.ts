// The 2022 general of 2022-11-08: the independent candidates' petitions, filed with the county
// clerk not less than seventy days before the general (W.S. 22-5-307 and 22-2-110(b)(ii):
// seventy-one days, 2022-08-29), as the Secretary of State's calendar publishes it, for
// the three-member boards' group A seats, the five-member boards and every county officer.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { OFFICERS_YEAR, caseName } from './offices.ts';

const CONTEST = { date: '2022-11-08', kind: 'general', party: null } as const;
const QUOTE =
  'Mon Aug 29, 2022 Independent Candidate Filing (Deadline) Independent Candidate petitions for nomination. 5,418 signatures of registered voters required for statewide races (not less than 2% of the total votes cast for U.S. House of Representatives in the last general election, W.S. 22-5-304). W.S. 22-5-307';

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2022,
  contests: [],
  cases: OFFICERS_YEAR.map((office) => ({
    id: `wy-2022-general-${caseName(office)}-independent`,
    office,
    contest: CONTEST,
    expect: [{ track: 'independent', closesOn: '2022-08-29' }],
    quote: QUOTE,
  })),
};
