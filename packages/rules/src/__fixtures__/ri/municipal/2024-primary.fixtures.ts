// The 2024 party primaries' declaration of candidacy and nomination papers of the municipal
// family's partisan offices, with the local candidates' withdrawal day, as the Department of
// State's 2024 election calendar guide states them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, DATES_2024, LOCAL_DATES_2024, QUOTE_2024 } from './calendars.ts';
import { CRANSTON_MAYOR, EAST_GREENWICH_COUNCIL, partisanOffices, partyOf } from './offices.ts';

const EXPECTED: RulesFixture['contests'][number]['expect'] = [
  { date: '2024-09-10', kind: 'primary', party: 'democratic' },
  { date: '2024-09-10', kind: 'primary', party: 'republican' },
  { date: '2024-11-05', kind: 'general', party: null },
];

export const fixture: RulesFixture = {
  state: 'RI',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'ri-municipal-2024-east-greenwich-council-contests',
      office: EAST_GREENWICH_COUNCIL,
      year: 2024,
      expect: EXPECTED,
      quote: DATES_2024,
    },
    {
      id: 'ri-municipal-2024-cranston-mayor-contests',
      office: CRANSTON_MAYOR,
      year: 2024,
      expect: EXPECTED,
      quote: DATES_2024,
    },
  ],
  cases: partisanOffices(2024).map((office, index) => ({
    id: `ri-municipal-2024-primary-${office.templateKey}`,
    office,
    contest: { date: '2024-09-10', kind: 'primary' as const, party: partyOf(index) },
    expect: [{ track: 'party_primary' as const, ...LOCAL_DATES_2024 }],
    quote: QUOTE_2024,
  })),
};
