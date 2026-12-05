// The 2021 municipal elections in the Secretary of State's 2021 municipal certification training
// (dated 12/29/2020): the primaries of April 6, the second primaries of April 27, the general
// election of June 8, and the qualifying deadline of February 5 for party and independent
// candidates.
import type { RulesFixture } from '../../../types.ts';
import { municipalContests, qualifyingCases } from './offices.ts';

const ELECTION_DAYS =
  'Municipalities with Elections set by statute (2021) • Regularly scheduled elections occur every four (4) years. • Primary Election: April 6, 2021 • Primary Runoff Election: April 27, 2021 • General Election: June 8, 2021';
const QUALIFYING =
  'Candidate Qualifying • Qualifying Deadline – 60 days before the date of the first Primary Election. – February 5, 2021 • Deadline applies to both party primary and independent (general election) candidates.';

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title:
      'Mississippi Secretary of State: Municipal Elections Overview, 2021 Municipal Certification Training',
    url: 'https://www.sos.ms.gov/content/documents/Elections/2021/2021%20Municipal%20Elections%20Overview%20(Condensed).pdf',
    retrievedOn: '2026-12-04',
    sha256: 'f9cfeb51915a3dcfe246c24023a8dd0ad7e96d4e6f540e0c8c251ec9c934c1cf',
  },
  contests: municipalContests(
    2021,
    { primary: '2021-04-06', secondPrimary: '2021-04-27', general: '2021-06-08' },
    ELECTION_DAYS,
  ),
  cases: qualifyingCases(
    2021,
    { primary: '2021-04-06', general: '2021-06-08', deadline: '2021-02-05', hour: null },
    QUALIFYING,
  ),
};
