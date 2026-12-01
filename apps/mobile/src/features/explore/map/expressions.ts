// MAP-issue-metric, MAP-clusters, MAP-pins, MAP-pulse: the style expressions of the map's data layers,
// and their TypeScript mirrors. Pure: tokens, mode and today in, plain JSON out (D-201). Only the
// operators both map libraries share appear here; property names come from the tile-keys module.
import { countKey, issueKey } from '@citizenrun/shared';
import type { IssueId, LegendThresholds, MapThemeTokens, Ramp } from '@citizenrun/shared';

import type { StyleExpression } from '@/platform/map';

import { METRIC_KEY } from './layers';
import type { ColorSlot, MapColorMode, MapLayerDeps, MapMetric } from './layers';
import {
  BUBBLE_FOUR_DIGITS,
  BUBBLE_THREE_DIGITS,
  COHORTS,
  FAR,
  MAP_SPRITE_UNIT,
  NO_DAY,
  PIN_LARGE_FROM_BUCKET,
  PIN_MEDIUM_FROM_BUCKET,
  PULSE_WITHIN_DAYS,
} from './map-constants';

export type PinSize = 'small' | 'medium' | 'large';

/** The bucket of a feature with no value for the slot. */
const NO_BUCKET = -1;
/** An id no feature carries: the filter of an empty id set. */
const NO_ID = -1;
/** The sprite image of a small pin and of an office type with no glyph (MAP-sprite). */
const DOT_IMAGE = 'map-dot';

/**
 * The issues a mode reads: the one chosen issue, the viewer's issues, or none ('all' mode). A `mine`
 * mode with no issue never reaches the map (the component turns it into 'all'); it reads as 'all'.
 */
export function issueIdsOf(mode: MapColorMode): readonly string[] {
  switch (mode.kind) {
    case 'issue':
      return [mode.issueId];
    case 'mine':
      return mode.issueIds;
    case 'all':
      return [];
  }
}

function hasRamp(ramp: MapThemeTokens['ramp'], issueId: string): issueId is IssueId {
  return Object.hasOwn(ramp, issueId);
}

/** The five fills of a slot: the issue's ramp in 'issue' mode for an issue this build knows, else the neutral ramp. */
export function rampFor(mode: MapColorMode, tokens: MapThemeTokens): Ramp {
  if (mode.kind === 'issue' && hasRamp(tokens.ramp, mode.issueId)) {
    return tokens.ramp[mode.issueId];
  }
  return tokens.neutralRamp;
}

/** One expression of several: the expression itself for one, else `operator` over all of them. */
function combine(
  operator: 'max' | 'min' | 'any',
  parts: readonly StyleExpression[],
): StyleExpression {
  const [first] = parts;
  return parts.length === 1 && first !== undefined ? first : [operator, ...parts];
}

/** The bucket of an Opportunity, Ease or pay key: per issue (the largest over several), or the bare key. */
function metricBucketExpression(
  metric: Exclude<MapMetric, 'deadline'>,
  mode: MapColorMode,
): StyleExpression {
  const key = METRIC_KEY[metric];
  const ids = issueIdsOf(mode);
  if (ids.length === 0) return ['coalesce', ['get', key], NO_BUCKET];
  return combine(
    'max',
    ids.map((id) => ['coalesce', ['get', issueKey(key, id)], NO_BUCKET]),
  );
}

/** MAP-issue-metric: the soonest filing day number for the mode, NO_DAY when none. */
export function dayExpression(mode: MapColorMode): StyleExpression {
  const key = METRIC_KEY.deadline;
  const ids = issueIdsOf(mode);
  if (ids.length === 0) return ['coalesce', ['get', key], NO_DAY];
  return combine(
    'min',
    ids.map((id) => ['coalesce', ['get', issueKey(key, id)], NO_DAY]),
  );
}

/** MAP-issue-metric: the bucket 0 to 4 of a feature for a metric and mode, or -1 for none. */
export function valueExpression(
  metric: MapMetric,
  mode: MapColorMode,
  today: number,
  t: LegendThresholds,
): StyleExpression {
  if (metric !== 'deadline') return metricBucketExpression(metric, mode);
  return [
    'step',
    ['-', dayExpression(mode), today],
    NO_BUCKET,
    0,
    4,
    t[3] + 1,
    3,
    t[2] + 1,
    2,
    t[1] + 1,
    1,
    t[0] + 1,
    0,
    FAR,
    NO_BUCKET,
  ];
}

/** MAP-issue-metric: a step of the slot's ramp, land for "nothing for this issue", or the no-data fill (PC7B-14). */
export function colorExpression(
  slot: ColorSlot,
  deps: MapLayerDeps,
  today: number,
): StyleExpression {
  const T = deps.tokens;
  const value = valueExpression(slot.metric, slot.mode, today, deps.legend.deadlineDays);
  const r = rampFor(slot.mode, T);
  const fallback: string | StyleExpression =
    issueIdsOf(slot.mode).length === 0
      ? T.noData
      : ['case', ['has', METRIC_KEY[slot.metric]], T.land, T.noData];
  return ['match', value, 0, r[0], 1, r[1], 2, r[2], 3, r[3], 4, r[4], fallback];
}

/** MAP-issue-metric: the districts drawn as no data, which carry the no-data outline. */
export function noDataFilter(slot: ColorSlot, today: number, t: LegendThresholds): StyleExpression {
  const none: StyleExpression = [
    '==',
    valueExpression(slot.metric, slot.mode, today, t),
    NO_BUCKET,
  ];
  if (issueIdsOf(slot.mode).length === 0) return none;
  return ['all', none, ['!', ['has', METRIC_KEY[slot.metric]]]];
}

/** MAP-clusters: the issue clause of the bubble, pin and ring filters; null in 'all' mode. */
export function modeClause(mode: MapColorMode): StyleExpression | null {
  const ids = issueIdsOf(mode);
  if (ids.length === 0) return null;
  return combine(
    'any',
    ids.map((id) => ['has', countKey(id)]),
  );
}

/** MAP-clusters: the number a bubble shows. */
export function countExpression(mode: MapColorMode): StyleExpression {
  return mode.kind === 'issue' ? ['get', countKey(mode.issueId)] : ['get', 'count'];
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

function withMode(clauses: readonly StyleExpression[], mode: MapColorMode): StyleExpression {
  const clause = modeClause(mode);
  return clause === null ? ['all', ...clauses] : ['all', ...clauses, clause];
}

/** MAP-clusters: the bubbles of one cohort; a null cohort is the hit layer's filter. */
export function bubbleFilter(mode: MapColorMode, cohort: number | null): StyleExpression {
  const clauses: StyleExpression[] = [['==', ['get', 'cluster'], true]];
  if (cohort !== null) clauses.push(cohortClause(cohort));
  return withMode(clauses, mode);
}

/** MAP-pins: the pins of one cohort but the selected place; a null cohort is the hit layer's filter (no cohort and no selection clause). */
export function pinFilter(
  mode: MapColorMode,
  cohort: number | null,
  selectedPlaceTileId: number | null,
): StyleExpression {
  const clauses: StyleExpression[] = [['==', ['get', 'cluster'], false]];
  if (cohort !== null) {
    clauses.push(cohortClause(cohort), ['!=', ['id'], selectedPlaceTileId ?? NO_ID]);
  }
  return withMode(clauses, mode);
}

function sizeClause(size: PinSize, vo: StyleExpression): StyleExpression {
  switch (size) {
    case 'small':
      return ['<', vo, PIN_MEDIUM_FROM_BUCKET];
    case 'medium':
      return ['all', ['>=', vo, PIN_MEDIUM_FROM_BUCKET], ['<', vo, PIN_LARGE_FROM_BUCKET]];
    case 'large':
      return ['>=', vo, PIN_LARGE_FROM_BUCKET];
  }
}

/** MAP-pulse: the pins of one size whose soonest filing deadline is 0 to PULSE_WITHIN_DAYS days away. */
export function ringFilter(
  size: PinSize,
  mode: MapColorMode,
  today: number,
  selectedPlaceTileId: number | null,
): StyleExpression {
  const daysLeft: StyleExpression = ['-', dayExpression(mode), today];
  return withMode(
    [
      ['==', ['get', 'cluster'], false],
      sizeClause(size, metricBucketExpression('opportunity', mode)),
      ['>=', daysLeft, 0],
      ['<=', daysLeft, PULSE_WITHIN_DAYS],
      ['!=', ['id'], selectedPlaceTileId ?? NO_ID],
    ],
    mode,
  );
}

/** MAP-pins: the disc's radius by the Opportunity bucket `vo` (PC7B-19). */
export function pinRadiusExpression(
  vo: StyleExpression,
  pin: MapThemeTokens['pin'],
): StyleExpression {
  return [
    'step',
    vo,
    pin.small / 2,
    PIN_MEDIUM_FROM_BUCKET,
    pin.medium / 2,
    PIN_LARGE_FROM_BUCKET,
    pin.large / 2,
  ];
}

/** The office glyph of a pin's `top_type`: office types grouped by illustration, only those the sprite holds. */
function glyphExpression(
  officeTypes: MapLayerDeps['officeTypes'],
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

/** MAP-pins: the sprite image of a pin: a dot on a small pin, the office glyph on the two larger. */
export function pinIconExpression(
  vo: StyleExpression,
  officeTypes: MapLayerDeps['officeTypes'],
  spriteNames: readonly string[],
): StyleExpression {
  return ['step', vo, DOT_IMAGE, PIN_MEDIUM_FROM_BUCKET, glyphExpression(officeTypes, spriteNames)];
}

/** MAP-pins: the glyph's box at the glyph share of the disc (MAP-sprite). */
export function pinIconSizeExpression(
  vo: StyleExpression,
  pin: MapThemeTokens['pin'],
): StyleExpression {
  return [
    'step',
    vo,
    (pin.small * pin.glyphShare) / MAP_SPRITE_UNIT,
    PIN_MEDIUM_FROM_BUCKET,
    (pin.medium * pin.glyphShare) / MAP_SPRITE_UNIT,
    PIN_LARGE_FROM_BUCKET,
    (pin.large * pin.glyphShare) / MAP_SPRITE_UNIT,
  ];
}

/** MAP-pins: a small pin's dot in the disc's own color (it only holds its place), the glyph color above. */
export function pinIconColorExpression(
  vo: StyleExpression,
  tokens: MapThemeTokens,
): StyleExpression {
  return ['step', vo, tokens.pinBg, PIN_MEDIUM_FROM_BUCKET, tokens.pinGlyph];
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

/** A property's value when it is a finite number; anything else counts as absent. */
function numberAt(properties: Readonly<Record<string, unknown>>, key: string): number | null {
  const value = properties[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function metricBucketOf(
  properties: Readonly<Record<string, unknown>>,
  metric: Exclude<MapMetric, 'deadline'>,
  mode: MapColorMode,
): number {
  const key = METRIC_KEY[metric];
  const ids = issueIdsOf(mode);
  if (ids.length === 0) return numberAt(properties, key) ?? NO_BUCKET;
  return Math.max(...ids.map((id) => numberAt(properties, issueKey(key, id)) ?? NO_BUCKET));
}

function dayOf(properties: Readonly<Record<string, unknown>>, mode: MapColorMode): number {
  const key = METRIC_KEY.deadline;
  const ids = issueIdsOf(mode);
  if (ids.length === 0) return numberAt(properties, key) ?? NO_DAY;
  return Math.min(...ids.map((id) => numberAt(properties, issueKey(key, id)) ?? NO_DAY));
}

/** TypeScript mirror of valueExpression, for the selection and the tests. */
export function bucketOf(
  properties: Readonly<Record<string, unknown>>,
  metric: MapMetric,
  mode: MapColorMode,
  today: number,
  t: LegendThresholds,
): number {
  if (metric !== 'deadline') return metricBucketOf(properties, metric, mode);
  const daysLeft = dayOf(properties, mode) - today;
  if (daysLeft < 0) return NO_BUCKET;
  if (daysLeft < t[3] + 1) return 4;
  if (daysLeft < t[2] + 1) return 3;
  if (daysLeft < t[1] + 1) return 2;
  if (daysLeft < t[0] + 1) return 1;
  if (daysLeft < FAR) return 0;
  return NO_BUCKET;
}

/** TypeScript mirror of the pin's size step, for the selection and the tests. */
export function pinSizeFor(
  properties: Readonly<Record<string, unknown>>,
  mode: MapColorMode,
): PinSize {
  const vo = metricBucketOf(properties, 'opportunity', mode);
  if (vo >= PIN_LARGE_FROM_BUCKET) return 'large';
  if (vo >= PIN_MEDIUM_FROM_BUCKET) return 'medium';
  return 'small';
}
