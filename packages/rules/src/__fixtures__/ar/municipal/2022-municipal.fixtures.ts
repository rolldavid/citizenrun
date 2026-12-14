// The 2022 municipal elections in the 2022 edition of "Running for Public Office": the general
// election of November 8 and the general runoff of December 6, and the filing week of a candidate
// for municipal office in a mayor-council city or town, from August 3 to noon on August 10.
import type { RulesFixture } from '../../../types.ts';
import { municipalContests, petitionCases } from './offices.ts';

const ELECTION_DATES =
  'November 8, 2022 General Election and Nonpartisan General Runoff Election December 6, 2022 General Runoff Election';
const PETITION =
  'A municipal candidate in a mayor-council form of government seeking election at the November 8, 2022 General Election must file with the county clerk a petition, a political practices pledge, and an affidavit of eligibility between August 3, 2022 and noon on August 10, 2022.';

export const fixture: RulesFixture = {
  state: 'AR',
  source: {
    title: 'Running for Public Office: A "Plain English" Handbook for Candidates (2022 Edition)',
    url: 'https://www.sos.arkansas.gov/uploads/2022_Running_for_Public_Office_11-16-21.pdf',
    retrievedOn: '2026-12-10',
    sha256: 'f3f403c92a4d0a8667f590551d29189eb76a876d7b27615d520f84dfe5d7741c',
  },
  contests: municipalContests(2022, { general: '2022-11-08', runoff: '2022-12-06' }, ELECTION_DATES),
  cases: petitionCases(
    2022,
    { general: '2022-11-08', opens: '2022-08-03', closes: '2022-08-10' },
    PETITION,
  ),
};
