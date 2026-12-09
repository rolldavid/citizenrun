// The June 10, 2025 primary, which P.L.2024, c.107 moved from June 3, keeping the petition
// deadline on the original date.
// From the Division of Elections' 2025 primary election timeline: the petition deadline and hour
// every primary candidate files by.
// The seat: a Sussex County Republican county committee seat in the cycle the
// Sussex County Clerk states.
import type { RulesFixture } from '../../../types.ts';
import { SUSSEX_REPUBLICAN_COMMITTEE } from './offices.ts';

const DEADLINE =
  'March 24 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. 71 days before the original election date of June 3, 2025 pursuant to P.L. 2024,c.107) N.J.S.A. 19:23-14';
const PRIMARY =
  'June 10 Primary Election Day N.J.S.A. 19:2-1, N.J.S.A. 19:23-40, as amended by P.L. 2024,c.107';
const CERTIFICATION =
  'June 23 Deadline for County Clerk to Certify to County Board of Elections the Names of Duly Elected County Committee Members (within 13 days after primary election) N.J.S.A. 19:23-54';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: '2025 Primary Election Timeline (New Jersey Division of Elections)',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2025-chron-primary-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: '53c8856ad5b12f5f1918d72d8271c8cee6bc9373fb69a8fc727ab4bb5807f74b',
  },
  contests: [
    {
      id: 'nj-2025-sussex-republican-committee-contests',
      office: SUSSEX_REPUBLICAN_COMMITTEE,
      year: 2025,
      expect: [
        { date: '2025-06-10', kind: 'primary', party: 'democratic' },
        { date: '2025-06-10', kind: 'primary', party: 'republican' },
      ],
      quote: `${PRIMARY} … ${CERTIFICATION}`,
    },
  ],
  cases: [
    {
      id: 'nj-2025-primary-sussex-republican-committee',
      office: SUSSEX_REPUBLICAN_COMMITTEE,
      contest: { date: '2025-06-10', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2025-03-24',
          petitionDue: '2025-03-24',
          closesTime: '16:00',
        },
      ],
      quote: `${DEADLINE} … ${PRIMARY}`,
    },
  ],
};
