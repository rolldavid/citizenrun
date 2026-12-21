// The 2024 election year, as the Secretary of the State's November 5, 2024 state election calendar
// publishes it (PIPE-rules-fixtures): a state election year, in which no municipal election is held,
// so neither board of education schedule has a contest.
import type { RulesFixture } from '../../../types.ts';
import { HARTFORD_BOARD, TOWN_BOARD, caseKey } from './offices.ts';

const SOURCE = {
  title:
    'Office of the Secretary of the State of Connecticut, November 5, 2024, State Election Calendar (5/9/2024)',
  url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2024-election/2024-ec_5-9-24.pdf',
  retrievedOn: '2026-12-15',
  sha256: '274ff9fd232d82948d620901dbe2989ee1e1ad10fb143d682973891ae926fd09',
} as const;

const QUOTE =
  'NOVEMBER 5, 2024, STATE ELECTION CALENDAR … a chronological summary of certain requirements for the 2024 election year';

export const fixture: RulesFixture = {
  state: 'CT',
  source: SOURCE,
  contests: [TOWN_BOARD, HARTFORD_BOARD].map((office) => ({
    id: `ct-schools-2024-${caseKey(office)}-contests`,
    office,
    year: 2024,
    expect: [],
    quote: QUOTE,
  })),
  cases: [],
};
