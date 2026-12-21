// The 2024 general of 2024-11-05: the school board and college trustee candidates' applications for
// election, filed with the county clerk not more than ninety nor less than seventy days before the
// election (W.S. 22-22-202(a); "not less than" counted as seventy-one days by 22-2-110(b)(ii):
// 2024-08-07 to 2024-08-26), as the Secretary of State's calendar publishes them.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { TRUSTEE_BOARDS } from './offices.ts';

const CONTEST = { date: '2024-11-05', kind: 'general', party: null } as const;
const QUOTE =
  'Wed Aug 7, 2024 Candidate Filing - School, College, Special District (Begins; ends Mon, Aug 26) Candidate filing: School board, college trustee, special district subsequent director. W.S. 22-22-202';

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2024,
  contests: [],
  cases: TRUSTEE_BOARDS.map(([name, office]) => ({
    id: `wy-2024-general-${name}-application`,
    office,
    contest: CONTEST,
    expect: [{ track: 'nonpartisan', opensOn: '2024-08-07', closesOn: '2024-08-26' }],
    quote: QUOTE,
  })),
};
