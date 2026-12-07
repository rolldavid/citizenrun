// Cascade County's 2026 School Elections Deadlines, posted by its election office: the 5 May 2026
// regular school election under the deadlines of 2025 HB 406.
import type { RulesFixture } from '../../../types.ts';
import { TRUSTEE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title: 'Cascade County, School Elections Information: 2026 School Elections Deadlines',
    url: 'https://cascadecountymt.gov/650/School-Elections-Information',
    retrievedOn: '2026-12-07',
    sha256: '825da989c22531098c77aaf767e52b45341d168023531598f18eb52998378055',
  },
  contests: [
    {
      id: 'mt-2026-school-trustee',
      office: TRUSTEE,
      year: 2026,
      expect: [{ date: '2026-05-05', kind: 'general', party: null }],
      quote: 'Election Day May 5, 2026',
    },
  ],
  cases: [
    {
      id: 'mt-2026-school-trustee-filing',
      office: TRUSTEE,
      contest: { date: '2026-05-05', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: '2025-12-11', closesOn: '2026-02-09' },
        { track: 'write_in', closesOn: '2026-03-02' },
      ],
      quote:
        'Filing Begins December 11, 2025 Filing Ends February 9, 2026 Close of Write-In Filing March 2, 2026',
    },
  ],
};
