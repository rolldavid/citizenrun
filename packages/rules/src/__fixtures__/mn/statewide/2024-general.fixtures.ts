import type { RulesFixture } from '../../../types.ts';
import { SOURCE_2024, STATE_HOUSE } from './offices.ts';

const FILING_PERIOD =
  'May 21, 2024 Tuesday June 04, 2024 Tuesday Candidate filing period for federal, state, county, soil and water conservation districts, cities with a primary and school districts with a primary (known as the early filing period) - opens 84 days before election and closes 70 days before election.';
const WRITE_IN =
  'October 29, 2024 Tuesday October 29, 2024 Tuesday Last day for write-in candidates for county, state, federal, judicial office, who wishes to have write-in votes to be counted, to file a written request with filing officer. A candidate for president must include a name of vice president and the name(s) of at least one elector (8 max) - no later than 5:00 p.m. the 7th day before the general election.';
const GENERAL =
  'November 05, 2024 Tuesday November 05, 2024 Tuesday STATE GENERAL ELECTION DAY: First Tuesday after the first Monday in November.';

export const fixture: RulesFixture = {
  state: 'MN',
  source: SOURCE_2024,
  contests: [],
  cases: [
    {
      id: 'mn-2024-general-stateHouse-petition',
      office: STATE_HOUSE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2024-05-21',
          closesOn: '2024-06-04',
          petitionDue: '2024-06-04',
        },
      ],
      quote: `${FILING_PERIOD} … ${GENERAL}`,
    },
    {
      id: 'mn-2024-general-stateHouse-writeIn',
      office: STATE_HOUSE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2024-10-29', closesTime: '17:00' }],
      quote: `${WRITE_IN} … ${GENERAL}`,
    },
  ],
};
