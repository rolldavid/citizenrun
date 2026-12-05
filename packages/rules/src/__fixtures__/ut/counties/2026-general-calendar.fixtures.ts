// The county offices' November 3, 2026 regular general election, as the Lieutenant Governor's 2026
// Utah Election Calendar publishes the end of the unaffiliated candidates' period
// (PIPE-rules-fixtures). June 15, 2026 was Utah's Juneteenth holiday (63G-1-301), and the
// calendar's note to the day reads "Deadline falls on a holiday so it is moved to the next business
// day. (20A-1-104)." One case per county office type.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { PIUTE_OFFICES } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'UT',
  source: CALENDAR_2026,
  contests: [],
  cases: PIUTE_OFFICES.map((office) => ({
    id: `ut-2026-general-${office.templateKey}-unaffiliated`,
    office,
    contest: { date: '2026-11-03', kind: 'general', party: null } as const,
    expect: [{ track: 'independent', closesOn: '2026-06-16', closesTime: '17:00' } as const],
    quote: '16 Unaffiliated candidate declaration period ends at 5 PM MST**** 20A-9-502(5)(a)',
  })),
};
