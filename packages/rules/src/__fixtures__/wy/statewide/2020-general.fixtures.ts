// The 2020 general of 2020-11-03: the independent candidates' petitions, filed not less than
// seventy days before the general (W.S. 22-5-307 and 22-2-110(b)(ii): seventy-one days,
// 2020-08-24), as the Secretary of State's calendar publishes it, for the even-numbered (group B)
// senators and the representatives elected in 2020.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2020 } from './calendars.ts';
import { senator, STATE_REPRESENTATIVE } from './offices.ts';

const CONTEST = { date: '2020-11-03', kind: 'general', party: null } as const;
const QUOTE =
  'Mon Aug 24, 2020 … Independent Candidate Filing (Deadline) Independent Candidate petitions for nomination. 4,025 signatures of registered voters required for statewide races (not less than 2% of the total votes cast for U.S. House of Representatives in the last general election, W.S. 22-5-304). W.S. 22-5-307';

const OFFICES = [
  ['senate', senator('B')],
  ['house', STATE_REPRESENTATIVE],
] as const;

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2020,
  contests: [],
  cases: OFFICES.map(([name, office]) => ({
    id: `wy-2020-general-${name}-independent`,
    office,
    contest: CONTEST,
    expect: [{ track: 'independent', closesOn: '2020-08-24' }],
    quote: QUOTE,
  })),
};
