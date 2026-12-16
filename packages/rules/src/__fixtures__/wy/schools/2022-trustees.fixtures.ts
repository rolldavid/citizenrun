// The 2022 general of 2022-11-08: the school board and college trustee candidates' applications for
// election, filed with the county clerk not more than ninety nor less than seventy days before the
// election (W.S. 22-22-202(a); "not less than" counted as seventy-one days by 22-2-110(b)(ii):
// 2022-08-10 to 2022-08-29), as the Secretary of State's calendar publishes them.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { TRUSTEE_BOARDS } from './offices.ts';

const CONTEST = { date: '2022-11-08', kind: 'general', party: null } as const;
const QUOTE =
  'Wed Aug 10, 2022 … Candidate Filing - School, College, Special District (Begins; ends Mon, Aug 29th) Candidate filing: School board, college trustee, special district subsequent director. W.S. 22-22-202';

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2022,
  contests: [],
  cases: TRUSTEE_BOARDS.map(([name, office]) => ({
    id: `wy-2022-general-${name}-application`,
    office,
    contest: CONTEST,
    expect: [{ track: 'nonpartisan', opensOn: '2022-08-10', closesOn: '2022-08-29' }],
    quote: QUOTE,
  })),
};
