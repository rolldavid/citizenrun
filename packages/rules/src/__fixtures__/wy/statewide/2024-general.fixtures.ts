// The 2024 general of 2024-11-05: the independent candidates' petitions, filed not less than
// seventy days before the general (W.S. 22-5-307 and 22-2-110(b)(ii): seventy-one days,
// 2024-08-26), as the Secretary of State's calendar publishes it, for the even-numbered (group B)
// senators and the representatives elected in 2024.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { senator, STATE_REPRESENTATIVE } from './offices.ts';

const CONTEST = { date: '2024-11-05', kind: 'general', party: null } as const;
const QUOTE =
  'Mon Aug 26, 2024 … Independent Candidate Filing (Deadline) Independent Candidate petitions for nomination. Signatures (not less than 2% of the total votes cast for U.S. House of Representatives in the last general election) of registered voters required for statewide races. W.S. 22-5-304. W.S. 22-5-307';

const OFFICES = [
  ['senate', senator('B')],
  ['house', STATE_REPRESENTATIVE],
] as const;

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2024,
  contests: [],
  cases: OFFICES.map(([name, office]) => ({
    id: `wy-2024-general-${name}-independent`,
    office,
    contest: CONTEST,
    expect: [{ track: 'independent', closesOn: '2024-08-26' }],
    quote: QUOTE,
  })),
};
