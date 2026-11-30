// MAP-layers: every data layer of the map, the same JSON for both map libraries (D-050, D-201). Pure:
// state, tokens and strings in, PM-map's layer specs out. Every color, width and pin size comes from
// the theme's map tokens; every transition is declared once per layer and depends only on reduced
// motion (D-053, D-203, D-524).
import { MAP_ANCHORS, MAP_FONTS, OVERLAY_SOURCE_ID } from '@citizenrun/shared';
import type { MapLegend, MapThemeTokens } from '@citizenrun/shared';

import type { MapLayerSpec, StyleExpression, StyleTransition, StyleValue } from '@/platform/map';
import { motion } from '@/ui/motion';
import { size, space } from '@/ui/tokens';

import {
  bubbleFilter,
  bubbleRadiusExpression,
  bubbleTextExpression,
  colorExpression,
  countExpression,
  idSetFilter,
  noDataFilter,
  pinFilter,
  pinIconColorExpression,
  pinIconExpression,
  pinIconSizeExpression,
  pinRadiusExpression,
  ringFilter,
  valueExpression,
} from './expressions';
import type { PinSize } from './expressions';
import { COHORTS } from './map-constants';

export type MapLevel = 'local' | 'county' | 'state' | 'federal';
/** Layer order, bottom to top. */
export const MAP_LEVELS: readonly MapLevel[] = ['federal', 'state', 'local', 'county'];
/** The order sources are handed to the surface (PC7B-49). */
export const SOURCE_ORDER = [
  'cr-districts-federal',
  'cr-districts-state',
  'cr-districts-local',
  'cr-districts-county',
  'cr-mask',
  'cr-offices',
  'cr-overlay',
] as const;
export type MapMetric = 'opportunity' | 'ease' | 'pay' | 'deadline';
export const METRIC_KEY = { opportunity: 'o', ease: 'e', pay: 'p', deadline: 'd' } as const;

export type MapColorMode =
  | { kind: 'issue'; issueId: string } // one issue chip is chosen
  | { kind: 'mine'; issueIds: readonly string[] } // "My issues": the viewer's 1 to 10 issues, never sent anywhere
  | { kind: 'all' }; // "My issues" for a viewer with no issues, and logged out
export type ColorSlot = { mode: MapColorMode; metric: MapMetric };

export type MapLayerState = {
  levels: Readonly<Record<MapLevel, { visible: boolean; shown: boolean }>>;
  slots: { a: ColorSlot; b: ColorSlot; active: 'a' | 'b' };
  dimmed: boolean;
  selectedDistrict: { level: MapLevel; tileId: number } | null;
  selectedPlaceTileId: number | null;
  viewerTileIds: Readonly<Record<MapLevel, readonly number[]>>;
  today: number; // day number (MAP-today)
  pinsShown: boolean;
  pulse: 'high' | 'low';
  reducedMotion: boolean;
};

export type MapLayerDeps = {
  tokens: MapThemeTokens;
  legend: MapLegend; // L-map-legend; equal to MapMeta['legend']
  clusterBelowZoom: number; // MapMeta.clusterBelowZoom
  officeTypes: readonly { id: string; illustration: string }[]; // E-REF-02
  spriteNames: readonly string[]; // the sprite's names: one per illustration, plus 'map-dot' and 'map-box'
  strings: { thousandSuffix: string }; // explore:map.thousandSuffix
  hover: boolean; // map.hoverSupported: whether the hover layers are built
};

const [ANCHOR_FILL, ANCHOR_LINE, ANCHOR_TOP] = MAP_ANCHORS;
const MASK_SOURCE = 'cr-mask';
const OFFICES_SOURCE = 'cr-offices';
const DISTRICTS_LAYER = 'districts';
const OFFICES_LAYER = 'offices';
const MASK_LAYER = 'mask';
const SLOTS = ['a', 'b'] as const;
const RING_SIZES: readonly PinSize[] = ['small', 'medium', 'large'];
const COHORT_LIST: readonly number[] = Array.from({ length: COHORTS }, (_, cohort) => cohort);
const NO_TRANSITION: StyleTransition = { duration: 0, delay: 0 };
const SHARP_LINE = { 'line-join': 'miter', 'line-cap': 'butt' } as const;
const HOVER_OPACITY: StyleExpression = [
  'case',
  ['boolean', ['feature-state', 'hover'], false],
  1,
  0,
];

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

/** Ids of one level's layers in the anchor-line group, county's outer line included. */
function levelLineIds(level: MapLevel, hover: boolean): string[] {
  return [
    `cr-${level}-line`,
    `cr-${level}-nodata`,
    ...(level === 'county' ? ['cr-outer-county'] : []),
    ...(hover ? [`cr-${level}-hover-casing`, `cr-${level}-hover-line`] : []),
    `cr-${level}-you-casing`,
    `cr-${level}-you-line`,
    `cr-${level}-sel-casing`,
    `cr-${level}-sel-line`,
  ];
}

/** Ids of every layer buildLayers returns, in order; with or without the hover layers. */
export function dataLayerIds(hover: boolean): string[] {
  return [
    ...MAP_LEVELS.flatMap((level) => [
      `cr-${level}-fill-a`,
      `cr-${level}-fill-b`,
      `cr-${level}-sel-fill`,
    ]),
    ...MAP_LEVELS.flatMap((level) => levelLineIds(level, hover)),
    'cr-overlay-outline-casing',
    'cr-overlay-outline-line',
    'cr-mask',
    'cr-mask-edge',
    ...RING_SIZES.flatMap((ring) => [`cr-ring-${ring}-casing`, `cr-ring-${ring}-line`]),
    'cr-bubbles-hit',
    ...COHORT_LIST.flatMap((cohort) => [
      `cr-bubbles-${String(cohort)}-disc`,
      `cr-bubbles-${String(cohort)}-count`,
    ]),
    'cr-pins-hit',
    ...COHORT_LIST.flatMap((cohort) => [
      `cr-pins-${String(cohort)}-disc`,
      `cr-pins-${String(cohort)}-glyph`,
    ]),
    'cr-sel-label',
    'cr-you-tag',
  ];
}

/** Ids of the layers a press or a hover is resolved on, topmost first (PM-map rule 7). */
export function interactiveLayerIds(level: MapLevel): string[] {
  return ['cr-pins-hit', 'cr-bubbles-hit', `cr-${level}-fill-a`, `cr-${level}-fill-b`];
}

/** The mask's two layers (MAP-mask): the flat ground outside covered land and its faint edge. */
export function buildMaskLayers(tokens: MapThemeTokens): MapLayerSpec[] {
  const T = tokens;
  const D = tokens.dims;
  return [
    layer('cr-mask', 'fill', MASK_SOURCE, MASK_LAYER, ANCHOR_TOP, {
      paint: { 'fill-color': T.mask },
    }),
    layer('cr-mask-edge', 'line', MASK_SOURCE, MASK_LAYER, ANCHOR_TOP, {
      paint: { 'line-color': T.faintLine, 'line-width': D.faintLine },
    }),
  ];
}

/** The district reveal's layers (MAP-district-reveal): the mask and the outlines drawn so far. */
export function buildRevealLayers(shown: number, tokens: MapThemeTokens): MapLayerSpec[] {
  const T = tokens;
  const D = tokens.dims;
  const filter: StyleExpression = [
    'all',
    ['==', ['get', 'kind'], 'reveal'],
    ['<=', ['get', 'order'], shown],
  ];
  const layout = { 'line-join': 'miter' } as const;
  return [
    ...buildMaskLayers(tokens),
    layer('cr-reveal-casing', 'line', OVERLAY_SOURCE_ID, null, ANCHOR_LINE, {
      filter,
      layout,
      paint: { 'line-color': T.lineCasing, 'line-width': D.selectionCasing },
    }),
    layer('cr-reveal-line', 'line', OVERLAY_SOURCE_ID, null, ANCHOR_LINE, {
      filter,
      layout,
      paint: { 'line-color': T.selection, 'line-width': D.selectionLine },
    }),
  ];
}

function visibility(visible: boolean): 'visible' | 'none' {
  return visible ? 'visible' : 'none';
}

/** MAP-districts: a slot's fill opacity: 0 unless it is the shown level's active slot, dimmed under a selection. */
function fillOpacity(state: MapLayerState, level: MapLevel, slot: 'a' | 'b', dim: number): number {
  if (!state.levels[level].shown || state.slots.active !== slot) return 0;
  return state.dimmed && state.selectedDistrict?.level === level ? dim : 1;
}

/** MAP-selection: the selected district on its own level, nothing elsewhere. */
function selectedFilter(state: MapLayerState, level: MapLevel): StyleExpression {
  const selected = state.selectedDistrict;
  return selected !== null && selected.level === level
    ? ['==', ['id'], selected.tileId]
    : idSetFilter([]);
}

function fillLayers(state: MapLayerState, deps: MapLayerDeps, level: MapLevel): MapLayerSpec[] {
  const { X } = layerTransitions(state.reducedMotion);
  const source = districtSource(level);
  const layout = { visibility: visibility(state.levels[level].visible) };
  const active = state.slots[state.slots.active];
  return [
    ...SLOTS.map((slot) =>
      layer(`cr-${level}-fill-${slot}`, 'fill', source, DISTRICTS_LAYER, ANCHOR_FILL, {
        layout,
        paint: {
          'fill-color': colorExpression(state.slots[slot], deps, state.today),
          'fill-opacity': fillOpacity(state, level, slot, deps.tokens.dim),
          'fill-opacity-transition': X,
        },
      }),
    ),
    layer(`cr-${level}-sel-fill`, 'fill', source, DISTRICTS_LAYER, ANCHOR_FILL, {
      filter: selectedFilter(state, level),
      layout,
      paint: { 'fill-color': colorExpression(active, deps, state.today), 'fill-opacity': 1 },
    }),
  ];
}

function lineLayers(state: MapLayerState, deps: MapLayerDeps, level: MapLevel): MapLayerSpec[] {
  const T = deps.tokens;
  const D = T.dims;
  const { X } = layerTransitions(state.reducedMotion);
  const source = districtSource(level);
  const shown = state.levels[level].shown ? 1 : 0;
  const plain = { visibility: visibility(state.levels[level].visible) };
  const sharp = { ...plain, ...SHARP_LINE };
  const active = state.slots[state.slots.active];
  const line = (id: string, parts: LayerParts): MapLayerSpec =>
    layer(id, 'line', source, DISTRICTS_LAYER, ANCHOR_LINE, parts);
  const selected = selectedFilter(state, level);
  const viewer = idSetFilter(state.viewerTileIds[level]);
  return [
    line(`cr-${level}-line`, {
      layout: plain,
      paint: {
        'line-color': T.districtLine,
        'line-width': D.districtLine,
        'line-opacity': shown,
        'line-opacity-transition': X,
      },
    }),
    line(`cr-${level}-nodata`, {
      filter: noDataFilter(active, state.today, deps.legend.deadlineDays),
      layout: plain,
      paint: {
        'line-color': T.noDataLine,
        'line-width': D.noDataLine,
        'line-opacity': shown,
        'line-opacity-transition': X,
      },
    }),
    // PC7B-12: the local level's outer boundary is drawn from the county tiles.
    ...(level === 'county'
      ? [
          line('cr-outer-county', {
            layout: { visibility: visibility(state.levels.local.visible) },
            paint: {
              'line-color': T.levelLine,
              'line-width': D.levelLine,
              'line-opacity': state.levels.local.shown ? 1 : 0,
              'line-opacity-transition': X,
            },
          }),
        ]
      : []),
    ...(deps.hover
      ? [
          line(`cr-${level}-hover-casing`, {
            layout: sharp,
            paint: {
              'line-color': T.lineCasing,
              'line-width': D.hoverCasing,
              'line-opacity': HOVER_OPACITY,
            },
          }),
          line(`cr-${level}-hover-line`, {
            layout: sharp,
            paint: {
              'line-color': T.levelLine,
              'line-width': D.hoverLine,
              'line-opacity': HOVER_OPACITY,
            },
          }),
        ]
      : []),
    line(`cr-${level}-you-casing`, {
      filter: viewer,
      layout: sharp,
      paint: { 'line-color': T.lineCasing, 'line-width': D.youCasing },
    }),
    line(`cr-${level}-you-line`, {
      filter: viewer,
      layout: sharp,
      paint: {
        'line-color': T.you,
        'line-width': D.youLine,
        // The style specification measures dashes in line widths.
        'line-dasharray': [D.youDash / D.youLine, D.youGap / D.youLine],
      },
    }),
    line(`cr-${level}-sel-casing`, {
      filter: selected,
      layout: sharp,
      paint: { 'line-color': T.lineCasing, 'line-width': D.selectionCasing },
    }),
    line(`cr-${level}-sel-line`, {
      filter: selected,
      layout: sharp,
      paint: { 'line-color': T.selection, 'line-width': D.selectionLine },
    }),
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
      paint: { 'line-color': T.lineCasing, 'line-width': D.selectionCasing },
    }),
    layer('cr-overlay-outline-line', 'line', OVERLAY_SOURCE_ID, null, ANCHOR_LINE, {
      filter,
      layout: SHARP_LINE,
      paint: { 'line-color': T.selection, 'line-width': D.selectionLine },
    }),
  ];
}

/** MAP-clusters, MAP-pins, MAP-pulse: the rings, bubbles and pins of the offices source. */
function officeLayers(state: MapLayerState, deps: MapLayerDeps): MapLayerSpec[] {
  const T = deps.tokens;
  const D = T.dims;
  const { E, P } = layerTransitions(state.reducedMotion);
  const mode = state.slots[state.slots.active].mode;
  const selected = state.selectedPlaceTileId;
  const vo = valueExpression('opportunity', mode, state.today, deps.legend.deadlineDays);
  const n = countExpression(mode);
  const shown = state.pinsShown ? 1 : 0;
  const translate = state.pinsShown ? [0, 0] : [0, motion.distance.risePin];
  const ringOpacity = !state.pinsShown ? 0 : state.pulse === 'high' ? 1 : T.pulseLow;
  const below = deps.clusterBelowZoom;
  const office = (id: string, type: MapLayerSpec['type'], parts: LayerParts): MapLayerSpec =>
    layer(id, type, OFFICES_SOURCE, OFFICES_LAYER, ANCHOR_TOP, parts);
  // A circle's stroke is drawn outside its radius: these radii centre both strokes ringGap outside the disc.
  const rings = RING_SIZES.flatMap((ring) => {
    const radius = T.pin[ring] / 2 + D.ringGap;
    const filter = ringFilter(ring, mode, state.today, selected);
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
  const bubbles = COHORT_LIST.flatMap((cohort) => {
    const filter = bubbleFilter(mode, cohort);
    return [
      office(`cr-bubbles-${String(cohort)}-disc`, 'circle', {
        maxzoom: below,
        filter,
        paint: {
          'circle-radius': bubbleRadiusExpression(n, D),
          'circle-color': T.bubbleBg,
          'circle-stroke-color': T.bubbleKeyline,
          'circle-stroke-width': D.bubbleKeyline,
          ...discEntrance(cohort),
        },
      }),
      office(`cr-bubbles-${String(cohort)}-count`, 'symbol', {
        maxzoom: below,
        filter,
        layout: {
          'text-field': bubbleTextExpression(n, deps.strings.thousandSuffix),
          'text-font': [MAP_FONTS.bold],
          'text-size': D.labelSize,
          'text-allow-overlap': true,
          'text-ignore-placement': false,
          'text-padding': D.collisionPadding,
        },
        paint: {
          'text-color': T.bubbleText,
          'text-opacity': shown,
          'text-opacity-transition': E(cohort),
          'text-translate': translate,
          'text-translate-transition': E(cohort),
        },
      }),
    ];
  });
  const pins = COHORT_LIST.flatMap((cohort) => {
    const filter = pinFilter(mode, cohort, selected);
    return [
      office(`cr-pins-${String(cohort)}-disc`, 'circle', {
        minzoom: below,
        filter,
        paint: {
          'circle-radius': pinRadiusExpression(vo, T.pin),
          'circle-color': T.pinBg,
          'circle-stroke-color': T.pinKeyline,
          'circle-stroke-width': D.pinKeyline,
          ...discEntrance(cohort),
        },
      }),
      office(`cr-pins-${String(cohort)}-glyph`, 'symbol', {
        minzoom: below,
        filter,
        layout: {
          'icon-image': pinIconExpression(vo, deps.officeTypes, deps.spriteNames),
          'icon-size': pinIconSizeExpression(vo, T.pin),
          'icon-allow-overlap': true,
          'icon-ignore-placement': false,
          'icon-padding': D.collisionPadding,
        },
        paint: {
          'icon-color': pinIconColorExpression(vo, T),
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
    office('cr-bubbles-hit', 'circle', {
      maxzoom: below,
      filter: bubbleFilter(mode, null),
      paint: { 'circle-radius': size.pinHitRadius, 'circle-opacity': 0 },
    }),
    ...bubbles,
    office('cr-pins-hit', 'circle', {
      minzoom: below,
      filter: pinFilter(mode, null, selected),
      paint: { 'circle-radius': size.pinHitRadius, 'circle-opacity': 0 },
    }),
    ...pins,
  ];
}

/** MAP-selection and MAP-your-districts: the selected district's name and the You tag, from cr-overlay. */
function overlayLabelLayers(tokens: MapThemeTokens): MapLayerSpec[] {
  const T = tokens;
  const D = tokens.dims;
  // Ems that clear the largest selected pin, or the largest pin, with its ring.
  const ringClearance = D.ringGap + D.ringCasing / 2 + space.pip;
  const below = (D.selectedPinLarge / 2 + ringClearance) / D.labelSize;
  const above = (T.pin.large / 2 + ringClearance) / D.labelSize;
  const isBelow: StyleExpression = ['==', ['get', 'below'], true];
  return [
    layer('cr-sel-label', 'symbol', OVERLAY_SOURCE_ID, null, ANCHOR_TOP, {
      filter: ['==', ['get', 'kind'], 'label'],
      layout: {
        'text-field': ['get', 'label'],
        'text-font': [MAP_FONTS.bold],
        'text-size': D.labelSize,
        'text-allow-overlap': true,
        'text-ignore-placement': false,
        'text-anchor': ['case', isBelow, 'top', 'center'],
        'text-offset': ['case', isBelow, ['literal', [0, below]], ['literal', [0, 0]]],
      },
      paint: {
        'text-color': T.label,
        'text-halo-color': T.labelHalo,
        'text-halo-width': D.labelHalo,
      },
    }),
    layer('cr-you-tag', 'symbol', OVERLAY_SOURCE_ID, null, ANCHOR_TOP, {
      filter: ['==', ['get', 'kind'], 'you'],
      layout: {
        'text-field': ['get', 'label'],
        'text-font': [MAP_FONTS.bold],
        'text-size': D.labelSize,
        'icon-image': 'map-box',
        'icon-text-fit': 'both',
        'icon-text-fit-padding': [
          D.youTagPadding,
          D.youTagPadding,
          D.youTagPadding,
          D.youTagPadding,
        ],
        'text-anchor': 'bottom',
        'text-offset': [0, -above],
        'text-allow-overlap': true,
        'icon-allow-overlap': true,
        'text-ignore-placement': false,
      },
      paint: { 'icon-color': T.youTagBg, 'text-color': T.youTagText },
    }),
  ];
}

/** Every data layer of the Explore map, bottom to top: by anchor, then by source in SOURCE_ORDER. */
export function buildLayers(state: MapLayerState, deps: MapLayerDeps): MapLayerSpec[] {
  return [
    ...MAP_LEVELS.flatMap((level) => fillLayers(state, deps, level)),
    ...MAP_LEVELS.flatMap((level) => lineLayers(state, deps, level)),
    ...overlayOutlineLayers(deps.tokens),
    ...buildMaskLayers(deps.tokens),
    ...officeLayers(state, deps),
    ...overlayLabelLayers(deps.tokens),
  ];
}
