// Every fixture of Tennessee's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as august2022 } from './2022-august-arlington.fixtures.ts';
import { fixture as november2022 } from './2022-november-shelby.fixtures.ts';
import { fixture as august2024 } from './2024-august-arlington.fixtures.ts';
import { fixture as november2024 } from './2024-november-shelby.fixtures.ts';
import { fixture as august2026 } from './2026-august-arlington.fixtures.ts';
import { fixture as november2026 } from './2026-november-shelby.fixtures.ts';

export const TN_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  august2022,
  november2022,
  august2024,
  november2024,
  august2026,
  november2026,
];
