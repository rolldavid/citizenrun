// The Secretary of State's 2024 municipal election calendar: the April 9 election (petitions from
// the last Friday in January to 5 p.m. on the last Friday in February) and the June 4 election
// (from March 1 to the last Tuesday in March), each withdrawal due on the filing deadline.
import type { RulesFixture } from '../../../types.ts';
import { municipalCases } from './offices.ts';

const DATES =
  'Earliest date for candidate to sign the declaration of candidacy, to begin petition circulation and earliest date to file nominating petition. (9-13-9, 9-13-40, 9-13-37, 13-7-6; 05:02:08:13 and 05:02:08:11) January 26th March 1st April 9th Deadline for filing nominating petition. If this is a Friday, please plan accordingly to be available to accept petitions. Registered mail is acceptable if postmarked by the deadline date and time. (9-13-7, 9-13-40, 9-13-37, 13-7-6) (FRIDAY) Feb. 23rd 5:00 pm (TUESDAY) March 26th 5:00 pm';

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: 'South Dakota Secretary of State: 2024 Municipal Election Calendar',
    url: 'https://sdsos.gov/elections-voting/assets/Archive/2024%20Assets/2024MunicipalElectionCalendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'ab10e968965dd098fdfea712a58f8c59c09024f74831d62aa00ad71837b10845',
  },
  contests: [],
  cases: [
    ...municipalCases(
      'sd-2024-muni-april',
      '2024-04-09',
      {
        petitionOpens: '2024-01-26',
        closesOn: '2024-02-23',
        closesTime: '17:00',
        withdrawalDeadline: '2024-02-23',
      },
      DATES,
    ),
    ...municipalCases(
      'sd-2024-muni-june',
      '2024-06-04',
      { petitionOpens: '2024-03-01', closesOn: '2024-03-26', withdrawalDeadline: '2024-03-26' },
      DATES,
    ),
  ],
};
