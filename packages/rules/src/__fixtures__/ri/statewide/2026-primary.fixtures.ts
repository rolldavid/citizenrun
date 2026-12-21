// The 2026 party primaries' declaration of candidacy and nomination papers of every office of the
// statewide family, as the Department of State's 2026 election calendar guide states them
// (PIPE-rules-fixtures): the primaries on Wednesday 9 September, the day after the eighth Tuesday
// (the day after Labor Day), with every deadline counted from the Tuesday.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, DATES_2026, QUOTE_2026 } from './calendars.ts';
import { ALL_OFFICES, GENERAL_TREASURER, STATE_HOUSE, partyOf } from './offices.ts';

const EXPECTED: RulesFixture['contests'][number]['expect'] = [
  { date: '2026-09-09', kind: 'primary', party: 'democratic' },
  { date: '2026-09-09', kind: 'primary', party: 'republican' },
  { date: '2026-11-03', kind: 'general', party: null },
];

export const fixture: RulesFixture = {
  state: 'RI',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'ri-statewide-2026-state-house-contests',
      office: STATE_HOUSE,
      year: 2026,
      expect: EXPECTED,
      quote: DATES_2026,
    },
    {
      id: 'ri-statewide-2026-general-treasurer-contests',
      office: GENERAL_TREASURER,
      year: 2026,
      expect: EXPECTED,
      quote: DATES_2026,
    },
  ],
  cases: ALL_OFFICES.map((office, index) => ({
    id: `ri-statewide-2026-primary-${office.templateKey}`,
    office,
    contest: { date: '2026-09-09', kind: 'primary' as const, party: partyOf(index) },
    expect: [
      {
        track: 'party_primary' as const,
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
