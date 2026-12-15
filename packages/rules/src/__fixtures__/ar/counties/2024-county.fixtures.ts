// The Secretary of State's 2024 election dates: the March 5, 2024 preferential primary, the April 2
// general primary, the November 5 general election and the December 3 county runoff, for a justice
// of the peace (two-year term); the party filing period from noon November 6 to noon November 14,
// 2023, in which independent candidates file their notice, and their petitions circulated from
// February 1 and due at noon May 1, 2024.
// The prosecuting attorneys' nonpartisan general election on March 5, 2024 and its runoff on
// November 5, the dates the calendar publishes for the cycle; their petitions circulated from July
// 23, 2023 and due at noon September 21, 2023, and their filing fee period from 3:00 pm November 6
// to 3:00 pm November 14, 2023.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, electedYear } from './calendars.ts';
import { CRAIGHEAD_JUSTICE_OF_THE_PEACE, PROSECUTOR_DISTRICT_6 } from './offices.ts';

const DATES =
  'MARCH 5, 2024 Preferential Primary Election Ark. Code § 7-7-203(b)(2) APRIL 2, 2024 General Primary Election Ark. Code § 7-7-203(a); (2) NOVEMBER 5, 2024 General Election Ark. Code § 7-5-102 DECEMBER 3, 2024 General Runoff Election (County and Municipal) Ark. Code § 7-5-106';
const PARTY_FILING =
  'NOVEMBER 6, 2023 Party Filing Period Begins at 12:00 Noon Ark. Code § 7-7-203(c)(1)(A), Act 462 of 2023 NOVEMBER 14, 2023 Party Filing Period Ends at 12:00 Noon Ark. Code § 7-7-203(c)(1)(B), Act 462 of 2023';
const INDEPENDENT =
  'BEGIN FILING: INDEPENDENT CANDIDATES Start of the period for a person desiring to have his/her name placed on the ballot as an independent candidate without political party affiliation to file political practices pledge, affidavit of eligibility, and notice of candidacy. Ark. Code § 7-7-103(a)(1) February 1, 2024 - Thursday 90 DAYS PRIOR TO THE DEADLINE FOR FILING PETITIONS AS AN INDEPENDENT CANDIDATE May 1, 2024 – Wednesday DEADLINE FOR INDEPENDENT CANDIDATES TO FILE PETITIONS. 12:00 Noon – Deadline for independent candidates to file petitions and signature collection affidavits with the Secretary of State or county clerk.';

const NONPARTISAN_DATES =
  'MARCH 5, 2024 Preferential Primary Election Ark. Code § 7-7-203(b)(2) Nonpartisan General Election Ark. Code § 7-10-102(b)(1) NOVEMBER 5, 2024 General Election Ark. Code § 7-5-102 Nonpartisan Runoff Election Ark. Code § 7-10-102(c)(2)';
const NONPARTISAN =
  'July 23, 2023 – Sunday 60 DAYS PRIOR TO THE PETITION FILING DEADLINE FOR NONPARTISAN CANDIDATES First day for nonpartisan candidates wishing to file by petition to begin circulating petitions. September 21, 2023 – Thursday 46 DAYS BEFORE BEGINNING OF PARTY FILING PERIOD 12:00 Noon – Deadline for nonpartisan prosecutor and judicial candidates to file petitions for ballot access in the Nonpartisan Election without paying a filing fee. NOVEMBER 6, 2023 Nonpartisan Filing Period Begins at 3:00 pm Ark. Code § 7-10-103(b)(2)(B) NOVEMBER 14, 2023 Nonpartisan Filing Period Ends at 3:00 pm Ark. Code § 7-10-103(b)(2)(B)';

export const fixture: RulesFixture = {
  state: 'AR',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'ar-2024-justice-of-the-peace-contests',
      office: CRAIGHEAD_JUSTICE_OF_THE_PEACE,
      year: 2024,
      expect: electedYear('2024-03-05', '2024-04-02', '2024-11-05', '2024-12-03'),
      quote: DATES,
    },
    {
      id: 'ar-2024-prosecuting-attorney-contests',
      office: PROSECUTOR_DISTRICT_6,
      year: 2024,
      expect: [
        { date: '2024-03-05', kind: 'primary', party: null },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: NONPARTISAN_DATES,
    },
  ],
  cases: [
    {
      id: 'ar-2024-primary-craighead-justice-of-the-peace',
      office: CRAIGHEAD_JUSTICE_OF_THE_PEACE,
      contest: { date: '2024-03-05', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2023-11-06',
          closesOn: '2023-11-14',
          closesTime: '12:00',
        },
      ],
      quote: PARTY_FILING,
    },
    {
      id: 'ar-2024-general-craighead-justice-of-the-peace-independent',
      office: CRAIGHEAD_JUSTICE_OF_THE_PEACE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2023-11-06',
          closesOn: '2023-11-14',
          closesTime: '12:00',
          petitionOpens: '2024-02-01',
          petitionDue: '2024-05-01',
        },
      ],
      quote: `${PARTY_FILING} ${INDEPENDENT}`,
    },
    {
      id: 'ar-2024-primary-prosecuting-attorney-district-6',
      office: PROSECUTOR_DISTRICT_6,
      contest: { date: '2024-03-05', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2023-11-06',
          closesOn: '2023-11-14',
          closesTime: '15:00',
          petitionOpens: '2023-07-23',
          petitionDue: '2023-09-21',
        },
      ],
      quote: NONPARTISAN,
    },
  ],
};
