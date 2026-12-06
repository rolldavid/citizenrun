import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, SOURCE_2026, STATE_HOUSE, STATE_SENATE } from './offices.ts';

const FILING_PERIOD =
  'Tuesday, May 19, 2026 Tuesday, June 2, 2026 Candidate filing period for federal, state, county, soil and water conservation districts, cities with a primary and school districts with a primary (known as the early filing period).';
const WRITE_IN =
  'Thursday, October 15, 2026 Thursday, October 15, 2026 Last day for write-in candidates for county, state, federal, judicial office, who wishes to have write-in votes to be counted, to file a written request with filing officer. A candidate for governor must include a name of lieutenant governor - no later than 5:00 p.m. the 19th day before the general election.';
const GENERAL =
  'Tuesday, November 3, 2026 Tuesday, November 3, 2026 STATE GENERAL ELECTION DAY: First Tuesday after the first Monday in November.';

const GENERAL_2026 = { date: '2026-11-03', kind: 'general', party: null } as const;
const PETITION = {
  track: 'independent',
  opensOn: '2026-05-19',
  closesOn: '2026-06-02',
  petitionDue: '2026-06-02',
} as const;

export const fixture: RulesFixture = {
  state: 'MN',
  source: SOURCE_2026,
  contests: [],
  cases: [
    {
      id: 'mn-2026-general-governor-petition',
      office: GOVERNOR,
      contest: GENERAL_2026,
      expect: [PETITION],
      quote: `${FILING_PERIOD} … ${GENERAL}`,
    },
    {
      id: 'mn-2026-general-stateSenate-petition',
      office: STATE_SENATE,
      contest: GENERAL_2026,
      expect: [PETITION],
      quote: `${FILING_PERIOD} … ${GENERAL}`,
    },
    {
      id: 'mn-2026-general-stateHouse-petition',
      office: STATE_HOUSE,
      contest: GENERAL_2026,
      expect: [PETITION],
      quote: `${FILING_PERIOD} … ${GENERAL}`,
    },
    {
      id: 'mn-2026-general-governor-writeIn',
      office: GOVERNOR,
      contest: GENERAL_2026,
      expect: [{ track: 'write_in', closesOn: '2026-10-15', closesTime: '17:00' }],
      quote: `${WRITE_IN} … ${GENERAL}`,
    },
  ],
};
