// The February 25, 2025 consolidated primary: nonpartisan municipal papers 127 to 120 days before
// it, the first under P.A. 103-600, and the write-in declaration 61 days before it. Chicago elects
// no city office in 2025; the cases exercise the rule of 10 ILCS 5/10-6(4), which the Cook County
// Clerk states for every nonpartisan municipality.
import type { RulesFixture } from '../../../types.ts';
import { chicagoCases } from './offices.ts';

const FILING =
  'For the Tuesday, February 25, 2025 Consolidated Primary Election the candidate filing period for established party candidates and nonpartisan municipalities is Monday, October 21, 2024 – Monday, October 28, 2024.';
const WRITE_IN =
  'Important Dates for the February 25, 2025 Consolidated Primary Election … Thursday, December 26: Last day to file a notarized Declaration of Intent to be a Write–in Candidate';

const CONTEST = { date: '2025-02-25', kind: 'primary', party: null } as const;

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: 'Cook County Clerk: 2025 Candidate Information',
    url: 'https://www.cookcountyclerkil.gov/elections/candidates-and-elected-officials/2025-info-candidates',
    retrievedOn: '2026-12-02',
    sha256: 'd4ca45ba7e6cd2f02a435ae2bdd168beb79b7aaee1db5ef70bb746fbcb8536e4',
  },
  contests: [],
  cases: [
    ...chicagoCases(
      'il-2025-muni-nonpartisan',
      CONTEST,
      [{ track: 'nonpartisan', opensOn: '2024-10-21', closesOn: '2024-10-28' }],
      FILING,
    ),
    ...chicagoCases(
      'il-2025-muni-write-in',
      CONTEST,
      [{ track: 'write_in', closesOn: '2024-12-26' }],
      WRITE_IN,
    ),
  ],
};
