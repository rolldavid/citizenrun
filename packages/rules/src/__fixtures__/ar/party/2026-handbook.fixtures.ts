// The county committees at the March 3, 2026 preferential primary, from the State Board of Election
// Commissioners' 2026 handbook ("2025-Running-for-Public-Office").
import type { RulesFixture } from '../../../types.ts';
import { CALHOUN_COMMITTEE_MEMBER, PULASKI_COMMITTEE_MEMBER } from './offices.ts';

const DATES =
  '2026 Election Dates March 3, 2026 March 31, 2026 November 3, 2026 December 1, 2026 Preferential Primary (Partisan), Municipal (Partisan) Election; Nonpartisan and Annual School General Election General Primary (Partisan Runoff) Election and Municipal (Partisan) Runoff Election General and Municipal Election; Annual School and Nonpartisan General Runoff Election';
// The eighth day after 3 November 2025 is Veterans Day, Tuesday 11 November: the handbook moves the
// close to Wednesday 12 November (Ark. Code § 7-1-108).
const PARTY =
  'The filing period for a political party candidate to be on the ballot in the March 3, 2026 Preferential Primary Election begins at noon on November 3, 2025 and ends at noon on November 12, 2025*. * A.C.A. §7-1-108 – deadlines falling on a legal holiday and Act 360 & 405 of 2025';

const PARTY_TRACK = {
  track: 'party_primary',
  opensOn: '2025-11-03',
  closesOn: '2025-11-12',
  closesTime: '12:00',
} as const;

export const fixture: RulesFixture = {
  state: 'AR',
  source: {
    title: 'Running for Public Office, 2026 Edition (State Board of Election Commissioners)',
    url: 'https://sbec.arkansas.gov/wp-content/uploads/2025-Running-for-Public-Office-8-13-25-FINAL-small.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'e6f036f74a53686ca948c1455495e89191b5c6ba4072cb7c370cbce52b143d4a',
  },
  contests: [
    {
      id: 'ar-2026-county-committee-contests',
      office: PULASKI_COMMITTEE_MEMBER,
      year: 2026,
      expect: [
        { date: '2026-03-03', kind: 'primary', party: 'democratic' },
        { date: '2026-03-03', kind: 'primary', party: 'republican' },
      ],
      quote: DATES,
    },
  ],
  cases: [
    {
      id: 'ar-2026-primary-pulaski-committee-republican',
      office: PULASKI_COMMITTEE_MEMBER,
      contest: { date: '2026-03-03', kind: 'primary', party: 'republican' },
      expect: [PARTY_TRACK],
      quote: PARTY,
    },
    {
      id: 'ar-2026-primary-calhoun-committee-democratic',
      office: CALHOUN_COMMITTEE_MEMBER,
      contest: { date: '2026-03-03', kind: 'primary', party: 'democratic' },
      expect: [PARTY_TRACK],
      quote: PARTY,
    },
  ],
};
