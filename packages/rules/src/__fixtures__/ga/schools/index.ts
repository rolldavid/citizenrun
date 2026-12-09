// Every fixture of Georgia's school and education family, in file-name order (PIPE-rules-fixtures
// rule 1), and the declaration of each rule they exercise (PIPE-rules-fixtures rule 5). The
// Secretary of State's calendars of 2022, 2024 and 2026 are read as the Decatur County Board of
// Elections publishes them. The State School Superintendent is elected every fourth year, so its
// rules have two published years in reach (2022, 2026) and a 2030 statute case (D-967, D-969).
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as primary2022 } from './2022-general-primary.fixtures.ts';
import { fixture as primary2024 } from './2024-general-primary.fixtures.ts';
import { fixture as primary2026 } from './2026-general-primary.fixtures.ts';
import { fixture as superintendent2030 } from './2030-superintendent-statute.fixtures.ts';

export const GA_SCHOOLS_FIXTURES: readonly RulesFixture[] = [
  primary2022,
  primary2024,
  primary2026,
  superintendent2030,
];

const QUALIFYING_WEEK =
  'Qualifying opens on the Monday 78 days before the general primary, from 29 February to 7 March, and closes on the Friday after it, from 4 to 11 March; the section moves neither for a holiday, and no federal or Georgia holiday falls on those days';
const SUPERINTENDENT_AWAITED =
  'The Secretary of State election calendar of 2030 once published, and the 2018 calendar, which no election authority host in reach still publishes';

/** One declaration per (track set, track) pair the fixtures exercise. */
export const GA_SCHOOLS_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ga.ga_school_nonpartisan.nonpartisan',
    trackSet: 'ga_school_nonpartisan',
    track: 'nonpartisan',
    rolled: { never: true, fields: ['opensOn', 'closesOn'], reason: QUALIFYING_WEEK },
  },
  {
    id: 'ga.ga_school_partisan.party_primary',
    trackSet: 'ga_school_partisan',
    track: 'party_primary',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited: SUPERINTENDENT_AWAITED,
      reason:
        'The office is elected every fourth year and two published calendars are in reach; the 2030 statute case makes the third contest year',
      roll: { never: true, fields: ['opensOn', 'closesOn'], reason: QUALIFYING_WEEK },
    },
  },
  {
    id: 'ga.ga_school_partisan.independent',
    trackSet: 'ga_school_partisan',
    track: 'independent',
    rolled: {
      sparse: true,
      publishedYears: [2022, 2026],
      awaited: SUPERINTENDENT_AWAITED,
      reason:
        'The office is elected every fourth year and two published calendars are in reach; the 2030 statute case makes the third contest year',
      roll: {
        never: true,
        fields: ['opensOn', 'closesOn', 'petitionDue'],
        reason:
          'The notice of candidacy opens on the Monday 246 days before the November election, from 29 February to 7 March, and closes on the Friday after it; the petition is due on the second Tuesday in July, from 8 to 14 July; no federal or Georgia holiday falls on those days',
      },
    },
  },
];
