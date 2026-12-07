// The county offices' November 3, 2026 general election, as the Secretary of State's 2026 calendar
// publishes the independent candidates' deadlines and the general election's write-in deadline
// (PIPE-rules-fixtures). The petitions' week-before day, Monday May 25, was Memorial Day, so the
// calendar gives Tuesday May 26 ("*Indicates postponement per 1-1-307 MCA").
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { COUNTY_OFFICES } from './offices.ts';

const QUOTE =
  '*Indicates postponement per 1-1-307 MCA/ARM/LEGISLATION … Tuesday, May 26* Deadline for independent and minor party candidates to submit signed petitions to county election administrators. One week before the deadline for filing 13-10-503(1). … Monday, June 1 (cont.) Deadline for independent and minor party candidates to file Declaration of Intent for office; deadline for Secretary of State to receive independent and minor party candidate petitions from county election administrators. Before the scheduled primary 13-10-503 … Wednesday, August 5 5:00 p.m. Deadline for write-in candidates to file a Declaration of Intent for the general election By 5:00 p.m. on the 90th day before the general election. 13-10-211';

export const fixture: RulesFixture = {
  state: 'MT',
  source: CALENDAR_2026,
  contests: [],
  cases: COUNTY_OFFICES.map((office) => ({
    id: `mt-2026-general-${office.templateKey}`,
    office,
    contest: { date: '2026-11-03', kind: 'general', party: null },
    expect: [
      { track: 'independent', closesOn: '2026-06-01', petitionDue: '2026-05-26' },
      { track: 'write_in', closesOn: '2026-08-05', closesTime: '17:00' },
    ],
    quote: QUOTE,
  })),
};
