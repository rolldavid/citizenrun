// Every fixture of New Hampshire's school and education family, in file-name order (PIPE-rules-fixtures
// rule 1), and the declaration of each rule they exercise (PIPE-rules-fixtures rule 5).
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as town2022 } from './2022-town.fixtures.ts';
import { fixture as town2024 } from './2024-town.fixtures.ts';
import { fixture as town2025 } from './2025-town.fixtures.ts';
import { fixture as town2026Alton } from './2026-town-alton.fixtures.ts';
import { fixture as town2026 } from './2026-town.fixtures.ts';

export const NH_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  town2022,
  town2024,
  town2025,
  town2026Alton,
  town2026,
];

/** One declaration per (track set, track) pair the fixtures exercise. */
export const NH_SCHOOLS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nh.nh_school_declaration.nonpartisan',
    trackSet: 'nh_school_declaration',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The filing period ends on the Friday 39 days before the second Tuesday in March, a Friday from 28 January to 3 February; no federal holiday and no RSA 288:1 holiday falls on those days, so RSA 652:18, II never moves it',
    },
  },
];
