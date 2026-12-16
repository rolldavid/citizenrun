// The 2024 general election's independent candidates of the statewide family's offices elected
// that year: the same declaration of candidacy period and nomination papers as the primaries, as
// the Department of State's 2024 election calendar guide states them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, QUOTE_2024 } from './calendars.ts';
import { EVEN_YEAR_OFFICES } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'RI',
  source: CALENDAR_2024,
  contests: [],
  cases: EVEN_YEAR_OFFICES.map((office) => ({
    id: `ri-statewide-2024-general-${office.templateKey}`,
    office,
    contest: { date: '2024-11-05', kind: 'general' as const, party: null },
    expect: [
      {
        track: 'independent' as const,
        opensOn: '2024-06-24',
        closesOn: '2024-06-26',
        closesTime: '16:00',
        petitionDue: '2024-07-12',
        withdrawalDeadline: '2024-07-19',
      },
    ],
    quote: QUOTE_2024,
  })),
};
