// Owyhee County's notice of the candidate filing period for its taxing districts' elections of 4
// November 2025, school district trustees among them, under 34-1404 and 34-1407 as 2025 H0278 left
// them.
import type { RulesFixture } from '../../../types.ts';
import { TRUSTEE } from './offices.ts';

const ELECTION = { date: '2025-11-04', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'ID',
  source: {
    title: 'Owyhee County, November 4, 2025 Election, Notice of Candidate Filing Period',
    url: 'https://owyheecounty.net/wp-content/uploads/2025/08/Notice-of-Candidate-Filing-Deadlines-for-November-4-2025.pdf',
    retrievedOn: '2026-12-07',
    sha256: '6609b245ea4ec7650905e6d6ee150ffa4eec65b9349b952d4d8c58ff64ee81c4',
  },
  contests: [
    {
      id: 'id-2025-school-trustees',
      office: TRUSTEE,
      year: 2025,
      expect: [ELECTION],
      quote:
        'notice is hereby given for the candidate filing period for the following taxing districts that will be conducting candidate elections in Owyhee County on November 4, 2025.',
    },
  ],
  cases: [
    {
      id: 'id-2025-school-trustee-petition',
      office: TRUSTEE,
      contest: ELECTION,
      expect: [
        { track: 'nonpartisan', opensOn: '2025-08-18', closesOn: '2025-08-29', closesTime: '17:00' },
      ],
      quote:
        'Declarations of Candidacy can be submitted starting at 8:00 a.m. on August 18, 2025 and ending at 5:00 p.m. on August 29, 2025 (Idaho Code §34-1404).',
    },
    {
      id: 'id-2025-school-trustee-write-in',
      office: TRUSTEE,
      contest: ELECTION,
      expect: [{ track: 'write_in', closesOn: '2025-09-05', closesTime: '17:00' }],
      quote:
        'Individuals who run as write-in candidates must file a Declaration of Intent no later than 5:00 p.m. on September 5, 2025 (Idaho Code §34-1407).',
    },
  ],
};
