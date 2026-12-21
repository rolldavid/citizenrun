// The 2026 general of 2026-11-03: the independent candidates' petitions, filed with the county
// clerk not less than seventy days before the general (W.S. 22-5-307 and 22-2-110(b)(ii):
// seventy-one days, 2026-08-24), as the Secretary of State's calendar publishes it, for
// the three-member boards' group A seats, the five-member boards and every county officer.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { OFFICERS_YEAR, caseName } from './offices.ts';

const CONTEST = { date: '2026-11-03', kind: 'general', party: null } as const;
const QUOTE =
  'Mon Aug 24, 2026 … Independent Candidate Filing (Deadline) Independent Candidate petitions for nomination. Signatures (not less than 2% of the total votes cast for U.S. House of Representatives in the last general election) of registered voters required for statewide races. W.S. 22-5-304; W.S. 22-5-307';

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2026,
  contests: [],
  cases: OFFICERS_YEAR.map((office) => ({
    id: `wy-2026-general-${caseName(office)}-independent`,
    office,
    contest: CONTEST,
    expect: [{ track: 'independent', closesOn: '2026-08-24' }],
    quote: QUOTE,
  })),
};
