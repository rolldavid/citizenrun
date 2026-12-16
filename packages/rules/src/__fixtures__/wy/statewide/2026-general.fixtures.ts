// The 2026 general of 2026-11-03: the independent candidates' petitions, filed not less than
// seventy days before the general (W.S. 22-5-307 and 22-2-110(b)(ii): seventy-one days,
// 2026-08-24), as the Secretary of State's calendar publishes it, for the Governor, Secretary of
// State, State Auditor and State Treasurer, the odd-numbered (group A) senators and the
// representatives elected in 2026.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './2026-primary.fixtures.ts';
import { OFFICERS, senator, STATE_REPRESENTATIVE } from './offices.ts';

const CONTEST = { date: '2026-11-03', kind: 'general', party: null } as const;
const QUOTE =
  'Mon Aug 24, 2026 … Independent Candidate Filing (Deadline) Independent Candidate petitions for nomination. Signatures (not less than 2% of the total votes cast for U.S. House of Representatives in the last general election) of registered voters required for statewide races. W.S. 22-5-304; W.S. 22-5-307';

const OFFICES = [...OFFICERS, ['senate', senator('A')], ['house', STATE_REPRESENTATIVE]] as const;

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2026,
  contests: [],
  cases: OFFICES.map(([name, office]) => ({
    id: `wy-2026-general-${name}-independent`,
    office,
    contest: CONTEST,
    expect: [{ track: 'independent', closesOn: '2026-08-24' }],
    quote: QUOTE,
  })),
};
