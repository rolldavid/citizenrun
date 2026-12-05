// The roll declarations of Utah's counties rules (PIPE-rules-fixtures rule 3), one per track set
// and track the fixtures exercise. The family test runs them on the federal list without the
// cases of UT_COUNTIES_STATE_TEST_CASES; the state test runs them on every case with Utah's
// holidays, where each has three published contest years.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';

const TRACK_SET = 'ut_county_partisan';

export const UT_COUNTIES_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ut.ut_county_partisan.party_primary',
    trackSet: TRACK_SET,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        "Each version of 20A-9-201.5 fixes the period on business days: 2022's dates (Monday February 28 and Friday March 4) were set in the statute; from 2024 the period opens on January 2 or the first business day after it, and from May 2026 on the first business day in January, and closes on the fourth business day after it opens, counted in business days only (20A-1-104(2)(b)).",
    },
  },
  {
    id: 'ut.ut_county_partisan.independent',
    trackSet: TRACK_SET,
    track: 'independent',
    // June 15, 2024 was a Saturday and June 17 Utah's Juneteenth holiday (20A-9-502(5)(a),
    // 20A-1-104(3)(b)(iv) of the 2019 text, 63G-1-301).
    rolled: {
      caseId: 'ut-2024-general-county-treasurer-unaffiliated',
      field: 'closesOn',
      unrolled: '2024-06-15',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ut.ut_county_partisan.write_in',
    trackSet: TRACK_SET,
    track: 'write_in',
    // September 1, 2024, the 65th day before the general election, was a Sunday and September 2
    // Labor Day (20A-9-601(1)(a) of the 2024 text, 20A-1-104(3)(b)(iv)).
    rolled: {
      caseId: 'ut-2024-general-county-treasurer-write-in',
      field: 'closesOn',
      unrolled: '2024-09-01',
      direction: 'next_business_day',
    },
  },
];
