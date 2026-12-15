// Every fixture of Alaska's courts family, in file-name order (PIPE-rules-fixtures rule 1), and its
// roll declaration.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as retention2022 } from './2022-retention.fixtures.ts';
import { fixture as retention2024 } from './2024-retention.fixtures.ts';
import { fixture as retention2026 } from './2026-retention.fixtures.ts';

export { COURT_OF_APPEALS_JUDGE, COURT_OFFICES, SUPREME_COURT_JUSTICE } from './offices.ts';

export const AK_COURTS_FIXTURES: readonly RulesFixture[] = [
  retention2022,
  retention2024,
  retention2026,
];

/**
 * The declaration for retention (AS 15.35.040, 15.35.055, 15.35.070, 15.35.110). The code fixes
 * August 1, a calendar day, and no section moves it off a weekend or a holiday: AS 01.10.080
 * computes a period of time from a first day, and the Division printed Saturday, August 1, 2026 as
 * the deadline (D-969).
 */
export const AK_COURTS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ak.ak_court_retention.incumbent',
    trackSet: 'ak_court_retention',
    track: 'incumbent',
    rolled: {
      fallsWhereItFalls: true,
      fields: ['closesOn'],
      on: { monthDay: '08-01' },
      statute: {
        citation: 'AS 15.35.040',
        sourceUrl:
          'https://www.akleg.gov/basis/statutes.asp?media=print&secStart=15.35.010&secEnd=15.35.140',
        quote:
          'Each justice seeking retention in office shall file with the director a declaration of candidacy for retention no later than August 1 before the general election at which approval or rejection is requisite.',
        validFrom: '2022-01-01',
        validTo: null,
      },
      reason:
        'AS 15.35.040 and its siblings for each court fix August 1 of the general election year and no section moves it; AS 01.10.080 computes a period from a first day, not a fixed calendar day. The Division printed Saturday, August 1, 2026 unmoved (B05J packets, 2026); Monday 2022 and Thursday 2024 needed no move.',
    },
  },
];
