// Sweet Grass County's notice of the 7 May 2024 school trustee elections, posted by its election
// administrator: the election day and the last day to file a declaration of intent.
import type { RulesFixture } from '../../../types.ts';
import { TRUSTEE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MT',
  source: {
    title: 'Sweet Grass County, 2024 School Trustee Election',
    url: 'https://sgcountymt.gov/superintendent-of-schools/2024-school-trustee-election/',
    retrievedOn: '2026-12-07',
    sha256: '433bc6f3672d5d74fc645aca9944697ef1a40dd45ae98efb4bca890d5837598c',
  },
  contests: [
    {
      id: 'mt-2024-school-trustee',
      office: TRUSTEE,
      year: 2024,
      expect: [{ date: '2024-05-07', kind: 'general', party: null }],
      quote: 'The 2024 School Trustee Elections will be held on Tuesday, May 7, 2024.',
    },
  ],
  cases: [
    {
      id: 'mt-2024-school-trustee-declaration',
      office: TRUSTEE,
      contest: { date: '2024-05-07', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2024-03-28' }],
      quote:
        'Anyone interested in running for a trustee position must have their Declaration of Intent and Oath of Candidacy filed with the Sweet Grass County Election Administrator’s office by 5:00 p.m. on Thursday, March 28, 2024.',
    },
  ],
};
