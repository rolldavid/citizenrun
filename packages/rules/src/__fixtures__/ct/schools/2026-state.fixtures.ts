// The 2026 election year, as the Secretary of the State's November 3, 2026 state election calendar
// publishes it (PIPE-rules-fixtures): a state election year, in which no municipal election is held,
// so neither board of education schedule has a contest.
import type { RulesFixture } from '../../../types.ts';
import { HARTFORD_BOARD, TOWN_BOARD, caseKey } from './offices.ts';

const SOURCE = {
  title:
    'Office of the Secretary of the State, November 3, 2026 – State Election Calendar (rev. 05.28.26)',
  url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2026-elections/2026-election-calendar-122325.pdf',
  retrievedOn: '2026-12-15',
  sha256: 'c3d95d2253b1e6b9e2bbdb64b461ed19871695493eda2df2226eec5f79f1ef55',
} as const;

const QUOTE =
  'November 3, 2026 – State Election Calendar The following is a chronological summary of certain requirements for the 2026 Election Year';

export const fixture: RulesFixture = {
  state: 'CT',
  source: SOURCE,
  contests: [TOWN_BOARD, HARTFORD_BOARD].map((office) => ({
    id: `ct-schools-2026-${caseKey(office)}-contests`,
    office,
    year: 2026,
    expect: [],
    quote: QUOTE,
  })),
  cases: [],
};
