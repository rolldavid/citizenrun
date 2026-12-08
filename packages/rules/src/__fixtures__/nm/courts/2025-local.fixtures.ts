// The Secretary of State's 2025 Regular Local Election Candidate Guide: the election day and the
// filing days of the municipal judges elected at the regular local election (NMSA 1978, § 35-14-4(A)).
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_LOCAL_2025, MUNICIPAL_LOCAL_EVERY } from './offices.ts';

const GENERAL = { date: '2025-11-04', kind: 'general', party: null } as const;
const ELECTION_DAY = 'November 4, 2025: ELECTION DAY';

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'New Mexico Secretary of State: 2025 Regular Local Election Candidate Guide',
    url: 'https://www.sos.nm.gov/wp-content/uploads/2025/08/2025-Regular-Local-Election-Candidate-Guide.pdf',
    retrievedOn: '2026-12-07',
    sha256: '6171458844e1099b982cbce356c5acb6d0b079b41411b6cd8de3e3818f04b954',
  },
  contests: [
    {
      id: 'nm-2025-municipal-judge-local-2025-elections',
      office: MUNICIPAL_LOCAL_2025,
      year: 2025,
      expect: [GENERAL],
      quote: ELECTION_DAY,
    },
    {
      id: 'nm-2025-municipal-judges-local-every-elections',
      office: MUNICIPAL_LOCAL_EVERY,
      year: 2025,
      expect: [GENERAL],
      quote: ELECTION_DAY,
    },
  ],
  cases: [
    {
      id: 'nm-2025-municipal-judge-declaration',
      office: MUNICIPAL_LOCAL_2025,
      contest: GENERAL,
      expect: [
        { track: 'nonpartisan', opensOn: '2025-08-26', closesOn: '2025-08-26', closesTime: '17:00' },
      ],
      quote: 'When to file August 26, 2025, between 9:00 a.m. and 5:00 p.m.',
    },
    {
      id: 'nm-2025-municipal-judge-write-in',
      office: MUNICIPAL_LOCAL_2025,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2025-09-02', closesTime: '17:00' }],
      quote: 'When to file September 2, 2025, between 9:00 a.m. and 5:00 p.m.',
    },
  ],
};
