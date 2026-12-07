// The Office of Public Instruction's School Election Calendar 2027 (September 2026): the 4 May
// 2027 regular school election.
import type { RulesFixture } from '../../../types.ts';
import { TRUSTEE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title:
      'School Election Calendar 2027 WITH OUT FORMS (Office of Public Instruction, September 2026)',
    url: 'https://opifiles.mt.gov/Portals/182/Page%20Files/School%20Finance/05.Elections/Guidance/2027%20Election%20Calendar%20-%20With%20Out%20Forms.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'fbc10b70513484a9815d251c00748bf290f858a0bdf167b4bd67e91d786973a8',
  },
  contests: [
    {
      id: 'mt-2027-school-trustee',
      office: TRUSTEE,
      year: 2027,
      expect: [{ date: '2027-05-04', kind: 'general', party: null }],
      quote: 'Election Day Tuesday, May 4 ELECTION DAY.',
    },
  ],
  cases: [
    {
      id: 'mt-2027-school-trustee-filing',
      office: TRUSTEE,
      contest: { date: '2027-05-04', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-12-10',
          closesOn: '2027-02-08',
          withdrawalDeadline: '2027-02-08',
        },
        { track: 'write_in', closesOn: '2027-03-01', closesTime: '17:00' },
      ],
      quote:
        'No earlier than 145 days, or later than 85 days before Thursday, December 10 through Monday, February 8 Trustee candidates file for election. 85th day before the election Monday, February 8 (by 5 p.m.) Last day trustee candidates may withdraw from the election. Not later than 5pm the 65th day before the election Monday, March 1 (by 5 p.m.) Deadline for write-in candidate for a trustee position on a school board to file Declaration of Intent',
    },
  ],
};
