// The 2024 municipal elections in the 2024 edition of "Running for Public Office": the municipal
// elections of November 5 and the municipal runoff elections of December 3, and the filing week of
// a candidate for municipal office in a mayor-council city or town, from July 31 to noon on
// August 7.
import type { RulesFixture } from '../../../types.ts';
import { municipalContests, petitionCases } from './offices.ts';

const ELECTION_DATES =
  'November 5, 2024 Annual School Election and Municipal Elections April 2, 2024 or December 3, 2024 School Runoff Election and Municipal Runoff Elections';
const PETITION =
  'A municipal candidate in a mayor-council form of government seeking election at the November 5, 2024 General Election must file with the county clerk a petition, a political practices pledge, and an affidavit of eligibility between July 31, 2024 and noon on August 7, 2024.';

export const fixture: RulesFixture = {
  state: 'AR',
  source: {
    title: 'Running for Public Office: A "Plain English" Handbook for Candidates (2024 Edition)',
    url: 'https://sbec.arkansas.gov/wp-content/uploads/2024_Running_for_Public_Office_for_UALR_8-23-23.pdf',
    retrievedOn: '2026-12-10',
    sha256: '1a439f56c5e7648ab78169e364a1cdb8a52a5eb9031e86ec1a9eb516ebbdc2a3',
  },
  contests: municipalContests(2024, { general: '2024-11-05', runoff: '2024-12-03' }, ELECTION_DATES),
  cases: petitionCases(
    2024,
    { general: '2024-11-05', opens: '2024-07-31', closes: '2024-08-07' },
    PETITION,
  ),
};
