// Every fixture of Wyoming's courts family, in file-name order (PIPE-rules-fixtures rule 1), and its
// roll declaration.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as retention2022 } from './2022-retention.fixtures.ts';
import { fixture as retention2024 } from './2024-retention.fixtures.ts';
import { fixture as retention2026 } from './2026-retention.fixtures.ts';

export {
  CIRCUIT_COURT_JUDGE,
  COURT_OFFICES,
  DISTRICT_COURT_JUDGE,
  SUPREME_COURT_JUSTICE,
} from './offices.ts';

export const WY_COURTS_FIXTURES: readonly RulesFixture[] = [
  retention2022,
  retention2024,
  retention2026,
];

/**
 * The declaration of intent (Wyo. Const. art. 5, sec. 4(h)). Its first day, six months before the
 * general election, is always a Sunday; W.S. 22-2-110(a) moves a period's first day to the
 * preceding business day, and the newest calendar (2026) prints Friday, May 1 for Sunday, May 3
 * (D-962). The last day, three months before, is always a Monday.
 */
export const WY_COURTS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'wy.wy_court_retention.incumbent',
    trackSet: 'wy_court_retention',
    track: 'incumbent',
    rolled: {
      caseId: 'wy-2026-supreme-court-justice-declaration',
      field: 'opensOn',
      unrolled: '2026-05-03',
      direction: 'previous_business_day',
    },
  },
];
