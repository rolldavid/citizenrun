// Every fixture of Pennsylvania's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as courts2021Municipal } from './2021-municipal.fixtures.ts';
import { fixture as courts2021RetentionDeclaration } from './2021-retention-declaration.fixtures.ts';
import { fixture as courts2023Municipal } from './2023-municipal.fixtures.ts';
import { fixture as courts2023RetentionDeclaration } from './2023-retention-declaration.fixtures.ts';
import { fixture as courts2024General } from './2024-general.fixtures.ts';
import { fixture as courts2025Municipal } from './2025-municipal.fixtures.ts';
import { fixture as courts2025RetentionDeclaration } from './2025-retention-declaration.fixtures.ts';
import { fixture as courts2026General } from './2026-general.fixtures.ts';
import { fixture as courts2027MunicipalPrimary } from './2027-municipal-primary.fixtures.ts';

export const PA_COURTS_FIXTURES: readonly RulesFixture[] = [courts2021Municipal, courts2023Municipal, courts2024General, courts2025Municipal, courts2026General, courts2027MunicipalPrimary];

/**
 * The declarations of candidacy for retention (the `incumbent` track, art. V, § 15(b)), in file-name
 * order. The courts part's test runs them; they join PA_COURTS_FIXTURES once the state test declares
 * their rules.
 */
export const PA_COURTS_RETENTION_FIXTURES: readonly RulesFixture[] = [courts2021RetentionDeclaration, courts2023RetentionDeclaration, courts2025RetentionDeclaration];
