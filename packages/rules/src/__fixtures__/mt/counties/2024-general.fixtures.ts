// The county offices' November 5, 2024 general election, as the Secretary of State's 2024 calendar
// publishes the independent candidates' declaration deadline (PIPE-rules-fixtures). The calendar
// prints the petitions' week-before day as Monday May 27, Memorial Day, unmoved, where the 2022 and
// 2026 calendars move it to the next business day (1-1-307); that date is left out of this case.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { COUNTY_OFFICES } from './offices.ts';

const QUOTE =
  'June 3 … Deadline for independent and minor party candidates to file Declaration of Intent for office; deadline for Secretary of State to receive independent and minor party candidate petitions from county election administrators.';

export const fixture: RulesFixture = {
  state: 'MT',
  source: CALENDAR_2024,
  contests: [],
  cases: COUNTY_OFFICES.map((office) => ({
    id: `mt-2024-general-${office.templateKey}`,
    office,
    contest: { date: '2024-11-05', kind: 'general', party: null },
    expect: [{ track: 'independent', closesOn: '2024-06-03' }],
    quote: QUOTE,
  })),
};
