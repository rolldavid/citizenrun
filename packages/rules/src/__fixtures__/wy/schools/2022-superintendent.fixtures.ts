// The 2022 primary of 2022-08-16 and general of 2022-11-08 for the Superintendent of Public
// Instruction: the application for nomination's window of W.S. 22-5-209, 96 to 81 days before the
// primary (2022-05-12 to 2022-05-27), and the independent candidates' petitions, filed not less than
// seventy days before the general (22-5-307; seventy-one days by 22-2-110(b)(ii): 2022-08-29), as
// the Secretary of State's calendar publishes them.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2022 } from './calendars.ts';
import { SUPERINTENDENT } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2022,
  contests: [],
  cases: [
    {
      id: 'wy-2022-primary-superintendent-application',
      office: SUPERINTENDENT,
      contest: { date: '2022-08-16', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', opensOn: '2022-05-12', closesOn: '2022-05-27' }],
      quote:
        'Thu May 12, 2022 Candidate Filing - Primary Election (Begins; ends at 5:00 PM, Fri, May 27th) Candidate Filing - Applications for nomination for primary election. W.S. 22-5-209',
    },
    {
      id: 'wy-2022-general-superintendent-independent',
      office: SUPERINTENDENT,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2022-08-29' }],
      quote:
        'Mon Aug 29, 2022 Independent Candidate Filing (Deadline) Independent Candidate petitions for nomination. 5,418 signatures of registered voters required for statewide races (not less than 2% of the total votes cast for U.S. House of Representatives in the last general election, W.S. 22-5-304). W.S. 22-5-307',
    },
  ],
};
