// MAP-clusters, MAP-pins, MAP-pulse: the style expressions of the map's data layers, and their
// TypeScript mirrors. Pure: tokens, the chosen level and today in, plain JSON out (D-201). Only the
// operators both map libraries share appear here; property names come from the tile-keys module.
import { MATCH_LEVEL_CODES, MATCH_LEVEL_PREFIX, issueKey } from '@citizenrun/shared';
import type { MapThemeTokens } from '@citizenrun/shared';

import type { StyleExpression, StyleValue } from '@/platform/map';

import { LEVEL_ORDER } from './layer-ids';
import type { MapLevel } from './layer-ids';
import {
  BUBBLE_FOUR_DIGITS,
  BUBBLE_THREE_DIGITS,
  COHORTS,
  MAP_SPRITE_UNIT,
  NO_DAY,
  PULSE_WITHIN_DAYS,
} from './map-constants';
import type { MatchCount } from './match-count';
import {
  FAR_BELOW,
  FAR_MOVES,
  NAMED_NUMBERS,
  NEAR_MOVES,
  NAMES_ALONE_FROM,
  NO_FAR_NUMBER,
  STATE_NAME_ZOOMS,
} from './state-names';

/** A pin of the chosen level is large; every other pin, and every pin with All, is medium. */
export type PinSize = 'medium' | 'large';

/** The office types the pins read: the glyph and the level of each. */
export type PinOfficeTypes = readonly { id: string; illustration: string; level: MapLevel }[];

/** An id no feature carries: the filter of an empty id set. */
const NO_ID = -1;
/** The sprite image of an office type with no glyph (MAP-sprite). */
export const DOT_IMAGE = 'map-dot';
/** The sprite image of a level's own glyph (MAP-sprite). */
export function levelImage(level: MapLevel): string {
  return `level-${level}`;
}
/** The tile key of the soonest filing day. */
const DAY_KEY = 'd';

/**
 * Features of the kinds named. A tile made before kinds were written carries none: such a feature
 * passes, so an older tile version draws as it did.
 */
export function kindFilter(kinds: readonly string[]): StyleExpression {
  return ['match', ['coalesce', ['get', 'kind'], ''], ['', ...kinds], true, false];
}

/** MAP-pulse: the soonest filing day number of a place, for the chosen issue or for every office; NO_DAY when none. */
export function dayExpression(issueId: string | null): StyleExpression {
  return ['coalesce', ['get', issueId === null ? DAY_KEY : issueKey(DAY_KEY, issueId)], NO_DAY];
}

/**
 * A set of feature ids; an empty set matches nothing (a `match` with no labels does not validate).
 * One branch per id: MapLibre Android refuses a list of numbers as one label (D-823).
 */
export function idSetFilter(ids: readonly number[]): StyleExpression {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return ['==', ['id'], NO_ID];
  return ['match', ['id'], ...unique.flatMap((id) => [id, true]), false];
}

function cohortClause(cohort: number): StyleExpression {
  return ['==', ['%', ['id'], COHORTS], cohort];
}

/** The clause that keeps only what the filters match; nothing with no filter set. */
function matchClause(match: MatchCount): StyleExpression[] {
  return match.active ? [['>', match.office, 0]] : [];
}

/** MAP-clusters: the numbers with a matching office, but the chosen place's own: its list says it. */
export function numberFilter(match: MatchCount, chosenDistrictId: string | null): StyleExpression {
  return [
    'all',
    ['==', ['get', 'cluster'], true],
    [
      'any',
      ['>=', ['zoom'], FAR_BELOW],
      ['!', ['in', ['coalesce', ['get', 'st'], ''], ['literal', [...NO_FAR_NUMBER]]]],
    ],
    ...(chosenDistrictId === null ? [] : [['!=', ['get', 'district_id'], chosenDistrictId]]),
    ...matchClause(match),
  ];
}

/** MAP-pins: the pins of one cohort with a matching office, but the selected place; a null cohort is the hit layer's filter (no cohort and no selection clause). */
export function pinFilter(
  match: MatchCount,
  cohort: number | null,
  selectedPlaceTileId: number | null,
): StyleExpression {
  const clauses: StyleExpression[] = [['==', ['get', 'cluster'], false]];
  if (cohort !== null) {
    clauses.push(cohortClause(cohort), ['!=', ['id'], selectedPlaceTileId ?? NO_ID]);
  }
  return ['all', ...clauses, ...matchClause(match)];
}

/** The ids of the office types of each level, in LEVEL_ORDER; a level with no type is left out. */
function typesByLevel(officeTypes: PinOfficeTypes): [MapLevel, string[]][] {
  const seen = new Set<string>();
  const groups = new Map<MapLevel, string[]>();
  for (const type of officeTypes) {
    if (seen.has(type.id)) continue;
    seen.add(type.id);
    groups.set(type.level, [...(groups.get(type.level) ?? []), type.id]);
  }
  return LEVEL_ORDER.flatMap((level) => {
    const ids = groups.get(level);
    return ids === undefined ? [] : [[level, [...ids].sort()] as [MapLevel, string[]]];
  });
}

/**
 * MAP-pins: one value per level for a pin, by the level of the office type its glyph shows. A type
 * this build does not know falls back to the first level the place holds an office of.
 */
function byPinLevel(
  officeTypes: PinOfficeTypes,
  value: (level: MapLevel) => string | number,
): StyleExpression {
  const counted: StyleExpression = [
    'case',
    ...LEVEL_ORDER.slice(0, -1).flatMap((level) => [
      ['has', `${MATCH_LEVEL_PREFIX}${MATCH_LEVEL_CODES[level]}`],
      value(level),
    ]),
    value('special'),
  ];
  const groups = typesByLevel(officeTypes);
  if (groups.length === 0) return counted;
  return [
    'match',
    ['get', 'top_type'],
    ...groups.flatMap(([level, ids]) => [ids, value(level)]),
    counted,
  ];
}

/**
 * How the pins say the chosen level (D-1142). `chosen` is null with All: each pin is then of the
 * level of its largest office. `narrowed`: the tiles can leave out what is of another level, so
 * every pin drawn stands for offices of the chosen one, whatever else its place holds.
 */
export type PinLevel = { chosen: MapLevel | null; narrowed: boolean };

/** The one level every pin drawn is of; null where each pin has its own. */
function sharedLevel(level: PinLevel): MapLevel | null {
  return level.narrowed ? level.chosen : null;
}

/** MAP-pins: the disc's color, the color of the pin's level. */
export function pinColorExpression(
  officeTypes: PinOfficeTypes,
  level: PinLevel,
  colors: Readonly<Record<MapLevel, string>>,
): string | StyleExpression {
  const shared = sharedLevel(level);
  return shared === null ? byPinLevel(officeTypes, (each) => colors[each]) : colors[shared];
}

/** MAP-pins: one number per size for a pin: large for the chosen level, medium for any other and with All. */
function byPinSize(
  officeTypes: PinOfficeTypes,
  level: PinLevel,
  value: (size: PinSize) => number,
): number | StyleExpression {
  if (level.chosen === null) return value('medium');
  if (level.narrowed) return value('large');
  return byPinLevel(officeTypes, (each) => value(each === level.chosen ? 'large' : 'medium'));
}

/** MAP-pins: the disc's radius. */
export function pinRadiusExpression(
  officeTypes: PinOfficeTypes,
  level: PinLevel,
  pin: MapThemeTokens['pin'],
): number | StyleExpression {
  return byPinSize(officeTypes, level, (size) => pin[size] / 2);
}

/** MAP-pins: the glyph's box at the glyph share of the disc (MAP-sprite). */
export function pinIconSizeExpression(
  officeTypes: PinOfficeTypes,
  level: PinLevel,
  pin: MapThemeTokens['pin'],
): number | StyleExpression {
  return byPinSize(officeTypes, level, (size) => (pin[size] * pin.glyphShare) / MAP_SPRITE_UNIT);
}

/**
 * MAP-pins: the sprite image of a pin's `top_type`: office types grouped by illustration, only those
 * the sprite holds, else the dot. A tile names only the place's largest office: where that one is not
 * of the level every pin is of, the glyph is the level's own.
 */
export function pinIconExpression(
  officeTypes: PinOfficeTypes,
  level: PinLevel,
  spriteNames: readonly string[],
): string | StyleExpression {
  const sprites = new Set(spriteNames);
  const shared = sharedLevel(level);
  const other = shared === null ? DOT_IMAGE : levelImage(shared);
  const seen = new Set<string>();
  const groups = new Map<string, string[]>();
  for (const type of officeTypes) {
    if (seen.has(type.id)) continue;
    seen.add(type.id);
    if (shared !== null && type.level !== shared) continue;
    if (!sprites.has(type.illustration)) continue;
    const ids = groups.get(type.illustration) ?? [];
    ids.push(type.id);
    groups.set(type.illustration, ids);
  }
  if (groups.size === 0) return other;
  const branches = [...groups.keys()]
    .sort()
    .flatMap((illustration) => [[...(groups.get(illustration) ?? [])].sort(), illustration]);
  return ['match', ['get', 'top_type'], ...branches, other];
}

/**
 * MAP-pulse: the pins of one size with a filing deadline 0 to PULSE_WITHIN_DAYS days away: of an
 * office that passes the filters, or of any office with none set.
 */
export function ringFilter(
  size: PinSize,
  officeTypes: PinOfficeTypes,
  level: PinLevel,
  match: MatchCount,
  issueId: string | null,
  today: number,
  selectedPlaceTileId: number | null,
): StyleExpression {
  const daysLeft: StyleExpression = ['-', dayExpression(issueId), today];
  const large = byPinSize(officeTypes, level, (each) => (each === 'large' ? 1 : 0));
  // Every pin has one size with All, and where the tiles hold the chosen level alone.
  if (typeof large === 'number' && (large === 1) !== (size === 'large')) return idSetFilter([]);
  return [
    'all',
    ['==', ['get', 'cluster'], false],
    ...(typeof large === 'number' ? [] : [['==', large, size === 'large' ? 1 : 0]]),
    ...(match.soon === null
      ? [
          ['>=', daysLeft, 0],
          ['<=', daysLeft, PULSE_WITHIN_DAYS],
        ]
      : [['>', match.soon, 0]]),
    ['!=', ['id'], selectedPlaceTileId ?? NO_ID],
    ...matchClause(match),
  ];
}

/** The radius of the dot in the sprite's own image, at icon size 1. */
const DOT_RADIUS = 12;

/** Half the side of that image: it has room of its own round the dot. */
const DOT_IMAGE_HALF = 18;

/** The three sizes of a disc, by how many digits it holds; the largest is left out in the far view. */
const discRadii = (
  dims: MapThemeTokens['dims'],
  far: boolean,
): readonly [number, number, number] => [
  dims.bubbleRadius,
  dims.bubbleRadius3,
  far ? dims.bubbleRadius3 : dims.bubbleRadius4,
];

const byDigits = (n: StyleExpression, values: readonly StyleValue[]): StyleExpression => {
  const [two = 0, three = 0, four = 0] = values;
  return ['step', n, two, BUBBLE_THREE_DIGITS, three, BUBBLE_FOUR_DIGITS, four];
};

/** MAP-clusters: the size of the sprite's dot under a number, by the number it shows (PC7B-02). */
export function numberDiscSizeExpression(
  n: StyleExpression,
  dims: MapThemeTokens['dims'],
): StyleExpression {
  const sizes = (far: boolean): StyleExpression =>
    byDigits(
      n,
      discRadii(dims, far).map((radius) => radius / DOT_RADIUS),
    );
  return ['step', ['zoom'], sizes(true), FAR_BELOW, sizes(false)];
}

/**
 * MAP-clusters: a symbol collides with its whole image, which is half as wide again as the dot in it,
 * and hid neighbours whose discs were far from touching. Taking the image's own room off leaves the
 * disc, its keyline and `numberGap`. The numbers of counties and places keep the wider room.
 */
export function numberPaddingExpression(
  n: StyleExpression,
  dims: MapThemeTokens['dims'],
): StyleExpression {
  // One value a side: MapLibre React Native reads this property as a list on Android.
  const sides = (side: number): StyleExpression => ['literal', [side, side, side, side]];
  // The library measures the image at its size one zoom further in.
  const boxed = discRadii(dims, false);
  const tight = (far: boolean): StyleExpression =>
    byDigits(
      n,
      discRadii(dims, far).map((radius, index) =>
        sides(
          radius +
            dims.bubbleKeyline +
            dims.numberGap -
            ((boxed[index] ?? radius) * DOT_IMAGE_HALF) / DOT_RADIUS,
        ),
      ),
    );
  return ['step', ['zoom'], tight(true), FAR_BELOW, tight(false), NAMES_ALONE_FROM, sides(0)];
}

/** TypeScript mirror of the disc's radius with its keyline, for the tooltip. */
export function numberRadiusOf(count: number, dims: MapThemeTokens['dims'], zoom: number): number {
  const [two, three, four] = discRadii(dims, zoom < FAR_BELOW);
  const radius = count >= BUBBLE_FOUR_DIGITS ? four : count >= BUBBLE_THREE_DIGITS ? three : two;
  return radius + dims.bubbleKeyline;
}

/** TypeScript mirror of `icon-offset`: how far the disc of a number stands from the number's own point. */
function numberMoveOf(
  properties: Readonly<Record<string, unknown>>,
  dims: MapThemeTokens['dims'],
  zoom: number,
): { move: readonly [number, number]; named: boolean } {
  const { st, kind } = properties;
  const rest = { move: [0, 0], named: false } as const;
  if (typeof st !== 'string' || kind !== 'state' || zoom >= NAMES_ALONE_FROM) return rest;
  const far = zoom < FAR_BELOW;
  const { usual, moved } = NAMED_NUMBERS[far ? 3 : 4];
  if (usual.includes(st)) return { move: [0, -dims.numberRise], named: true };
  const beside = moved[st];
  if (beside !== undefined) return { move: beside, named: true };
  const alone = (far ? FAR_MOVES : NEAR_MOVES)[st];
  return alone === undefined ? rest : { move: alone, named: false };
}

/**
 * MAP-clusters: whether a press `from` a number's own point lies in a corner of the square the
 * library takes presses for the number in, which its disc does not reach: it means what lies there.
 */
export function isBesideDisc(
  count: number,
  properties: Readonly<Record<string, unknown>>,
  from: { x: number; y: number },
  dims: MapThemeTokens['dims'],
  zoom: number,
): boolean {
  const { move, named } = numberMoveOf(properties, dims, zoom);
  const x = Math.abs(from.x - move[0]);
  const y = from.y - move[1];
  const reach =
    zoom < NAMES_ALONE_FROM
      ? numberRadiusOf(count, dims, zoom) + dims.numberGap
      : ((numberRadiusOf(count, dims, zoom) - dims.bubbleKeyline) * DOT_IMAGE_HALF) / DOT_RADIUS;
  // The name of a state is pressed with its number, and reaches further than the disc.
  if (x > reach + 1 || Math.abs(y) > reach + 1 || (named && y > 0)) return false;
  return Math.hypot(x, y) > reach;
}

/** MAP-clusters: the number in a bubble, in thousands with the suffix from BUBBLE_FOUR_DIGITS. */
export function bubbleTextExpression(n: StyleExpression, thousandSuffix: string): StyleExpression {
  return [
    'case',
    ['>=', n, BUBBLE_FOUR_DIGITS],
    ['concat', ['to-string', ['round', ['/', n, BUBBLE_FOUR_DIGITS]]], thousandSuffix],
    ['to-string', n],
  ];
}

/** How far under its point the library sets the second of two lines of these sizes, whatever their distance. */
const SECOND_LINE_UNDER = 9.5;

/**
 * A value of the numbers that differs where a state's name stands under its number: `named` for those
 * states, with how far the number moves, and `rest` for every other number, with how far it moves.
 */
function byNamedNumber(
  dims: MapThemeTokens['dims'],
  named: (move: readonly [number, number], far: boolean) => StyleValue,
  alone: (move: readonly [number, number], far: boolean) => StyleValue,
): StyleExpression {
  const rest = alone([0, 0], true);
  const at = (zoom: 3 | 4): StyleExpression => {
    const far = zoom < FAR_BELOW;
    const { usual, moved } = NAMED_NUMBERS[zoom];
    return [
      'case',
      ['!=', ['get', 'kind'], 'state'],
      rest,
      [
        'match',
        ['get', 'st'],
        [...usual],
        named([0, -dims.numberRise], far),
        ...Object.entries(moved).flatMap(([code, move]) => [code, named(move, far)]),
        ...Object.entries(far ? FAR_MOVES : NEAR_MOVES).flatMap(([code, move]) => [
          code,
          alone(move, far),
        ]),
        rest,
      ],
    ];
  };
  return ['step', ['zoom'], at(3), FAR_BELOW, at(4), NAMES_ALONE_FROM, rest];
}

/**
 * MAP-clusters: how a number is written. A state's name is one symbol with its number, so the two come
 * and go together and are placed as one; it stands only where both fit inside the state.
 */
export function numberTextLayout(
  number: StyleExpression,
  n: StyleExpression,
  nameColor: string,
  dims: MapThemeTokens['dims'],
): Readonly<Record<string, StyleValue>> {
  const plain: StyleExpression = ['format', number, {}];
  const name = {
    'font-scale': dims.labelStateSize / dims.labelSize,
    'text-color': nameColor,
  };
  const discMoved = ([x, y]: readonly [number, number], far: boolean): StyleExpression =>
    // The library multiplies the distance by the size of the disc.
    byDigits(
      n,
      discRadii(dims, far).map((radius) => [
        'literal',
        [(x * DOT_RADIUS) / radius, (y * DOT_RADIUS) / radius],
      ]),
    );
  // The name keeps the same space under a smaller disc.
  const under = (far: boolean): number =>
    dims.nameUnderNumber - (far ? dims.bubbleRadius4 - dims.bubbleRadius3 : 0);
  return {
    'icon-offset': byNamedNumber(dims, discMoved, (move, far) =>
      move[0] === 0 && move[1] === 0 ? ['literal', [0, 0]] : discMoved(move, far),
    ),
    'text-field': byNamedNumber(
      dims,
      () => ['format', number, {}, '\n', {}, ['upcase', ['get', 'name']], name],
      () => plain,
    ),
    // The first line stands in the middle of the disc.
    'text-offset': byNamedNumber(
      dims,
      ([x, y], far) => [
        'literal',
        [x / dims.labelSize, (y + under(far) - SECOND_LINE_UNDER) / dims.labelSize],
      ],
      ([x, y]) => ['literal', [x / dims.labelSize, y / dims.labelSize]],
    ),
    'text-line-height': [
      'step',
      ['zoom'],
      under(true) / dims.labelStateSize,
      FAR_BELOW,
      under(false) / dims.labelStateSize,
    ],
    'text-letter-spacing': byNamedNumber(
      dims,
      () => dims.labelStateTracking,
      () => 0,
    ),
    // Never a name in two lines.
    'text-max-width': dims.numberMaxWidthEms,
  };
}

/** MAP-labels: a state is named alone from the zoom its name fits inside it at. */
export function stateNameFilter(): StyleExpression {
  return [
    '>=',
    ['zoom'],
    [
      'match',
      ['coalesce', ['get', 'st'], ''],
      ...STATE_NAME_ZOOMS.flatMap(([codes, zoom]) => [[...codes], zoom]),
      NAMES_ALONE_FROM,
    ],
  ];
}

/** TypeScript mirror of the pin's level, for the selection, the tooltip and the tests. */
export function pinLevelOf(
  properties: Readonly<Record<string, unknown>>,
  officeTypes: PinOfficeTypes,
  shown: PinLevel,
): MapLevel {
  const shared = sharedLevel(shown);
  if (shared !== null) return shared;
  const top = properties['top_type'];
  const type = officeTypes.find((each) => each.id === top);
  if (type !== undefined) return type.level;
  for (const level of LEVEL_ORDER.slice(0, -1)) {
    if (Object.hasOwn(properties, `${MATCH_LEVEL_PREFIX}${MATCH_LEVEL_CODES[level]}`)) return level;
  }
  return 'special';
}

/** TypeScript mirror of the pin's size, for the selection and the tests. */
export function pinSizeFor(
  properties: Readonly<Record<string, unknown>>,
  officeTypes: PinOfficeTypes,
  shown: PinLevel,
): PinSize {
  return pinLevelOf(properties, officeTypes, shown) === shown.chosen ? 'large' : 'medium';
}

/** TypeScript mirror of the pin's glyph: the office type whose illustration it is; null for the level's own. */
export function pinTypeOf(
  topType: string,
  officeTypes: PinOfficeTypes,
  shown: PinLevel,
): string | null {
  const shared = sharedLevel(shown);
  if (shared === null) return topType;
  return officeTypes.some((type) => type.id === topType && type.level === shared) ? topType : null;
}
