// Every fixture of Oklahoma's school and education family, in file-name order (PIPE-rules-fixtures
// rule 1), and the declaration of each rule they exercise (PIPE-rules-fixtures rule 5). The boards
// of education are fixtured from the State Election Board's Board of Education filing packets of
// 2024 to 2027 (the 2022 packet's December 2021 dates fall before the federal holiday list the
// never-roll proof reads). The State Superintendent of Public Instruction is elected every fourth year,
// so its rules have two published years in reach (2022, 2026) and a 2030 statute case (D-967, D-969).
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as superintendent2022 } from './2022-superintendent.fixtures.ts';
import { fixture as board2024 } from './2024-board.fixtures.ts';
import { fixture as board2025 } from './2025-board.fixtures.ts';
import { fixture as board2026 } from './2026-board.fixtures.ts';
import { fixture as superintendent2026 } from './2026-superintendent.fixtures.ts';
import { fixture as board2027 } from './2027-board.fixtures.ts';
import { fixture as superintendent2030 } from './2030-superintendent-statute.fixtures.ts';

export const OK_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  superintendent2022,
  board2024,
  board2025,
  board2026,
  superintendent2026,
  board2027,
  superintendent2030,
];

const APRIL_WEEK =
  'The filing period opens on the first Wednesday of April (the second before Laws 2023, c. 329), from April 1 to 14, and closes on the Friday after it, from April 3 to 16; no federal or Oklahoma holiday falls from April 1 to 16';
const SUPERINTENDENT_AWAITED =
  "The State Election Board's 2030 statutory election dates once published, and a 2018 calendar, which no election authority host in reach still publishes";
const SPARSE_REASON =
  'The office is elected every fourth year and two published calendars are in reach; the 2030 statute case makes the third contest year';

/** One declaration per (track set, track) pair the fixtures exercise. */
export const OK_SCHOOLS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ok.ok_school_nonpartisan.nonpartisan',
    trackSet: 'ok_school_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'The filing period runs from the first Monday in December to the Wednesday after it, from December 1 to 9; no federal or Oklahoma holiday falls from December 1 to 9',
    },
  },
  {
    id: 'ok.ok_school_partisan.party_primary',
    trackSet: 'ok_school_partisan',
    track: 'party_primary',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited: SUPERINTENDENT_AWAITED,
      reason: SPARSE_REASON,
      roll: { never: true, fields: ['opensOn', 'closesOn'], reason: APRIL_WEEK },
    },
  },
  {
    id: 'ok.ok_school_partisan.independent',
    trackSet: 'ok_school_partisan',
    track: 'independent',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited: SUPERINTENDENT_AWAITED,
      reason: SPARSE_REASON,
      roll: { never: true, fields: ['opensOn', 'closesOn'], reason: APRIL_WEEK },
    },
  },
];
