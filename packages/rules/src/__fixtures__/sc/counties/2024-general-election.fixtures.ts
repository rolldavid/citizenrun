// The State Election Commission's 2024 calendar: the June 11 primaries, the June 25 runoffs and the
// November 5 general election, at which each county elects its sheriff and coroner. March 30, 2024
// was a Saturday, so the party candidates' filing period closed at noon on Monday, April 1
// (7-11-15(A)); petitions were due by noon on Monday, July 15.
import type { RulesFixture } from '../../../types.ts';
import { SEC_2024, electionYear } from './calendars.ts';
import { CORONER, SHERIFF } from './offices.ts';

const FILING =
  'March 16 12:00 noon Filing opens for candidates seeking political party nominations for: ... April 1 12:00 noon Candidate filing closes.';
const PETITION =
  'July 15 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot.';

export const fixture: RulesFixture = {
  state: 'SC',
  source: SEC_2024,
  contests: [
    {
      id: 'sc-2024-county-sheriff-contests',
      office: SHERIFF,
      year: 2024,
      expect: electionYear('2024-06-11', '2024-06-25', '2024-11-05'),
      quote:
        'June 11 Statewide Primaries. Polls open 7:00 a.m. until 7:00 p.m. ... June 25 Primary Runoffs. Polls open 7:00 a.m. until 7:00 p.m. ... November 5 General Election Day. Polls open 7:00 a.m. until 7:00 p.m.',
    },
  ],
  cases: [
    {
      id: 'sc-2024-county-sheriff-party-primary',
      office: SHERIFF,
      contest: { date: '2024-06-11', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', opensOn: '2024-03-16', closesOn: '2024-04-01', closesTime: '12:00' },
      ],
      quote: FILING,
    },
    {
      id: 'sc-2024-county-sheriff-independent',
      office: SHERIFF,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2024-07-15', closesTime: '12:00' }],
      quote: PETITION,
    },
    {
      id: 'sc-2024-county-coroner-party-primary',
      office: CORONER,
      contest: { date: '2024-06-11', kind: 'primary', party: 'democratic' },
      expect: [
        { track: 'party_primary', opensOn: '2024-03-16', closesOn: '2024-04-01', closesTime: '12:00' },
      ],
      quote: FILING,
    },
    {
      id: 'sc-2024-county-coroner-independent',
      office: CORONER,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'independent', closesOn: '2024-07-15', closesTime: '12:00' }],
      quote: PETITION,
    },
  ],
};
