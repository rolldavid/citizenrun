// The roll declarations of Massachusetts's counties rules (PIPE-rules-fixtures rule 5; D-967,
// D-969), one per track set and track the fixtures exercise. Each runs on MA_COUNTIES_FIXTURES with
// MA_COUNTIES_STATUTE_CASES: the published guides in reach give 2022 and 2026.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';

const PARTY = 'ma_county_party';

/** The Secretary of the Commonwealth's guides in reach (D-967). */
const PUBLISHED_YEARS = [2022, 2026] as const;

/** The publication the 2024 statute cases wait for (D-969). */
const AWAITED =
  "The Secretary of the Commonwealth's 2024 calendar for district and county candidates (its candidate guide or its 2024 running-for-office page), saved from a browser; it replaces the 2024 statute cases.";

const NEVER =
  'The last Tuesday in May (M.G.L. c. 53, ss. 10 and 48) is a Tuesday from May 25 to 31, and the twenty-eighth day before it (c. 53, ss. 7 and 46) a Tuesday from April 27 to May 3. No legal holiday falls on a Tuesday in those weeks (Patriots Day is the third Monday in April, Memorial Day the last Monday in May), and a Sunday never: c. 4, s. 9 moves neither date.';

export const MA_COUNTIES_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ma.ma_county_party.party_primary',
    trackSet: PARTY,
    track: 'party_primary',
    rolled: {
      sparse: true,
      publishedYears: PUBLISHED_YEARS,
      awaited: AWAITED,
      roll: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER },
      reason:
        "The Secretary of the Commonwealth's 2022 and 2026 guides are the published years in reach; the 2024 deadlines are worked by hand from c. 53, ss. 46 and 48.",
    },
  },
  {
    id: 'ma.ma_county_party.independent',
    trackSet: PARTY,
    track: 'independent',
    rolled: {
      sparse: true,
      publishedYears: PUBLISHED_YEARS,
      awaited: AWAITED,
      roll: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER },
      reason:
        "The Secretary of the Commonwealth's 2022 and 2026 guides are the published years in reach; the 2024 deadlines are worked by hand from c. 53, ss. 7 and 10.",
    },
  },
];
