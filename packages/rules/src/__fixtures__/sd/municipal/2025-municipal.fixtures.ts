// The Secretary of State's 2025 municipal election calendar: the April 8 election (petitions from
// January 31 to 5 p.m. on February 28) and the June 3 election (from March 1 to March 25).
import type { RulesFixture } from '../../../types.ts';
import { municipalCases } from './offices.ts';

const DATES =
  'Earliest date for candidate to sign the declaration of candidacy, to begin petition circulation and earliest date to file nominating petition. Ensure the candidate is registered to vote in the correct municipality/ward. (9-13-9, 9-13-40, 9-13-37 , 13-7-6; 05:02:08:13 and 05:02:08:11) January 31st March 1st April 8th Deadline for filing nominating petition. If this is a Friday, please plan accordingly to be available to accept petitions. Registered mail is acceptable if postmarked by the deadline date and time. (9-13-7, 9-13-40, 9-13-37, 13-7-6) (FRIDAY) Feb. 28th 5:00 pm (TUESDAY) March 25th 5:00 pm';

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: 'South Dakota Secretary of State: 2025 Municipal Election Calendar',
    url: 'https://sdsos.gov/elections-voting/assets/Archive/2025%20Documents/2025MunicipalElectionCalendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '7dcc7a2d2307c58916dbcf05986f6aefc58f2bbf4cb7fe467832a63b01551964',
  },
  contests: [],
  cases: [
    ...municipalCases(
      'sd-2025-muni-april',
      '2025-04-08',
      {
        petitionOpens: '2025-01-31',
        closesOn: '2025-02-28',
        closesTime: '17:00',
        withdrawalDeadline: '2025-02-28',
      },
      DATES,
    ),
    ...municipalCases(
      'sd-2025-muni-june',
      '2025-06-03',
      { petitionOpens: '2025-03-01', closesOn: '2025-03-25', withdrawalDeadline: '2025-03-25' },
      DATES,
    ),
  ],
};
