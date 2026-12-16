// The roll declarations of Rhode Island's school and education rules (PIPE-rules-fixtures rule 5),
// one per track set and track the fixtures exercise: the Department of State's 2022 press releases
// and its 2024 and 2026 calendar guides give three contest years for each.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';

const NEVER_ROLLS =
  'R.I. Gen. Laws s. 17-14-1: the declaration period closes on the last Wednesday in June that follows a Monday in June (24 to 30 June); s. 17-14-11(a): nomination papers are due on the 60th day before the eighth Tuesday before the general election (that Tuesday is 7 to 13 September, so a Friday from 9 to 15 July). No legal holiday of s. 25-1-1 falls on a weekday in either range (Juneteenth and its observed Monday fall by 21 June; Independence Day and its observed Monday by 6 July; Victory Day is a Monday in August), so s. 17-1-7 never moves either day.';

export const RI_SCHOOLS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ri.ri_school_partisan.party_primary',
    trackSet: 'ri_school_partisan',
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS },
  },
  {
    id: 'ri.ri_school_partisan.independent',
    trackSet: 'ri_school_partisan',
    track: 'independent',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS },
  },
  {
    id: 'ri.ri_school_nonpartisan.nonpartisan',
    trackSet: 'ri_school_nonpartisan',
    track: 'nonpartisan',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS },
  },
];
