// The 2020 municipal officer election as the Town of Taos, its own election authority (NMSA 1978,
// § 1-22-3.1(D)(2)), noticed it: the filing days every municipal officer of that election shares,
// the municipal judge included. No judge of the 2026 cycle was elected in 2020, so the year gives
// filing cases only.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICER_2026 } from './offices.ts';

const GENERAL = { date: '2020-03-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'Town of Taos: 2020 Municipal Officer Election',
    url: 'https://www.taosnm.gov/541/2020-Municipal-Officer-Election',
    retrievedOn: '2026-12-07',
    sha256: 'b9e149585d4f5cdfc5eba0656802839809005341de6845bc0d9e5a5752a0b6e3',
  },
  contests: [],
  cases: [
    {
      id: 'nm-2020-municipal-judge-declaration',
      office: MUNICIPAL_OFFICER_2026,
      contest: GENERAL,
      expect: [
        { track: 'nonpartisan', opensOn: '2020-01-07', closesOn: '2020-01-07', closesTime: '17:00' },
      ],
      quote:
        'The Municipal Officer Election shall be held on March 3, 2020. … Declaration of Candidacy shall be filed with the Town Clerk on January 7, 2020 between the hours of 9:00 a.m. and 5:00 p.m.',
    },
    {
      id: 'nm-2020-municipal-judge-write-in',
      office: MUNICIPAL_OFFICER_2026,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2020-01-14', closesTime: '17:00' }],
      quote:
        'Write-in candidates shall file Declaration of Candidacy with the Town Clerk between the hours of 9:00 a.m. and 5:00 p.m. on January 14, 2020.',
    },
  ],
};
