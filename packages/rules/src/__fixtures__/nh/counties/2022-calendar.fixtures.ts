// The state primary of 13 September 2022, its filing period of 1 to 10 June and the general
// election of 8 November, as the Secretary of State's 2022-2023 political calendar publishes them.
// The calendar's filing period is that of "all offices for state primary election", the county
// offices among them (RSA 655:14, 655:15), so every county office type of the fragment has a
// party-primary and an independent case.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022, electedYear } from './calendars.ts';
import { COUNTY_OFFICES, SHERIFF } from './offices.ts';

const DAYS =
  'September 13- State Primary Election Day. Voters may register at the polls on election day. RSA 653:8; 654:7-a, 7-b … November 8 State General Election Day. Voters may register at the polls on election day. RSA 653:7; 654:7-a, 7-b';
const PRIMARY =
  'June 1-10 Filing period for all offices for state primary election. RSA 655:14; 652:20 … June 10 5:00 p.m. If a person must file a declaration of candidacy or a declaration of intent with the Secretary of State and is filing on the last day of the filing period, he or she must do so in person. … Any candidate who wishes to withdraw must do so in writing no later than 5:00 p.m. on the last day of the filing period with the Secretary of State. RSA 655:30';
const INDEPENDENT =
  'June 1-10 … Filing period for declarations of intent for all candidates who wish to file nomination papers to run as independents in general election. All candidates filing declarations of intent shall file with the Secretary of State. RSA 655:14-a, 17-a, 17-b, 17-c, 40-45 … September 7 5:00 p.m. - Deadline for persons or political organizations to file nomination papers with Secretary of State for general election.';

export const fixture: RulesFixture = {
  state: 'NH',
  source: CALENDAR_2022,
  contests: [
    {
      id: 'nh-2022-contests-sheriff',
      office: SHERIFF,
      year: 2022,
      expect: electedYear('2022-09-13', '2022-11-08'),
      quote: DAYS,
    },
  ],
  cases: COUNTY_OFFICES.flatMap((office) => [
    {
      id: `nh-2022-primary-${office.templateKey}`,
      office,
      contest: { date: '2022-09-13', kind: 'primary' as const, party: 'republican' },
      expect: [
        {
          track: 'party_primary' as const,
          opensOn: '2022-06-01',
          closesOn: '2022-06-10',
          closesTime: '17:00',
          withdrawalDeadline: '2022-06-10',
        },
      ],
      quote: PRIMARY,
    },
    {
      id: `nh-2022-general-${office.templateKey}`,
      office,
      contest: { date: '2022-11-08', kind: 'general' as const, party: null },
      expect: [
        {
          track: 'independent' as const,
          opensOn: '2022-06-01',
          closesOn: '2022-06-10',
          closesTime: '17:00',
          petitionDue: '2022-08-10',
          withdrawalDeadline: '2022-09-07',
        },
      ],
      quote:
        INDEPENDENT +
        ' … ' +
        'August 10 5:00 p.m. Deadline for persons or political organizations to file nomination papers with supervisors of the checklist for certification for placement on the general election ballot.',
    },
  ]),
};
