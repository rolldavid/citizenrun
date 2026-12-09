// The general municipal election of 2025 on Fayette County's 2025 important dates (an archived copy
// of the county's own page, D-955): the election of November 4 and its runoff of December 2, and
// the municipal general qualifying period of August 18 to 22.
import type { RulesFixture } from '../../../types.ts';
import { municipalContests, qualifyingCases } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title: 'Fayette County Elections, 2025 Important Dates (web.archive.org capture 20250807203358)',
    url: 'https://fayettecountyga.gov/elections/pdf/2025/DATES-TO-REMEMBER.pdf',
    retrievedOn: '2026-12-08',
    sha256: '69f1d9b7647ca51fe5fc8d5c67a3732e8ac3162910b36ac6492e29d0c2311cbb',
  },
  contests: municipalContests(
    2025,
    { election: '2025-11-04', runoff: '2025-12-02' },
    ['atlantaMayor', 'atlantaCouncil', 'governingBody'],
    'NOVEMBER 4, 2025 – MUNICIPAL GENERAL/SPECIAL ELECTION- PUBLIC SERVICE COMMISSIONER (PSC) • DECEMBER 2, 2025 – MUNICIPAL GENERAL/SPECIAL ELECTION- PUBLIC SERVICE COMMISSIONER (PSC) RUNOFF',
  ),
  cases: qualifyingCases(
    2025,
    { election: '2025-11-04', opens: '2025-08-18', closes: '2025-08-22' },
    ['atlantaMayor', 'atlantaCouncil', 'governingBody'],
    'AUGUST 18-22 – MUNICIPAL GENERAL QUALIFYING PERIOD',
  ),
};
