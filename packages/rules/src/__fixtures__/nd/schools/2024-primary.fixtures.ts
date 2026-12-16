// The Superintendent of Public Instruction's no-party primary of 2024-06-11 and the school district
// election window, as the Secretary of State's 2024 calendar publishes them. January 1 was New
// Year's Day, so filing opened on Tuesday, January 2 (1-03-05).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { SCHOOL_BOARD, SUPERINTENDENT } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'nd-2024-superintendent-of-public-instruction',
      office: SUPERINTENDENT,
      year: 2024,
      expect: [
        { date: '2024-06-11', kind: 'primary', party: null },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: "June Election .......................................................................................... Tuesday, June 11, 2024 … General Election .............................................................................. Tuesday, November 5, 2024 … Superintendent of Public Instruction (statewide) ........................................................................... 4 year term",
    },
    {
      id: 'nd-2024-school-board-date-set-by-board',
      office: SCHOOL_BOARD,
      year: 2024,
      expect: [],
      quote: "School District Elections......................................................... Between April 1 and June 30, 2024 … Set at the discretion of the school board",
    },
  ],
  cases: [
    {
      id: 'nd-2024-primary-superintendent-petition',
      office: SUPERINTENDENT,
      contest: { date: '2024-06-11', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2024-01-02',
          closesOn: '2024-04-08',
          closesTime: '16:00',
          petitionOpens: '2024-01-01',
          petitionDue: '2024-04-08',
          withdrawalDeadline: '2024-04-10',
        },
      ],
      quote: "Earliest day to begin circulating petitions ................................ Monday, January 1, 2024 … Earliest day to file petitions ................................................... Tuesday, January 2, 2024* … Last day to file petitions ................................................ 4:00 p.m., Monday, April 8, 2024 … *The first day to file petitions falls on a state holiday making the next business day the first permissible filing day. … Last day a candidate may withdraw ........................4:00 p.m., Wednesday, April 10, 2024",
    },
    {
      id: 'nd-2024-primary-superintendent-write-in',
      office: SUPERINTENDENT,
      contest: { date: '2024-06-11', kind: 'primary', party: null },
      expect: [{ track: 'write_in', closesOn: '2024-05-21', closesTime: '16:00' }],
      quote: "Last day to file Congressional, Statewide, or Judicial District … Certificate of Write-In Candidacy ................................. 4:00 p.m., Tuesday, May 21, 2024",
    },
  ],
};
