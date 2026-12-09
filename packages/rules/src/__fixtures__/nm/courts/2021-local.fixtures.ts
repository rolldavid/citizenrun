// The Secretary of State's 2021 Regular Local Election Candidate Guide: the election day and the
// filing days of the municipal judges elected at the regular local election (NMSA 1978, § 35-14-4(A)).
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_LOCAL_2025, MUNICIPAL_LOCAL_EVERY } from './offices.ts';

const GENERAL = { date: '2021-11-02', kind: 'general', party: null } as const;
const ELECTION_DAY = 'November 2, 2021: ELECTION DAY';

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'New Mexico Secretary of State: 2021 Regular Local Election Candidate Guide',
    url: 'https://www.sos.nm.gov/wp-content/uploads/2021/08/2021_RLE-Canddate_Guide.pdf',
    retrievedOn: '2026-12-07',
    sha256: '336a2aca863a9132a695c8faf7b5ef96c724f5579e200d8105e8c168988ab37e',
  },
  contests: [
    {
      id: 'nm-2021-municipal-judge-local-2025-elections',
      office: MUNICIPAL_LOCAL_2025,
      year: 2021,
      expect: [GENERAL],
      quote: ELECTION_DAY,
    },
    {
      id: 'nm-2021-municipal-judges-local-every-elections',
      office: MUNICIPAL_LOCAL_EVERY,
      year: 2021,
      expect: [GENERAL],
      quote: ELECTION_DAY,
    },
  ],
  cases: [
    {
      id: 'nm-2021-municipal-judge-declaration',
      office: MUNICIPAL_LOCAL_2025,
      contest: GENERAL,
      expect: [{ track: 'nonpartisan', opensOn: '2021-08-24', closesOn: '2021-08-24' }],
      quote: 'August 24, 2021: CANDIDATE FILING DAY',
    },
    {
      id: 'nm-2021-municipal-judge-write-in',
      office: MUNICIPAL_LOCAL_2025,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2021-08-31', closesTime: '17:00' }],
      quote:
        'August 31, 2021: A person desiring to be a write-in candidate for an office shall file with the proper filing officer a declaration of candidacy. The declaration shall be filed between 9:00 a.m. and 5:00 p.m. on the sixty-third (63) day preceding the date of the election.',
    },
  ],
};
