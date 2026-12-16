// The 2026 general of 2026-11-03: the school board and college trustee candidates' applications for
// election, filed with the county clerk not more than ninety nor less than seventy days before the
// election (W.S. 22-22-202(a); "not less than" counted as seventy-one days by 22-2-110(b)(ii):
// 2026-08-05 to 2026-08-24), as the Secretary of State's calendar publishes them.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { TRUSTEE_BOARDS } from './offices.ts';

const CONTEST = { date: '2026-11-03', kind: 'general', party: null } as const;
const QUOTE =
  'Wed Aug 5, 2026 Candidate Filing - School, College, Special District (Begins; ends Mon, Aug 24) Candidate filing: School board, college trustee, special district subsequent director. W.S. 22-22-202';

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2026,
  contests: [],
  cases: TRUSTEE_BOARDS.map(([name, office]) => ({
    id: `wy-2026-general-${name}-application`,
    office,
    contest: CONTEST,
    expect: [{ track: 'nonpartisan', opensOn: '2026-08-05', closesOn: '2026-08-24' }],
    quote: QUOTE,
  })),
};
