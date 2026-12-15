// The November 6, 2018 general as the Secretary of State's 2018 timeline publishes the certificate
// of nomination's window (the 15th day after the primary to the 70th before the general, ORS
// 249.722) and the last day to withdraw (the 67th).
import type { RulesFixture } from '../../../types.ts';
import { TIMELINE_2018 } from './calendars.ts';
import { GOVERNOR_YEAR, LEGISLATORS } from './offices.ts';

const GENERAL = { date: '2018-11-06', kind: 'general', party: null } as const;
const QUOTE =
  'Begins: May 30, 2018 249.722 Last Day: August 28, 2018 249.722 Withdrawal: August 31, 2018 249.180';

export const fixture: RulesFixture = {
  state: 'OR',
  source: TIMELINE_2018,
  contests: [],
  cases: [...GOVERNOR_YEAR, ...LEGISLATORS].map(([name, office]) => ({
    id: `or-2018-general-${name}-certificate`,
    office,
    contest: GENERAL,
    expect: [
      {
        track: 'independent',
        opensOn: '2018-05-30',
        closesOn: '2018-08-28',
        petitionDue: '2018-08-28',
        withdrawalDeadline: '2018-08-31',
      },
    ],
    quote: QUOTE,
  })),
};
