// Every fixture of North Dakota's special-districts family, in file-name order (PIPE-rules-fixtures
// rule 1), and the rule declarations the family test and the state test share.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as election2022 } from './2022-election.fixtures.ts';
import { fixture as election2024 } from './2024-election.fixtures.ts';
import { fixture as election2026 } from './2026-election.fixtures.ts';
import { fixture as soilStatute2030 } from './2030-soil-statute.fixtures.ts';
import { fixture as soilStatute2032 } from './2032-soil-statute.fixtures.ts';

export const ND_SPECIAL_DISTRICTS_FIXTURES: readonly RulesFixture[] = [
  election2022,
  election2024,
  election2026,
  soilStatute2030,
  soilStatute2032,
];

/**
 * The cases whose published date moved over a North Dakota holiday the federal list lacks: none.
 * The April deadlines are Mondays from April 5 to 11 and the supervisors' a Monday from August 30
 * to September 5, which only Labor Day, on both lists, reaches.
 */
export const ND_SPECIAL_DISTRICTS_STATE_TEST_CASES: readonly string[] = [];

const APRIL_MONDAY =
  'sixty-four days before a second Tuesday in June (June 8 to 14) is a Monday from April 5 to 11, and no holiday of 1-03-01 or of the federal list falls on a Monday in that range';

export const ND_SPECIAL_DISTRICTS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'nd.nd_district_county_petition.nonpartisan',
    trackSet: 'nd_district_county_petition',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason: `61-24.5-06: ${APRIL_MONDAY}`,
    },
  },
  {
    id: 'nd.nd_district_city_petition.nonpartisan',
    trackSet: 'nd_district_city_petition',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason: `40-21-07 and 40-21-02: ${APRIL_MONDAY}`,
    },
  },
  {
    id: 'nd.nd_district_soil_petition.nonpartisan',
    trackSet: 'nd_district_soil_petition',
    track: 'nonpartisan',
    rolled: {
      sparse: true,
      publishedYears: [2026],
      awaited:
        "the Secretary of State's 2028 and 2030 election calendars, which publish the supervisors' general election deadline",
      roll: {
        caseId: 'nd-2030-general-soil-supervisors-statute',
        field: 'closesOn',
        unrolled: '2030-09-02',
        direction: 'next_business_day',
      },
      reason:
        "4.1-20-16 sets the supervisors' petition sixty-four days before their election, the general; the 2026 guide is the first calendar to publish that day (the 2022 and 2024 calendars printed the April county deadline, earlier practice under D-962), so 2030 and 2032 are statute cases, and 2030's falls on Labor Day and moves to the next business day (1-03-05)",
    },
  },
];
