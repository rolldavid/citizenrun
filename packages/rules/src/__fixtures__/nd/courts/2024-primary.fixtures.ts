// The judicial offices' no-party primary of 2024-06-11, as the Secretary of State's 2024 calendar
// publishes the state candidates' petition window, withdrawal deadline and write-in certificate
// deadline (PIPE-rules-fixtures).
// January 1 was New Year's Day, so filing opened on Tuesday, January 2 (1-03-05).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024 } from './calendars.ts';
import { EAST_CENTRAL_8 } from './offices.ts';

const TRACK_QUOTE =
  "Earliest day to begin circulating petitions ................................ Monday, January 1, 2024 … Earliest day to file petitions ................................................... Tuesday, January 2, 2024* … Last day to file petitions ................................................ 4:00 p.m., Monday, April 8, 2024 … *The first day to file petitions falls on a state holiday making the next business day the first permissible filing day. … Last day a candidate may withdraw ........................4:00 p.m., Wednesday, April 10, 2024 … Last day to file Congressional, Statewide, or Judicial District … Certificate of Write-In Candidacy ................................. 4:00 p.m., Tuesday, May 21, 2024";

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2024,
  contests: [],
  cases: [
    {
      id: 'nd-2024-primary-district-judge-east-central-8',
      office: EAST_CENTRAL_8,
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
        { track: 'write_in', closesOn: '2024-05-21', closesTime: '16:00' },
      ],
      quote: TRACK_QUOTE,
    },
  ],
};
