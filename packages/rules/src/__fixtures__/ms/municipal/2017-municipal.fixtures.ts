// The 2017 municipal elections on the Secretary of State's 2017 Elections Calendar: the primaries
// of May 2, the second primaries of May 16, the general election of June 6, and the qualifying
// deadline of March 3 for party and independent candidates.
import type { RulesFixture } from '../../../types.ts';
import { municipalContests, qualifyingCases } from './offices.ts';

const ELECTION_DAYS =
  'MAY 2nd PRIMARY ELECTION DAY for Municipal Offices. (Miss. Code Ann. § 23‐15‐171) 16th PRIMARY RUNOFF ELECTION DAY for Municipal Offices. (Miss. Code Ann. § 23‐15‐171) JUNE 6th GENERAL ELECTION DAY: Polls open from 7:00 a.m. to 7:00 p.m. (Miss. Code Ann. § 23‐15‐173)';
const QUALIFYING =
  'MARCH 3rd Qualifying Deadline, 5:00 p.m.: Party primary and independent candidates for municipal office. (Miss. Code Ann. § 23‐15‐309).';

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: 'Mississippi Secretary of State: 2017 Elections Calendar',
    url: 'https://www.sos.ms.gov/content/documents/Elections/2017%20Elections%20Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '6a3a4817dfa8666d79a77d1742864a7d4c69ac38bc819638f833be3f78e44dda',
  },
  contests: municipalContests(
    2017,
    { primary: '2017-05-02', secondPrimary: '2017-05-16', general: '2017-06-06' },
    ELECTION_DAYS,
  ),
  cases: qualifyingCases(
    2017,
    { primary: '2017-05-02', general: '2017-06-06', deadline: '2017-03-03', hour: '17:00' },
    QUALIFYING,
  ),
};
