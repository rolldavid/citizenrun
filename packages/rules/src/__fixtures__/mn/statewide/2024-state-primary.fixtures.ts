import type { RulesFixture } from '../../../types.ts';
import { SOURCE_2024, STATE_HOUSE } from './offices.ts';

const FILING_PERIOD =
  'May 21, 2024 Tuesday June 04, 2024 Tuesday Candidate filing period for federal, state, county, soil and water conservation districts, cities with a primary and school districts with a primary (known as the early filing period) - opens 84 days before election and closes 70 days before election.';
const WITHDRAWAL =
  'June 06, 2024 Thursday June 06, 2024 Thursday Last day for (early filing) candidates to withdraw. Candidates may withdraw until 5:00 p.m. by filing an Affidavit of Withdrawal - within 2 days after filing closes.';
const PRIMARY =
  'August 13, 2024 Tuesday August 13, 2024 Tuesday STATE PRIMARY ELECTION DAY: The second Tuesday in August.';
const GENERAL =
  'November 05, 2024 Tuesday November 05, 2024 Tuesday STATE GENERAL ELECTION DAY: First Tuesday after the first Monday in November.';
const MAJOR_PARTIES =
  '(2024 major parties are Legal Marijuana Now, Democratic-Farmer-Labor and Republican)';

export const fixture: RulesFixture = {
  state: 'MN',
  source: SOURCE_2024,
  contests: [
    {
      id: 'mn-2024-stateHouse-contests',
      office: STATE_HOUSE,
      year: 2024,
      expect: [
        { date: '2024-08-13', kind: 'primary', party: 'democratic_farmer_labor' },
        { date: '2024-08-13', kind: 'primary', party: 'legal_marijuana_now' },
        { date: '2024-08-13', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: `${PRIMARY} … ${GENERAL} … ${MAJOR_PARTIES}`,
    },
  ],
  cases: [
    {
      id: 'mn-2024-primary-stateHouse-affidavit',
      office: STATE_HOUSE,
      contest: { date: '2024-08-13', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-05-21',
          closesOn: '2024-06-04',
          withdrawalDeadline: '2024-06-06',
        },
      ],
      quote: `${FILING_PERIOD} … ${WITHDRAWAL}`,
    },
  ],
};
