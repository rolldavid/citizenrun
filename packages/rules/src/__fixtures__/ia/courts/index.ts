// Every fixture of Iowa's courts family, in file-name order (PIPE-rules-fixtures rule 1), its
// statute cases and its roll declaration.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as courts2026 } from './2026-courts.fixtures.ts';

export { IA_COURTS_STATUTE_CASES } from './statute-cases.ts';
export { COURT_OF_APPEALS_JUDGE, COURT_OFFICES, SUPREME_COURT_JUSTICE } from './offices.ts';

export const IA_COURTS_FIXTURES: readonly RulesFixture[] = [courts2026];

/**
 * The declaration of candidacy (Iowa Code 46.20). Only the 2026 calendar is in reach; the 2022 and
 * 2024 statute cases make up three years (D-967, D-969). The last day, 104 days before a November
 * election Tuesday, is always a Wednesday from July 21 to 27, when no Iowa or federal holiday falls.
 */
export const IA_COURTS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ia.ia_court_retention.incumbent',
    trackSet: 'ia_court_retention',
    track: 'incumbent',
    rolled: {
      sparse: true,
      publishedYears: [2026],
      awaited:
        "The Secretary of State's 2022 and 2024 election calendars (sos.iowa.gov), saved by hand (OI-local-fetches), since the host answers automated requests with a challenge.",
      roll: {
        never: true,
        fields: ['closesOn'],
        reason:
          '46.20: 104 days (14 weeks and 6 days) before a general election on November 2 to 8 is a Wednesday from July 21 to 27; Independence Day is July 4 and Labor Day the first Monday of September, so no holiday of Iowa Code 4.1(34) or the federal list falls there',
      },
      reason:
        'The Johnson County Auditor’s 2026 general election page is the one published calendar in reach that states the last day; the 2022 and 2024 last days are worked by hand from Iowa Code 46.20.',
    },
  },
];
