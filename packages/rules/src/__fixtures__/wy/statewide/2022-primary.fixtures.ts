// The 2022 primary of 2022-08-16: the application for nomination's window of W.S. 22-5-209, 96 to
// 81 days before the primary (2022-05-12 to 2022-05-27), as the Secretary of State's calendar
// publishes it, for the Governor, Secretary of State, State Auditor and State Treasurer, the odd-
// numbered (group A) senators and the representatives elected in 2022.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { OFFICERS, senator, STATE_REPRESENTATIVE } from './offices.ts';

const CONTEST = { date: '2022-08-16', kind: 'primary', party: 'republican' } as const;
const QUOTE =
  'Thu May 12, 2022 Candidate Filing - Primary Election (Begins; ends at 5:00 PM, Fri, May 27th) Candidate Filing - Applications for nomination for primary election. W.S. 22-5-209';

const OFFICES = [...OFFICERS, ['senate', senator('A')], ['house', STATE_REPRESENTATIVE]] as const;

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2022,
  contests: [],
  cases: OFFICES.map(([name, office]) => ({
    id: `wy-2022-primary-${name}-application`,
    office,
    contest: CONTEST,
    expect: [{ track: 'party_primary', opensOn: '2022-05-12', closesOn: '2022-05-27' }],
    quote: QUOTE,
  })),
};
