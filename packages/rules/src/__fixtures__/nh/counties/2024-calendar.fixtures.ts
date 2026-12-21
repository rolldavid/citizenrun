// The state primary of 10 September 2024, its filing period of 5 to 14 June and the general
// election of 5 November, as the Secretary of State's 2024-2025 political calendar publishes them.
// The calendar's filing period is that of "all offices for state primary election", the county
// offices among them (RSA 655:14, 655:15), so every county office type of the fragment has a
// party-primary and an independent case.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2024, electedYear } from './calendars.ts';
import { COUNTY_OFFICES, SHERIFF } from './offices.ts';

const DAYS = 'STATE PRIMARY ELECTION – September 10, 2024 GENERAL ELECTION – November 5, 2024';
const PRIMARY =
  'June 5 - 14 Filing period for all offices for state primary election. RSA 655:14; 652:20 … June 14 5:00 p.m. – Filing a declaration of candidacy or a declaration of intent with the Secretary of State on the last day of the filing period, must be done in person. … Any candidate who wishes to withdraw must do so in writing no later than 5:00 p.m. on the last day of the filing period with the Secretary of State. RSA 655:30';
const INDEPENDENT =
  'June 5 - 14 … Filing period for declarations of intent for all candidates who wish to file nomination papers to run as independents in general election. All candidates filing declarations of intent shall file with the Secretary of State. RSA 655:14-a, 17-a, 17-b, 17-c, 40-45 … September 4 - 5:00 p.m. - Deadline for persons or political organizations to file nomination papers with Secretary of State for general election. RSA 655:43; 652:20';

export const fixture: RulesFixture = {
  state: 'NH',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'nh-2024-contests-sheriff',
      office: SHERIFF,
      year: 2024,
      expect: electedYear('2024-09-10', '2024-11-05'),
      quote: DAYS,
    },
  ],
  cases: COUNTY_OFFICES.flatMap((office) => [
    {
      id: `nh-2024-primary-${office.templateKey}`,
      office,
      contest: { date: '2024-09-10', kind: 'primary' as const, party: 'republican' },
      expect: [
        {
          track: 'party_primary' as const,
          opensOn: '2024-06-05',
          closesOn: '2024-06-14',
          closesTime: '17:00',
          withdrawalDeadline: '2024-06-14',
        },
      ],
      quote: PRIMARY,
    },
    {
      id: `nh-2024-general-${office.templateKey}`,
      office,
      contest: { date: '2024-11-05', kind: 'general' as const, party: null },
      expect: [
        {
          track: 'independent' as const,
          opensOn: '2024-06-05',
          closesOn: '2024-06-14',
          closesTime: '17:00',
          petitionDue: '2024-08-07',
          withdrawalDeadline: '2024-09-04',
        },
      ],
      quote:
        INDEPENDENT +
        ' … ' +
        'August 7 5:00 p.m. - Deadline for persons or political organizations to file nomination papers with supervisors of the checklist for certification for placement on the general election ballot.',
    },
  ]),
};
