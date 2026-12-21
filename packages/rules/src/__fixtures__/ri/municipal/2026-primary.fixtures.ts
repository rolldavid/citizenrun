// The 2026 party primaries' declaration of candidacy and nomination papers of the municipal
// family's partisan offices, with the local candidates' withdrawal day, as the Department of
// State's 2026 election calendar guide states them (PIPE-rules-fixtures): the primaries on
// Wednesday 9 September, the day after the eighth Tuesday (the day after Labor Day), with every
// deadline counted from the Tuesday.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, DATES_2026, LOCAL_DATES_2026, QUOTE_2026 } from './calendars.ts';
import { EAST_GREENWICH_COUNCIL, partisanOffices, PROVIDENCE_MAYOR, partyOf } from './offices.ts';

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
      id: 'ri-municipal-2026-east-greenwich-council-contests',
      office: EAST_GREENWICH_COUNCIL,
      year: 2026,
      expect: EXPECTED,
      quote: DATES_2026,
    },
    {
      id: 'ri-municipal-2026-providence-mayor-contests',
      office: PROVIDENCE_MAYOR,
      year: 2026,
      expect: EXPECTED,
      quote: DATES_2026,
    },
  ],
  cases: partisanOffices(2026).map((office, index) => ({
    id: `ri-municipal-2026-primary-${office.templateKey}`,
    office,
    contest: { date: '2026-09-09', kind: 'primary' as const, party: partyOf(index) },
    expect: [{ track: 'party_primary' as const, ...LOCAL_DATES_2026 }],
    quote: QUOTE_2026,
  })),
};
