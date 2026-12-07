// The Office of Elections' Election Calendar, 2022 (fact sheet FS100BO011): the primary of August 13
// and the general of November 8, with the first day nomination papers were available (March 1), the
// filing deadline (June 7) and the last day to withdraw for any reason (June 8). Council districts
// II, IV, VI and VIII were elected in 2022, four years before 2026.
import type { RulesFixture } from '../../../types.ts';
import { HONOLULU_OFFICES, cityContests } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'HI',
  source: {
    title: 'Office of Elections, State of Hawaii: Fact Sheet FS100BO011, Election Calendar, 2022',
    url: 'https://elections.hawaii.gov/wp-content/uploads/FS100BO011-Election-Calendar-2022.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'd51b0123ab74a61b2b1071b220ebf02db73b6d3c47edff59ef982693b654b20d',
  },
  contests: [
    {
      id: 'hi-2022-muni-council-ii-contests',
      office: HONOLULU_OFFICES.councilII,
      year: 2022,
      expect: cityContests('2022-08-13', '2022-11-08'),
      quote:
        'PRIMARY ELECTION (HRS §12-2) Voter service centers and places of deposit close. Voted ballots must be received by the County Elections Division by 7:00 pm. (HRS §§11-104 & 11-131) Saturday, August 13 … GENERAL ELECTION (State Constitution, Article II, Section 8) Voter service centers and places of deposit close. Voted ballots must be received by the County Elections Division by 7:00 pm. (HRS §§11-104 & 11-131) Tuesday, November 8',
    },
  ],
  cases: [
    {
      id: 'hi-2022-muni-nomination-council-ii',
      office: HONOLULU_OFFICES.councilII,
      contest: { date: '2022-08-13', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2022-03-01',
          closesOn: '2022-06-07',
          withdrawalDeadline: '2022-06-08',
        },
      ],
      quote:
        'Candidates Pick up nomination paper from the Office of Elections or County Elections Division (HRS §12-2.5) Tuesday, March 1 … Candidates Last day to file nomination papers with the Office of Elections or County Elections Division (HRS §12-6) Tuesday, June 7 Candidates Submit request to withdraw from the Primary Election for any reason to the Office of Elections or County Elections Division (HRS §11-117) Wednesday, June 8',
    },
  ],
};
