// Every fixture of Rhode Island's municipal family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture, TrackKind } from '../../../types.ts';
import {
  RI_MUNI_CITY_NONPARTISAN,
  RI_MUNI_CITY_PARTISAN,
  RI_MUNI_NEWPORT_NONPARTISAN,
  RI_MUNI_NONPARTISAN_TRACKS,
  RI_MUNI_PARTISAN_TRACKS,
  RI_MUNI_PROVIDENCE_PARTISAN,
  RI_MUNI_WOONSOCKET_NONPARTISAN,
} from '../../../states/ri/municipal.ts';
import { fixture as declarations2022 } from './2022-declarations.fixtures.ts';
import { fixture as papers2022 } from './2022-nomination-papers.fixtures.ts';
import { fixture as general2024 } from './2024-general.fixtures.ts';
import { fixture as primary2024 } from './2024-primary.fixtures.ts';
import { fixture as general2026 } from './2026-general.fixtures.ts';
import { fixture as primary2026 } from './2026-primary.fixtures.ts';

import { fixture as providence2030 } from './2030-providence-statute.fixtures.ts';

export const RI_MUNICIPAL_FIXTURES: readonly RulesFixture[] = [
  declarations2022,
  papers2022,
  general2024,
  primary2024,
  general2026,
  primary2026,
  providence2030,
];

const NEVER_ROLLS_DECLARATION =
  '§ 17-14-1: the declaration period closes on the last Wednesday in June that follows a Monday in June (24 to 30 June); § 17-14-11(a): nomination papers are due on the 60th day before the eighth Tuesday before the general election (that Tuesday is 7 to 13 September, so a Friday from 9 to 15 July). No legal holiday of § 25-1-1 falls on a weekday in either range (Juneteenth and its observed Monday fall by 21 June; Independence Day and its observed Monday by 6 July; Victory Day is a Monday in August), so § 17-1-7 never moves either day';

function declare(trackSet: string, track: TrackKind): RuleDeclaration {
  const roll = {
    never: true,
    fields: ['closesOn', 'petitionDue'],
    reason: NEVER_ROLLS_DECLARATION,
  } as const;
  return {
    id: `ri.${trackSet}.${track}`,
    trackSet,
    track,
    rolled:
      trackSet === RI_MUNI_PROVIDENCE_PARTISAN
        ? {
            sparse: true,
            publishedYears: [2022, 2026],
            awaited: 'Rhode Island Department of State 2030 election calendar guide',
            roll,
            reason:
              'Charter § 202 elects the Providence mayor every fourth year from 1982. Only 2022 and 2026 have published elections during the period this part serves.',
          }
        : roll,
  };
}

/** One declaration per (track set, track) the fixtures exercise (PIPE-rules-fixtures rule 4). */
export const RI_MUNICIPAL_DECLARED_RULES: readonly RuleDeclaration[] = [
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
];
