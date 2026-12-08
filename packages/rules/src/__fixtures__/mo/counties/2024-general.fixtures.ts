// The Secretary of State's 2024 calendar: the 2024-11-05 general election and the 5:00 p.m.
// deadline for an independent candidate for a county office to file the petition with the local
// election authority (RSMo 115.329.1). One independent case per county office type of the offices
// elected in 2024.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, independentQuote } from './calendars.ts';
import { PRESIDENTIAL_OFFICES } from './offices.ts';

const GENERAL = 'November 5, 2024 General Election';

export const fixture: RulesFixture = {
  state: 'MO',
  source: CALENDAR_2024,
  contests: [],
  cases: PRESIDENTIAL_OFFICES.map((office) => ({
    id: `mo-2024-county-independent-${office.templateKey}`,
    office,
    contest: { date: '2024-11-05', kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        closesOn: '2024-07-29',
        closesTime: '17:00',
        petitionDue: '2024-07-29',
      },
    ],
    quote: `${GENERAL} ${independentQuote('July 29, 2024')}`,
  })),
};
