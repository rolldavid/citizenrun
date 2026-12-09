// The June 2, 2026 primary.
// From the Division of Elections' 2026 primary election timeline: the petition deadline and hour
// every primary candidate files by.
// The seat: a Burlington County Democratic county committee seat, whose
// by-laws name no year (no cycle, so no contest).
import type { RulesFixture } from '../../../types.ts';
import { BURLINGTON_DEMOCRATIC_COMMITTEE } from './offices.ts';

const DEADLINE =
  'March 23 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. on or before 71st day prior to election) N.J.S.A. 19:23-14';
const PRIMARY =
  'June 2 Primary Election Day (Tuesday after first Monday in June) N.J.S.A. 19:2-1, N.J.S.A. 19:23-40';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: '2026 Primary Election Timeline (New Jersey Division of Elections)',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2026-chron-primary-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: '677ae5d1a6e41ccdc8abbe19faa8fd72404ad94f0d659e0c886a0d172404faed',
  },
  contests: [],
  cases: [
    {
      id: 'nj-2026-primary-burlington-democratic-committee',
      office: BURLINGTON_DEMOCRATIC_COMMITTEE,
      contest: { date: '2026-06-02', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2026-03-23',
          petitionDue: '2026-03-23',
          closesTime: '16:00',
        },
      ],
      quote: `${DEADLINE} … ${PRIMARY}`,
    },
  ],
};
