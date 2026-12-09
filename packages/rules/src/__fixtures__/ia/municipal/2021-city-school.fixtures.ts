// The Johnson County Auditor's page for the November 2, 2021 city and school election: filing for
// every city other than the two with primary provisions from Monday, August 23 to 5 p.m. on
// Thursday, September 16 (Iowa Code 376.4(1)(a)).
import type { RulesFixture } from '../../../types.ts';
import { petitionCases, regularContests } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'IA',
  source: {
    title: 'Johnson County Auditor: November 2, 2021 City and School Election',
    url: 'https://johnsoncountyiowa.gov/november-2-2021-city-and-school-election',
    retrievedOn: '2026-12-08',
    sha256: 'b2815a7ca68db0a9b1ce91af8fbd8002a78b48c32d03dce9dc79e973500bfd0a',
  },
  contests: regularContests(
    'ia-2021-muni-regular',
    2021,
    '2021-11-02',
    'Tuesday, November 2: Election Day. Polls open 7 AM to 8 PM.',
  ),
  cases: petitionCases(
    'ia-2021-muni-petition',
    '2021-11-02',
    { opensOn: '2021-08-23', closesOn: '2021-09-16', closesTime: '17:00' },
    "Monday, August 23: First day to file, all cities other than Iowa City and University Heights, and all school districts. City candidates file with the auditor's office. School candidates file with the school district secretary. Thursday, August 26: 5:00 PM filing deadline for cities of Iowa City and University Heights. Monday, September 6: Labor Day, office closed. Thursday, September 16: 5:00 PM filing deadline, all cities other than Iowa City and University Heights, and all school districts.",
  ),
};
