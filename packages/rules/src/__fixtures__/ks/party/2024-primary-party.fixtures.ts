// Douglas County's precinct committee candidates at the August 6, 2024 primary, from the county's
// 2024 candidate information for the precinct committee. June 1, 2024 was a Saturday, so the noon
// deadline moved to Monday, June 3 (25-205(a)).
import type { RulesFixture } from '../../../types.ts';
import { DOUGLAS_2024, DOUGLAS_COMMITTEE } from './offices.ts';

const TITLE = '2024 Candidate Information Precinct Committee ‐ Filing Requirements';
const DATES = '2024 Election Dates: Primary: August 6';
const DEADLINE = 'Filing Deadline: Deadline: Noon, June 3';

export const fixture: RulesFixture = {
  state: 'KS',
  source: DOUGLAS_2024,
  contests: [
    {
      id: 'ks-2024-douglas-committee-contests',
      office: DOUGLAS_COMMITTEE,
      year: 2024,
      expect: [{ date: '2024-08-06', kind: 'primary', party: null }],
      quote: `${TITLE} ${DATES}`,
    },
  ],
  cases: [
    {
      id: 'ks-2024-primary-douglasCommittee',
      office: DOUGLAS_COMMITTEE,
      contest: { date: '2024-08-06', kind: 'primary', party: null },
      expect: [{ track: 'party_primary', closesOn: '2024-06-03', closesTime: '12:00' }],
      quote: `${TITLE} ${DATES} ${DEADLINE}`,
    },
  ],
};
