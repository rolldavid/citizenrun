import type { RulesFixture } from '../../../types.ts';
import { STATE_REPRESENTATIVE, commissioner, senator } from './offices.ts';

// The Secretary of State's list of the offices on the 2022 ballot, as Big Horn County's election
// office publishes it. The 2022 primary was June 7: 145 days before it is January 13, and 85 days
// before it March 14 (13-10-201 (7) as the 2023 Code prints it).
const PRIMARY = { date: '2022-06-07', kind: 'primary', party: 'republican' } as const;
const WINDOW = 'Candidate Filing opens January 13, 2022, and closes March 14, 2022';

const OFFICES = [
  ['commissioner-district-1', commissioner(1)],
  ['senate', senator('B')],
  ['house', STATE_REPRESENTATIVE],
] as const;

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title: '2022 Offices, Qualifications, and Fees',
    url: 'https://www.bighorncountymt.gov/DocumentCenter/View/770',
    retrievedOn: '2026-12-07',
    sha256: 'b37681cee4cd9cd750742840b87ed4c8c4c707425984fc43172a4e82794c7466',
  },
  contests: [],
  cases: OFFICES.map(([name, office]) => ({
    id: `mt-2022-primary-${name}-declaration`,
    office,
    contest: PRIMARY,
    expect: [{ track: 'party_primary', opensOn: '2022-01-13', closesOn: '2022-03-14' }],
    quote: WINDOW,
  })),
};
