// Every fixture of Georgia's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as faq2022 } from './2022-election-faq.fixtures.ts';
import { fixture as calendar2024 } from './2024-state-calendar.fixtures.ts';
import { fixture as notice2026 } from './2026-notice-of-election.fixtures.ts';

/** The fixtures the family test runs on the federal holiday list. */
export const GA_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  faq2022,
  calendar2024,
  notice2026,
];

/** No published date of this family moved over a Georgia holiday the federal list lacks. */
export const GA_SPECIAL_DISTRICTS_STATE_FIXTURES: readonly RulesFixture[] = [];
