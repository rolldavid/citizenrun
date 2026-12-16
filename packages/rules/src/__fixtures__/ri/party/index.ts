// Every fixture of Rhode Island's party family, in file-name order (PIPE-rules-fixtures rule 1): the
// ward and town committee candidates' declaration periods, nomination papers and withdrawals of
// 2022, 2024 and 2026 as the Department of State published them.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as declarations2022 } from './2022-declarations.fixtures.ts';
import { fixture as papers2022 } from './2022-nomination-papers.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

export const RI_PARTY_FIXTURES: readonly RulesFixture[] = [
  declarations2022,
  papers2022,
  primary2024,
  primary2026,
];

const NEVER_ROLLS =
  '§ 17-14-1: the declaration period closes on the last Wednesday in June that follows a Monday in June (24 to 30 June); § 17-14-11(a): nomination papers are due on the 60th day before the eighth Tuesday before the general election (that Tuesday is 7 to 13 September, so a Friday from 9 to 15 July). No legal holiday of § 25-1-1 falls on a weekday in either range (Juneteenth and its observed Monday fall by 21 June; Independence Day and its observed Monday by 6 July; Victory Day is a Monday in August), so § 17-1-7 never moves either day';

/** One declaration per track set and track the fixtures exercise (P7 item 2). */
export const RI_PARTY_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ri.ri_party_committee.party_primary',
    trackSet: 'ri_party_committee',
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS },
  },
];

/** The cases whose published date moved over a Rhode Island holiday the federal list lacks: none (D-950). */
export const RI_PARTY_STATE_TEST_CASES: readonly string[] = [];
