// MAP-clusters, MAP-pins, MAP-pulse: the style expressions of the map's data layers, and their
// TypeScript mirrors. Pure: tokens, the chosen level and today in, plain JSON out (D-201). Only the
// operators both map libraries share appear here; property names come from the tile-keys module.
import { MATCH_LEVEL_CODES, MATCH_LEVEL_PREFIX, issueKey } from '@citizenrun/shared';
import type { MapThemeTokens } from '@citizenrun/shared';

import type { StyleExpression } from '@/platform/map';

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

/** A pin of the chosen level is large; every other pin is medium. */
export type PinSize = 'medium' | 'large';

/** The office types the pins read: the glyph and the level of each. */
export type PinOfficeTypes = readonly { id: string; illustration: string; level: MapLevel }[];

/** An id no feature carries: the filter of an empty id set. */
const NO_ID = -1;
/** The sprite image of an office type with no glyph (MAP-sprite). */
const DOT_IMAGE = 'map-dot';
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

/** MAP-clusters: the bubbles of one cohort with a matching office; a null cohort is the hit layer's filter. */
export function bubbleFilter(match: MatchCount, cohort: number | null): StyleExpression {
  const clauses: StyleExpression[] = [['==', ['get', 'cluster'], true]];
  if (cohort !== null) clauses.push(cohortClause(cohort));
  return ['all', ...clauses, ...matchClause(match)];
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

/** MAP-pins: the disc's color, the color of the pin's level. */
export function pinColorExpression(
  officeTypes: PinOfficeTypes,
  colors: Readonly<Record<MapLevel, string>>,
): StyleExpression {
  return byPinLevel(officeTypes, (level) => colors[level]);
}

/** MAP-pins: the disc's radius: large for a pin of the chosen level, medium for any other. */
export function pinRadiusExpression(
  officeTypes: PinOfficeTypes,
  chosen: MapLevel,
  pin: MapThemeTokens['pin'],
): StyleExpression {
  return byPinLevel(officeTypes, (level) => (level === chosen ? pin.large : pin.medium) / 2);
}

/** MAP-pins: the glyph's box at the glyph share of the disc (MAP-sprite). */
export function pinIconSizeExpression(
  officeTypes: PinOfficeTypes,
  chosen: MapLevel,
  pin: MapThemeTokens['pin'],
): StyleExpression {
  return byPinLevel(
    officeTypes,
    (level) => ((level === chosen ? pin.large : pin.medium) * pin.glyphShare) / MAP_SPRITE_UNIT,
  );
}

/** MAP-pins: the sprite image of a pin's `top_type`: office types grouped by illustration, only those the sprite holds, else the dot. */
export function pinIconExpression(
  officeTypes: PinOfficeTypes,
  spriteNames: readonly string[],
): string | StyleExpression {
  const sprites = new Set(spriteNames);
  const seen = new Set<string>();
  const groups = new Map<string, string[]>();
  for (const type of officeTypes) {
    if (seen.has(type.id)) continue;
    seen.add(type.id);
    if (!sprites.has(type.illustration)) continue;
    const ids = groups.get(type.illustration) ?? [];
    ids.push(type.id);
    groups.set(type.illustration, ids);
  }
  if (groups.size === 0) return DOT_IMAGE;
  const branches = [...groups.keys()]
    .sort()
    .flatMap((illustration) => [[...(groups.get(illustration) ?? [])].sort(), illustration]);
  return ['match', ['get', 'top_type'], ...branches, DOT_IMAGE];
}

/** MAP-pulse: the pins of one size whose soonest filing deadline is 0 to PULSE_WITHIN_DAYS days away. */
export function ringFilter(
  size: PinSize,
  officeTypes: PinOfficeTypes,
  chosen: MapLevel,
  match: MatchCount,
  issueId: string | null,
  today: number,
  selectedPlaceTileId: number | null,
): StyleExpression {
  const daysLeft: StyleExpression = ['-', dayExpression(issueId), today];
  const ofChosen = byPinLevel(officeTypes, (level) => (level === chosen ? 1 : 0));
  return [
    'all',
    ['==', ['get', 'cluster'], false],
    ['==', ofChosen, size === 'large' ? 1 : 0],
    ['>=', daysLeft, 0],
    ['<=', daysLeft, PULSE_WITHIN_DAYS],
    ['!=', ['id'], selectedPlaceTileId ?? NO_ID],
    ...matchClause(match),
  ];
}

/** MAP-clusters: the bubble's radius by the number it shows (PC7B-02). */
export function bubbleRadiusExpression(
  n: StyleExpression,
  dims: MapThemeTokens['dims'],
): StyleExpression {
  return [
    'step',
    n,
    dims.bubbleRadius,
    BUBBLE_THREE_DIGITS,
    dims.bubbleRadius3,
    BUBBLE_FOUR_DIGITS,
    dims.bubbleRadius4,
  ];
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

/** TypeScript mirror of the pin's level, for the selection, the tooltip and the tests. */
export function pinLevelOf(
  properties: Readonly<Record<string, unknown>>,
  officeTypes: PinOfficeTypes,
): MapLevel {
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
  chosen: MapLevel,
): PinSize {
  return pinLevelOf(properties, officeTypes) === chosen ? 'large' : 'medium';
}
