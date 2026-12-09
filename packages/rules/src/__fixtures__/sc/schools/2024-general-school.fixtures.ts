// The 2024 general election: the nonpartisan statement of candidacy due 15 August (S.C. Code
// § 7-13-352). The State Superintendent of Education was not elected in 2024.
import type { RulesFixture } from '../../../types.ts';
import { CHARLESTON_TRUSTEE } from './offices.ts';

const ELECTION = 'November 5 General Election Day. Polls open 7:00 a.m. until 7:00 p.m.';
const NONPARTISAN =
  'August 15 12:00 noon … Deadline for nonpartisan candidates to file and be certified for General Election ballot (actual filing deadlines for some non- partisan offices could differ according to local legislation).';

export const fixture: RulesFixture = {
  state: 'SC',
  source: {
    title: 'South Carolina State Election Commission: 2024 Election Calendar (July 23, 2024)',
    url: 'https://scvotes.gov/wp-content/uploads/2024/07/2024-Election-Calendar-scVOTES-2024-07-23.pdf',
    retrievedOn: '2026-12-08',
    sha256: '13babeee44aedb938bb2f67e16e2579ed10a9237aac9e0a33c5b331f6b9d5446',
  },
  contests: [
    {
      id: 'sc-2024-contests-trustee',
      office: CHARLESTON_TRUSTEE,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'general', party: null }],
      quote: ELECTION,
    },
  ],
  cases: [
    {
      id: 'sc-2024-general-trustee',
      office: CHARLESTON_TRUSTEE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2024-08-15', closesTime: '12:00' }],
      quote: NONPARTISAN,
    },
  ],
};
