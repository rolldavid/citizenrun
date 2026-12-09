// The roll declarations of New Mexico's counties rules (PIPE-rules-fixtures rule 5), one per track
// set and track the fixtures exercise.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';

const TRACK_SET = 'nm_county_partisan';

export const NM_COUNTIES_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nm.nm_county_partisan.party_primary',
    trackSet: TRACK_SET,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'Declarations of candidacy are filed on the second Tuesday of March (1-8-26(B)), a day expressed as a day of the week, which 1-1-22 keeps as the deadline; it falls from March 8 to 14, and no holiday of 12-5-2 or of the federal list falls there.',
    },
  },
  {
    id: 'nm.nm_county_partisan.independent',
    trackSet: TRACK_SET,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Declarations of independent candidacy are filed on the twenty-third day following the primary (1-8-52(A)), the first Tuesday after the first Monday in June (1-8-11): always a Thursday from June 25 to July 1, dates no holiday of 12-5-2 or of the federal list reaches.',
    },
  },
  {
    id: 'nm.nm_county_partisan.write_in',
    trackSet: TRACK_SET,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        "A district attorney's primary write-in declaration is filed on the third Tuesday in March (1-8-36.1(C)), from March 15 to 21, a day of the week 1-1-22 keeps; a general election write-in declaration on the twenty-third day after the primary (1-8-66(A)), a Thursday from June 25 to July 1. No holiday of 12-5-2 or of the federal list falls on those days.",
    },
  },
];
