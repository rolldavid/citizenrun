// Every fixture of Alabama's school and education family, in file-name order (PIPE-rules-fixtures
// rule 1), and the declaration of each rule they exercise (PIPE-rules-fixtures rule 5).
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { DECLARATION, DECLARATION_DAYS_BEFORE } from '../../../states/al/schools.ts';
import { fixture as statewide2022 } from './2022-statewide.fixtures.ts';
import { fixture as statewide2024 } from './2024-statewide.fixtures.ts';
import { fixture as statewide2026 } from './2026-statewide.fixtures.ts';

export const AL_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  statewide2022,
  statewide2024,
  statewide2026,
];

/**
 * The cases whose published date moved over an Alabama holiday the federal list lacks: none, since
 * no date of these calendars moved (README "Rules parts" item 4).
 */
export const AL_SCHOOLS_STATE_TEST_CASES: readonly string[] = [];

const DECLARATION_REASON =
  'The declaration of candidacy is due 116 days before the primary, a Friday; the 2024 calendar left it on Friday, November 10, 2023, the Veterans Day state holiday, so the date falls where it falls';
const PETITION_REASON =
  'The independent petition is due on the day of the primary, a Tuesday (the first Tuesday in March, the fourth Tuesday in May through 2024, the Tuesday before Memorial Day from 2025); no holiday of the list falls on those Tuesdays';

function declared(trackSet: string): readonly RuleDeclaration[] {
  return [
    {
      id: `al.${trackSet}.party_primary`,
      trackSet,
      track: 'party_primary',
      rolled: {
        fallsWhereItFalls: true,
        fields: ['closesOn'],
        on: { daysBeforeContest: DECLARATION_DAYS_BEFORE },
        statute: DECLARATION,
        reason: DECLARATION_REASON,
      },
    },
    {
      id: `al.${trackSet}.independent`,
      trackSet,
      track: 'independent',
      rolled: { never: true, fields: ['closesOn'], reason: PETITION_REASON },
    },
  ];
}

/** One declaration per (track set, track) pair the fixtures exercise. */
export const AL_SCHOOLS_DECLARED_RULES: readonly RuleDeclaration[] = [
  ...declared('al_school_county'),
  ...declared('al_school_state'),
];
