// The 2021 regular local election in the Secretary of State's candidate guide: the filing day on the
// seventieth day before the election (NMSA 1978, § 1-22-7(A)) and the write-in filing day on the
// sixty-third (§ 1-22-8.1(C)).
import type { RulesFixture } from '../../../types.ts';
import { municipalCases, municipalContests } from './offices.ts';

const CONTEST = { date: '2021-11-02', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'New Mexico Secretary of State: 2021 Regular Local Election Candidate Guide',
    url: 'https://www.sos.nm.gov/wp-content/uploads/2021/08/2021_RLE-Canddate_Guide.pdf',
    retrievedOn: '2026-12-07',
    sha256: '336a2aca863a9132a695c8faf7b5ef96c724f5579e200d8105e8c168988ab37e',
  },
  contests: municipalContests(
    'nm-2021-muni-contest',
    ['governing-body-local'],
    2021,
    [CONTEST],
    'November 2, 2021: ELECTION DAY',
  ),
  cases: [
    ...municipalCases(
      'nm-2021-muni-declaration',
      ['governing-body-local'],
      CONTEST,
      { track: 'nonpartisan', opensOn: '2021-08-24', closesOn: '2021-08-24' },
      'August 24, 2021: CANDIDATE FILING DAY',
    ),
    ...municipalCases(
      'nm-2021-muni-write-in',
      ['governing-body-local'],
      CONTEST,
      { track: 'write_in', closesOn: '2021-08-31', closesTime: '17:00' },
      'August 31, 2021: A person desiring to be a write-in candidate for an office shall file with the proper filing officer a declaration of candidacy. The declaration shall be filed between 9:00 a.m. and 5:00 p.m. on the sixty-third (63) day preceding the date of the election.',
    ),
  ],
};
