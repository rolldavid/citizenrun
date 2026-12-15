// Every fixture of Florida's special-districts family, in file-name order (PIPE-rules-fixtures
// rule 1), and the rule declarations of the family test and of the state test.
import {
  FL_DISTRICT_QUALIFYING,
  FL_DISTRICT_QUALIFYING_SECTION,
  FL_DISTRICT_WRITE_IN_SECTION,
} from '../../../states/fl/special-districts.ts';
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as calendar2022 } from './2022-calendar.fixtures.ts';
import { fixture as calendar2024 } from './2024-calendar.fixtures.ts';
import { fixture as electionDates2026 } from './2026-election-dates.fixtures.ts';
import { fixture as qualifying2026 } from './2026-qualifying.fixtures.ts';

export const FL_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  calendar2022,
  calendar2024,
  electionDates2026,
  qualifying2026,
];

/**
 * The cases whose published date moved over a Florida holiday the federal list lacks: none. No
 * published day moved: the 2024 period closed at noon on Friday June 14, Flag Day, unmoved, and no
 * section of the Election Code moves a qualifying day off a legal holiday (D-330).
 */
export const FL_SPECIAL_DISTRICTS_STATE_TEST_CASES: readonly string[] = [];

/**
 * Every day is counted back from the Tuesday primary eleven weeks before the general (s. 100.061):
 * qualifying opens on the 71st day before it, a Monday from 7 to 13 June, and closes at noon of the
 * 67th, a Friday from 11 to 17 June (s. 99.061(3), (4)(a)); petitions are due 28 days before it
 * opens, a Monday from 10 to 16 May (s. 99.095(3)). No federal holiday falls on those days. On the
 * state's list Flag Day (June 14) can fall on the Friday, and no section moves a qualifying day off
 * a legal holiday (the 2024 calendar closed on Friday 14 June unmoved): the state test declares
 * the close with the state's holidays as falling where it falls.
 */
const NEVER_ROLLS =
  'Every day is counted back from the Tuesday primary eleven weeks before the general election (s. 100.061): qualifying opens on a Monday from June 7 to 13 and closes at noon on a Friday from June 11 to 17 (s. 99.061(3)), and petitions are due on a Monday from May 10 to 16 (s. 99.095(3)), days no federal holiday reaches.';

export const FL_SPECIAL_DISTRICTS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'fl.fl_district_qualifying.nonpartisan',
    trackSet: FL_DISTRICT_QUALIFYING,
    track: 'nonpartisan',
    rolled: { never: true, fields: ['opensOn', 'closesOn', 'petitionDue'], reason: NEVER_ROLLS },
  },
  {
    id: 'fl.fl_district_qualifying.write_in',
    trackSet: FL_DISTRICT_QUALIFYING,
    track: 'write_in',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: NEVER_ROLLS },
  },
];

/**
 * The same rules on the state's own holidays, for the state test: the close falls where it falls, as the statewide family declares its period.
 */
export const FL_SPECIAL_DISTRICTS_STATE_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'fl.fl_district_qualifying.nonpartisan',
    trackSet: FL_DISTRICT_QUALIFYING,
    track: 'nonpartisan',
    rolled: {
      fallsWhereItFalls: true,
      fields: ['closesOn'],
      on: { daysBeforeContest: 144 },
      statute: FL_DISTRICT_QUALIFYING_SECTION,
      reason:
        'A special district candidate qualifies until noon of the 67th day before the primary (s. 99.061(3)); the primary is the Tuesday eleven weeks before the general (s. 100.061), so the day is the 144th before the general, a Friday from 11 to 17 June. No section of the Election Code moves a qualifying day off a legal holiday, and the 2024 calendar ends qualifying on Friday 14 June, Flag Day (s. 683.01(1)(n)), unmoved.',
    },
  },
  {
    id: 'fl.fl_district_qualifying.write_in',
    trackSet: FL_DISTRICT_QUALIFYING,
    track: 'write_in',
    rolled: {
      fallsWhereItFalls: true,
      fields: ['closesOn'],
      on: { daysBeforeContest: 144 },
      statute: FL_DISTRICT_WRITE_IN_SECTION,
      reason:
        'A write-in candidate qualifies until noon of the last day of the special district period (s. 99.061(4)(a)), the 67th day before the primary and so the 144th before the general (s. 100.061), a Friday from 11 to 17 June. No section of the Election Code moves a qualifying day off a legal holiday, and the 2024 calendar ends qualifying on Friday 14 June, Flag Day, unmoved.',
    },
  },
];
