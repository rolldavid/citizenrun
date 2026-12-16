// The 2024 party primaries' declaration of candidacy and nomination papers of the statewide
// family's offices elected that year, as the Department of State's 2024 election calendar guide
// states them (PIPE-rules-fixtures). No general officer is elected in 2024.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, DATES_2024, QUOTE_2024 } from './calendars.ts';
import { EVEN_YEAR_OFFICES, STATE_HOUSE, partyOf } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'RI',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'ri-statewide-2024-state-house-contests',
      office: STATE_HOUSE,
      year: 2024,
      expect: [
        { date: '2024-09-10', kind: 'primary', party: 'democratic' },
        { date: '2024-09-10', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: DATES_2024,
    },
  ],
  cases: EVEN_YEAR_OFFICES.map((office, index) => ({
    id: `ri-statewide-2024-primary-${office.templateKey}`,
    office,
    contest: { date: '2024-09-10', kind: 'primary' as const, party: partyOf(index) },
    expect: [
      {
        track: 'party_primary' as const,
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
