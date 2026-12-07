// Every fixture of Colorado's courts family, in file-name order (PIPE-rules-fixtures rule 1), its
// statute cases and its roll declaration.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as courts2026 } from './2026-courts.fixtures.ts';

export { CO_COURTS_STATUTE_CASES } from './statute-cases.ts';
export { COUNTY_COURT_JUDGE, COURT_OFFICES, DISTRICT_COURT_JUDGE, SUPREME_COURT_JUSTICE } from './offices.ts';

export const CO_COURTS_FIXTURES: readonly RulesFixture[] = [courts2026];

/**
 * The declaration of intent (Colo. Const. art. VI, sec. 25). Only the 2026 calendar is in reach;
 * the 2022 and 2024 statute cases make up three years (D-967, D-969). The first day, six months
 * before a November Tuesday, is always a Sunday: the 2026 calendar moves Sunday, May 3 to Monday,
 * May 4 under 1-1-106(4).
 */
export const CO_COURTS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'co.co_court_retention.incumbent',
    trackSet: 'co_court_retention',
    track: 'incumbent',
    rolled: {
      sparse: true,
      publishedYears: [2026],
      awaited:
        "The Secretary of State's 2022 and 2024 Election Calendars (www.coloradosos.gov/pubs/elections/calendars/), saved by hand (OI-local-fetches), since the host refuses automated requests.",
      roll: {
        caseId: 'co-2026-supreme-court-justice-declaration-opens',
        field: 'opensOn',
        unrolled: '2026-05-03',
        direction: 'next_business_day',
      },
      reason:
        'The 2026 Election Calendar is the one published calendar in reach; it moves the first day, Sunday, May 3 (six months before November 3), to Monday, May 4 under 1-1-106(4). The last day, three months before the election, is always a Monday (August 2 to 8) and no Colorado holiday falls then; the 2022 and 2024 last days are worked by hand from art. VI, sec. 25.',
    },
  },
];
