// The June 8, 2027 primary.
// From the Division of Elections' 2027 primary election timeline: the petition deadline and hour
// every primary candidate files by.
// The seat: a Sussex County Democratic county committee seat in the cycle the
// Sussex County Clerk states.
import type { RulesFixture } from '../../../types.ts';
import { SUSSEX_DEMOCRATIC_COMMITTEE } from './offices.ts';

const DEADLINE =
  'March 29 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. on or before 71st day prior to election) N.J.S.A. 19:23-14';
const PRIMARY =
  'June 8 Primary Election Day (Tuesday after first Monday in June) N.J.S.A. 19:2-1, N.J.S.A. 19:23-40';
const CERTIFICATION =
  'June 21 Deadline for County Clerk to Certify to County Board of Elections the Names of Duly Elected County Committee Members (within 13 days after primary election) N.J.S.A. 19:23-54';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: '2027 Primary Election Timeline (New Jersey Division of Elections)',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2027-chron-primary-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: '37394f510ff1c5a36122dadd325ac5609f08b61f71db46361a07cf58a0ad71fd',
  },
  contests: [
    {
      id: 'nj-2027-sussex-democratic-committee-contests',
      office: SUSSEX_DEMOCRATIC_COMMITTEE,
      year: 2027,
      expect: [
        { date: '2027-06-08', kind: 'primary', party: 'democratic' },
        { date: '2027-06-08', kind: 'primary', party: 'republican' },
      ],
      quote: `${PRIMARY} … ${CERTIFICATION}`,
    },
  ],
  cases: [
    {
      id: 'nj-2027-primary-sussex-democratic-committee',
      office: SUSSEX_DEMOCRATIC_COMMITTEE,
      contest: { date: '2027-06-08', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          closesOn: '2027-03-29',
          petitionDue: '2027-03-29',
          closesTime: '16:00',
        },
      ],
      quote: `${DEADLINE} … ${PRIMARY}`,
    },
  ],
};
