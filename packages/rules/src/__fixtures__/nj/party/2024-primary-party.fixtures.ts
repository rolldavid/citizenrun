// The June 4, 2024 primary.
// From the Division of Elections' 2024 primary election timeline: the petition deadline and hour
// every primary candidate files by.
// The seat: a Salem County Democratic county committee seat in the cycle its
// by-laws state.
import type { RulesFixture } from '../../../types.ts';
import { SALEM_DEMOCRATIC_COMMITTEE } from './offices.ts';

const DEADLINE =
  'March 25 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. on or before 71st day prior to election) N.J.S.A. 19:23-14';
const PRIMARY =
  'June 4 Primary Election Day (Tuesday after first Monday in June) N.J.S.A. 19:2-1, N.J.S.A. 19:23-40';
const CERTIFICATION =
  'June 17 Deadline for County Clerk to Certify to County Board of Elections the Names of Duly Elected County Committee Members (within 13 days after primary election) N.J.S.A. 19:23-54';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: '2024 Primary Election Timeline (New Jersey Division of Elections)',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2024-chron-primary-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: '48b1141b95ed904979cdfbf9480d172d85f3e998c40f03cc77854bebd4fe3273',
  },
  contests: [
    {
      id: 'nj-2024-salem-democratic-committee-contests',
      office: SALEM_DEMOCRATIC_COMMITTEE,
      year: 2024,
      expect: [
        { date: '2024-06-04', kind: 'primary', party: 'democratic' },
        { date: '2024-06-04', kind: 'primary', party: 'republican' },
      ],
      quote: `${PRIMARY} … ${CERTIFICATION}`,
    },
  ],
  cases: [
    {
      id: 'nj-2024-primary-salem-democratic-committee',
      office: SALEM_DEMOCRATIC_COMMITTEE,
      contest: { date: '2024-06-04', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2024-03-25',
          petitionDue: '2024-03-25',
          closesTime: '16:00',
        },
      ],
      quote: `${DEADLINE} … ${PRIMARY}`,
    },
  ],
};
