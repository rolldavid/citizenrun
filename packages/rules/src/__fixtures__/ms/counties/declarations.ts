// The roll declarations of Mississippi's counties rules (PIPE-rules-fixtures rule 5; D-669, D-967),
// one per track set and track the fixtures exercise. Each runs on MS_COUNTIES_FIXTURES with
// MS_COUNTIES_STATUTE_CASES: the county offices are elected every fourth year, so the published
// guides in reach give 2023 alone for the officers and 2023 and 2024 for the election commissioners.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';

const PARTISAN = 'ms_county_partisan';
const COMMISSION = 'ms_county_election_commission';

/** 2023 is the published guide; 2027 and 2031 are statute cases (D-967). */
const SEARCHED_YEARS = [2023, 2027, 2031] as const;

/**
 * After 2031 the county cycle's February 1 falls on a Thursday (2035) and a Tuesday (2039), then on
 * Sunday, February 1, 2043, which 23-15-299(2) moves to Monday, February 2.
 */
const ROLL_CASE = {
  year: 2043,
  field: 'closesOn',
  unrolled: '2043-02-01',
  expected: '2043-02-02',
} as const;

export const MS_COUNTIES_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ms.ms_county_partisan.party_primary',
    trackSet: PARTISAN,
    track: 'party_primary',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: null }],
      direction: 'next_business_day',
      searchedYears: SEARCHED_YEARS,
      rollCase: ROLL_CASE,
      reason:
        "23-15-299(2)(a) moves February 1 to the next business day when it is a Saturday, Sunday or legal holiday. The 2023 guide's deadline (Wednesday, February 1) did not move; the 2027 and 2031 statute cases are worked by hand from the section (2031: Saturday to Monday, February 3), and 2043 is the next roll.",
    },
  },
  {
    id: 'ms.ms_county_partisan.independent',
    trackSet: PARTISAN,
    track: 'independent',
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: null },
        { field: 'petitionDue', weekday: null },
      ],
      direction: 'next_business_day',
      searchedYears: SEARCHED_YEARS,
      rollCase: ROLL_CASE,
      reason:
        "23-15-299(2)(b) moves February 1 to the next business day when it is a Saturday, Sunday or legal holiday, and 23-15-359(4) makes the petition due on the same date. The 2023 guide's deadline (Wednesday, February 1) did not move; the 2027 and 2031 statute cases are worked by hand (2031: Saturday to Monday, February 3), and 2043 is the next roll.",
    },
  },
  {
    id: 'ms.ms_county_election_commission.nonpartisan',
    trackSet: COMMISSION,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        '23-15-213(3) fixes the petition on February 1 of the election year and has no clause that moves it off a Saturday, Sunday or legal holiday; the computation-of-time section (1-3-67) was not read. Published years 2023 and 2024, with a 2027 statute case.',
    },
  },
];
