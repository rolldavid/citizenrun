// The Superintendent of Public Instruction's write-in certificate for the general election of
// 2024-11-05, as the Secretary of State's 2024 calendar publishes it.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { SUPERINTENDENT } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2024,
  contests: [
  ],
  cases: [
    {
      id: 'nd-2024-general-superintendent-write-in',
      office: SUPERINTENDENT,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2024-10-15', closesTime: '16:00' }],
      quote: "Last day to file Congressional, Statewide, or Judicial District … Certificate of Write-In Candidacy ........................... 4:00 p.m., Tuesday, October 15, 2024",
    },
  ],
};
