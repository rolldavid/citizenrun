// The 2026 municipal officer election in the Secretary of State's proclamation (NMSA 1978,
// § 1-22-3.1(E)(1)), as the City of Rio Rancho's clerk posted it, with the mayors elected that year.
import type { RulesFixture } from '../../../types.ts';
import { municipalCases, municipalContests } from './offices.ts';

const CONTEST = { date: '2026-03-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'New Mexico Secretary of State: 2026 Municipal Officer Election Proclamation (posted by the City of Rio Rancho)',
    url: 'https://rrnm.gov/DocumentCenter/View/88442/2026-Municipal-Officer-Proclamation_English',
    retrievedOn: '2026-12-07',
    sha256: 'a087cbabb692263f1365ab820347aee2506c24a57bbb794e15110f3197485483',
  },
  contests: municipalContests(
    'nm-2026-muni-contest',
    ['governing-body-officer', 'mayor-officer-2026-1'],
    2026,
    [CONTEST],
    'That a Municipal Officer Election is called to be held in applicable municipalities throughout the State of New Mexico and precincts thereof on March 3, 2026',
  ),
  cases: [
    ...municipalCases(
      'nm-2026-muni-declaration',
      ['governing-body-officer', 'mayor-officer-2026-1'],
      CONTEST,
      { track: 'nonpartisan', opensOn: '2026-01-06', closesOn: '2026-01-06', closesTime: '17:00' },
      'Declarations of Candidacy for the Municipal Officer Election shall be filed between 9:00 a.m. and 5:00 p.m. on Tuesday, January 6, 2026.',
    ),
    ...municipalCases(
      'nm-2026-muni-write-in',
      ['governing-body-officer', 'mayor-officer-2026-1'],
      CONTEST,
      { track: 'write_in', closesOn: '2026-01-13', closesTime: '17:00' },
      'Declarations of Intent to be a Write-in Candidate for the Municipal Officers Election shall be filed between 9:00 a.m. and 5:00 p.m. on Tuesday, January 13, 2026.',
    ),
  ],
};
