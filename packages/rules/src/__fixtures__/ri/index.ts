import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import type { RulesFixture, TrackKind } from '../../types.ts';
import { RI_PARTISAN } from '../../states/ri/statewide.ts';
import { RI_COURT_PROBATE_TRACKS } from '../../states/ri/courts.ts';
import {
  RI_MUNI_CITY_NONPARTISAN,
  RI_MUNI_CITY_PARTISAN,
  RI_MUNI_NEWPORT_NONPARTISAN,
  RI_MUNI_NONPARTISAN_TRACKS,
  RI_MUNI_PARTISAN_TRACKS,
  RI_MUNI_PROVIDENCE_PARTISAN,
  RI_MUNI_WOONSOCKET_NONPARTISAN,
} from '../../states/ri/municipal.ts';
import { RI_STATEWIDE_FIXTURES } from './statewide/index.ts';
import { RI_COUNTIES_FIXTURES } from './counties/index.ts';
import { RI_MUNICIPAL_FIXTURES } from './municipal/index.ts';
import { RI_SCHOOLS_FIXTURES, RI_SCHOOLS_DECLARED_RULES } from './schools/index.ts';
import { RI_SPECIAL_DISTRICTS_FIXTURES } from './special-districts/index.ts';
import { RI_COURTS_FIXTURES } from './courts/index.ts';
import { RI_PARTY_FIXTURES, RI_PARTY_DECLARED_RULES } from './party/index.ts';

export {
  RI_STATEWIDE_FIXTURES,
  RI_COUNTIES_FIXTURES,
  RI_MUNICIPAL_FIXTURES,
  RI_SCHOOLS_FIXTURES,
  RI_SPECIAL_DISTRICTS_FIXTURES,
  RI_COURTS_FIXTURES,
  RI_PARTY_FIXTURES,
};

export const RI_FIXTURES: readonly RulesFixture[] = [
  ...RI_STATEWIDE_FIXTURES,
  ...RI_COUNTIES_FIXTURES,
  ...RI_MUNICIPAL_FIXTURES,
  ...RI_SCHOOLS_FIXTURES,
  ...RI_SPECIAL_DISTRICTS_FIXTURES,
  ...RI_COURTS_FIXTURES,
  ...RI_PARTY_FIXTURES,
];

const NEVER_ROLLS_DECLARATION =
  '§ 17-14-1: the declaration period closes on the last Wednesday in June that follows a Monday in June (24 to 30 June); § 17-14-11(a): nomination papers are due on the 60th day before the eighth Tuesday before the general election (that Tuesday is 7 to 13 September, so a Friday from 9 to 15 July). No legal holiday of § 25-1-1 falls on a weekday in either range (Juneteenth and its observed Monday fall by 21 June; Independence Day and its observed Monday by 6 July; Victory Day is a Monday in August), so § 17-1-7 never moves either day';

function declare(trackSet: string, track: TrackKind): RuleDeclaration {
  return {
    id: `ri.${trackSet}.${track}`,
    trackSet,
    track,
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS_DECLARATION },
  };
}

/** One declaration per (track set, track) the fixtures exercise (PIPE-rules-fixtures rule 4). */
export const RI_DECLARED_RULES: readonly RuleDeclaration[] = [
  declare(RI_PARTISAN, 'party_primary'),
  declare(RI_PARTISAN, 'independent'),
  declare(RI_MUNI_PARTISAN_TRACKS, 'party_primary'),
  declare(RI_MUNI_PARTISAN_TRACKS, 'independent'),
  declare(RI_MUNI_CITY_PARTISAN, 'party_primary'),
  declare(RI_MUNI_CITY_PARTISAN, 'independent'),
  declare(RI_MUNI_PROVIDENCE_PARTISAN, 'party_primary'),
  declare(RI_MUNI_PROVIDENCE_PARTISAN, 'independent'),
  declare(RI_MUNI_NONPARTISAN_TRACKS, 'nonpartisan'),
  declare(RI_MUNI_CITY_NONPARTISAN, 'nonpartisan'),
  declare(RI_MUNI_NEWPORT_NONPARTISAN, 'nonpartisan'),
  declare(RI_MUNI_WOONSOCKET_NONPARTISAN, 'nonpartisan'),
  ...RI_SCHOOLS_DECLARED_RULES,
  declare(RI_COURT_PROBATE_TRACKS, 'party_primary'),
  declare(RI_COURT_PROBATE_TRACKS, 'independent'),
  ...RI_PARTY_DECLARED_RULES,
];
