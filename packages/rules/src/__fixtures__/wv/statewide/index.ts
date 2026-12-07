// Every fixture of West Virginia's statewide family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as runningForOffice2020 } from './2020-running-for-office.fixtures.ts';
import { fixture as candidateFiling2022 } from './2022-candidate-filing.fixtures.ts';
import { fixture as runningForOffice2024 } from './2024-running-for-office.fixtures.ts';
import { fixture as electionsCalendar2026 } from './2026-elections-calendar.fixtures.ts';

export const WV_STATEWIDE_FIXTURES: readonly RulesFixture[] = [
  runningForOffice2020,
  candidateFiling2022,
  runningForOffice2024,
  electionsCalendar2026,
];
