// The county offices' June 7, 2022 primary and November 8, 2022 general, as Des Moines County's
// 2022 election page publishes the county candidates' filing period and withdrawal deadline
// (PIPE-rules-fixtures). No date of the year moved.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { DES_MOINES_2022 } from './calendars.ts';
import { COUNTY_ATTORNEY, RECORDER, SUPERVISORS, TREASURER } from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const PRIMARY: ContestRef = { date: '2022-06-07', kind: 'primary', party: 'republican' };

const FILING =
  'June 7, 2022 Primary Election Filing period for candidates to be on the Primary Election ballot begins March 7th and ends March 25th at 5:00 PM … County Candidate Withdrawal Deadline - March 30th';

function partyCase(id: string, office: FixtureOffice): RulesFixture['cases'][number] {
  return {
    id,
    office,
    contest: PRIMARY,
    expect: [
      {
        track: 'party_primary',
        opensOn: '2022-03-07',
        closesOn: '2022-03-25',
        closesTime: '17:00',
        petitionDue: '2022-03-25',
        withdrawalDeadline: '2022-03-30',
      },
    ],
    quote: FILING,
  };
}

export const fixture: RulesFixture = {
  state: 'IA',
  source: DES_MOINES_2022,
  contests: [
    {
      id: 'ia-2022-county-treasurer-contests',
      office: TREASURER,
      year: 2022,
      expect: [
        { date: '2022-06-07', kind: 'primary', party: 'democratic' },
        { date: '2022-06-07', kind: 'primary', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote:
        'County Offices on 2022 Primary and General Election: Board of Supervisors (1), County Attorney, County Recorder and County Treasurer … June 7, 2022 Primary Election … (This applies to candidates running for County Offices under party affiliation of Democrat or Republican) … November 8, 2022 General Election',
    },
  ],
  cases: [
    partyCase('ia-2022-primary-county-treasurer', TREASURER),
    partyCase('ia-2022-primary-county-attorney', COUNTY_ATTORNEY),
    partyCase('ia-2022-primary-county-recorder', RECORDER),
    partyCase('ia-2022-primary-supervisors', SUPERVISORS),
  ],
};
