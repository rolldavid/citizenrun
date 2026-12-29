// MAP-layers: every data layer of the map, the same JSON for both map libraries (D-050, D-201). Pure:
// state, tokens and strings in, PM-map's layer specs out. Every color, width and pin size comes from
// the theme's map tokens; every transition is declared once per layer and depends only on reduced
// motion (D-053, D-203, D-524).
import { BASE_SOURCE_ID, MAP_ANCHORS, MAP_FONTS, OVERLAY_SOURCE_ID } from '@citizenrun/shared';
import type { MapThemeTokens } from '@citizenrun/shared';

import type { MapLayerSpec, StyleExpression, StyleTransition, StyleValue } from '@/platform/map';
import { motion } from '@/ui/motion';
import { levelLine, size, space } from '@/ui/tokens';

import {
  DOT_IMAGE,
  bubbleTextExpression,
  numberTextLayout,
  stateNameFilter,
  idSetFilter,
  kindFilter,
  numberDiscSizeExpression,
  numberPaddingExpression,
  numberFilter,
  pinColorExpression,
  pinFilter,
  pinIconExpression,
  pinIconSizeExpression,
  pinRadiusExpression,
  ringFilter,
} from './expressions';
import type { PinLevel, PinOfficeTypes } from './expressions';
import { LETTERS_END, NUMBERS_START } from './country';
import {
  COHORT_LIST,
  COVER_SOURCE,
  LABEL_LAYERS,
  LEVEL_ORDER,
  MAP_LEVELS,
  LABELS_SOURCE,
  NUMBER_LAYER,
  RING_SIZES,
  SEA_NAME_LAYER,
  STATE_NAMES_SOURCE,
  STATE_NAME_LAYERS,
  isPlaceLevel,
  pictureOf,
  placeLineLayerOf,
} from './layer-ids';
import { COUNTRY_LAYER, COUNTRY_SOURCE, LETTERS_FROM, countryLettersLayerOf } from './layer-order';
import type { LabelLayer, MapLevel, MapPicture } from './layer-ids';
import type { MapLevelTokens } from './level-tokens';
import { fadeUnmatched } from './match-count';
import type { MatchCount } from './match-count';
import { NAMES_ALONE_FROM, SEA_NAME } from './state-names';

export { LEVEL_ORDER, MAP_LEVELS } from './layer-ids';
export { SOURCE_ORDER, dataLayerIds, interactiveLayerIds, tilesOf } from './layer-order';
export type { MapLevel, MapPicture } from './layer-ids';

/** The selected district: where its shape is drawn from, and the id its tiles carry. */
export type SelectedDistrict = {
  source: MapLevel | 'precinct';
  districtId: string;
  /** Of a chosen state, the postal code its places carry in the tiles: what lies in it leads. */
  state?: string | null;
};

export type MapLayerState = {
  /** The picture of each level, and `all`: the borders of places, with no fill (D-1142). */
  levels: Readonly<Record<MapPicture, { visible: boolean; shown: boolean }>>;
  /**
   * The chosen level: its districts are filled, its pins are large, its names are all drawn. Null
   * for All.
   */
  chosen: MapLevel | null;
  /** The offices that pass the filters (D-1087): what does not match fades or leaves. */
  match: MatchCount;
  /** The chosen issue, for the deadline ring; null for every office. */
  issueId: string | null;
  selectedDistrict: SelectedDistrict | null;
  /** The chosen place is drawn from its own outline, because no tile holds it. */
  outlined?: boolean;
  selectedPlaceTileId: number | null;
  /** The place whose number was pressed and that the camera is still on its way to. */
  openingDistrictId?: string | null;
  today: number; // day number (MAP-today)
  pinsShown: boolean;
  pulse: 'high' | 'low';
  reducedMotion: boolean;
  /** The whole country under the first zoom of the tiles; null on a map that never goes there. */
  country?: CountryPicture | null;
};

export type CountryPicture = {
  /** The states drawn as chosen, by postal code: pressed, under the pointer or with the focus. */
  lit: readonly string[];
  /** A state was pressed and its tiles are still to come: its shape and the borders stay until then. */
  held: boolean;
};

export type MapLayerDeps = {
  tokens: MapThemeTokens;
  levels: MapLevelTokens;
  /** The ids of the sources this tile version has: a layer of a source it lacks is left out. */
  sources: readonly string[];
  clusterBelowZoom: number; // MapMeta.clusterBelowZoom
  officeTypes: PinOfficeTypes; // E-REF-02
  spriteNames: readonly string[]; // the sprite's names: one per illustration, plus 'map-dot'
  strings: { thousandSuffix: string }; // explore:map.thousandSuffix
  hover: boolean; // map.hoverSupported: whether the hover layers are built
};

const [ANCHOR_FILL, ANCHOR_MASK, ANCHOR_LINE, ANCHOR_TOP] = MAP_ANCHORS;
const MASK_SOURCE = 'cr-mask';
const COVER_IMAGE = 'map-box';
const OFFICES_SOURCE = 'cr-offices';
const DISTRICTS_LAYER = 'districts';
const OFFICES_LAYER = 'offices';
const MASK_LAYER = 'mask';
const PRECINCTS_SOURCE = 'cr-precincts';
const PRECINCTS_LAYER = 'precincts';
const LABELS_LAYER = 'labels';
const NO_TRANSITION: StyleTransition = { duration: 0, delay: 0 };
const SHARP_LINE = { 'line-join': 'miter', 'line-cap': 'butt' } as const;
const ROUND_LINE = { 'line-join': 'round', 'line-cap': 'round' } as const;
// A shore or a river turns too often for sharp joins: the casing would show through the outline.
const SELECTED_LINE = { 'line-join': 'round', 'line-cap': 'butt' } as const;
const HOVERED: StyleExpression = ['boolean', ['feature-state', 'hover'], false];
const HOVER_OPACITY: StyleExpression = ['case', HOVERED, 1, 0];

/**
 * The kinds of district that make a level's picture: its fill, its lines and what a press on the
 * map picks. A level's other kinds (a legislative chamber, a court, a school district, a ward) lie
 * over these; they are named when their level is chosen and outlined when selected. Null: every kind.
 */
const SHAPE_KINDS: Readonly<Record<MapLevel, readonly string[] | null>> = {
  federal: null,
  state: ['state'],
  county: ['county'],
  local: ['city', 'township'],
  special: null,
};

/**
 * The levels whose outer lines stay on the map under a chosen level: every larger one, but the
 * federal level, whose districts are not the outline of anything smaller.
 */
export function contextLevels(chosen: MapPicture): readonly MapLevel[] {
  if (chosen === 'all') return [];
  const at = LEVEL_ORDER.indexOf(chosen);
  return LEVEL_ORDER.filter((level, index) => index < at && level !== 'federal');
}

/** The three transitions of the map (MAP-motion); the only input that changes them is reduced motion. */
export function layerTransitions(reducedMotion: boolean): {
  X: StyleTransition; // levelCrossfade, or fade under reduced motion
  E: (cohort: number) => StyleTransition; // rise with cohort * pinStagger delay, or 0 and 0
  P: StyleTransition; // mapPulse, or 0 and 0
} {
  if (reducedMotion) {
    return {
      X: { duration: motion.duration.fade, delay: 0 },
      E: () => NO_TRANSITION,
      P: NO_TRANSITION,
    };
  }
  return {
    X: { duration: motion.duration.levelCrossfade, delay: 0 },
    E: (cohort) => ({ duration: motion.duration.rise, delay: cohort * motion.duration.pinStagger }),
    P: { duration: motion.duration.mapPulse, delay: 0 },
  };
}

type LayerParts = {
  minzoom?: number;
  maxzoom?: number;
  filter?: StyleExpression;
  layout?: Readonly<Record<string, StyleValue>>;
  paint?: Readonly<Record<string, StyleValue>>;
};

function layer(
  id: string,
  type: MapLayerSpec['type'],
  source: string,
  sourceLayer: string | null,
  before: string,
  parts: LayerParts,
): MapLayerSpec {
  return {
    id,
    type,
    source,
    sourceLayer,
    before,
    minzoom: parts.minzoom ?? null,
    maxzoom: parts.maxzoom ?? null,
    filter: parts.filter ?? null,
    layout: parts.layout ?? {},
    paint: parts.paint ?? {},
    webOnly: false,
  };
}

function districtSource(level: MapLevel): string {
  return `cr-districts-${level}`;
}

/**
 * The mask's two layers (MAP-mask): the flat ground outside covered land and its faint edge. Before
 * `anchor-mask` they lie under the sea, which then shows; before `anchor-top` they cover it, and the
 * names of the base map with it.
 */
export function buildMaskLayers(
  tokens: MapThemeTokens,
  before: typeof ANCHOR_MASK | typeof ANCHOR_TOP = ANCHOR_TOP,
): MapLayerSpec[] {
  const T = tokens;
  const D = tokens.dims;
  return [
    layer('cr-mask', 'fill', MASK_SOURCE, MASK_LAYER, before, {
      paint: { 'fill-color': T.mask },
    }),
    layer('cr-mask-edge', 'line', MASK_SOURCE, MASK_LAYER, before, {
      paint: { 'line-color': T.faintLine, 'line-width': D.faintLine },
    }),
  ];
}

/** The `level` a reveal's feature carries where its district covers the whole state (D-1100). */
export const REVEAL_STATEWIDE = 'statewide';

/**
 * The district reveal's layers (MAP-district-reveal): the mask and the districts drawn so far, each in
 * its level's fill, color and line style as the map by level draws them. A district that covers the
 * whole state is one thin line with no fill, under the others (D-1100).
 */
export function buildRevealLayers(
  shown: number,
  tokens: MapThemeTokens,
  levels: MapLevelTokens,
): MapLayerSpec[] {
  const T = tokens;
  const D = tokens.dims;
  const drawn = (kind: string, level: string): StyleExpression => [
    'all',
    ['==', ['get', 'kind'], kind],
    ['==', ['get', 'level'], level],
    ['<=', ['get', 'order'], shown],
  ];
  const line = (id: string, level: string, parts: LayerParts): MapLayerSpec =>
    layer(id, 'line', OVERLAY_SOURCE_ID, null, ANCHOR_LINE, {
      filter: drawn('reveal', level),
      ...parts,
    });
  return [
    ...buildMaskLayers(tokens),
    // The larger level's fill is below, so a smaller district keeps its own tint.
    ...LEVEL_ORDER.map((level) =>
      layer(`cr-reveal-${level}-fill`, 'fill', OVERLAY_SOURCE_ID, null, ANCHOR_FILL, {
        filter: drawn('reveal-fill', level),
        paint: {
          'fill-color': levels.fill[level],
          // Special districts lie over the others: their fill is light, as on the map by level.
          'fill-opacity': level === 'special' ? T.dim : 1,
        },
      }),
    ),
    line('cr-reveal-statewide-line', REVEAL_STATEWIDE, {
      layout: SHARP_LINE,
      paint: { 'line-color': levels.color.state, 'line-width': D.districtLine },
    }),
    // Where two levels' lines run together the larger level's is on top (MAP_LEVELS).
    ...MAP_LEVELS.flatMap((level) => {
      const style = levelLine[level];
      const dots = level === 'local';
      const color = levels.color[level];
      return [
        line(`cr-reveal-${level}-casing`, level, {
          layout: SHARP_LINE,
          paint: { 'line-color': T.lineCasing, 'line-width': style.width + D.levelCasingExtra },
        }),
        // Dots too close to read are a thin solid line.
        ...(dots
          ? [
              line(`cr-reveal-${level}-line-far`, level, {
                maxzoom: D.localDotsFromZoom,
                layout: SHARP_LINE,
                paint: { 'line-color': color, 'line-width': D.localLineFar },
              }),
            ]
          : []),
        line(`cr-reveal-${level}-line`, level, {
          ...(dots ? { minzoom: D.localDotsFromZoom } : {}),
          layout: style.cap === 'round' ? ROUND_LINE : SHARP_LINE,
          paint: {
            'line-color': color,
            'line-width': style.width,
            ...(style.dash.length === 0
              ? {}
              : { 'line-dasharray': dashOf(style.dash, style.width) }),
          },
        }),
      ];
    }),
  ];
}

/** The state a district lies in, and whether the district is all of it. */
export type DistrictState = { code: string; whole: boolean };

/**
 * One district on its own map: a light tint of the brand inside a clear edge of it, and the names of
 * the places in it and round it where this tile version has them (`sources`). Nothing is laid over
 * what lies outside it, so that the towns, roads and water beside it can be read; the base map's lines
 * of states are drawn quieter there, so that the district's edge is the one strong line. With no pins
 * to step aside for, every name stands on its own place or not at all. The state the district lies in
 * is not named: its name is large, stands in the middle of the state and would cover the district.
 * Round a whole state no name stands on the edge.
 */
export function buildDistrictMapLayers(
  tokens: MapThemeTokens,
  levels: MapLevelTokens,
  sources: readonly string[],
  state: DistrictState,
): MapLayerSpec[] {
  const filter: StyleExpression = ['==', ['get', 'kind'], 'district'];
  const layout = { 'line-join': 'miter' } as const;
  const names = labelLayers({ chosen: null, selectedDistrict: null }, { tokens, levels, sources });
  const elsewhere: StyleExpression = [
    'any',
    ['!=', ['get', 'kind'], 'state'],
    ['!=', ['get', 'st'], state.code],
  ];
  const states = (id: string, color: string, width: number): MapLayerSpec =>
    layer(id, 'line', BASE_SOURCE_ID, 'boundary', ANCHOR_LINE, {
      minzoom: 3,
      filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
      layout: ROUND_LINE,
      paint: { 'line-color': color, 'line-width': width },
    });
  return [
    states('cr-dmap-states-casing', tokens.lineCasing, tokens.dims.selectionLine),
    states('cr-dmap-states', tokens.labelSecondary, tokens.dims.faintLine),
    layer('cr-dmap-fill', 'fill', OVERLAY_SOURCE_ID, null, ANCHOR_FILL, {
      filter,
      paint: { 'fill-color': tokens.place, 'fill-opacity': tokens.tint },
    }),
    layer('cr-dmap-casing', 'line', OVERLAY_SOURCE_ID, null, ANCHOR_LINE, {
      filter,
      layout,
      paint: { 'line-color': tokens.lineCasing, 'line-width': tokens.dims.selectionCasing },
    }),
    layer('cr-dmap-line', 'line', OVERLAY_SOURCE_ID, null, ANCHOR_LINE, {
      filter,
      layout,
      paint: {
        'line-color': tokens.place,
        'line-width': tokens.dims.selectionLine,
      },
    }),
    ...names.map((name) => ({
      ...name,
      filter: name.filter === null ? elsewhere : ['all', name.filter, elsewhere],
      layout: { ...name.layout, 'text-variable-anchor': ['center'], 'text-radial-offset': 0 },
    })),
    // Unseen marks along the edge, close together. They are placed first, and a name that would lie
    // on one of them finds no room.
    ...(state.whole && names.length > 0
      ? [
          layer('cr-dmap-line-room', 'symbol', OVERLAY_SOURCE_ID, null, ANCHOR_TOP, {
            filter,
            layout: {
              'symbol-placement': 'line',
              'symbol-spacing': tokens.dims.labelSize,
              // Of the first glyphs of the font, which every name asks for anyway.
              'text-field': '·',
              'text-font': [MAP_FONTS.regular],
              'text-size': tokens.dims.labelSize,
              'text-allow-overlap': true,
              'text-ignore-placement': false,
            },
            paint: { 'text-opacity': 0 },
          }),
        ]
      : []),
  ];
}

function visibility(visible: boolean): 'visible' | 'none' {
  return visible ? 'visible' : 'none';
}

function has(deps: Pick<MapLayerDeps, 'sources'>, source: string): boolean {
  return deps.sources.includes(source);
}

function shapeFilter(level: MapLevel): StyleExpression | null {
  const kinds = SHAPE_KINDS[level];
  return kinds === null ? null : kindFilter(kinds);
}

/** MAP-selection: the selected district in the source its shape is drawn from, nothing elsewhere. */
function selectedFilter(state: MapLayerState, source: MapLevel | 'precinct'): StyleExpression {
  const selected = state.selectedDistrict;
  return selected !== null && selected.source === source
    ? ['==', ['get', 'district_id'], selected.districtId]
    : idSetFilter([]);
}

/**
 * What of the map steps back while a place is chosen: `quiet` outside it, `value` inside it and
 * with nothing chosen. The tiles say which state a place lies in and nothing smaller, so of a chosen
 * state its own places lead. Round any other place `inside` says what stands for all of them.
 */
function steppingBack<Near extends StyleValue, Far extends StyleValue>(
  state: Pick<MapLayerState, 'selectedDistrict' | 'outlined'>,
  value: Near,
  quiet: Far,
  inside: Near | Far = quiet,
): Near | Far | StyleExpression {
  const selected = state.selectedDistrict;
  if (selected === null) return state.outlined === true ? inside : value;
  const { state: code } = selected;
  if (code === undefined || code === null) return inside;
  return ['case', ['==', ['get', 'st'], code], value, quiet];
}

/** Whether every place of this level is smaller than the chosen one. */
function isUnderChosen(state: MapLayerState, level: MapLevel): boolean {
  const source = state.selectedDistrict?.source;
  if (source === undefined || source === 'precinct') return false;
  return LEVEL_ORDER.indexOf(level) > LEVEL_ORDER.indexOf(source);
}

/** A dash list in pixels as the style specification wants it: in widths of its line. */
function dashOf(dash: readonly number[], width: number): number[] {
  return dash.map((part) => part / width);
}

/**
 * MAP-districts: the chosen level's fill in its color, and the selected district's strong fill. With
 * All the places' fills are there and not seen: a press and the pointer find the place in them.
 */
function fillLayers(state: MapLayerState, deps: MapLayerDeps, level: MapLevel): MapLayerSpec[] {
  const source = districtSource(level);
  if (!has(deps, source)) return [];
  const { X } = layerTransitions(state.reducedMotion);
  const L = deps.levels;
  // Special districts lie over one another: their fill is light, so two of them still read as two.
  const full = level === 'special' ? deps.tokens.dim : 1;
  const shape = shapeFilter(level);
  // MAP-selection: with a district of this level selected the others dim; its own strong fill lies above.
  const others = state.selectedDistrict?.source === level;
  return [
    layer(`cr-${level}-fill`, 'fill', source, DISTRICTS_LAYER, ANCHOR_FILL, {
      ...(shape === null ? {} : { filter: shape }),
      layout: {
        visibility: visibility(
          state.levels[level].visible || (state.levels.all.visible && isPlaceLevel(level)),
        ),
      },
      paint: {
        'fill-color': deps.hover
          ? ['case', HOVERED, L.fillStrong[level], L.fill[level]]
          : L.fill[level],
        'fill-opacity': !state.levels[level].shown
          ? 0
          : others
            ? full * deps.tokens.dim
            : steppingBack(
                state,
                fadeUnmatched(state.match, 'district', full, full * deps.tokens.dim),
                full * deps.tokens.dim,
                fadeUnmatched(state.match, 'district', full, full * deps.tokens.dim),
              ),
        'fill-opacity-transition': X,
      },
    }),
    layer(`cr-${level}-sel-fill`, 'fill', source, DISTRICTS_LAYER, ANCHOR_FILL, {
      filter: selectedFilter(state, level),
      // With All the chosen place has a soft tint. Under a chosen level only that level fills: a
      // selected place of another one is outlined, so that the level's districts show inside it.
      paint: {
        'fill-color': state.chosen === null ? deps.tokens.chosen : L.fillStrong[level],
        'fill-opacity': state.chosen === null || state.chosen === level ? 1 : 0,
      },
    }),
  ];
}

/** Voting precincts: thin lines under every level's own, from the zoom their tiles start at. */
function precinctLayers(state: MapLayerState, deps: MapLayerDeps): MapLayerSpec[] {
  if (!has(deps, PRECINCTS_SOURCE)) return [];
  const T = deps.tokens;
  const D = T.dims;
  const selected = selectedFilter(state, 'precinct');
  const line = (id: string, parts: LayerParts): MapLayerSpec =>
    layer(id, 'line', PRECINCTS_SOURCE, PRECINCTS_LAYER, ANCHOR_LINE, parts);
  return [
    // A precinct is no place: All leaves it out.
    line('cr-precinct-line', {
      layout: { visibility: visibility(state.chosen !== null), ...SHARP_LINE },
      paint: {
        'line-color': T.labelSecondary,
        'line-width': D.precinctLine,
        'line-dasharray': dashOf([D.precinctDash, D.precinctGap], D.precinctLine),
      },
    }),
    line('cr-precinct-sel-casing', {
      filter: selected,
      layout: SELECTED_LINE,
      paint: { 'line-color': T.lineCasing, 'line-width': D.chosenCasing },
    }),
    line('cr-precinct-sel-line', {
      filter: selected,
      layout: SELECTED_LINE,
      paint: { 'line-color': T.chosenLine, 'line-width': D.chosenLine },
    }),
  ];
}

/**
 * MAP-districts: the borders of places All draws (D-1142): states, counties, then cities, towns and
 * townships, each from the first zoom of its tiles. One neutral color; the larger place has the wider
 * line, and lies on top. They stand among their own level's lines: a phone draws a source at a time.
 */
function placeLineLayer(state: MapLayerState, deps: MapLayerDeps, level: MapLevel): MapLayerSpec[] {
  const source = districtSource(level);
  const shape = shapeFilter(level);
  if (!isPlaceLevel(level) || !has(deps, source) || shape === null) return [];
  const { X } = layerTransitions(state.reducedMotion);
  const { visible, shown } = state.levels.all;
  return [
    layer(placeLineLayerOf(level), 'line', source, DISTRICTS_LAYER, ANCHOR_LINE, {
      filter: shape,
      layout: { visibility: visibility(visible), ...ROUND_LINE },
      paint: {
        'line-color': steppingBack(
          state,
          deps.tokens.placeLine,
          deps.tokens.placeLineQuiet,
          isUnderChosen(state, level) ? deps.tokens.placeLine : deps.tokens.placeLineQuiet,
        ),
        'line-width': deps.tokens.dims.placeLine[level],
        'line-opacity': shown ? fadeUnmatched(state.match, 'district', 1, deps.tokens.dim) : 0,
        'line-opacity-transition': X,
      },
    }),
  ];
}

/**
 * MAP-districts: a level's lines in its color and its own line style, over a casing. They are drawn
 * for the chosen level and for every larger level that frames it.
 */
function lineLayers(state: MapLayerState, deps: MapLayerDeps, level: MapLevel): MapLayerSpec[] {
  const source = districtSource(level);
  if (!has(deps, source)) return [];
  const T = deps.tokens;
  const D = T.dims;
  const { X } = layerTransitions(state.reducedMotion);
  const style = levelLine[level];
  // A frame line fades in and out with the level it frames.
  const frames = (by: MapPicture): boolean => contextLevels(by).includes(level);
  const picture = pictureOf(state.chosen);
  const context = frames(picture) && state.levels[picture].shown;
  const on = state.levels[level].shown || context;
  const shape = shapeFilter(level);
  const filter = shape === null ? {} : { filter: shape };
  const drawn =
    state.levels[level].visible || LEVEL_ORDER.some((by) => state.levels[by].visible && frames(by));
  const plain = { visibility: visibility(drawn) };
  // With All a hovered place, or the district of a hovered row, is outlined in the lines' own color.
  const hoverDrawn = { visibility: visibility(drawn || state.levels.all.visible), ...SHARP_LINE };
  const sharp = { ...plain, ...SHARP_LINE };
  const cap = style.cap === 'round' ? ROUND_LINE : SHARP_LINE;
  // A frame line is whole; among the chosen level's own, a district the filters leave out fades.
  const opacity: StyleValue = !on
    ? 0
    : state.levels[level].shown
      ? steppingBack(
          state,
          fadeUnmatched(state.match, 'district', 1, T.dim),
          T.dim,
          fadeUnmatched(state.match, 'district', 1, T.dim),
        )
      : 1;
  const fade = { 'line-opacity': opacity, 'line-opacity-transition': X };
  const color = deps.levels.color[level];
  const line = (id: string, parts: LayerParts): MapLayerSpec =>
    layer(id, 'line', source, DISTRICTS_LAYER, ANCHOR_LINE, parts);
  const selected = selectedFilter(state, level);
  // The chosen place has an edge of its own, which a pointer adds nothing to.
  const chosen = state.selectedDistrict;
  const hoverable =
    chosen?.source === level
      ? { filter: ['!=', ['get', 'district_id'], chosen.districtId] as StyleExpression }
      : {};
  const dots = level === 'local';
  return [
    line(`cr-${level}-casing`, {
      ...filter,
      layout: sharp,
      paint: {
        'line-color': T.lineCasing,
        'line-width': style.width + D.levelCasingExtra,
        ...fade,
      },
    }),
    // Dots too close to read are a thin solid line (PC7B-12 drew this boundary from the county tiles).
    ...(dots
      ? [
          line('cr-local-line-far', {
            ...filter,
            maxzoom: D.localDotsFromZoom,
            layout: sharp,
            paint: { 'line-color': color, 'line-width': D.localLineFar, ...fade },
          }),
        ]
      : []),
    line(`cr-${level}-line`, {
      ...filter,
      ...(dots ? { minzoom: D.localDotsFromZoom } : {}),
      layout: { ...plain, ...cap },
      paint: {
        'line-color': color,
        'line-width': style.width,
        ...(style.dash.length === 0 ? {} : { 'line-dasharray': dashOf(style.dash, style.width) }),
        ...fade,
      },
    }),
    ...(deps.hover
      ? [
          line(`cr-${level}-hover-casing`, {
            ...hoverable,
            layout: hoverDrawn,
            paint: {
              'line-color': T.lineCasing,
              'line-width': D.hoverCasing,
              'line-opacity': HOVER_OPACITY,
            },
          }),
          line(`cr-${level}-hover-line`, {
            ...hoverable,
            layout: hoverDrawn,
            paint: {
              'line-color': state.chosen === null ? T.labelSecondary : color,
              'line-width': D.hoverLine,
              'line-opacity': HOVER_OPACITY,
            },
          }),
        ]
      : []),
    line(`cr-${level}-sel-casing`, {
      filter: selected,
      layout: SELECTED_LINE,
      paint: { 'line-color': T.lineCasing, 'line-width': D.chosenCasing },
    }),
    line(`cr-${level}-sel-line`, {
      filter: selected,
      layout: SELECTED_LINE,
      paint: { 'line-color': T.chosenLine, 'line-width': D.chosenLine },
    }),
  ];
}

type LabelStyle = {
  kinds: readonly string[];
  /** The level whose color the name is set in; null for a precinct, which is no level of government. */
  level: MapLevel | null;
  /** Drawn with every level chosen, only with its own, or only with another. */
  drawn: 'always' | 'chosen' | 'context';
  /** The weight on a map with no district selected; with one selected every name is bold. */
  weight: 'bold' | 'regular';
  capitals: boolean;
};

type LabelText = Omit<LabelStyle, 'drawn'>;
const STATE_NAME: LabelText = { kinds: ['state'], level: 'state', weight: 'bold', capitals: true };
const COUNTY_NAME: LabelText = {
  kinds: ['county'],
  level: 'county',
  weight: 'bold',
  capitals: false,
};
const CITY_NAME: LabelText = {
  kinds: ['city'],
  level: 'local',
  weight: 'regular',
  capitals: false,
};
const TOWNSHIP_NAME: LabelText = {
  kinds: ['township'],
  level: 'local',
  weight: 'regular',
  capitals: false,
};

/** The names of `cr-labels` by layer (D-1087): states, counties, cities, places and precincts always; the rest with their level. */
export const LABEL_STYLES: Readonly<Record<LabelLayer, LabelStyle>> = {
  precinct: {
    kinds: ['precinct'],
    level: null,
    drawn: 'always',
    weight: 'regular',
    capitals: false,
  },
  // A place the Census names that has no government of its own: no level, so no level color.
  place: { kinds: ['place'], level: null, drawn: 'always', weight: 'regular', capitals: false },
  township: { ...TOWNSHIP_NAME, drawn: 'context' },
  county: { ...COUNTY_NAME, drawn: 'context' },
  city: { ...CITY_NAME, drawn: 'context' },
  state: { ...STATE_NAME, drawn: 'context' },
  special: {
    kinds: ['water', 'fire', 'hospital', 'soil', 'transit', 'power', 'other'],
    level: 'special',
    drawn: 'chosen',
    weight: 'regular',
    capitals: false,
  },
  local: {
    kinds: ['school', 'ward'],
    level: 'local',
    drawn: 'chosen',
    weight: 'regular',
    capitals: false,
  },
  'chosen-township': { ...TOWNSHIP_NAME, drawn: 'chosen' },
  'chosen-city': { ...CITY_NAME, drawn: 'chosen' },
  'chosen-county': { ...COUNTY_NAME, drawn: 'chosen' },
  chamber: {
    kinds: ['upper', 'lower', 'court'],
    level: 'state',
    drawn: 'chosen',
    weight: 'regular',
    capitals: false,
  },
  'chosen-state': { ...STATE_NAME, drawn: 'chosen' },
  congress: {
    kinds: ['congress'],
    level: 'federal',
    drawn: 'chosen',
    weight: 'bold',
    capitals: false,
  },
};

/** A state or a county is named on its number's own line up and down: moved sideways, its name would stand in the next one. */
const LARGE_KINDS: readonly string[] = ['state', 'county'];
export const COLUMN_ANCHORS = ['center', 'top', 'bottom'] as const;

/** Where any other name stands from its point, in the order tried: on it, under it, over it, beside it, then at a corner. */
export const LABEL_ANCHORS = [
  'center',
  'top',
  'bottom',
  'left',
  'right',
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
] as const;

/** The name layers a district of this kind is named in while this level is chosen. */
export function namingLayersOf(kind: string | null, chosen: MapLevel | null): readonly string[] {
  if (kind === null) return [];
  return LABEL_LAYERS.filter(
    (name) => LABEL_STYLES[name].kinds.includes(kind) && labelDrawn(LABEL_STYLES[name], chosen),
  ).map((name) => `cr-label-${name}`);
}

/** Whether a name layer is drawn with this level chosen. */
export function labelDrawn(style: LabelStyle, chosen: MapLevel | null): boolean {
  // All names places: no precinct, and no district that lies over them.
  if (chosen === null) return style.drawn !== 'chosen' && !style.kinds.includes('precinct');
  return style.drawn === 'always' || (style.drawn === 'chosen') === (style.level === chosen);
}

/**
 * The names of states, counties, places and precincts, from our own tiles and above the mask, so a
 * name on a coast is whole (D-1087). A pin is placed before a name, and an area's pin stands on the
 * very point its name has: the name then stands under, over or beside the pin. The selected
 * district's name is left to the overlay, which sets it one size up.
 */
function labelLayers(
  state: Pick<MapLayerState, 'chosen' | 'selectedDistrict'>,
  deps: Pick<MapLayerDeps, 'tokens' | 'levels' | 'sources'>,
): MapLayerSpec[] {
  if (!has(deps, LABELS_SOURCE)) return [];
  const T = deps.tokens;
  const D = T.dims;
  const selected = state.selectedDistrict?.districtId ?? null;
  return LABEL_LAYERS.map((name) => {
    const style = LABEL_STYLES[name];
    const ofKind: StyleExpression = ['match', ['get', 'kind'], [...style.kinds], true, false];
    // "other" is also the kind of a court district of another level: a special name is one of the special level.
    const kinds: StyleExpression =
      name === 'special' ? ['all', ofKind, ['==', ['get', 'level'], 'special']] : ofKind;
    return layer(`cr-label-${name}`, 'symbol', LABELS_SOURCE, LABELS_LAYER, ANCHOR_TOP, {
      filter: selected === null ? kinds : ['all', kinds, ['!=', ['get', 'district_id'], selected]],
      layout: {
        visibility: visibility(labelDrawn(style, state.chosen)),
        'text-field': ['get', 'name'],
        // Each stack is written whole: both map libraries take one font, never a stack worked out.
        // On a selected district's strong fill a regular stroke is too thin to read in its own color.
        ...(style.weight === 'bold' || (selected !== null && state.chosen !== null)
          ? { 'text-font': [MAP_FONTS.bold] }
          : { 'text-font': [MAP_FONTS.regular] }),
        'text-size': style.capitals ? D.labelStateSize : D.labelSize,
        'text-max-width': D.labelMaxWidthEms,
        'text-padding': D.labelPadding,
        'text-variable-anchor': [
          ...(style.kinds.some((kind) => LARGE_KINDS.includes(kind))
            ? COLUMN_ANCHORS
            : LABEL_ANCHORS),
        ],
        'text-radial-offset': D.labelSlideEms,
        // Beside a pin the lines of a name are set against it.
        'text-justify': 'auto',
        'symbol-sort-key': ['get', 'rank'],
        ...(style.capitals
          ? { 'text-transform': 'uppercase', 'text-letter-spacing': D.labelStateTracking }
          : {}),
      },
      paint: {
        // No level is chosen with All, and no level's color is louder than another's.
        'text-color':
          state.chosen === null
            ? T.labelSecondary
            : style.level === null
              ? T.labelSecondary
              : deps.levels.color[style.level],
        // A name in the chosen place stands on its tint.
        'text-halo-color':
          state.chosen === null && state.selectedDistrict?.state != null
            ? steppingBack(state, T.chosen, T.labelHalo)
            : T.labelHalo,
        'text-halo-width': D.labelHalo,
      },
    });
  });
}

/** The names of the Explore map but those of the states, which stand over the offices. */
function placeNameLayers(state: MapLayerState, deps: MapLayerDeps): MapLayerSpec[] {
  return labelLayers(state, deps).filter(({ id }) => !STATE_NAME_LAYERS.includes(id));
}

/**
 * The names of the states where counties have the numbers: each only where it lies wholly inside its
 * state, or over the sea beside its islands. Before that a state is named under its own number.
 */
function stateNameLayers(state: MapLayerState, deps: MapLayerDeps): MapLayerSpec[] {
  const inside = labelLayers(state, deps)
    .filter(({ id }) => STATE_NAME_LAYERS.includes(id))
    .map((spec) => {
      // On its point and nowhere else: over or under it the name could reach into the next state.
      const {
        'text-variable-anchor': _anchors,
        'text-radial-offset': _offset,
        'text-justify': _justify,
        ...layout
      } = spec.layout;
      return {
        ...spec,
        source: STATE_NAMES_SOURCE,
        minzoom: NAMES_ALONE_FROM,
        // A pin wins the place over a name.
        maxzoom: deps.clusterBelowZoom,
        filter: ['all', spec.filter, stateNameFilter()],
        layout,
      };
    });
  const named = inside.find(
    ({ id }) => id === (state.chosen === 'state' ? 'cr-label-chosen-state' : 'cr-label-state'),
  );
  if (named === undefined) return inside;
  const [near, far] = SEA_NAME.south;
  return [
    ...inside,
    {
      ...named,
      id: SEA_NAME_LAYER,
      minzoom: SEA_NAME.from,
      maxzoom: SEA_NAME.to,
      filter: [
        'all',
        ['==', ['get', 'kind'], 'state'],
        ['==', ['get', 'st'], SEA_NAME.state],
        ...(state.selectedDistrict === null
          ? []
          : [['!=', ['get', 'district_id'], state.selectedDistrict.districtId]]),
      ],
      paint: {
        ...named.paint,
        // It is read against the sea it stands on.
        'text-halo-color': deps.tokens.water,
        // The distance grows with the island, which a distance in letters would not.
        'text-translate': [
          'interpolate',
          ['exponential', 2],
          ['zoom'],
          SEA_NAME.from,
          ['literal', [0, near]],
          SEA_NAME.to,
          ['literal', [0, far]],
        ],
      },
    },
  ];
}

function overlayOutlineLayers(tokens: MapThemeTokens): MapLayerSpec[] {
  const T = tokens;
  const D = tokens.dims;
  const filter: StyleExpression = ['==', ['get', 'kind'], 'outline'];
  return [
    layer('cr-overlay-outline-casing', 'line', OVERLAY_SOURCE_ID, null, ANCHOR_LINE, {
      filter,
      layout: SHARP_LINE,
      paint: { 'line-color': T.lineCasing, 'line-width': D.chosenCasing },
    }),
    layer('cr-overlay-outline-line', 'line', OVERLAY_SOURCE_ID, null, ANCHOR_LINE, {
      filter,
      layout: SHARP_LINE,
      paint: { 'line-color': T.chosenLine, 'line-width': D.chosenLine },
    }),
  ];
}

/** MAP-clusters, MAP-pins, MAP-pulse: the rings, numbers and pins of the offices source. */
function officeLayers(state: MapLayerState, deps: MapLayerDeps): MapLayerSpec[] {
  const T = deps.tokens;
  const D = T.dims;
  const { E, P } = layerTransitions(state.reducedMotion);
  const L = deps.levels;
  const types = deps.officeTypes;
  const pinLevel: PinLevel = { chosen: state.chosen, narrowed: state.match.active };
  const selected = state.selectedPlaceTileId;
  // A number counts the offices that pass the filters; with no filter, every office.
  const n = state.match.office;
  const shown = state.pinsShown ? 1 : 0;
  // On a map that goes out to the whole country the numbers come in as the letters have gone.
  const numbered = state.pinsShown && state.country != null ? between(NUMBERS_START, 0, 1) : shown;
  const translate = state.pinsShown ? [0, 0] : [0, motion.distance.risePin];
  const ringOpacity = !state.pinsShown ? 0 : state.pulse === 'high' ? 1 : T.pulseLow;
  const below = deps.clusterBelowZoom;
  const office = (id: string, type: MapLayerSpec['type'], parts: LayerParts): MapLayerSpec =>
    layer(id, type, OFFICES_SOURCE, OFFICES_LAYER, ANCHOR_TOP, parts);
  // A circle's stroke is drawn outside its radius: these radii centre both strokes ringGap outside the disc.
  const rings = RING_SIZES.flatMap((ring) => {
    const radius = T.pin[ring] / 2 + D.ringGap;
    const filter = ringFilter(
      ring,
      types,
      pinLevel,
      state.match,
      state.issueId,
      state.today,
      selected,
    );
    return [
      office(`cr-ring-${ring}-casing`, 'circle', {
        minzoom: below,
        filter,
        paint: {
          'circle-radius': radius - D.ringCasing / 2,
          'circle-opacity': 0,
          'circle-stroke-color': T.lineCasing,
          'circle-stroke-width': D.ringCasing,
          'circle-stroke-opacity': ringOpacity,
          'circle-stroke-opacity-transition': P,
        },
      }),
      office(`cr-ring-${ring}-line`, 'circle', {
        minzoom: below,
        filter,
        paint: {
          'circle-radius': radius - D.ringLine / 2,
          'circle-opacity': 0,
          'circle-stroke-color': T.pulse,
          'circle-stroke-width': D.ringLine,
          'circle-stroke-opacity': ringOpacity,
          'circle-stroke-opacity-transition': P,
        },
      }),
    ];
  });
  const discEntrance = (cohort: number): Readonly<Record<string, StyleValue>> => ({
    'circle-opacity': shown,
    'circle-opacity-transition': E(cohort),
    'circle-stroke-opacity': shown,
    'circle-stroke-opacity-transition': E(cohort),
    'circle-translate': translate,
    'circle-translate-transition': E(cohort),
  });
  // The number that was pressed answers at once and stays until the camera is there. The one under a
  // pointer, or under the mark a keyboard moves, takes the chosen place's colors.
  const opening = state.openingDistrictId ?? null;
  const answering = <T extends string | number>(
    open: T,
    under: T,
    rest: T | StyleExpression,
  ): StyleValue => {
    const branches = [
      ...(opening === null ? [] : [['==', ['get', 'district_id'], opening], open]),
      ...(deps.hover ? [HOVERED, under] : []),
    ];
    return branches.length === 0 ? rest : ['case', ...branches, rest];
  };
  // Disc and number are one symbol, so they come and go together. A symbol keeps clear of every one
  // placed before it: the largest number is placed first, and a smaller one waits until there is room.
  const numbers = office(NUMBER_LAYER, 'symbol', {
    maxzoom: below,
    filter: numberFilter(
      state.match,
      // The chosen place's own number is said by its list, once the place is in view.
      opening === null ? (state.selectedDistrict?.districtId ?? null) : null,
    ),
    layout: {
      'icon-image': DOT_IMAGE,
      'icon-size': numberDiscSizeExpression(n, D),
      // A press beside the disc finds the ground of the same place.
      'icon-padding': numberPaddingExpression(n, D),
      ...numberTextLayout(
        bubbleTextExpression(n, deps.strings.thousandSuffix),
        n,
        state.chosen === 'state' ? L.color.state : T.labelSecondary,
        D,
      ),
      'text-font': [MAP_FONTS.bold],
      'text-size': D.labelSize,
      'symbol-sort-key': ['-', 0, n],
    },
    paint: {
      'icon-color': answering(T.bubbleOpenBg, T.chosen, T.bubbleBg),
      'icon-halo-color': answering(
        T.bubbleOpenBg,
        T.chosenLine,
        steppingBack(state, T.bubbleKeyline, T.bubbleKeylineQuiet),
      ),
      'icon-halo-width': D.bubbleKeyline,
      'icon-opacity': numbered,
      'icon-opacity-transition': E(0),
      'icon-translate': translate,
      'icon-translate-transition': E(0),
      'text-color': answering(
        T.bubbleOpenText,
        T.bubbleText,
        steppingBack(state, T.bubbleText, T.bubbleTextQuiet),
      ),
      // A chosen level draws its districts over the states, and the name of a state under its number
      // lies across their lines: it is edged in the color of the disc, where an edge does not show.
      ...(state.chosen === null || state.chosen === 'state'
        ? {}
        : {
            'text-halo-color': T.bubbleBg,
            'text-halo-width': answering(0, 0, D.labelHalo),
          }),
      'text-opacity': numbered,
      'text-opacity-transition': E(0),
      'text-translate': translate,
      'text-translate-transition': E(0),
    },
  });
  const pins = COHORT_LIST.flatMap((cohort) => {
    const filter = pinFilter(state.match, cohort, selected);
    return [
      office(`cr-pins-${String(cohort)}-disc`, 'circle', {
        minzoom: below,
        filter,
        paint: {
          'circle-radius': pinRadiusExpression(types, pinLevel, T.pin),
          'circle-color': pinColorExpression(types, pinLevel, L.color),
          'circle-stroke-color': L.pinKeyline,
          'circle-stroke-width': D.pinKeyline,
          ...discEntrance(cohort),
        },
      }),
      office(`cr-pins-${String(cohort)}-glyph`, 'symbol', {
        minzoom: below,
        filter,
        layout: {
          'icon-image': pinIconExpression(types, pinLevel, deps.spriteNames),
          'icon-size': pinIconSizeExpression(types, pinLevel, T.pin),
          'icon-allow-overlap': true,
          'icon-ignore-placement': false,
          // One value a side: MapLibre React Native reads this property as a list on Android.
          'icon-padding': [
            D.collisionPadding,
            D.collisionPadding,
            D.collisionPadding,
            D.collisionPadding,
          ],
        },
        paint: {
          'icon-color': L.pinGlyph,
          'icon-opacity': shown,
          'icon-opacity-transition': E(cohort),
          'icon-translate': translate,
          'icon-translate-transition': E(cohort),
        },
      }),
    ];
  });
  return [
    ...rings,
    numbers,
    office('cr-pins-hit', 'circle', {
      minzoom: below,
      filter: pinFilter(state.match, null, selected),
      paint: { 'circle-radius': size.pinHitRadius, 'circle-opacity': 0 },
    }),
    ...pins,
  ];
}

/** `before` up to the first zoom, `after` from the second on, and evenly from one to the other between. */
function between(
  zooms: { from: number; to: number },
  before: number,
  after: number,
): StyleExpression {
  return ['interpolate', ['linear'], ['zoom'], zooms.from, before, zooms.to, after];
}

/**
 * The states where the whole country is in view, under the first zoom of the tiles: each in the soft
 * tint of a place, with its border and, where they fit, its postal letters. They leave as the numbers
 * come. The ones that are lit look as a chosen place does, so that the tiles take their place unseen.
 */
function countryLayers(state: MapLayerState, tokens: MapThemeTokens) {
  const T = tokens;
  const D = T.dims;
  const { X } = layerTransitions(state.reducedMotion);
  const country = state.country ?? null;
  const { lit, held } = country ?? { lit: [], held: false };
  const visible = { visibility: visibility(country !== null) };
  const states: StyleExpression = ['==', ['get', 'kind'], 'state'];
  const isLit: StyleExpression = [
    'all',
    states,
    ['match', ['get', 'st'], lit.length === 0 ? [''] : [...lit], true, false],
  ];
  // A border held for its tiles fades once they are there.
  const until = held ? {} : { maxzoom: NUMBERS_START.to };
  const part = (
    id: string,
    type: MapLayerSpec['type'],
    before: string,
    parts: LayerParts,
  ): MapLayerSpec => layer(id, type, COUNTRY_SOURCE, null, before, parts);
  return {
    fills: [
      part(COUNTRY_LAYER, 'fill', ANCHOR_FILL, {
        maxzoom: LETTERS_END.to,
        filter: states,
        layout: visible,
        paint: { 'fill-color': T.place, 'fill-opacity': between(LETTERS_END, T.tint, 0) },
      }),
      part('cr-country-lit-fill', 'fill', ANCHOR_FILL, {
        ...until,
        filter: isLit,
        layout: visible,
        paint: { 'fill-color': T.chosen, 'fill-opacity': 1 },
      }),
    ],
    lines: [
      part('cr-country-line', 'line', ANCHOR_LINE, {
        filter: states,
        layout: { ...visible, ...ROUND_LINE },
        paint: {
          'line-color': T.placeLine,
          'line-width': D.placeLine.state,
          'line-opacity': held ? 1 : between(NUMBERS_START, 1, 0),
          'line-opacity-transition': X,
        },
      }),
      part('cr-country-lit-line', 'line', ANCHOR_LINE, {
        ...until,
        filter: isLit,
        layout: { ...visible, ...ROUND_LINE },
        paint: { 'line-color': T.chosenLine, 'line-width': D.chosenLine },
      }),
    ],
    letters: LETTERS_FROM.map((from) =>
      part(countryLettersLayerOf(from), 'symbol', ANCHOR_TOP, {
        minzoom: from,
        maxzoom: LETTERS_END.to,
        filter: ['all', ['==', ['get', 'kind'], 'letters'], ['==', ['get', 'from'], from]],
        layout: {
          ...visible,
          'text-field': ['get', 'st'],
          'text-font': [MAP_FONTS.bold],
          'text-size': D.stateLettersSize,
          // Each stands clear of the others where it was measured: none waits for room.
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': T.label, 'text-opacity': between(LETTERS_END, 1, 0) },
      }),
    ),
  };
}

/** MAP-selection: the selected district's name from cr-overlay, one size up and in ink. */
function overlayLabelLayers(state: MapLayerState, tokens: MapThemeTokens): MapLayerSpec[] {
  const T = tokens;
  const D = tokens.dims;
  // Ems that clear the largest selected pin with its ring.
  const ringClearance = D.ringGap + D.ringCasing / 2 + space.pip;
  const below = (D.selectedPinLarge / 2 + ringClearance) / D.labelSelectedSize;
  const isBelow: StyleExpression = ['==', ['get', 'below'], true];
  return [
    layer('cr-sel-label', 'symbol', OVERLAY_SOURCE_ID, null, ANCHOR_TOP, {
      filter: ['==', ['get', 'kind'], 'label'],
      layout: {
        'text-field': ['get', 'label'],
        'text-font': [MAP_FONTS.bold],
        'text-size': D.labelSelectedSize,
        'text-max-width': D.labelMaxWidthEms,
        'text-allow-overlap': true,
        'text-ignore-placement': false,
        'text-anchor': ['case', isBelow, 'top', 'center'],
        'text-offset': ['case', isBelow, ['literal', [0, below]], ['literal', [0, 0]]],
      },
      paint: {
        'text-color': T.label,
        // On the soft tint of a chosen place its name needs no other ground.
        'text-halo-color':
          state.chosen === null && state.selectedDistrict !== null ? T.chosen : T.labelHalo,
        'text-halo-width': D.labelHalo,
      },
    }),
  ];
}

/**
 * What the controls, the sheet and the map's own edges cover, as boxes nobody sees that are placed
 * before every number and name: each keeps clear of them as it does of the next one.
 */
function coverLayers(): MapLayerSpec[] {
  return [
    layer('cr-cover', 'symbol', COVER_SOURCE, null, ANCHOR_TOP, {
      layout: {
        'icon-image': COVER_IMAGE,
        'icon-size': ['get', 'size'],
        'icon-allow-overlap': true,
        'icon-ignore-placement': false,
        // One value a side: MapLibre React Native reads this property as a list on Android.
        'icon-padding': [0, 0, 0, 0],
      },
      // Read from the box, which says 0: a layer that is clear as a whole may be left out of the placing.
      paint: { 'icon-opacity': ['get', 'opacity'] },
    }),
  ];
}

/** Every data layer of the Explore map, bottom to top: by anchor, then by source in SOURCE_ORDER. */
export function buildLayers(state: MapLayerState, deps: MapLayerDeps): MapLayerSpec[] {
  const country = countryLayers(state, deps.tokens);
  return [
    ...country.fills,
    ...MAP_LEVELS.flatMap((level) => fillLayers(state, deps, level)),
    ...buildMaskLayers(deps.tokens, ANCHOR_MASK),
    ...country.lines,
    ...precinctLayers(state, deps),
    ...MAP_LEVELS.flatMap((level) => [
      ...placeLineLayer(state, deps, level),
      ...lineLayers(state, deps, level),
    ]),
    ...overlayOutlineLayers(deps.tokens),
    ...country.letters,
    ...placeNameLayers(state, deps),
    ...officeLayers(state, deps),
    ...stateNameLayers(state, deps),
    ...overlayLabelLayers(state, deps.tokens),
    ...coverLayers(),
  ];
}
