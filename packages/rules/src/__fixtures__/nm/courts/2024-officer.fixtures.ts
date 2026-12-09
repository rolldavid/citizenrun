// The 2024 municipal officer election on the Santa Fe County Clerk's page: the filing days every
// municipal officer of that election shares, the municipal judge included. No judge of the 2026
// cycle was elected in 2024, so the year gives filing cases only.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICER_2026 } from './offices.ts';

const GENERAL = { date: '2024-03-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'Santa Fe County Clerk: 2024 Municipal Election',
    url: 'https://www.santafecountynm.gov/clerk/elections/2024-municipal-election',
    retrievedOn: '2026-12-07',
    sha256: 'fc3407df3dca5be76a7b657dbcdb16e55b212b7f98c63ab208e6e7c0285366f8',
  },
  contests: [],
  cases: [
    {
      id: 'nm-2024-municipal-judge-declaration',
      office: MUNICIPAL_OFFICER_2026,
      contest: GENERAL,
      expect: [{ track: 'nonpartisan', opensOn: '2024-01-09', closesOn: '2024-01-09' }],
      quote:
        'Note: The Municipal Officer Election is taking place on Tuesday, March 5, 2024. … Important Dates and Information January 9th - Candidate Filing Day',
    },
    {
      id: 'nm-2024-municipal-judge-write-in',
      office: MUNICIPAL_OFFICER_2026,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2024-01-16' }],
      quote:
        'January 16th - Deadline for candidates to withdraw their candidacy, filing deadline for write-in candidates',
    },
  ],
};
