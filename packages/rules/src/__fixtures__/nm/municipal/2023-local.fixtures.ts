// The 2023 regular local election in the Secretary of State's proclamation (NMSA 1978, § 1-22-4(C)),
// as the Town of Taos posted it.
import type { RulesFixture } from '../../../types.ts';
import { municipalCases, municipalContests } from './offices.ts';

const CONTEST = { date: '2023-11-07', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'New Mexico Secretary of State: Proclamation, November 7, 2023 Regular Local Election (posted by the Town of Taos)',
    url: 'https://www.taosnm.gov/DocumentCenter/View/3978/Proclamation---November-7-2023-Regular-Local-Election-English',
    retrievedOn: '2026-12-07',
    sha256: '15563ac313033bc1be9d80e6dfede8bd749ffe618ccddaff6e8cac51ad00bd06',
  },
  contests: municipalContests(
    'nm-2023-muni-contest',
    ['governing-body-local'],
    2023,
    [CONTEST],
    'That a Regular Local Election is called to be held throughout the State of New Mexico and in each county and precinct thereof on November 7, 2023',
  ),
  cases: [
    ...municipalCases(
      'nm-2023-muni-declaration',
      ['governing-body-local'],
      CONTEST,
      { track: 'nonpartisan', opensOn: '2023-08-29', closesOn: '2023-08-29', closesTime: '17:00' },
      'Declaration of Candidacy for the Regular Local Election shall be filed between 9:00 a.m. and 5:00 p.m. on Tuesday, August 29, 2023.',
    ),
    ...municipalCases(
      'nm-2023-muni-write-in',
      ['governing-body-local'],
      CONTEST,
      { track: 'write_in', closesOn: '2023-09-05', closesTime: '17:00' },
      'Declaration of Intent to be a Write-in Candidate for the Regular Local Election shall be filed between 9:00 a.m. and 5:00 p.m. on Tuesday, September 5, 2023.',
    ),
  ],
};
