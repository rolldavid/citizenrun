import type { RulesFixture } from '../../../types.ts';
import { STATE_REPRESENTATIVE, commissioner, senator } from './offices.ts';

// Yellowstone County's election office, "Federal Primary and General Elections" of 2026: the
// congressional, statewide, state district and county offices. The 2026 primary was June 2: 105
// days before it is February 17, and 90 days before it March 4 (13-10-201 (7) as Ch. 643, L. 2025
// amended it).
const PRIMARY = { date: '2026-06-02', kind: 'primary', party: 'libertarian' } as const;
const WINDOW = 'Filing dates: Tuesday, Feb. 17 through 5 p.m. Wednesday, March 4';

const OFFICES = [
  ['commissioner-district-5', commissioner(5)],
  ['senate', senator('B')],
  ['house', STATE_REPRESENTATIVE],
] as const;

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title: 'Elections Candidates & Filing Information',
    url: 'https://www.yellowstonecountymt.gov/elections/candidates/',
    retrievedOn: '2026-12-07',
    sha256: 'f6c8e4591cc1afdb552781af57df1cf945790ae34598c800aadcc95a1d9a0bd8',
  },
  contests: [],
  cases: OFFICES.map(([name, office]) => ({
    id: `mt-2026-primary-${name}-declaration`,
    office,
    contest: PRIMARY,
    expect: [
      {
        track: 'party_primary',
        opensOn: '2026-02-17',
        closesOn: '2026-03-04',
        closesTime: '17:00',
      },
    ],
    quote: WINDOW,
  })),
};
