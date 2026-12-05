import type { RulesFixture } from '../../../types.ts';
import { SOURCE_2022, STATE_HOUSE } from './offices.ts';

const FILING_PERIOD =
  'May 17, 2022 Tuesday May 31, 2022 Tuesday Political Parties: Federal, state and county (including SWCD) offices State Election cycle "early" filing period. Filing period for cities and school districts with a primary candidates to file - 84 - 70 days before the State Primary.';
const WRITE_IN =
  'May 17, 2022 Tuesday November 01, 2022 Tuesday Political Parties: Time period for a candidate for county, state, judicial or federal office who wants write-in votes for their name counted on State General ballots to file a written request with the filing officer. Request must be accepted by 5:00 p.m. on the last day of filing written request.';
const GENERAL =
  'November 08, 2022 Tuesday November 08, 2022 Tuesday STATE GENERAL ELECTION DAY: Political Parties: The first Tuesday after the first Monday';

export const fixture: RulesFixture = {
  state: 'MN',
  source: SOURCE_2022,
  contests: [],
  cases: [
    {
      id: 'mn-2022-general-stateHouse-petition',
      office: STATE_HOUSE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2022-05-17',
          closesOn: '2022-05-31',
          petitionDue: '2022-05-31',
        },
      ],
      quote: `${FILING_PERIOD} … ${GENERAL}`,
    },
    {
      id: 'mn-2022-general-stateHouse-writeIn',
      office: STATE_HOUSE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        { track: 'write_in', opensOn: '2022-05-17', closesOn: '2022-11-01', closesTime: '17:00' },
      ],
      quote: `${WRITE_IN} … ${GENERAL}`,
    },
  ],
};
