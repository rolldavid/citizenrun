// The 2026 no-party primary of 2026-06-09, where the guide lists the Superintendent of Public
// Instruction for an unexpired two-year term (a special election the schedule does not give, so the
// fixture holds its filing dates and no contest), and the school district election window, as the
// Secretary of State's 2026 guide publishes them. January 1 was New Year's Day, so filing opened
// on Friday, January 2 (1-03-05).
import type { RulesFixture } from '../../../types.ts';
import { GUIDE_2026 } from './calendars.ts';
import { SCHOOL_BOARD, SUPERINTENDENT } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'ND',
  source: GUIDE_2026,
  contests: [
    {
      id: 'nd-2026-school-board-date-set-by-board',
      office: SCHOOL_BOARD,
      year: 2026,
      expect: [],
      quote: "School District Elections Between April 1 and June 30, 2026 Set at the discretion … of the school board",
    },
  ],
  cases: [
    {
      id: 'nd-2026-primary-superintendent-petition',
      office: SUPERINTENDENT,
      contest: { date: '2026-06-09', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-01-02',
          closesOn: '2026-04-06',
          closesTime: '16:00',
          petitionOpens: '2026-01-01',
          petitionDue: '2026-04-06',
          withdrawalDeadline: '2026-04-08',
        },
      ],
      quote: "Statewide Non-Partisan Offices Term … Superintendent of Public Instruction … Non-partisan candidates can be placed on the Primary ballot by way of petition only and must collect at least 300 … Earliest Day to Begin Circulating Petitions Thursday, January 1, 2026 … Earliest Day to File Petitions Friday, January 2, 2026 … Last Day to File Petitions 4 p.m., Monday, April 6, 2026 … Last Day a Candidate May Withdraw 4 p.m., Wednesday, April 8, 2026",
    },
    {
      id: 'nd-2026-primary-superintendent-write-in',
      office: SUPERINTENDENT,
      contest: { date: '2026-06-09', kind: 'primary', party: null },
      expect: [{ track: 'write_in', closesOn: '2026-05-19', closesTime: '16:00' }],
      quote: "Last Day to File for Write-In Candidacy 4 p.m., Tuesday, May 19, 2026",
    },
  ],
};
