// The 2026 cycle: the State Superintendent of Education's primaries, runoffs and general, the party
// filing of 16 to 30 March (S.C. Code § 7-11-15 before 2026 Act No. 137), the petition due 15 July
// (§ 7-13-351), and the nonpartisan statement of candidacy due 15 August, a Saturday, moved to
// Monday 17 August (§ 7-13-352).
import type { RulesFixture } from '../../../types.ts';
import { CHARLESTON_TRUSTEE, SUPERINTENDENT } from './offices.ts';

const ELECTIONS =
  'June 9 Statewide Primaries. Polls open 7:00 a.m. until 7:00 p.m. … June 23 Primary Runoffs. Polls open 7:00 a.m. until 7:00 p.m. … November 3 General Election Day. Polls open 7:00 a.m. until 7:00 p.m.';
const PARTY_FILING =
  'March 16 12:00 noon Filing opens for candidates seeking political party nominations for: • Governor • Secretary of State • State Treasurer • Attorney General • Comptroller General • State Superintendent of Education … March 30 12:00 noon Candidate filing closes.';
const PETITION =
  'July 15 12:00 noon Deadline to submit petition to appropriate election official for name to be placed on General Election ballot.';
const NONPARTISAN =
  'August 17 12:00 noon … d) Deadline for nonpartisan candidates to file and be certified for General Election ballot (actual filing deadlines for some non-partisan offices could differ according to local legislation).';

export const fixture: RulesFixture = {
  state: 'SC',
  source: {
    title: 'South Carolina State Election Commission: 2026 Election Calendar (August 31, 2026)',
    url: 'https://scvotes.gov/wp-content/uploads/2026/08/2026-08-31-Election-Calendar-Draft-scVOTES_.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'fdfe3e50753110e2dc36777b16a15c2f4c7a15909e3aae147f0596d27a8b28b5',
  },
  contests: [
    {
      id: 'sc-2026-contests-superintendent',
      office: SUPERINTENDENT,
      year: 2026,
      expect: [
        { date: '2026-06-09', kind: 'primary', party: 'democratic' },
        { date: '2026-06-09', kind: 'primary', party: 'republican' },
        { date: '2026-06-23', kind: 'primary_runoff', party: 'democratic' },
        { date: '2026-06-23', kind: 'primary_runoff', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: ELECTIONS,
    },
    {
      id: 'sc-2026-contests-trustee',
      office: CHARLESTON_TRUSTEE,
      year: 2026,
      expect: [{ date: '2026-11-03', kind: 'general', party: null }],
      quote: ELECTIONS,
    },
  ],
  cases: [
    {
      id: 'sc-2026-primary-superintendent',
      office: SUPERINTENDENT,
      contest: { date: '2026-06-09', kind: 'primary', party: 'republican' },
      expect: [
        { track: 'party_primary', opensOn: '2026-03-16', closesOn: '2026-03-30', closesTime: '12:00' },
      ],
      quote: PARTY_FILING,
    },
    {
      id: 'sc-2026-general-superintendent',
      office: SUPERINTENDENT,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        { track: 'independent', closesOn: '2026-07-15', petitionDue: '2026-07-15', closesTime: '12:00' },
      ],
      quote: PETITION,
    },
    {
      id: 'sc-2026-general-trustee',
      office: CHARLESTON_TRUSTEE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2026-08-17', closesTime: '12:00' }],
      quote: NONPARTISAN,
    },
  ],
};
