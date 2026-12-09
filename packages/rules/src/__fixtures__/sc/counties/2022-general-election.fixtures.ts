// The State Election Commission's 2022 calendar: the June 14 primaries, the June 28 runoffs and the
// November 8 general election, with county council seats and the solicitors of circuits 3, 5, 6,
// 12, 13 and 15 on the ballot; party candidates filed from noon on March 16 to noon on Wednesday,
// March 30, and petitions were due by noon on Friday, July 15.
import type { RulesFixture } from '../../../types.ts';
import { SEC_2022, electionYear } from './calendars.ts';
import { COUNCIL, SOLICITOR_13 } from './offices.ts';

const FILING =
  'March 16 12:00 noon Filing opens for candidates seeking political party nominations for: ... Solicitor (circuits 3, 5, 6, 12, 13, 15) ... March 30 12:00 noon Candidate filing closes.';
const PETITION =
  'July 15 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot.';

export const fixture: RulesFixture = {
  state: 'SC',
  source: SEC_2022,
  contests: [
    {
      id: 'sc-2022-county-council-contests',
      office: COUNCIL,
      year: 2022,
      expect: electionYear('2022-06-14', '2022-06-28', '2022-11-08'),
      quote:
        'June 14 Statewide Primaries. Polls open 7:00 a.m. until 7:00 p.m. ... June 28 Primary Runoffs. Polls open 7:00 a.m. until 7:00 p.m. ... November 8 General Election Day. Polls open 7:00 a.m. until 7:00 p.m.',
    },
  ],
  cases: [
    {
      id: 'sc-2022-county-council-party-primary',
      office: COUNCIL,
      contest: { date: '2022-06-14', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', opensOn: '2022-03-16', closesOn: '2022-03-30', closesTime: '12:00' },
      ],
      quote: FILING,
    },
    {
      id: 'sc-2022-county-council-independent',
      office: COUNCIL,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2022-07-15', closesTime: '12:00' }],
      quote: PETITION,
    },
    {
      id: 'sc-2022-solicitor-13-party-primary',
      office: SOLICITOR_13,
      contest: { date: '2022-06-14', kind: 'primary', party: 'democratic' },
      expect: [
        { track: 'party_primary', opensOn: '2022-03-16', closesOn: '2022-03-30', closesTime: '12:00' },
      ],
      quote: FILING,
    },
    {
      id: 'sc-2022-solicitor-13-independent',
      office: SOLICITOR_13,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2022-07-15', closesTime: '12:00' }],
      quote: PETITION,
    },
  ],
};
