// The judicial offices' no-party primary of 2022-06-14, as the Secretary of State's 2022 calendar
// publishes the state candidates' petition window, withdrawal deadline and write-in certificate
// deadline (PIPE-rules-fixtures).
// January 1 fell on a Saturday, so filing opened on Monday, January 3 (1-03-05).
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { EAST_CENTRAL_2, SUPREME } from './offices.ts';

const TRACK_QUOTE =
  "Earliest day to begin circulating petitions .............................. Saturday, January 1, 2022 … Earliest day to file petitions .................................................... Monday, January 3, 2022* … Last day to file petitions .............................................. 4:00 p.m., Monday, April 11, 2022 … *The first day to file petitions falls on a Saturday making the next business day the first permissible filing day. … Last day a candidate may withdraw ........................4:00 p.m., Wednesday, April 13, 2022 … Last day to file Congressional, Statewide, or Judicial District … Certificate of Write-In Candidacy ................................. 4:00 p.m., Tuesday, May 24, 2022";

export const fixture: RulesFixture = {
  state: 'ND',
  source: CALENDAR_2022,
  contests: [],
  cases: [
    {
      id: 'nd-2022-primary-supreme-court-justice',
      office: SUPREME,
      contest: { date: '2022-06-14', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2022-01-03',
          closesOn: '2022-04-11',
          closesTime: '16:00',
          petitionOpens: '2022-01-01',
          petitionDue: '2022-04-11',
          withdrawalDeadline: '2022-04-13',
        },
        { track: 'write_in', closesOn: '2022-05-24', closesTime: '16:00' },
      ],
      quote: TRACK_QUOTE,
    },
    {
      id: 'nd-2022-primary-district-judge-east-central-2',
      office: EAST_CENTRAL_2,
      contest: { date: '2022-06-14', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2022-01-03',
          closesOn: '2022-04-11',
          closesTime: '16:00',
          petitionOpens: '2022-01-01',
          petitionDue: '2022-04-11',
          withdrawalDeadline: '2022-04-13',
        },
        { track: 'write_in', closesOn: '2022-05-24', closesTime: '16:00' },
      ],
      quote: TRACK_QUOTE,
    },
  ],
};
