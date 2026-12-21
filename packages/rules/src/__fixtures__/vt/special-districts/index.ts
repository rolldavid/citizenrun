// Every fixture of Vermont's special-district family, in file-name order (PIPE-rules-fixtures rule 1).
// The fire districts have none: no dated notice of a fire district's annual meeting was found on an
// official host (D-380).
import type { RulesFixture } from '../../../types.ts';
import { fixture as efud2024 } from './2024-efud-annual-meeting.fixtures.ts';
import { fixture as efud2025 } from './2025-efud-annual-meeting.fixtures.ts';
import { fixture as efud2026 } from './2026-efud-annual-meeting.fixtures.ts';

export const VT_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [efud2024, efud2025, efud2026];
