// The Division of Elections' 2027 February Fire District Election Timeline (issued on November 27, 2026): the
// annual fire district election and its nomination petition deadline.
import type { RulesFixture } from '../../../types.ts';
import { FIRE_COMMISSIONER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NJ',
  source: {
    title: '2027 February Fire District Election Timeline (Issued on November 27, 2026)',
    url: 'https://www.nj.gov/state/elections/assets/pdf/chrons/2027-chron-fire-election.pdf',
    retrievedOn: '2026-12-08',
    sha256: '02b8312b87568cde4c146b371295e0a592a82965d720c2e60ec2b9dde0a3e2c7',
  },
  contests: [
    {
      id: 'nj-2027-contests-fireCommissioner',
      office: FIRE_COMMISSIONER,
      year: 2027,
      expect: [{ date: '2027-02-20', kind: 'general', party: null }],
      quote: 'February 20 Fire District Elections (3rd Saturday in February) N.J.S.A. 40A:14-72(a)',
    },
  ],
  cases: [
    {
      id: 'nj-2027-fire-fireCommissioner',
      office: FIRE_COMMISSIONER,
      contest: { date: '2027-02-20', kind: 'general', party: null },
      expect: [
        { track: 'nonpartisan', opensOn: 'not_set_by_law', closesOn: '2027-01-22', closesTime: null },
      ],
      quote:
        'January 22 Nomination Petition Filing Deadline for Fire District Elections (29 days before election) N.J.S.A. 40A:14-71(a)',
    },
  ],
};
