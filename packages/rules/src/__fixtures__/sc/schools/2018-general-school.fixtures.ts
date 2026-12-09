// The 2018 cycle: the State Superintendent of Education's primaries, runoffs and general, the party
// filing of 16 to 30 March (S.C. Code § 7-11-15), the petition due 15 July moved to Monday 16 July
// (§ 7-13-351), and the nonpartisan statement of candidacy due 15 August (§ 7-13-352). The State
// Election Commission's calendar as Abbeville County publishes it.
import type { RulesFixture } from '../../../types.ts';
import { CHARLESTON_TRUSTEE, SUPERINTENDENT } from './offices.ts';

const ELECTIONS =
  'June 12 Statewide Primaries. Polls open 7:00 a.m. until 7:00 p.m. … June 26 Primary Runoffs. Polls open 7:00 a.m. until 7:00 p.m. … November 6 General Election Day. Polls open 7:00 a.m. until 7:00 p.m.';
const PARTY_FILING =
  'March 16 12:00 noon Filing opens for candidates seeking political party nominations for: Governor Secretary of State State Treasurer Attorney General Comptroller General State Superintendent of Education … March 30 12:00 noon Candidate filing closes';
const PETITION =
  'July 16 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot';
const NONPARTISAN =
  'August 15 12:00 noon … d) Deadline for nonpartisan candidates to file and be certified for General Election ballot (actual filing deadlines for some non-partisan offices could differ according to local legislation)';

export const fixture: RulesFixture = {
  state: 'SC',
  source: {
    title: 'South Carolina State Election Commission: 2018 Election Calendar (November 21, 2017), as published by Abbeville County',
    url: 'https://abbevillecountysc.com/wp-content/uploads/2018/04/2018-election-calendar-2017-11-21.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'd8592ce2fb36ee9f420b763787461f4b78b6d1d0241f58d9bac31562e3afa1d0',
  },
  contests: [
    {
      id: 'sc-2018-contests-superintendent',
      office: SUPERINTENDENT,
      year: 2018,
      expect: [
        { date: '2018-06-12', kind: 'primary', party: 'democratic' },
        { date: '2018-06-12', kind: 'primary', party: 'republican' },
        { date: '2018-06-26', kind: 'primary_runoff', party: 'democratic' },
        { date: '2018-06-26', kind: 'primary_runoff', party: 'republican' },
        { date: '2018-11-06', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
    {
      id: 'sc-2018-contests-trustee',
      office: CHARLESTON_TRUSTEE,
      year: 2018,
      expect: [{ date: '2018-11-06', kind: 'general', party: null }],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'sc-2018-primary-superintendent',
      office: SUPERINTENDENT,
      contest: { date: '2018-06-12', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', opensOn: '2018-03-16', closesOn: '2018-03-30', closesTime: '12:00' },
      ],
      quote: PARTY_FILING,
    },
    {
      id: 'sc-2018-general-superintendent',
      office: SUPERINTENDENT,
      contest: { date: '2018-11-06', kind: 'general', party: null },
      expect: [
        { track: 'independent', closesOn: '2018-07-16', petitionDue: '2018-07-16', closesTime: '12:00' },
      ],
      quote: PETITION,
    },
    {
      id: 'sc-2018-general-trustee',
      office: CHARLESTON_TRUSTEE,
      contest: { date: '2018-11-06', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2018-08-15', closesTime: '12:00' }],
      quote: NONPARTISAN,
    },
  ],
};
