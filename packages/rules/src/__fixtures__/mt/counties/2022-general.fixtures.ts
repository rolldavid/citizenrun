// The county offices' November 8, 2022 general election, as the Secretary of State's 2022 calendar
// publishes the independent candidates' deadlines (PIPE-rules-fixtures). The petitions' week-before
// day, Monday May 30, was Memorial Day, so the calendar gives Tuesday May 31 (1-1-307).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { COUNTY_OFFICES } from './offices.ts';

const QUOTE =
  'May 31 Deadline for independent and minor party candidates to submit signed petitions to county election administrators. 13-10-503 … June 6 … Deadline for independent and minor party candidates to file Declaration of Intent for office; deadline for Secretary of State to receive independent and minor party candidate petitions from county election administrators.';

export const fixture: RulesFixture = {
  state: 'MT',
  source: CALENDAR_2022,
  contests: [],
  cases: COUNTY_OFFICES.map((office) => ({
    id: `mt-2022-general-${office.templateKey}`,
    office,
    contest: { date: '2022-11-08', kind: 'general', party: null },
    expect: [{ track: 'independent', closesOn: '2022-06-06', petitionDue: '2022-05-31' }],
    quote: QUOTE,
  })),
};
