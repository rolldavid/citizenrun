// The November 8, 2022 general: the 2022 State Candidate Manual's window for minor-party and
// individual- or assembly-of-electors certificates of nomination, and their last day to withdraw.
import type { RulesFixture } from '../../../types.ts';
import { MANUAL_2022 } from './calendars.ts';
import { GOVERNOR_YEAR, LEGISLATORS } from './offices.ts';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const QUOTE =
  'First Day to File September 9, 2021* June 1, 2022 June 1, 2022 June 1, 2022 *Due to the delay in receiving 2020 U.S. Census redistricting data, offices of US Representative, State Senator and State Representative cannot file for office until January 1, 2022. Last Day to File March 8, 2022 August 30, 2022 August 30, 2022 August 30, 2022 Last Day to Withdraw March 11, 2022 September 2, 2022 September 2, 2022 September 2, 2022';

export const fixture: RulesFixture = {
  state: 'OR',
  source: MANUAL_2022,
  contests: [],
  cases: [...GOVERNOR_YEAR, ...LEGISLATORS].map(([name, office]) => ({
    id: `or-2022-general-${name}-certificate`,
    office,
    contest: GENERAL,
    expect: [
      {
        track: 'independent',
        opensOn: '2022-06-01',
        closesOn: '2022-08-30',
        petitionDue: '2022-08-30',
        withdrawalDeadline: '2022-09-02',
      },
    ],
    quote: QUOTE,
  })),
};
