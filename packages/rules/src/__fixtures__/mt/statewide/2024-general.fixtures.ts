// The November 5, 2024 general election of the offices this family elected that year, as the
// Secretary of State's 2024 calendar publishes the independent candidates' declaration deadline,
// Monday June 3, the day before the primary (PIPE-rules-fixtures). The calendar prints the
// petitions' week-before day as Monday May 27, Memorial Day, unmoved, where the 2022 and 2026
// calendars move it to the next business day (1-1-307); that date is left out of these cases.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  SECRETARY_OF_STATE,
  STATE_AUDITOR,
  STATE_REPRESENTATIVE,
  commissioner,
  senator,
} from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
const QUOTE =
  'June 3 … Deadline for independent and minor party candidates to file Declaration of Intent for office; deadline for Secretary of State to receive independent and minor party candidate petitions from county election administrators.';

const OFFICES = [
  ['governor', GOVERNOR],
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['attorney-general', ATTORNEY_GENERAL],
  ['state-auditor', STATE_AUDITOR],
  ['commissioner-district-2', commissioner(2)],
  ['senate', senator('A')],
  ['house', STATE_REPRESENTATIVE],
] as const;

export const fixture: RulesFixture = {
  state: 'MT',
  source: CALENDAR_2024,
  contests: [],
  cases: OFFICES.map(([name, office]) => ({
    id: `mt-2024-general-${name}-independent`,
    office,
    contest: GENERAL,
    expect: [{ track: 'independent', closesOn: '2024-06-03' }],
    quote: QUOTE,
  })),
};
