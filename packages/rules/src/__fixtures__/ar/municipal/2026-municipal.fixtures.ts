// The 2026 municipal elections in the 2026 edition of "Running for Public Office": the general and
// municipal election of November 3 and the general and municipal runoff election of December 1,
// and the filing week of a candidate for municipal office in a mayor-council city or town, from
// noon on July 29 to noon on August 5.
import type { RulesFixture } from '../../../types.ts';
import { municipalContests, petitionCases } from './offices.ts';

// The page's text layer gives the dates of its table first and their elections after them.
const ELECTION_DATES =
  'November 3, 2026 December 1, 2026 Preferential Primary (Partisan), Municipal (Partisan) Election; Nonpartisan and Annual School General Election General Primary (Partisan Runoff) Election and Municipal (Partisan) Runoff Election General and Municipal Election; Annual School and Nonpartisan General Runoff Election General Runoff and Municipal Runoff Election';
const PETITION =
  'A municipal candidate in a mayor-council form of government seeking election at the November 3, 2026 General Election must file with the county clerk a petition, a political practices pledge, and an affidavit of eligibility between noon July 29, 2026 and noon on August 5, 2026.';

export const fixture: RulesFixture = {
  state: 'AR',
  source: {
    title: 'Running for Public Office: A "Plain English" Handbook for Candidates (2026 Edition)',
    url: 'https://sbec.arkansas.gov/wp-content/uploads/2025-Running-for-Public-Office-8-13-25-FINAL-small.pdf',
    retrievedOn: '2026-12-10',
    sha256: 'e6f036f74a53686ca948c1455495e89191b5c6ba4072cb7c370cbce52b143d4a',
  },
  contests: municipalContests(2026, { general: '2026-11-03', runoff: '2026-12-01' }, ELECTION_DATES),
  cases: petitionCases(
    2026,
    { general: '2026-11-03', opens: '2026-07-29', closes: '2026-08-05' },
    PETITION,
  ),
};
