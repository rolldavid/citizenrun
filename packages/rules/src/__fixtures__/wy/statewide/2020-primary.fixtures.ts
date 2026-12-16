// The 2020 primary of 2020-08-18: the application for nomination's window of W.S. 22-5-209, 96 to
// 81 days before the primary (2020-05-14 to 2020-05-29), as the Secretary of State's calendar
// publishes it, for the even-numbered (group B) senators and the representatives elected in 2020.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2020 } from './calendars.ts';
import { senator, STATE_REPRESENTATIVE } from './offices.ts';

const CONTEST = { date: '2020-08-18', kind: 'primary', party: 'republican' } as const;
const QUOTE =
  'Thu May 14, 2020 Candidate Filing - Primary Election (Begins; ends Fri, May 29th) Candidate Filing - Applications for nomination for primary election. W.S. 22-5-209';

const OFFICES = [
  ['senate', senator('B')],
  ['house', STATE_REPRESENTATIVE],
] as const;

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2020,
  contests: [],
  cases: OFFICES.map(([name, office]) => ({
    id: `wy-2020-primary-${name}-application`,
    office,
    contest: CONTEST,
    expect: [{ track: 'party_primary', opensOn: '2020-05-14', closesOn: '2020-05-29' }],
    quote: QUOTE,
  })),
};
