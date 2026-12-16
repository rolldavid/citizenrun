// The 2024 November election's declaration of candidacy and nomination papers of the municipal
// family's independent and nonpartisan candidates, with the local candidates' withdrawal day, as
// the Department of State's 2024 election calendar guide states them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, DATES_2024, LOCAL_DATES_2024, QUOTE_2024 } from './calendars.ts';
import {
  CENTRAL_FALLS_MAYOR,
  MIDDLETOWN_COUNCIL,
  NONPARTISAN_OFFICES,
  partisanOffices,
} from './offices.ts';

const EXPECTED: RulesFixture['contests'][number]['expect'] = [
  { date: '2024-11-05', kind: 'general', party: null },
];

export const fixture: RulesFixture = {
  state: 'RI',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'ri-municipal-2024-middletown-council-contests',
      office: MIDDLETOWN_COUNCIL,
      year: 2024,
      expect: EXPECTED,
      quote: DATES_2024,
    },
    {
      id: 'ri-municipal-2024-central-falls-mayor-contests',
      office: CENTRAL_FALLS_MAYOR,
      year: 2024,
      expect: EXPECTED,
      quote: DATES_2024,
    },
  ],
  cases: [
    ...partisanOffices(2024).map((office) => ({
      id: `ri-municipal-2024-independent-${office.templateKey}`,
      office,
      contest: { date: '2024-11-05', kind: 'general' as const, party: null },
      expect: [{ track: 'independent' as const, ...LOCAL_DATES_2024 }],
      quote: QUOTE_2024,
    })),
    ...NONPARTISAN_OFFICES.map((office) => ({
      id: `ri-municipal-2024-nonpartisan-${office.templateKey}`,
      office,
      contest: { date: '2024-11-05', kind: 'general' as const, party: null },
      expect: [{ track: 'nonpartisan' as const, ...LOCAL_DATES_2024 }],
      quote: QUOTE_2024,
    })),
  ],
};
