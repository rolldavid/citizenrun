// The June 6, 2023 primary.
// From the Division of Elections' 2023 primary election timeline: the petition deadline and hour
// every primary candidate files by.
// The seat: a Sussex County Democratic county committee seat in the cycle the
// Sussex County Clerk states.
import type { RulesFixture } from '../../../types.ts';
import { SUSSEX_DEMOCRATIC_COMMITTEE } from './offices.ts';

const DEADLINE =
  'March 27 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. on or before 71st day prior to election) N.J.S.A. 19:23-14';
const PRIMARY =
  'June 6 Primary Election Day (Tuesday after first Monday in June) N.J.S.A. 19:2-1, N.J.S.A. 19:23-40';
const CERTIFICATION =
  'June 19 Deadline for County Clerk to Certify to County Board of Elections the Names of Duly Elected County Committee Members (within 13 days after primary election) N.J.S.A. 19:23-54';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: '2023 Primary Election Timeline (New Jersey Division of Elections)',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2023-chron-primary-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: '208f1d62e260b86df074ad065da2508a14dc9b459b17c5fa3de3ea796e0a770c',
  },
  contests: [
    {
      id: 'nj-2023-sussex-democratic-committee-contests',
      office: SUSSEX_DEMOCRATIC_COMMITTEE,
      year: 2023,
      expect: [
        { date: '2023-06-06', kind: 'primary', party: 'democratic' },
        { date: '2023-06-06', kind: 'primary', party: 'republican' },
      ],
      quote: `${PRIMARY} … ${CERTIFICATION}`,
    },
  ],
  cases: [
    {
      id: 'nj-2023-primary-sussex-democratic-committee',
      office: SUSSEX_DEMOCRATIC_COMMITTEE,
      contest: { date: '2023-06-06', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2023-03-27',
          petitionDue: '2023-03-27',
          closesTime: '16:00',
        },
      ],
      quote: `${DEADLINE} … ${PRIMARY}`,
    },
  ],
};
