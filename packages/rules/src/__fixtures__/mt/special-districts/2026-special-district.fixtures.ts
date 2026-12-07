// The May 5, 2026 special purpose district election: the Secretary of State's calendar under
// Chapter 643 of 2025 (HB 207), as the Beaverhead County election office publishes it. Write-in
// candidates file by the same 5:00 p.m. deadline as declared candidates.
import type { RulesFixture } from '../../../types.ts';
import { FIRE_DISTRICT_TRUSTEE, WATER_SEWER_DIRECTOR } from './offices.ts';

export const OPENS_2026 =
  'Tuesday, January 20 105 days before the election Candidate Filing Opens for Special Purpose District Elections 13-1-502(1) HB 207';
export const CLOSES_2026 =
  'Wednesday, February 4 90 days before the election Candidate filing closes – 5:00 p.m. DEADLINE (Including write-in candidates) 13-1-502(1)(3) HB 207 5:00 p.m. Deadline for candidates to withdraw. (Including write-ins) 13-1-502(2)';

const ELECTION_DAY_2026 = 'Tuesday, May 5 ELECTION DAY First Tuesday after the first Monday in May 13-1-504';

const MAY_2026 = { date: '2026-05-05', kind: 'general', party: null } as const;
const TRACKS_2026 = [
  {
    track: 'nonpartisan',
    opensOn: '2026-01-20',
    closesOn: '2026-02-04',
    withdrawalDeadline: '2026-02-04',
  },
  { track: 'write_in', closesOn: '2026-02-04', closesTime: '17:00' },
] as const;

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title:
      'Montana Secretary of State: 2026 Special Purpose District Election Calendar, published by the Beaverhead County election office',
    url: 'https://beaverheadcountymt.gov/wp-content/uploads/2026/02/2026SpecialDistrictElectionCalendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '6392806d1c216c5124398df3e7b3ad7614b1a2005c8eda927a1708294343188d',
  },
  contests: [
    {
      id: 'mt-2026-contests-fireDistrictTrustee',
      office: FIRE_DISTRICT_TRUSTEE,
      year: 2026,
      expect: [MAY_2026],
      quote: ELECTION_DAY_2026,
    },
  ],
  cases: [
    {
      id: 'mt-2026-may-fireDistrictTrustee',
      office: FIRE_DISTRICT_TRUSTEE,
      contest: MAY_2026,
      expect: TRACKS_2026,
      quote: `${OPENS_2026} … ${CLOSES_2026}`,
    },
    {
      id: 'mt-2026-may-waterSewerDirector',
      office: WATER_SEWER_DIRECTOR,
      contest: MAY_2026,
      expect: TRACKS_2026,
      quote: `${OPENS_2026} … ${CLOSES_2026}`,
    },
  ],
};
