// Labette County's precinct committeepersons at the August 4, 2020 primary, from the Secretary of
// State's 2020 election information for the county, published by the county.
import type { RulesFixture } from '../../../types.ts';
import { LABETTE_2020, LABETTE_COMMITTEE } from './offices.ts';

const DATES = 'Primary Election –Tuesday, August 4';
const DEADLINE = 'Candidate Filing Deadlines Primary Election: Noon, Monday, June 1';
const OFFICES = '▪ Precinct Committeepersons – All';

export const fixture: RulesFixture = {
  state: 'KS',
  source: LABETTE_2020,
  contests: [
    {
      id: 'ks-2020-labette-committee-contests',
      office: LABETTE_COMMITTEE,
      year: 2020,
      expect: [{ date: '2020-08-04', kind: 'primary', party: null }],
      quote: `${DATES} … ${OFFICES}`,
    },
  ],
  cases: [
    {
      id: 'ks-2020-primary-labetteCommittee',
      office: LABETTE_COMMITTEE,
      contest: { date: '2020-08-04', kind: 'primary', party: null },
      expect: [{ track: 'party_primary', closesOn: '2020-06-01', closesTime: '12:00' }],
      quote: `${DATES} … ${DEADLINE} … ${OFFICES}`,
    },
  ],
};
