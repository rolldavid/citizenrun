import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, SOURCE_2026, STATE_HOUSE, STATE_SENATE } from './offices.ts';

const FILING_PERIOD =
  'Tuesday, May 19, 2026 Tuesday, June 2, 2026 Candidate filing period for federal, state, county, soil and water conservation districts, cities with a primary and school districts with a primary (known as the early filing period).';
const WITHDRAWAL =
  'Thursday, June 4, 2026 Thursday, June 4, 2026 Last day for (early filing) candidates to withdraw. Candidates may withdraw until 5:00 p.m. by filing an Affidavit of Withdrawal - within 2 days after filing closes.';
const PRIMARY =
  'Tuesday, August 11, 2026 Tuesday, August 11, 2026 STATE PRIMARY ELECTION DAY: The second Tuesday in August.';
const GENERAL =
  'Tuesday, November 3, 2026 Tuesday, November 3, 2026 STATE GENERAL ELECTION DAY: First Tuesday after the first Monday in November.';
const MAJOR_PARTIES = '(2026 major parties are Democratic-Farmer-Labor and Republican)';
const CONTESTS_QUOTE = `${PRIMARY} … ${GENERAL} … ${MAJOR_PARTIES}`;

const CONTESTS_2026 = [
  { date: '2026-08-11', kind: 'primary', party: 'democratic_farmer_labor' },
  { date: '2026-08-11', kind: 'primary', party: 'republican' },
  { date: '2026-11-03', kind: 'general', party: null },
] as const;

const AFFIDAVIT = {
  track: 'party_primary',
  opensOn: '2026-05-19',
  closesOn: '2026-06-02',
  withdrawalDeadline: '2026-06-04',
} as const;

export const fixture: RulesFixture = {
  state: 'MN',
  source: SOURCE_2026,
  contests: [
    {
      id: 'mn-2026-governor-contests',
      office: GOVERNOR,
      year: 2026,
      expect: CONTESTS_2026,
      quote: CONTESTS_QUOTE,
    },
    {
      id: 'mn-2026-stateSenate-contests',
      office: STATE_SENATE,
      year: 2026,
      expect: CONTESTS_2026,
      quote: CONTESTS_QUOTE,
    },
    {
      id: 'mn-2026-stateHouse-contests',
      office: STATE_HOUSE,
      year: 2026,
      expect: CONTESTS_2026,
      quote: CONTESTS_QUOTE,
    },
  ],
  cases: [
    {
      id: 'mn-2026-primary-governor-affidavit',
      office: GOVERNOR,
      contest: { date: '2026-08-11', kind: 'primary', party: 'democratic_farmer_labor' },
      expect: [AFFIDAVIT],
      quote: `${FILING_PERIOD} … ${WITHDRAWAL}`,
    },
    {
      id: 'mn-2026-primary-stateSenate-affidavit',
      office: STATE_SENATE,
      contest: { date: '2026-08-11', kind: 'primary', party: 'republican' },
      expect: [AFFIDAVIT],
      quote: `${FILING_PERIOD} … ${WITHDRAWAL}`,
    },
    {
      id: 'mn-2026-primary-stateHouse-affidavit',
      office: STATE_HOUSE,
      contest: { date: '2026-08-11', kind: 'primary', party: 'republican' },
      expect: [AFFIDAVIT],
      quote: `${FILING_PERIOD} … ${WITHDRAWAL}`,
    },
  ],
};
