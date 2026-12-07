// The November 8, 2022 general election of the offices this family elected that year, as the
// Secretary of State's 2022 calendar publishes the independent candidates' deadlines
// (PIPE-rules-fixtures). The independent petition is filed before the primary (June 7), so its last
// day is Monday June 6; the petitions' week-before day, Monday May 30, was Memorial Day, so the
// calendar gives Tuesday May 31 (1-1-307).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { STATE_REPRESENTATIVE, commissioner, senator } from './offices.ts';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const QUOTE =
  'May 31 Deadline for independent and minor party candidates to submit signed petitions to county election administrators. 13-10-503 … June 6 … Deadline for independent and minor party candidates to file Declaration of Intent for office; deadline for Secretary of State to receive independent and minor party candidate petitions from county election administrators.';

const OFFICES = [
  ['commissioner-district-1', commissioner(1)],
  ['commissioner-district-5', commissioner(5)],
  ['senate', senator('B')],
  ['house', STATE_REPRESENTATIVE],
] as const;

export const fixture: RulesFixture = {
  state: 'MT',
  source: CALENDAR_2022,
  contests: [],
  cases: OFFICES.map(([name, office]) => ({
    id: `mt-2022-general-${name}-independent`,
    office,
    contest: GENERAL,
    expect: [{ track: 'independent', closesOn: '2022-06-06', petitionDue: '2022-05-31' }],
    quote: QUOTE,
  })),
};
