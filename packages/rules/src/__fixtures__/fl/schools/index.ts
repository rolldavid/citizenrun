// Every fixture of Florida's school and education family, in file-name order (PIPE-rules-fixtures
// rule 1), and the family's rule declarations (PIPE-rules-fixtures rule 5): on the federal holiday
// list, as the family test runs, and on the state's, as the state test runs.
import type { RollProof, RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { Citation, RulesFixture, TrackKind } from '../../../types.ts';
import { fixture as schoolBoard2020 } from './2020-school-board.fixtures.ts';
import { fixture as superintendent2020 } from './2020-superintendent.fixtures.ts';
import { fixture as calendar2022 } from './2022-calendar.fixtures.ts';
import { fixture as schoolBoard2022 } from './2022-school-board.fixtures.ts';
import { fixture as schoolBoard2024 } from './2024-school-board.fixtures.ts';
import { fixture as superintendent2024 } from './2024-superintendent.fixtures.ts';
import { fixture as schoolBoard2026 } from './2026-school-board.fixtures.ts';
import { fixture as superintendentStatute } from './2032-superintendent-statute.fixtures.ts';

export const FL_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  schoolBoard2020,
  superintendent2020,
  calendar2022,
  schoolBoard2022,
  schoolBoard2024,
  superintendent2024,
  schoolBoard2026,
  superintendentStatute,
];

/**
 * The cases the state test runs and the family test leaves out. No published date moved over a
 * Florida holiday the federal list lacks: the 2024 period closed at noon on Friday June 14, 2024,
 * Flag Day (s. 683.01(1)(n)), unmoved, so the state test declares the closing day as falling where
 * it falls (flSchoolsStateDeclaredRules), not as never rolling. The 2020 cases are here because the
 * federal list begins in 2020 and a roll proof reads the calendar of the year before; Florida's
 * list begins in 2019.
 */
export const FL_SCHOOLS_STATE_TEST_CASES: readonly string[] = [
  'fl-2020-miami-dade-school-board-district-1-nonpartisan',
  'fl-2020-miami-dade-school-board-district-1-write-in',
  'fl-2020-liberty-superintendent-party-primary',
  'fl-2020-liberty-superintendent-general',
];

const BOARD = 'fl_school_board';
const SUPERINTENDENT = 'fl_school_superintendent';

const NEVER_ROLLS =
  'Every day is counted back from the Tuesday primary eleven weeks before the general election (ss. 100.061, 105.031(1), 99.061(2)): qualifying opens on a Monday from June 6 to 12 and closes on a Friday from June 10 to 16, and the petition deadline, 28 days before it opens, is a Monday from May 9 to 15. No federal holiday falls on those days.';
const SPARSE_REASON =
  'An elected superintendent is chosen only in years that are multiples of four (Art. IX, s. 5; s. 100.041(1)); 2020 and 2024 are the published years the state holiday calendar reaches (2024 alone on the federal list, which begins in 2020), and the 2032 and 2036 statute cases make up three contest years';
const SPARSE_AWAITED =
  "The Division of Elections' 2028 calendar once published; the 2016 calendar lies before the holiday calendars of 2019 to 2100";

/** The superintendent's published years the family test reaches, and the state test's. */
const FEDERAL_LIST_YEARS: readonly number[] = [2024];
const STATE_LIST_YEARS: readonly number[] = [2020, 2024];

type Field = 'opensOn' | 'closesOn' | 'petitionDue';
const WITH_PETITION: readonly Field[] = ['opensOn', 'closesOn', 'petitionDue'];
const WITHOUT_PETITION: readonly Field[] = ['opensOn', 'closesOn'];

function never(fields: readonly Field[]): RollProof {
  return { never: true, fields, reason: NEVER_ROLLS };
}

/** A declaration; with `publishedYears`, a sparse one (D-967, D-969) around `roll`. */
function declare(
  trackSet: string,
  track: TrackKind,
  roll: RollProof,
  publishedYears: readonly number[] | null,
): RuleDeclaration {
  return {
    id: `fl.${trackSet}.${track}`,
    trackSet,
    track,
    rolled:
      publishedYears === null
        ? roll
        : {
            sparse: true,
            publishedYears,
            awaited: SPARSE_AWAITED,
            reason: SPARSE_REASON,
            roll,
          },
  };
}

/** One declaration per (track set, track) pair the fixtures exercise, on the federal list. */
export const FL_SCHOOLS_DECLARED_RULES: readonly RuleDeclaration[] = [
  declare(BOARD, 'nonpartisan', never(WITH_PETITION), null),
  declare(BOARD, 'write_in', never(WITHOUT_PETITION), null),
  declare(SUPERINTENDENT, 'party_primary', never(WITH_PETITION), FEDERAL_LIST_YEARS),
  declare(SUPERINTENDENT, 'independent', never(WITH_PETITION), FEDERAL_LIST_YEARS),
  declare(SUPERINTENDENT, 'write_in', never(WITHOUT_PETITION), FEDERAL_LIST_YEARS),
];

const CLOSE_REASON =
  'Qualifying ends at noon of the 67th day before the primary (ss. 105.031(1), 99.061(2)); the primary is a Tuesday, so the day is a Friday from June 10 to 16. No section of the Election Code moves a qualifying day off a legal holiday, and the 2024 period ended on Friday June 14, Flag Day (s. 683.01(1)(n)), unmoved.';
const GENERAL_CLOSE_REASON =
  'A write-in or no-party candidate qualifies in the same period, which ends at noon of the 67th day before the primary; the primary is the Tuesday eleven weeks before the general (s. 100.061), so the day is the 144th before the general, a Friday from June 10 to 16. The 2024 period ended on Friday June 14, Flag Day, unmoved.';

function fallsWhere(daysBeforeContest: number, statute: Citation, reason: string): RollProof {
  return {
    fallsWhereItFalls: true,
    fields: ['closesOn'],
    on: { daysBeforeContest },
    statute,
    reason,
  };
}

/**
 * The declarations for the state test, on Florida's holidays (s. 683.01): the closing day reaches
 * Flag Day, June 14, a Friday in 2024 and 2030, and the calendars leave it there, so it falls where
 * it falls; the opening Monday (June 6 to 12) and the petition Monday (May 9 to 15) meet no state
 * holiday.
 */
export function flSchoolsStateDeclaredRules(citations: {
  readonly boardPeriod: Citation;
  readonly superintendentPeriod: Citation;
  readonly superintendentWriteIn: Citation;
}): readonly RuleDeclaration[] {
  return [
    declare(BOARD, 'nonpartisan', fallsWhere(67, citations.boardPeriod, CLOSE_REASON), null),
    declare(BOARD, 'write_in', fallsWhere(144, citations.boardPeriod, GENERAL_CLOSE_REASON), null),
    declare(
      SUPERINTENDENT,
      'party_primary',
      fallsWhere(67, citations.superintendentPeriod, CLOSE_REASON),
      STATE_LIST_YEARS,
    ),
    declare(
      SUPERINTENDENT,
      'independent',
      fallsWhere(144, citations.superintendentPeriod, GENERAL_CLOSE_REASON),
      STATE_LIST_YEARS,
    ),
    declare(
      SUPERINTENDENT,
      'write_in',
      fallsWhere(144, citations.superintendentWriteIn, GENERAL_CLOSE_REASON),
      STATE_LIST_YEARS,
    ),
  ];
}
