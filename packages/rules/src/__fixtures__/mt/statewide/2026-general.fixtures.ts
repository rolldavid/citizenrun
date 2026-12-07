// The November 3, 2026 general election of the offices this family elected that year, as the
// Secretary of State's 2026 calendar publishes the independent candidates' deadlines and the general
// election's write-in deadline (PIPE-rules-fixtures). The petitions' week-before day, Monday May 25,
// was Memorial Day, so the calendar gives Tuesday May 26 ("*Indicates postponement per 1-1-307
// MCA"); the write-in declaration is due by 5 p.m. on the 90th day before the general (13-10-211(1)
// as Ch. 643, L. 2025 amended it).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { STATE_REPRESENTATIVE, commissioner, senator } from './offices.ts';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const QUOTE =
  '*Indicates postponement per 1-1-307 MCA/ARM/LEGISLATION … Tuesday, May 26* Deadline for independent and minor party candidates to submit signed petitions to county election administrators. One week before the deadline for filing 13-10-503(1). … Monday, June 1 (cont.) Deadline for independent and minor party candidates to file Declaration of Intent for office; deadline for Secretary of State to receive independent and minor party candidate petitions from county election administrators. Before the scheduled primary 13-10-503 … Wednesday, August 5 5:00 p.m. Deadline for write-in candidates to file a Declaration of Intent for the general election By 5:00 p.m. on the 90th day before the general election. 13-10-211';

const OFFICES = [
  ['commissioner-district-1', commissioner(1)],
  ['commissioner-district-5', commissioner(5)],
  ['senate', senator('B')],
  ['house', STATE_REPRESENTATIVE],
] as const;

export const fixture: RulesFixture = {
  state: 'MT',
  source: CALENDAR_2026,
  contests: [],
  cases: OFFICES.map(([name, office]) => ({
    id: `mt-2026-general-${name}-independent`,
    office,
    contest: GENERAL,
    expect: [
      { track: 'independent', closesOn: '2026-06-01', petitionDue: '2026-05-26' },
      { track: 'write_in', closesOn: '2026-08-05', closesTime: '17:00' },
    ],
    quote: QUOTE,
  })),
};
