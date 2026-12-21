// Every fixture of Vermont's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as townMeeting2024 } from './2024-town-meeting.fixtures.ts';
import { fixture as townMeeting2025 } from './2025-town-meeting.fixtures.ts';
import { fixture as townMeeting2026 } from './2026-town-meeting.fixtures.ts';

export const VT_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  townMeeting2024,
  townMeeting2025,
  townMeeting2026,
];
