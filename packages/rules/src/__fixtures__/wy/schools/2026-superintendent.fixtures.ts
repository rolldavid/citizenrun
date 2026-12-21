// The 2026 primary of 2026-08-18 and general of 2026-11-03 for the Superintendent of Public
// Instruction: the application for nomination's window of W.S. 22-5-209, 96 to 81 days before the
// primary (2026-05-14 to 2026-05-29), and the independent candidates' petitions, filed not less than
// seventy days before the general (22-5-307; seventy-one days by 22-2-110(b)(ii): 2026-08-24), as
// the Secretary of State's calendar publishes them.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026 } from './calendars.ts';
import { SUPERINTENDENT } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'WY',
  source: CALENDAR_2026,
  contests: [],
  cases: [
    {
      id: 'wy-2026-primary-superintendent-application',
      office: SUPERINTENDENT,
      contest: { date: '2026-08-18', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', opensOn: '2026-05-14', closesOn: '2026-05-29' }],
      quote:
        'Thu May 14, 2026 Candidate Filing - Primary Election (Begins; ends at 5:00 PM, Fri, May 29) Candidate Filing - Applications for nomination for primary election. W.S. 22-5-209',
    },
    {
      id: 'wy-2026-general-superintendent-independent',
      office: SUPERINTENDENT,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2026-08-24' }],
      quote:
        'Mon Aug 24, 2026 … Independent Candidate Filing (Deadline) Independent Candidate petitions for nomination. Signatures (not less than 2% of the total votes cast for U.S. House of Representatives in the last general election) of registered voters required for statewide races. W.S. 22-5-304; W.S. 22-5-307',
    },
  ],
};
