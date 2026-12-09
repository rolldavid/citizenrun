// The roll declarations of Arizona's counties rules (PIPE-rules-fixtures rule 3), one per track set
// and track the fixtures exercise. Each window opens a fixed number of days before a Tuesday
// election (150), always a Saturday; the newest published calendar opens it on the Monday after
// (D-962), which the 2026 calendar shows for each rule.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';

const TRACK_SET = 'az_county_partisan';

export const AZ_COUNTIES_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'az.az_county_partisan.party_primary',
    trackSet: TRACK_SET,
    track: 'party_primary',
    // 150 days before the July 21, 2026 primary: Saturday, February 21 (16-311(A)).
    rolled: {
      caseId: 'az-2026-primary-clerk-of-superior-court',
      field: 'opensOn',
      unrolled: '2026-02-21',
      direction: 'next_business_day',
    },
  },
  {
    id: 'az.az_county_partisan.independent',
    trackSet: TRACK_SET,
    track: 'independent',
    // 150 days before the July 21, 2026 primary: Saturday, February 21 (16-341(C)).
    rolled: {
      caseId: 'az-2026-general-clerk-of-superior-court-independent',
      field: 'opensOn',
      unrolled: '2026-02-21',
      direction: 'next_business_day',
    },
  },
  {
    id: 'az.az_county_partisan.write_in',
    trackSet: TRACK_SET,
    track: 'write_in',
    // 150 days before the November 3, 2026 general election: Saturday, June 6 (16-312(B)).
    rolled: {
      caseId: 'az-2026-general-clerk-of-superior-court-write-in',
      field: 'opensOn',
      unrolled: '2026-06-06',
      direction: 'next_business_day',
    },
  },
];
