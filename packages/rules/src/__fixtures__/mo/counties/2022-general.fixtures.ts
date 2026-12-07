// The Secretary of State's 2022 calendar: the 2022-11-08 general election and the 5:00 p.m.
// deadline for an independent candidate for a county office to file the petition with the local
// election authority (RSMo 115.329.1). One independent case per county office type of the offices
// elected in 2022.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, independentQuote } from './calendars.ts';
import { MIDTERM_OFFICES } from './offices.ts';

const GENERAL = 'November 8, 2022 General Election';

export const fixture: RulesFixture = {
  state: 'MO',
  source: CALENDAR_2022,
  contests: [],
  cases: MIDTERM_OFFICES.map((office) => ({
    id: `mo-2022-county-independent-${office.templateKey}`,
    office,
    contest: { date: '2022-11-08', kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        closesOn: '2022-08-01',
        closesTime: '17:00',
        petitionDue: '2022-08-01',
      },
    ],
    quote: `${GENERAL} ${independentQuote('August 1, 2022')}`,
  })),
};
