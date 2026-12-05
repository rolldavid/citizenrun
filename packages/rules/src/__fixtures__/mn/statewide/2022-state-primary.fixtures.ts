import type { RulesFixture } from '../../../types.ts';
import { SOURCE_2022, STATE_HOUSE } from './offices.ts';

const FILING_PERIOD =
  'May 17, 2022 Tuesday May 31, 2022 Tuesday Political Parties: Federal, state and county (including SWCD) offices State Election cycle "early" filing period. Filing period for cities and school districts with a primary candidates to file - 84 - 70 days before the State Primary.';
const WITHDRAWAL =
  'June 02, 2022 Thursday June 02, 2022 Thursday Political Parties: Last day for candidates who filed by June 5th for a State Primary ballot office to withdraw by 5:00 p.m. - no later than two days after the last day for filing for the office.';

export const fixture: RulesFixture = {
  state: 'MN',
  source: SOURCE_2022,
  contests: [],
  cases: [
    {
      id: 'mn-2022-primary-stateHouse-affidavit',
      office: STATE_HOUSE,
      contest: { date: '2022-08-09', kind: 'primary', party: 'democratic_farmer_labor' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-05-17',
          closesOn: '2022-05-31',
          withdrawalDeadline: '2022-06-02',
        },
      ],
      quote: `${FILING_PERIOD} … ${WITHDRAWAL}`,
    },
  ],
};
