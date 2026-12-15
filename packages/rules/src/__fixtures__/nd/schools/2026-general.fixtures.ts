// The Superintendent of Public Instruction's write-in certificate for the general election of
// 2026-11-03, as the Secretary of State's 2026 guide publishes it.
import type { RulesFixture } from '../../../types.ts';
import { GUIDE_2026 } from './calendars.ts';
import { SUPERINTENDENT } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'ND',
  source: GUIDE_2026,
  contests: [
  ],
  cases: [
    {
      id: 'nd-2026-general-superintendent-write-in',
      office: SUPERINTENDENT,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2026-10-13', closesTime: '16:00' }],
      quote: "Last Day to File for Write-In Candidacy 4 p.m., Tuesday, October 13, 2026",
    },
  ],
};
