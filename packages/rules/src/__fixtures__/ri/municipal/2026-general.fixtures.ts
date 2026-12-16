// The 2026 November election's declaration of candidacy and nomination papers of the municipal
// family's independent and nonpartisan candidates, with the local candidates' withdrawal day, as
// the Department of State's 2026 election calendar guide states them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, DATES_2026, LOCAL_DATES_2026, QUOTE_2026 } from './calendars.ts';
import {
  EAST_PROVIDENCE_MAYOR,
  MIDDLETOWN_COUNCIL,
  NONPARTISAN_OFFICES,
  partisanOffices,
} from './offices.ts';

const EXPECTED: RulesFixture['contests'][number]['expect'] = [
  { date: '2026-11-03', kind: 'general', party: null },
];

export const fixture: RulesFixture = {
  state: 'RI',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'ri-municipal-2026-middletown-council-contests',
      office: MIDDLETOWN_COUNCIL,
      year: 2026,
      expect: EXPECTED,
      quote: DATES_2026,
    },
    {
      id: 'ri-municipal-2026-east-providence-mayor-contests',
      office: EAST_PROVIDENCE_MAYOR,
      year: 2026,
      expect: EXPECTED,
      quote: DATES_2026,
    },
  ],
  cases: [
    ...partisanOffices(2026).map((office) => ({
      id: `ri-municipal-2026-independent-${office.templateKey}`,
      office,
      contest: { date: '2026-11-03', kind: 'general' as const, party: null },
      expect: [{ track: 'independent' as const, ...LOCAL_DATES_2026 }],
      quote: QUOTE_2026,
    })),
    ...NONPARTISAN_OFFICES.map((office) => ({
      id: `ri-municipal-2026-nonpartisan-${office.templateKey}`,
      office,
      contest: { date: '2026-11-03', kind: 'general' as const, party: null },
      expect: [{ track: 'nonpartisan' as const, ...LOCAL_DATES_2026 }],
      quote: QUOTE_2026,
    })),
  ],
};
