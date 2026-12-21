// The 2026 general election's independent candidates of every office of the statewide family: the
// same declaration of candidacy period and nomination papers as the primaries, as the Department
// of State's 2026 election calendar guide states them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, QUOTE_2026 } from './calendars.ts';
import { ALL_OFFICES } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'RI',
  source: CALENDAR_2026,
  contests: [],
  cases: ALL_OFFICES.map((office) => ({
    id: `ri-statewide-2026-general-${office.templateKey}`,
    office,
    contest: { date: '2026-11-03', kind: 'general' as const, party: null },
    expect: [
      {
        track: 'independent' as const,
        opensOn: '2026-06-22',
        closesOn: '2026-06-24',
        closesTime: '16:00',
        petitionOpens: '2026-06-30',
        petitionDue: '2026-07-10',
        withdrawalDeadline: '2026-07-17',
      },
    ],
    quote: QUOTE_2026,
  })),
};
