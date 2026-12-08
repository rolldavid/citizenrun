// The 2024 municipal officer election as the Santa Fe County Clerk published it for the City of
// Española (the county clerk posts the whole proclamation, NMSA 1978, § 1-22-3.1(E)(1)).
import type { RulesFixture } from '../../../types.ts';
import { municipalCases, municipalContests } from './offices.ts';

const CONTEST = { date: '2024-03-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: {
    title: 'Santa Fe County Clerk: 2024 Municipal Election',
    url: 'https://www.santafecountynm.gov/clerk/elections/2024-municipal-election',
    retrievedOn: '2026-12-07',
    sha256: 'fc3407df3dca5be76a7b657dbcdb16e55b212b7f98c63ab208e6e7c0285366f8',
  },
  contests: municipalContests(
    'nm-2024-muni-contest',
    ['governing-body-officer'],
    2024,
    [CONTEST],
    'Note: The Municipal Officer Election is taking place on Tuesday, March 5, 2024.',
  ),
  cases: [
    ...municipalCases(
      'nm-2024-muni-declaration',
      ['governing-body-officer'],
      CONTEST,
      { track: 'nonpartisan', opensOn: '2024-01-09', closesOn: '2024-01-09' },
      'Important Dates and Information January 9th - Candidate Filing Day',
    ),
    ...municipalCases(
      'nm-2024-muni-write-in',
      ['governing-body-officer'],
      CONTEST,
      { track: 'write_in', closesOn: '2024-01-16' },
      'January 16th - Deadline for candidates to withdraw their candidacy, filing deadline for write-in candidates',
    ),
  ],
};
