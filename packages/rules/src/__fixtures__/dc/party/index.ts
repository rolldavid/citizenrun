// Every fixture of the District of Columbia's party family, in file-name order (PIPE-rules-fixtures
// rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as calendar2022 } from './2022-primary-calendar.fixtures.ts';
import { fixture as results2022 } from './2022-primary-results.fixtures.ts';
import { fixture as calendar2024 } from './2024-primary-calendar.fixtures.ts';
import { fixture as results2024 } from './2024-primary-results.fixtures.ts';
import { fixture as democraticPlan2026 } from './2026-democratic-plan.fixtures.ts';
import { fixture as calendar2026 } from './2026-primary-calendar.fixtures.ts';
import { fixture as republicanPlan2026 } from './2026-republican-plan.fixtures.ts';

export const DC_PARTY_FIXTURES: readonly RulesFixture[] = [
  calendar2022,
  results2022,
  calendar2024,
  results2024,
  democraticPlan2026,
  calendar2026,
  republicanPlan2026,
];

/** Cases that need the District's own holidays: none (no fixture date moved over one). */
export const DC_PARTY_STATE_TEST_CASES: readonly RulesFixture[] = [];
