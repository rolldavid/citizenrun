// The 2020 municipal officer election as the Town of Taos, its own election authority (NMSA 1978,
// § 1-22-3.1(D)(2)), noticed it: the declaration of candidacy on the fifty-sixth day before the
// election and the write-in declaration on the forty-ninth.
import type { RulesFixture } from '../../../types.ts';
import { municipalCases, municipalContests } from './offices.ts';

const CONTEST = { date: '2020-03-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'Town of Taos: 2020 Municipal Officer Election',
    url: 'https://www.taosnm.gov/541/2020-Municipal-Officer-Election',
    retrievedOn: '2026-12-07',
    sha256: 'b9e149585d4f5cdfc5eba0656802839809005341de6845bc0d9e5a5752a0b6e3',
  },
  contests: municipalContests(
    'nm-2020-muni-contest',
    ['governing-body-officer'],
    2020,
    [CONTEST],
    'The Municipal Officer Election shall be held on March 3, 2020.',
  ),
  cases: [
    ...municipalCases(
      'nm-2020-muni-declaration',
      ['governing-body-officer'],
      CONTEST,
      { track: 'nonpartisan', opensOn: '2020-01-07', closesOn: '2020-01-07', closesTime: '17:00' },
      'Declaration of Candidacy shall be filed with the Town Clerk on January 7, 2020 between the hours of 9:00 a.m. and 5:00 p.m.',
    ),
    ...municipalCases(
      'nm-2020-muni-write-in',
      ['governing-body-officer'],
      CONTEST,
      { track: 'write_in', closesOn: '2020-01-14', closesTime: '17:00' },
      'Write-in candidates shall file Declaration of Candidacy with the Town Clerk between the hours of 9:00 a.m. and 5:00 p.m. on January 14, 2020.',
    ),
  ],
};
