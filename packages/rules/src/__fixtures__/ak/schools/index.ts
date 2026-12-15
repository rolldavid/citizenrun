// Every fixture of Alaska's school and education family, in file-name order (PIPE-rules-fixtures
// rule 1), and the declaration of each rule they exercise (PIPE-rules-fixtures rule 5). The regional
// school board elections and the municipalities' October election date are fixtured from the
// Division of Elections' calendars of 2024, 2025 and 2026.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as calendar2024 } from './2024-calendar.fixtures.ts';
import { fixture as calendar2025 } from './2025-calendar.fixtures.ts';
import { fixture as calendar2026 } from './2026-calendar.fixtures.ts';

export const AK_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  calendar2024,
  calendar2025,
  calendar2026,
];

/** One declaration per (track set, track) pair the fixtures exercise. */
export const AK_SCHOOLS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ak.ak_school_reaa.nonpartisan',
    trackSet: 'ak_school_reaa',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The deadline is the first Friday of August, from August 1 to 7; no federal or Alaska holiday falls from August 1 to 7',
    },
  },
  {
    id: 'ak.ak_school_reaa.write_in',
    trackSet: 'ak_school_reaa',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The deadline is five days before the first Tuesday in October, a Thursday from September 26 to October 2; no federal or Alaska holiday falls in that range',
    },
  },
];
