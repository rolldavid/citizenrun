// The 2024 general of 2024-11-05: the independent candidates' petitions, filed with the county
// clerk not less than seventy days before the general (W.S. 22-5-307 and 22-2-110(b)(ii):
// seventy-one days, 2024-08-26), as the Secretary of State's calendar publishes it, for
// the three-member boards' group B seat and the five-member boards.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { PRESIDENTIAL_YEAR, caseName } from './offices.ts';

const CONTEST = { date: '2024-11-05', kind: 'general', party: null } as const;
const QUOTE =
  'Mon Aug 26, 2024 … Independent Candidate Filing (Deadline) Independent Candidate petitions for nomination. Signatures (not less than 2% of the total votes cast for U.S. House of Representatives in the last general election) of registered voters required for statewide races. W.S. 22-5-304. W.S. 22-5-307';

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2024,
  contests: [],
  cases: PRESIDENTIAL_YEAR.map((office) => ({
    id: `wy-2024-general-${caseName(office)}-independent`,
    office,
    contest: CONTEST,
    expect: [{ track: 'independent', closesOn: '2024-08-26' }],
    quote: QUOTE,
  })),
};
