// The 2024-11-05 state election, as the Secretary of the State's 2024 election calendar publishes
// it: the offices on the ballot, among which no judge of probate (PIPE-rules-fixtures). The judges
// are elected every four years from 1966 (Conn. Const. art. V, § 4), so 2024 has no contest.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { PROBATE_OFFICES, caseKey } from './offices.ts';

const OFFICES =
  '4. ELECTION Electors of President and Vice-President, Representative in Congress, U.S. Senator, State Senator, State Representative and Registrar of Voters Early voting period: October 21 to November 3, 2024 Election day (6:00 a.m. – 8:00 p.m.): November 5, 2024';

export const fixture: RulesFixture = {
  state: 'CT',
  source: CALENDAR_2024,
  contests: PROBATE_OFFICES.map((office) => ({
    id: `ct-court-2024-${caseKey(office)}-contests`,
    office,
    year: 2024,
    expect: [],
    quote: OFFICES,
  })),
  cases: [],
};
