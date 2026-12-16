// Every fixture of Michigan's special-district family (PIPE-rules-fixtures rule 1). None: the one
// elected office of the family's fragment, a conservation district's director, is elected at an
// annual meeting on a date each district's board sets (MCL 324.9307(2)), so its schedule gives no
// contest and no official calendar publishes a date of it (D-380).
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

export const MI_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [];

/** No (track set, track) pair is exercised, so no rule is declared. */
export const MI_SPECIAL_DISTRICTS_DECLARED_RULES: readonly RuleDeclaration[] = [];

/**
 * The cases whose published date moved over a Michigan holiday the federal list lacks: none
 * (D-951).
 */
export const MI_SPECIAL_DISTRICTS_STATE_TEST_CASES: readonly string[] = [];

/** A conservation district's directors: five at large, four-year terms, nonpartisan. */
export const CONSERVATION_DIRECTORS: FixtureOffice = {
  templateKey: 'conservation-district-directors',
  officeTypeId: 'soil-water-conservation-board',
  jurisdictionKind: 'special_district',
  schedule: 'mi_district_conservation',
  trackSet: 'mi_district_conservation',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: null,
  partisan: false,
  payAnnualCents: null,
  population: null,
};
