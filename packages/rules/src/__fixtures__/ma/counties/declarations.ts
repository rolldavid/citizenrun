// The roll declarations of Massachusetts's counties rules (PIPE-rules-fixtures rule 5), one per
// track set and track the fixtures exercise. The Secretary of the Commonwealth's 2022 and 2026
// guides and its 2024 "How to Run for Office" page give three published years, so the 2024
// statute cases the sparse form needed are gone (D-969). Barnstable County's assembly delegates
// (`ma_county_assembly`) stay undeclared: no dated notice of their deadlines is in reach (D-997
// item 5), and no fixture exercises them.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';

const PARTY = 'ma_county_party';

const NEVER =
  'The last Tuesday in May (M.G.L. c. 53, ss. 10 and 48) is a Tuesday from May 25 to 31, and the twenty-eighth day before it (c. 53, ss. 7 and 46) a Tuesday from April 27 to May 3. No legal holiday falls on a Tuesday in those weeks (Patriots Day is the third Monday in April, Memorial Day the last Monday in May), and a Sunday never: c. 4, s. 9 moves neither date.';

export const MA_COUNTIES_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ma.ma_county_party.party_primary',
    trackSet: PARTY,
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER },
  },
  {
    id: 'ma.ma_county_party.independent',
    trackSet: PARTY,
    track: 'independent',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER },
  },
];
