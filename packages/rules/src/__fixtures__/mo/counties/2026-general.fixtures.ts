// The Secretary of State's 2026 calendar: the 2026-11-03 general election and the 5:00 p.m.
// deadline for an independent candidate for a county office to file the petition with the local
// election authority (RSMo 115.329.1). One independent case per county office type of the offices
// elected in 2026.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, independentQuote } from './calendars.ts';
import { MIDTERM_OFFICES } from './offices.ts';

const GENERAL = 'November 3, 2026 General Election';

export const fixture: RulesFixture = {
  state: 'MO',
  source: CALENDAR_2026,
  contests: [],
  cases: MIDTERM_OFFICES.map((office) => ({
    id: `mo-2026-county-independent-${office.templateKey}`,
    office,
    contest: { date: '2026-11-03', kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        closesOn: '2026-07-27',
        closesTime: '17:00',
        petitionDue: '2026-07-27',
      },
    ],
    quote: `${GENERAL} ${independentQuote('July 27, 2026')}`,
  })),
};
