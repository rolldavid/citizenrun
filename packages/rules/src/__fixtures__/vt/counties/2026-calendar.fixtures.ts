// The county offices' 2026 primary of 11 August and general election of 3 November, as the
// Secretary of State's 2026 elections calendar publishes them. The filing days of 2026 are the
// Secretary of State's 2026 petition forms' (2026-primary and 2026-general).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, electedYear } from './calendars.ts';
import { COUNTY_OFFICES } from './offices.ts';

const DAYS =
  'August 11 (Tuesday) STATEWIDE PRIMARY ELECTION DAY A primary election shall be held on the second Tuesday in August in each even numbered year for the nomination of candidates of major political parties for all offices to be voted for at the succeeding general election … November 3 (Tuesday) GENERAL ELECTION DAY General election is held on the first Tuesday after the first Monday in November, in even numbered years.';

export const fixture: RulesFixture = {
  state: 'VT',
  source: CALENDAR_2026,
  contests: COUNTY_OFFICES.map((office) => ({
    id: `vt-2026-contests-${office.officeTypeId}`,
    office,
    year: 2026,
    expect: electedYear('2026-08-11', '2026-11-03'),
    quote: DAYS,
  })),
  cases: [],
};
