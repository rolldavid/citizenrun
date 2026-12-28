// MAP-style, MAP-labels: the base map of each theme as plain JSON, built from the tokens, and the list of
// style features the two map libraries do not share (D-201, D-549). Pure: no map library, no clock.
import { ISSUE_IDS, mapRamp } from '../design/issues.ts';
import type { IssueId } from '../design/issues.ts';
import { color, mapStyle, opacity, size } from '../design/tokens.ts';
import type { ThemeName } from '../design/tokens.ts';

export type Ramp = readonly [string, string, string, string, string];

export type MapThemeTokens = {
  theme: ThemeName;
  land: string;
  mask: string;
  place: string;
  tint: number;
  water: string;
  park: string;
  road: string;
  faintLine: string;
  noData: string;
  noDataLine: string;
  label: string;
  labelSecondary: string;
  labelHalo: string;
  districtLine: string;
  levelLine: string;
  selection: string;
  chosen: string;
  chosenLine: string;
  placeLine: string;
  placeLineQuiet: string;
  lineCasing: string;
  you: string;
  pinBg: string;
  pinGlyph: string;
  pinKeyline: string;
  bubbleBg: string;
  bubbleText: string;
  bubbleTextQuiet: string;
  bubbleKeyline: string;
  bubbleKeylineQuiet: string;
  bubbleOpenBg: string;
  bubbleOpenText: string;
  pulse: string;
  youTagBg: string;
  youTagText: string;
  ramp: Readonly<Record<IssueId, Ramp>>;
  neutralRamp: Ramp;
  dims: typeof mapStyle;
  pin: { large: number; medium: number; small: number; glyphShare: number };
  dim: number;
  pulseLow: number;
};

/** Reads every map value of one theme from the token module. The only place map code touches token names. */
export function mapThemeTokens(theme: ThemeName): MapThemeTokens {
  const c = color[theme];
  const ramp: Partial<Record<IssueId, Ramp>> = {};
  for (const id of ISSUE_IDS) ramp[id] = mapRamp[id][theme];
  return Object.freeze({
    theme,
    land: c.mapLand,
    mask: c.mapMask,
    place: c.brand,
    tint: opacity.mapTint,
    water: c.mapWater,
    park: c.mapPark,
    road: c.mapRoad,
    faintLine: c.ruleSoft,
    noData: c.mapNoData,
    noDataLine: c.mapNoDataLine,
    label: c.mapLabel,
    labelSecondary: c.mapLabelSecondary,
    labelHalo: c.mapLabelHalo,
    districtLine: c.mapDistrictLine,
    levelLine: c.mapLevelLine,
    selection: c.mapSelection,
    chosen: c.mapChosen,
    chosenLine: c.mapChosenLine,
    placeLine: c.mapPlaceLine,
    placeLineQuiet: c.mapPlaceLineQuiet,
    lineCasing: c.mapLineCasing,
    you: c.mapYou,
    pinBg: c.pinBg,
    pinGlyph: c.pinGlyph,
    pinKeyline: c.pinKeyline,
    bubbleBg: c.bubbleBg,
    bubbleText: c.bubbleText,
    bubbleTextQuiet: c.bubbleTextQuiet,
    bubbleKeyline: c.bubbleKeyline,
    bubbleKeylineQuiet: c.bubbleKeylineQuiet,
    bubbleOpenBg: c.bubbleOpenBg,
    bubbleOpenText: c.bubbleOpenText,
    pulse: c.mapPulse,
    youTagBg: c.inverseBg,
    youTagText: c.inverseText,
    ramp: Object.freeze(ramp as Record<IssueId, Ramp>), // the loop above wrote every id of ISSUE_IDS
    neutralRamp: mapRamp.neutral[theme],
    dims: mapStyle,
    pin: {
      large: size.pin.large,
      medium: size.pin.medium,
      small: size.pin.small,
      glyphShare: size.pinGlyphShare,
    },
    dim: opacity.mapDim,
    pulseLow: opacity.pulseLow,
  });
}

export const BASE_SOURCE_ID = 'openmaptiles';
export const MAP_SOURCE_IDS = [
  'cr-offices',
  'cr-districts-federal',
  'cr-districts-state',
  'cr-districts-county',
  'cr-districts-local',
  'cr-mask',
  'cr-districts-special',
  'cr-precincts',
  'cr-labels',
] as const;
export const OVERLAY_SOURCE_ID = 'cr-overlay';
/** `anchor-mask` stands under the water: what covers the land outside the map leaves the sea to be seen. */
export const MAP_ANCHORS = ['anchor-fill', 'anchor-mask', 'anchor-line', 'anchor-top'] as const;
export type MapAnchorId = (typeof MAP_ANCHORS)[number];
/** The only text-font stacks; also the stacks whose glyph ranges CI builds and requests (D-549). */
export const MAP_FONTS = {
  regular: 'Noto Sans Regular',
  bold: 'Noto Sans Bold',
  italic: 'Noto Sans Italic',
} as const;

/** The three placeholders of D-445; L-map-style fills them when E-TILE-03 serves a file. */
export const MAP_STYLE_PLACEHOLDERS = {
  tilesUrl: '{{MAP_TILES_URL}}',
  glyphsUrl: '{{MAP_GLYPHS_URL}}',
  spriteUrl: '{{SPRITE_URL}}',
} as const;

export type StyleJson =
  string | number | boolean | null | readonly StyleJson[] | { readonly [key: string]: StyleJson };

export type BaseStyleLayer = {
  id: string;
  type: 'background' | 'fill' | 'line' | 'symbol';
  source?: string;
  'source-layer'?: string;
  minzoom?: number;
  maxzoom?: number;
  filter?: StyleJson;
  layout: { readonly [key: string]: StyleJson };
  paint: { readonly [key: string]: StyleJson };
};

export type BaseStyle = {
  version: 8;
  name: 'base-light' | 'base-dark';
  metadata: { 'generated-by': 'pnpm gen:map' };
  glyphs: string;
  sprite: string;
  sources: { openmaptiles: { type: 'vector'; url: string } };
  layers: readonly BaseStyleLayer[];
};

const LINE_LAYOUT = { 'line-cap': 'round', 'line-join': 'round' } as const;
const LABEL_TEXT = ['coalesce', ['get', 'name_en'], ['get', 'name']] as const;
const NOT_TUNNEL = ['!=', ['get', 'brunnel'], 'tunnel'] as const;

/** The base style of one theme as plain JSON, with the three placeholders of D-445 left in. */
export function buildBaseStyle(tokens: MapThemeTokens): BaseStyle {
  const T = tokens;
  const D = tokens.dims;
  const layers: BaseStyleLayer[] = [
    {
      id: 'base-land',
      type: 'background',
      layout: {},
      paint: { 'background-color': T.land },
    },
    {
      id: 'base-park',
      type: 'fill',
      source: BASE_SOURCE_ID,
      'source-layer': 'park',
      minzoom: D.parkFromZoom,
      layout: {},
      paint: { 'fill-color': T.park },
    },
    {
      id: 'anchor-fill',
      type: 'background',
      layout: { visibility: 'none' },
      paint: { 'background-color': T.land },
    },
    {
      id: 'anchor-mask',
      type: 'background',
      layout: { visibility: 'none' },
      paint: { 'background-color': T.land },
    },
    {
      id: 'base-water',
      type: 'fill',
      source: BASE_SOURCE_ID,
      'source-layer': 'water',
      filter: NOT_TUNNEL,
      layout: {},
      paint: { 'fill-color': T.water },
    },
    {
      id: 'base-waterway',
      type: 'line',
      source: BASE_SOURCE_ID,
      'source-layer': 'waterway',
      minzoom: 8,
      filter: ['all', ['match', ['get', 'class'], ['river', 'canal'], true, false], NOT_TUNNEL],
      layout: LINE_LAYOUT,
      paint: {
        'line-color': T.water,
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          8,
          D.waterwayAtZoom8,
          14,
          D.waterwayAtZoom14,
        ],
      },
    },
    {
      id: 'base-road-minor',
      type: 'line',
      source: BASE_SOURCE_ID,
      'source-layer': 'transportation',
      minzoom: D.roadMinorFromZoom,
      filter: [
        'all',
        ['match', ['get', 'class'], ['primary', 'secondary', 'tertiary', 'minor'], true, false],
        NOT_TUNNEL,
      ],
      layout: LINE_LAYOUT,
      paint: { 'line-color': T.road, 'line-width': D.roadMinor },
    },
    {
      id: 'base-road-highway',
      type: 'line',
      source: BASE_SOURCE_ID,
      'source-layer': 'transportation',
      minzoom: D.roadHighwayFromZoom,
      filter: ['all', ['match', ['get', 'class'], ['motorway', 'trunk'], true, false], NOT_TUNNEL],
      layout: LINE_LAYOUT,
      paint: { 'line-color': T.road, 'line-width': D.roadHighway },
    },
    {
      id: 'base-boundary-county',
      type: 'line',
      source: BASE_SOURCE_ID,
      'source-layer': 'boundary',
      minzoom: 8,
      filter: ['all', ['==', ['get', 'admin_level'], 6], ['!=', ['get', 'maritime'], 1]],
      layout: LINE_LAYOUT,
      paint: { 'line-color': T.faintLine, 'line-width': D.faintLine },
    },
    {
      id: 'base-boundary-state',
      type: 'line',
      source: BASE_SOURCE_ID,
      'source-layer': 'boundary',
      minzoom: 3,
      filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
      layout: LINE_LAYOUT,
      paint: { 'line-color': T.levelLine, 'line-width': D.levelLine },
    },
    {
      id: 'anchor-line',
      type: 'background',
      layout: { visibility: 'none' },
      paint: { 'background-color': T.land },
    },
    {
      id: 'base-label-water',
      type: 'symbol',
      source: BASE_SOURCE_ID,
      'source-layer': 'water_name',
      minzoom: 8,
      filter: ['all', ['==', ['get', 'class'], 'lake'], ['==', ['geometry-type'], 'Point']],
      layout: {
        'text-field': LABEL_TEXT,
        'text-font': [MAP_FONTS.italic],
        'text-size': D.labelSize,
        'text-max-width': D.labelMaxWidthEms,
      },
      paint: labelPaint(T, T.labelSecondary),
    },
    {
      id: 'base-label-state',
      type: 'symbol',
      source: BASE_SOURCE_ID,
      'source-layer': 'place',
      minzoom: 3,
      maxzoom: 7,
      filter: ['==', ['get', 'class'], 'state'],
      layout: {
        'text-field': LABEL_TEXT,
        'text-font': [MAP_FONTS.italic],
        'text-size': D.labelSize,
        'text-max-width': D.labelMaxWidthEms,
      },
      paint: labelPaint(T, T.labelSecondary),
    },
    {
      id: 'base-label-village',
      type: 'symbol',
      source: BASE_SOURCE_ID,
      'source-layer': 'place',
      minzoom: 11,
      filter: ['==', ['get', 'class'], 'village'],
      layout: {
        'text-field': LABEL_TEXT,
        'text-font': [MAP_FONTS.regular],
        'text-size': D.labelSize,
        'text-max-width': D.labelMaxWidthEms,
      },
      paint: labelPaint(T, T.label),
    },
    {
      id: 'base-label-town',
      type: 'symbol',
      source: BASE_SOURCE_ID,
      'source-layer': 'place',
      minzoom: 9,
      filter: ['==', ['get', 'class'], 'town'],
      layout: {
        'text-field': LABEL_TEXT,
        'text-font': [MAP_FONTS.regular],
        'text-size': D.labelSize,
        'text-max-width': D.labelMaxWidthEms,
      },
      paint: labelPaint(T, T.label),
    },
    {
      id: 'base-label-city',
      type: 'symbol',
      source: BASE_SOURCE_ID,
      'source-layer': 'place',
      minzoom: 8,
      filter: ['==', ['get', 'class'], 'city'],
      layout: {
        'text-field': LABEL_TEXT,
        'text-font': [MAP_FONTS.regular],
        'text-size': D.labelSize,
        'text-max-width': D.labelMaxWidthEms,
      },
      paint: labelPaint(T, T.label),
    },
    {
      id: 'base-label-city-major',
      type: 'symbol',
      source: BASE_SOURCE_ID,
      'source-layer': 'place',
      minzoom: 4,
      maxzoom: 8,
      filter: ['all', ['==', ['get', 'class'], 'city'], ['<=', ['get', 'rank'], 6]],
      layout: {
        'text-field': LABEL_TEXT,
        'text-font': [MAP_FONTS.regular],
        'text-size': D.labelSize,
        'text-max-width': D.labelMaxWidthEms,
      },
      paint: labelPaint(T, T.label),
    },
    {
      id: 'anchor-top',
      type: 'background',
      layout: { visibility: 'none' },
      paint: { 'background-color': T.land },
    },
  ];
  return {
    version: 8,
    name: `base-${T.theme}`,
    metadata: { 'generated-by': 'pnpm gen:map' },
    glyphs: MAP_STYLE_PLACEHOLDERS.glyphsUrl,
    sprite: MAP_STYLE_PLACEHOLDERS.spriteUrl,
    sources: { openmaptiles: { type: 'vector', url: MAP_STYLE_PLACEHOLDERS.tilesUrl } },
    layers,
  };
}

/** Every label is read against a halo of the ground color (MAP-labels). */
function labelPaint(T: MapThemeTokens, textColor: string): { readonly [key: string]: StyleJson } {
  return {
    'text-color': textColor,
    'text-halo-color': T.labelHalo,
    'text-halo-width': T.dims.labelHalo,
  };
}

/** Ids of the base style's layers, bottom to top (MAP-style). */
export const BASE_LAYER_IDS: readonly string[] = Object.freeze(
  buildBaseStyle(mapThemeTokens('light')).layers.map((layer) => layer.id),
);

/**
 * The base layers that say what the map's own tiles say: left out where those are drawn (D-1087). A
 * border drawn from two maps is a double line, because the two never run quite together.
 */
export const BASE_OWN_TILE_IDS: readonly string[] = [
  'base-boundary-county',
  'base-boundary-state',
  'base-label-state',
  'base-label-village',
  'base-label-town',
  'base-label-city',
  'base-label-city-major',
];

/** The names of everything D-201 rejects; read by the lint rule citizenrun/map-style-portable and by portabilityProblems (D-549). */
export const MAP_PORTABILITY_RULES = [
  'global-state',
  'interpolate-hcl',
  'interpolate-lab',
  'fill-layer-opacity',
  'line-layer-opacity',
  '*-layer-blend',
  'icon-overlap',
  'text-overlap',
  'promoteId',
  'projection',
  'text-font:stack',
  '{bbox}',
  'line-dasharray:expression',
  'line-cap:expression',
] as const;
export type MapPortabilityRule = (typeof MAP_PORTABILITY_RULES)[number];

/**
 * Problems that make a style or a list of layers unusable on one of the two libraries (D-201), as
 * `'<rule> at <path>'` in depth-first order. Empty when clean; never throws, and null gives [].
 */
export function portabilityProblems(styleOrLayers: unknown): string[] {
  const problems: string[] = [];
  const operators: readonly string[] = ['global-state', 'interpolate-hcl', 'interpolate-lab'];
  const bannedKeys: readonly string[] = [
    'fill-layer-opacity',
    'line-layer-opacity',
    'icon-overlap',
    'text-overlap',
    'promoteId',
  ];
  const fonts: readonly string[] = Object.values(MAP_FONTS);

  const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);
  const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
    typeof value === 'object' && value !== null && !isList(value);
  const hasLayers = (value: unknown): boolean => isRecord(value) && isList(value.layers);
  const keyPath = (path: string, key: string): string => (path === '$' ? key : `${path}.${key}`);
  const isOneFont = (value: unknown): boolean =>
    isList(value) && value.length === 1 && typeof value[0] === 'string' && fonts.includes(value[0]);
  const isTransition = (value: unknown): boolean =>
    isRecord(value) &&
    Object.keys(value).length === 2 &&
    typeof value.duration === 'number' &&
    typeof value.delay === 'number';

  const checkKey = (key: string, value: unknown, path: string, isRoot: boolean): void => {
    if (bannedKeys.includes(key)) problems.push(`${key} at ${path}`);
    if (key.endsWith('-layer-blend')) problems.push(`*-layer-blend at ${path}`);
    if (key === 'projection' && isRoot) problems.push(`projection at ${path}`);
    if (key === 'text-font' && !isOneFont(value)) problems.push(`text-font:stack at ${path}`);
    if (key === 'line-dasharray' && isList(value) && typeof value[0] === 'string') {
      problems.push(`line-dasharray:expression at ${path}`);
    }
    if (key === 'line-cap' && typeof value !== 'string')
      problems.push(`line-cap:expression at ${path}`);
    if (key.endsWith('-transition') && !isTransition(value))
      problems.push(`transition:shape at ${path}`);
  };

  const walk = (value: unknown, path: string): void => {
    if (typeof value === 'string') {
      if (value.includes('{bbox}')) problems.push(`{bbox} at ${path}`);
      return;
    }
    if (isList(value)) {
      const head = value[0];
      if (typeof head === 'string' && operators.includes(head)) problems.push(`${head} at ${path}`);
      const prefix = path === '$' ? '' : path;
      value.forEach((item, index) => {
        walk(item, `${prefix}[${String(index)}]`);
      });
      return;
    }
    if (!isRecord(value)) return;
    const isRoot = path === '$' && hasLayers(value);
    if (isRoot && typeof value.glyphs !== 'string') problems.push('glyphs:missing at glyphs');
    for (const [key, child] of Object.entries(value)) {
      const childPath = keyPath(path, key);
      checkKey(key, child, childPath, isRoot);
      walk(child, childPath);
    }
  };

  walk(styleOrLayers, '$');
  return problems;
}
