// Every fixture of Illinois's courts family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as retentionDeclaration2022 } from './2022-general-retention-declaration.fixtures.ts';
import { fixture as retentionDeclaration2024 } from './2024-general-retention-declaration.fixtures.ts';
import { fixture as retentionDeclaration2026 } from './2026-general-retention-declaration.fixtures.ts';

export const IL_COURTS_FIXTURES: readonly RulesFixture[] = [
  retentionDeclaration2022,
  retentionDeclaration2024,
  retentionDeclaration2026,
];
