// Write-in declarations for the February 25, 2025 consolidated primary: 61 days before it, a Thursday.
import type { RulesFixture } from '../../types.ts';
import { MUNICIPAL_PARTISAN_OFFICES, casesFor } from './offices.ts';

const WRITE_IN =
  'Important Dates for the February 25, 2025 Consolidated Primary Election … Thursday, December 26: Last day to file a notarized Declaration of Intent to be a Write–in Candidate';

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: 'Cook County Clerk: 2025 Candidate Information',
    url: 'https://www.cookcountyclerkil.gov/elections/candidates-and-elected-officials/2025-info-candidates',
    retrievedOn: '2026-12-02',
    sha256: 'a95b59427591eaf9e0d39566043c1a65489e6ba5bab9ced015b19231e15da21c',
  },
  contests: [],
  cases: [
    ...casesFor(
      'il-2025-consolidated-primary-write-in',
      MUNICIPAL_PARTISAN_OFFICES,
      { date: '2025-02-25', kind: 'primary', party: 'democratic' },
      [{ track: 'write_in', closesOn: '2024-12-26' }],
      WRITE_IN,
    ),
  ],
};
