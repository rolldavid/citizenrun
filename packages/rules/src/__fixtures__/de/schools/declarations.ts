// The roll declaration of Delaware's school board rule (PIPE-rules-fixtures rule 5): the notice of
// candidacy the Department of Elections' calendars of 2022 to 2026 publish.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';

const FILING_NEVER =
  'The notice of candidacy is due by 4:30 p.m. on the first Friday in March (14 Del. C. s. 1075(a)(1)a.), a Friday from 1 to 7 March, moved only off a legal holiday. No legal holiday of 1 Del. C. s. 501 or of the federal list falls from 1 to 7 March: the nearest are the federal Washington’s Birthday (the third Monday in February, 15 to 21 February) and Good Friday (20 March at the earliest), so the day is always a business day and never moves.';

export const DE_SCHOOLS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'de.de_school_board.nonpartisan',
    trackSet: 'de_school_board',
    track: 'nonpartisan',
    rolled: { never: true, fields: ['closesOn'], reason: FILING_NEVER },
  },
];
