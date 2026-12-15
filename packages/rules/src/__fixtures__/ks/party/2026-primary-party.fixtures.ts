// Saline County's precinct committeemen and committeewomen at the August 4, 2026 primary, from the
// county election officer's 2026 election information.
import type { RulesFixture } from '../../../types.ts';
import { SALINE_2026, SALINE_COMMITTEE } from './offices.ts';

const DATES = 'PRIMARY ELECTION– Tuesday, August 4';
const DEADLINE = 'Local Candidate Filing Deadlines Noon, Monday, June 1 (also deadline to withdraw)';
const OFFICES = 'Precinct Committee men/women';
const FEE = 'Precinct Committee Members are not charged any fees. Form must be notarized.';

export const fixture: RulesFixture = {
  state: 'KS',
  source: SALINE_2026,
  contests: [
    {
      id: 'ks-2026-saline-committee-contests',
      office: SALINE_COMMITTEE,
      year: 2026,
      expect: [{ date: '2026-08-04', kind: 'primary', party: null }],
      quote: `${DATES} … ${OFFICES}`,
    },
  ],
  cases: [
    {
      id: 'ks-2026-primary-salineCommittee',
      office: SALINE_COMMITTEE,
      contest: { date: '2026-08-04', kind: 'primary', party: null },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2026-06-01',
          closesTime: '12:00',
          withdrawalDeadline: '2026-06-01',
        },
      ],
      quote: `${DATES} … ${DEADLINE} … ${OFFICES} … ${FEE}`,
    },
  ],
};
