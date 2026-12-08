// The 2022 municipal officer election as the Town of Taos, its own election authority (NMSA 1978,
// § 1-22-3.1(D)(2)), noticed it: the election day and the filing days of its municipal officers.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICER_2026 } from './offices.ts';

const GENERAL = { date: '2022-03-01', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'Town of Taos: 2022 Municipal Officer Election',
    url: 'https://www.taosnm.gov/540/2022-Municipal-Officer-Election',
    retrievedOn: '2026-12-07',
    sha256: '69fc73135c925749d69192aab93380a8f2ee3e43f287a4605f3231429a9504fb',
  },
  contests: [
    {
      id: 'nm-2022-municipal-judge-officer-2026-elections',
      office: MUNICIPAL_OFFICER_2026,
      year: 2022,
      expect: [GENERAL],
      quote: 'The Municipal Officer Election shall be held on March 1, 2022.',
    },
  ],
  cases: [
    {
      id: 'nm-2022-municipal-judge-declaration',
      office: MUNICIPAL_OFFICER_2026,
      contest: GENERAL,
      expect: [
        { track: 'nonpartisan', opensOn: '2022-01-04', closesOn: '2022-01-04', closesTime: '17:00' },
      ],
      quote:
        'Declaration of Candidacy shall be filed with the Town Clerk on January 4, 2022, between the hours of 9:00 a.m. to 5:00 p.m.',
    },
    {
      id: 'nm-2022-municipal-judge-write-in',
      office: MUNICIPAL_OFFICER_2026,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2022-01-11', closesTime: '17:00' }],
      quote:
        'Write-in candidates shall file a Declaration of Candidacy with the Town Clerk between the hours of 9:00 a.m. to 5:00 p.m. on January 11, 2022.',
    },
  ],
};
