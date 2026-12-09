// The 2022 cycle: the State Superintendent of Education's primaries, runoffs and general, the party
// filing of 16 to 30 March (S.C. Code § 7-11-15), the petition due 15 July (§ 7-13-351) and the
// nonpartisan statement of candidacy due 15 August (§ 7-13-352). The State Election Commission's
// calendar as Greenville County's voter registration and elections office publishes it.
import type { RulesFixture } from '../../../types.ts';
import { CHARLESTON_TRUSTEE, SUPERINTENDENT } from './offices.ts';

const ELECTIONS =
  'June 14 Statewide Primaries. Polls open 7:00 a.m. until 7:00 p.m. … June 28 Primary Runoffs. Polls open 7:00 a.m. until 7:00 p.m. … November 8 General Election Day. Polls open 7:00 a.m. until 7:00 p.m.';
const PARTY_FILING =
  'March 16 12:00 noon Filing opens for candidates seeking political party nominations for: • Governor • Secretary of State • State Treasurer • Attorney General • Comptroller General • State Superintendent of Education … March 30 12:00 noon Candidate filing closes.';
const PETITION =
  'July 15 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot.';
const NONPARTISAN =
  'August 15 12:00 noon … d) Deadline for nonpartisan candidates to file and be certified for General Election ballot (actual filing deadlines for some non-partisan offices could differ according to local legislation).';

export const fixture: RulesFixture = {
  state: 'SC',
  source: {
    title: 'South Carolina State Election Commission: 2022 Election Calendar (October 21, 2022), as published by Greenville County',
    url: 'https://greenvillecountysc.gov/VoterRegistration/pdf/2022ElectionCalendarscVOTES.pdf',
    retrievedOn: '2026-12-08',
    sha256: '793d54f58ca8667b4bbe7820bbebe442b397774d2a79b9c67736a551551d3ec7',
  },
  contests: [
    {
      id: 'sc-2022-contests-superintendent',
      office: SUPERINTENDENT,
      year: 2022,
      expect: [
        { date: '2022-06-14', kind: 'primary', party: 'democratic' },
        { date: '2022-06-14', kind: 'primary', party: 'republican' },
        { date: '2022-06-28', kind: 'primary_runoff', party: 'democratic' },
        { date: '2022-06-28', kind: 'primary_runoff', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
    {
      id: 'sc-2022-contests-trustee',
      office: CHARLESTON_TRUSTEE,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'general', party: null }],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'sc-2022-primary-superintendent',
      office: SUPERINTENDENT,
      contest: { date: '2022-06-14', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', opensOn: '2022-03-16', closesOn: '2022-03-30', closesTime: '12:00' },
      ],
      quote: PARTY_FILING,
    },
    {
      id: 'sc-2022-general-superintendent',
      office: SUPERINTENDENT,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        { track: 'independent', closesOn: '2022-07-15', petitionDue: '2022-07-15', closesTime: '12:00' },
      ],
      quote: PETITION,
    },
    {
      id: 'sc-2022-general-trustee',
      office: CHARLESTON_TRUSTEE,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2022-08-15', closesTime: '12:00' }],
      quote: NONPARTISAN,
    },
  ],
};
