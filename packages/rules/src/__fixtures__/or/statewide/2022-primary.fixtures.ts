// The May 17, 2022 primary as the 2022 State Candidate Manual's filing tables publish it. The
// manual opened the window for state senators and representatives on January 1, 2022, after the
// delayed census data, so their cases state no first day.
import type { RulesFixture } from '../../../types.ts';
import { MANUAL_2022 } from './calendars.ts';
import { GOVERNOR, LABOR_COMMISSIONER, LEGISLATORS } from './offices.ts';

const PRIMARY = { date: '2022-05-17', kind: 'primary', party: 'republican' } as const;
const PARTISAN =
  'First Day to File September 9, 2021* June 1, 2022 June 1, 2022 June 1, 2022 *Due to the delay in receiving 2020 U.S. Census redistricting data, offices of US Representative, State Senator and State Representative cannot file for office until January 1, 2022. Last Day to File March 8, 2022 August 30, 2022 August 30, 2022 August 30, 2022 Last Day to Withdraw March 11, 2022 September 2, 2022 September 2, 2022 September 2, 2022';
const NONPARTISAN =
  'First Day to File September 9, 2021 June 1, 2022 Last Day to File March 8, 2022 August 30, 2022 Last Day to Withdraw March 11, 2022 September 2, 2022';

export const fixture: RulesFixture = {
  state: 'OR',
  source: MANUAL_2022,
  contests: [],
  cases: [
    {
      id: 'or-2022-primary-governor-declaration',
      office: GOVERNOR,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary',
          opensOn: '2021-09-09',
          closesOn: '2022-03-08',
          withdrawalDeadline: '2022-03-11',
        },
      ],
      quote: PARTISAN,
    },
    ...LEGISLATORS.map(([name, office]) => ({
      id: `or-2022-primary-${name}-declaration`,
      office,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary' as const,
          closesOn: '2022-03-08',
          withdrawalDeadline: '2022-03-11',
        },
      ],
      quote: PARTISAN,
    })),
    {
      id: 'or-2022-primary-labor-commissioner-declaration',
      office: LABOR_COMMISSIONER,
      contest: { date: '2022-05-17', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2021-09-09',
          closesOn: '2022-03-08',
          withdrawalDeadline: '2022-03-11',
        },
      ],
      quote: NONPARTISAN,
    },
  ],
};
