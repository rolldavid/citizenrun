// The justices of the peace's general election of 5 November 2024, as the Secretary of State's 2024
// elections calendar publishes it. The county judges were not elected in 2024 (four-year terms
// elected in 2022 and 2026). The justices' independent filing days of 2024 follow the text 2025,
// No. 70 replaced and are not a case of the rule declared from 2025 (D-888).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, generalOnly } from './calendars.ts';
import { JUSTICE_OF_THE_PEACE } from './offices.ts';

const JP_DAY =
  'except candidates for president and vice president of the United States, their electors, and justices of the peace. 17 V.S.A. 2351 … November 5 (Tuesday) GENERAL ELECTION DAY General election is held on the first Tuesday after the first Monday in November, in even numbered years.';

export const fixture: RulesFixture = {
  state: 'VT',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'vt-2024-contests-justices-of-the-peace',
      office: JUSTICE_OF_THE_PEACE,
      year: 2024,
      expect: generalOnly('2024-11-05'),
      quote: JP_DAY,
    },
  ],
  cases: [],
};
