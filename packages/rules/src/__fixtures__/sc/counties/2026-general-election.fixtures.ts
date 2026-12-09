// The State Election Commission's 2026 calendar: the June 9 primaries, the June 23 runoffs and the
// November 3 general election, with county council seats, county officers and the solicitors of
// circuits 3, 5, 6, 12, 13 and 15 on the ballot; party candidates filed from noon on March 16 to
// noon on Monday, March 30, and petitions were due by noon on Wednesday, July 15.
import type { RulesFixture } from '../../../types.ts';
import { SEC_2026, electionYear } from './calendars.ts';
import { AUDITOR, COUNCIL, SOLICITOR_13, SUPERVISOR, TREASURER } from './offices.ts';
import type { FixtureOffice } from './offices.ts';

const FILING =
  'March 16 12:00 noon Filing opens for candidates seeking political party nominations for: ... Various countywide and less than countywide offices ... March 30 12:00 noon Candidate filing closes.';
const PETITION =
  'July 15 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot.';

function filerCases(name: string, office: FixtureOffice): RulesFixture['cases'] {
  return [
    {
      id: `sc-2026-${name}-party-primary`,
      office,
      contest: { date: '2026-06-09', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', opensOn: '2026-03-16', closesOn: '2026-03-30', closesTime: '12:00' },
      ],
      quote: FILING,
    },
    {
      id: `sc-2026-${name}-independent`,
      office,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2026-07-15', closesTime: '12:00' }],
      quote: PETITION,
    },
  ];
}

export const fixture: RulesFixture = {
  state: 'SC',
  source: SEC_2026,
  contests: [
    {
      id: 'sc-2026-county-council-contests',
      office: COUNCIL,
      year: 2026,
      expect: electionYear('2026-06-09', '2026-06-23', '2026-11-03'),
      quote:
        'June 9 Statewide Primaries. Polls open 7:00 a.m. until 7:00 p.m. ... June 23 Primary Runoffs. Polls open 7:00 a.m. until 7:00 p.m. ... November 3 General Election Day. Polls open 7:00 a.m. until 7:00 p.m.',
    },
  ],
  cases: [
    ...filerCases('county-council', COUNCIL),
    ...filerCases('county-supervisor', SUPERVISOR),
    ...filerCases('county-treasurer', TREASURER),
    ...filerCases('county-auditor', AUDITOR),
    ...filerCases('solicitor-13', SOLICITOR_13),
  ],
};
