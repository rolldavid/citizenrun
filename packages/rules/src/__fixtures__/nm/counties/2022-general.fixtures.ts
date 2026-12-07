// The November 8, 2022 general election's filing day for independent and write-in candidates, the
// twenty-third day after the June 7 primary, as the Secretary of State's 2022 General Election
// Candidate Information page publishes it (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { SOS_GENERAL_PAGE_2022 } from './calendars.ts';
import { COUNTY_OFFICES } from './offices.ts';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: SOS_GENERAL_PAGE_2022,
  contests: [],
  cases: COUNTY_OFFICES.map((office) => ({
    id: `nm-2022-general-${office.templateKey}`,
    office,
    contest: GENERAL,
    expect: [
      { track: 'independent', opensOn: '2022-06-30', closesOn: '2022-06-30' },
      { track: 'write_in', opensOn: '2022-06-30', closesOn: '2022-06-30' },
    ],
    quote:
      'Candidate filing day for Independent, Minor Party and Write-In Candidates for the 2022 General Election is THURSDAY, JUNE 30, 2022 – between 9:00am and 5:00pm.',
  })),
};
