import { describe, expect, it } from 'vitest';
import { ISSUE_IDS, color, mapRamp, mapStyle, opacity, size } from '../design/index.ts';
import type { ThemeName } from '../design/index.ts';
import {
  BASE_LAYER_IDS,
  BASE_SOURCE_ID,
  MAP_ANCHORS,
  MAP_FONTS,
  MAP_PORTABILITY_RULES,
  MAP_SOURCE_IDS,
  MAP_STYLE_PLACEHOLDERS,
  OVERLAY_SOURCE_ID,
  buildBaseStyle,
  mapThemeTokens,
  portabilityProblems,
} from './base-style.ts';
import type { BaseStyleLayer, MapPortabilityRule, MapThemeTokens } from './base-style.ts';

const THEMES: readonly ThemeName[] = ['light', 'dark'];

const EXPECTED_IDS = [
  'base-land',
  'base-park',
  'anchor-fill',
  'anchor-mask',
  'base-water',
  'base-waterway',
  'base-road-minor',
  'base-road-highway',
  'base-boundary-county',
  'base-boundary-state',
  'anchor-line',
  'base-label-water',
  'base-label-state',
  'base-label-village',
  'base-label-town',
  'base-label-city',
  'base-label-city-major',
  'anchor-top',
];

/** The keys of the plain numbers: a size of two sides is no layer's dimension. */
type MapStyleKey = {
  [K in keyof typeof mapStyle]: (typeof mapStyle)[K] extends number ? K : never;
}[keyof typeof mapStyle];

/**
 * Tokens whose every color is its own key name and whose every dimension is a distinct number, so
 * the output names the token behind each value even where two tokens share a color.
 */
function probeTokens(): { tokens: MapThemeTokens; dim: (key: MapStyleKey) => number } {
  const base = mapThemeTokens('light');
  const colors: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (typeof value === 'string' && key !== 'theme') colors[key] = `T.${key}`;
  }
  const dims: Record<string, number> = {};
  Object.keys(mapStyle).forEach((key, index) => {
    dims[key] = 1000 + index;
  });
  const tokens = {
    ...base,
    ...colors,
    dims: dims as unknown as typeof mapStyle, // a stand-in with distinct numbers in place of the literal types
  };
  return { tokens, dim: (key) => dims[key] ?? Number.NaN };
}

const LABEL_FIELD = ['coalesce', ['get', 'name_en'], ['get', 'name']];
const NOT_TUNNEL = ['!=', ['get', 'brunnel'], 'tunnel'];
const ROUND = { 'line-cap': 'round', 'line-join': 'round' };

/** The 18 rows of MAP-style, written out: `c(key)` is the token of that key, `d(key)` the dimension. */
function expectedLayers(
  c: (key: string) => string,
  d: (key: MapStyleKey) => number,
): BaseStyleLayer[] {
  const label = (font: string, textColor: string): Pick<BaseStyleLayer, 'layout' | 'paint'> => ({
    layout: {
      'text-field': LABEL_FIELD,
      'text-font': [font],
      'text-size': d('labelSize'),
      'text-max-width': d('labelMaxWidthEms'),
    },
    paint: {
      'text-color': c(textColor),
      'text-halo-color': c('labelHalo'),
      'text-halo-width': d('labelHalo'),
    },
  });
  const src = (layer: string): Pick<BaseStyleLayer, 'source' | 'source-layer'> => ({
    source: 'openmaptiles',
    'source-layer': layer,
  });
  return [
    { id: 'base-land', type: 'background', layout: {}, paint: { 'background-color': c('land') } },
    {
      id: 'base-park',
      type: 'fill',
      ...src('park'),
      minzoom: d('parkFromZoom'),
      layout: {},
      paint: { 'fill-color': c('park') },
    },
    {
      id: 'anchor-fill',
      type: 'background',
      layout: { visibility: 'none' },
      paint: { 'background-color': c('land') },
    },
    {
      id: 'anchor-mask',
      type: 'background',
      layout: { visibility: 'none' },
      paint: { 'background-color': c('land') },
    },
    {
      id: 'base-water',
      type: 'fill',
      ...src('water'),
      filter: NOT_TUNNEL,
      layout: {},
      paint: { 'fill-color': c('water') },
    },
    {
      id: 'base-waterway',
      type: 'line',
      ...src('waterway'),
      minzoom: 8,
      filter: ['all', ['match', ['get', 'class'], ['river', 'canal'], true, false], NOT_TUNNEL],
      layout: ROUND,
      paint: {
        'line-color': c('water'),
        'line-width': [
          'interpolate',
          ['linear'],
          ['zoom'],
          8,
          d('waterwayAtZoom8'),
          14,
          d('waterwayAtZoom14'),
        ],
      },
    },
    {
      id: 'base-road-minor',
      type: 'line',
      ...src('transportation'),
      minzoom: d('roadMinorFromZoom'),
      filter: [
        'all',
        ['match', ['get', 'class'], ['primary', 'secondary', 'tertiary', 'minor'], true, false],
        NOT_TUNNEL,
      ],
      layout: ROUND,
      paint: { 'line-color': c('road'), 'line-width': d('roadMinor') },
    },
    {
      id: 'base-road-highway',
      type: 'line',
      ...src('transportation'),
      minzoom: d('roadHighwayFromZoom'),
      filter: ['all', ['match', ['get', 'class'], ['motorway', 'trunk'], true, false], NOT_TUNNEL],
      layout: ROUND,
      paint: { 'line-color': c('road'), 'line-width': d('roadHighway') },
    },
    {
      id: 'base-boundary-county',
      type: 'line',
      ...src('boundary'),
      minzoom: 8,
      filter: ['all', ['==', ['get', 'admin_level'], 6], ['!=', ['get', 'maritime'], 1]],
      layout: ROUND,
      paint: { 'line-color': c('faintLine'), 'line-width': d('faintLine') },
    },
    {
      id: 'base-boundary-state',
      type: 'line',
      ...src('boundary'),
      minzoom: 3,
      filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
      layout: ROUND,
      paint: { 'line-color': c('levelLine'), 'line-width': d('levelLine') },
    },
    {
      id: 'anchor-line',
      type: 'background',
      layout: { visibility: 'none' },
      paint: { 'background-color': c('land') },
    },
    {
      id: 'base-label-water',
      type: 'symbol',
      ...src('water_name'),
      minzoom: 8,
      filter: ['all', ['==', ['get', 'class'], 'lake'], ['==', ['geometry-type'], 'Point']],
      ...label('Noto Sans Italic', 'labelSecondary'),
    },
    {
      id: 'base-label-state',
      type: 'symbol',
      ...src('place'),
      minzoom: 3,
      maxzoom: 7,
      filter: ['==', ['get', 'class'], 'state'],
      ...label('Noto Sans Italic', 'labelSecondary'),
    },
    {
      id: 'base-label-village',
      type: 'symbol',
      ...src('place'),
      minzoom: 11,
      filter: ['==', ['get', 'class'], 'village'],
      ...label('Noto Sans Regular', 'label'),
    },
    {
      id: 'base-label-town',
      type: 'symbol',
      ...src('place'),
      minzoom: 9,
      filter: ['==', ['get', 'class'], 'town'],
      ...label('Noto Sans Regular', 'label'),
    },
    {
      id: 'base-label-city',
      type: 'symbol',
      ...src('place'),
      minzoom: 8,
      filter: ['==', ['get', 'class'], 'city'],
      ...label('Noto Sans Regular', 'label'),
    },
    {
      id: 'base-label-city-major',
      type: 'symbol',
      ...src('place'),
      minzoom: 4,
      maxzoom: 8,
      filter: ['all', ['==', ['get', 'class'], 'city'], ['<=', ['get', 'rank'], 6]],
      ...label('Noto Sans Regular', 'label'),
    },
    {
      id: 'anchor-top',
      type: 'background',
      layout: { visibility: 'none' },
      paint: { 'background-color': c('land') },
    },
  ];
}

/** Every string anywhere in a JSON value, with the key it sits under. */
function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value as unknown[]) strings(item, out);
  else if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) strings(child, out);
  }
  return out;
}

function tokenColors(theme: ThemeName): Set<string> {
  const values = new Set<string>(Object.values(color[theme]));
  for (const pair of Object.values(mapRamp)) for (const value of pair[theme]) values.add(value);
  return values;
}

const COLOR_STRING = /^#[0-9A-Fa-f]{6}$|^rgba?\(|^hsl\(/;

describe('base-style', () => {
  it('constants are those of MAP-style', () => {
    expect(BASE_SOURCE_ID).toBe('openmaptiles');
    expect(MAP_SOURCE_IDS).toEqual([
      'cr-offices',
      'cr-districts-federal',
      'cr-districts-state',
      'cr-districts-county',
      'cr-districts-local',
      'cr-mask',
      'cr-districts-special',
      'cr-precincts',
      'cr-labels',
    ]);
    expect(OVERLAY_SOURCE_ID).toBe('cr-overlay');
    expect(MAP_ANCHORS).toEqual(['anchor-fill', 'anchor-mask', 'anchor-line', 'anchor-top']);
    expect(MAP_FONTS).toEqual({
      regular: 'Noto Sans Regular',
      bold: 'Noto Sans Bold',
      italic: 'Noto Sans Italic',
    });
    expect(MAP_STYLE_PLACEHOLDERS).toEqual({
      tilesUrl: '{{MAP_TILES_URL}}',
      glyphsUrl: '{{MAP_GLYPHS_URL}}',
      spriteUrl: '{{SPRITE_URL}}',
    });
  });

  it('writes the root keys with the three placeholders and no tile source', () => {
    for (const theme of THEMES) {
      const style = buildBaseStyle(mapThemeTokens(theme));
      expect(Object.keys(style).sort()).toEqual(
        ['glyphs', 'layers', 'metadata', 'name', 'sources', 'sprite', 'version'].sort(),
      );
      expect(style.version).toBe(8);
      expect(style.name).toBe(`base-${theme}`);
      expect(style.metadata).toEqual({ 'generated-by': 'pnpm gen:map' });
      expect(style.glyphs).toBe('{{MAP_GLYPHS_URL}}');
      expect(style.sprite).toBe('{{SPRITE_URL}}');
      expect(Object.keys(style.sources)).toEqual(['openmaptiles']);
      expect(style.sources.openmaptiles).toEqual({ type: 'vector', url: '{{MAP_TILES_URL}}' });
      const json = JSON.stringify(style);
      expect(json.split('{{').length - 1).toBe(3);
      expect(json).not.toContain('cr-');
    }
  });

  it('orders the layers bottom to top as MAP-style lists them', () => {
    expect(BASE_LAYER_IDS).toEqual(EXPECTED_IDS);
    for (const theme of THEMES) {
      expect(buildBaseStyle(mapThemeTokens(theme)).layers.map((layer) => layer.id)).toEqual(
        EXPECTED_IDS,
      );
    }
  });

  it('writes each row with its type, source layer, zooms, filter and token keys', () => {
    const { tokens, dim } = probeTokens();
    expect(buildBaseStyle(tokens).layers).toEqual(expectedLayers((key) => `T.${key}`, dim));
    const light = mapThemeTokens('light');
    const lightColor = (key: string): string => {
      const value: unknown = (light as unknown as Record<string, unknown>)[key]; // indexed by the row's key name
      return typeof value === 'string' ? value : 'missing';
    };
    expect(buildBaseStyle(light).layers).toEqual(
      expectedLayers(lightColor, (key) => mapStyle[key]),
    );
  });

  it('keeps the anchors as invisible background layers', () => {
    for (const theme of THEMES) {
      const layers = buildBaseStyle(mapThemeTokens(theme)).layers;
      for (const anchor of MAP_ANCHORS) {
        const layer = layers.find((candidate) => candidate.id === anchor);
        expect(layer?.type).toBe('background');
        expect(layer?.layout).toEqual({ visibility: 'none' });
        expect(layer?.source).toBeUndefined();
      }
    }
  });

  it('draws round lines and gives every label its font, size and halo', () => {
    const fonts: readonly string[] = Object.values(MAP_FONTS);
    for (const theme of THEMES) {
      const tokens = mapThemeTokens(theme);
      for (const layer of buildBaseStyle(tokens).layers) {
        if (layer.type === 'line') {
          expect(layer.layout['line-cap']).toBe('round');
          expect(layer.layout['line-join']).toBe('round');
        }
        if (layer.type === 'symbol') {
          expect(layer.layout['text-field']).toEqual(LABEL_FIELD);
          const font = layer.layout['text-font'];
          expect(Array.isArray(font) && font.length === 1).toBe(true);
          expect(fonts).toContain((font as readonly string[])[0]); // checked as a one-element array above
          expect(layer.layout['text-size']).toBe(12);
          expect(layer.layout['text-max-width']).toBe(8);
          expect(layer.paint['text-halo-color']).toBe(tokens.labelHalo);
          expect(layer.paint['text-halo-width']).toBe(2);
        }
      }
    }
  });

  it('hides every source layer, road class, boundary and place kind the base map leaves out', () => {
    const layers = buildBaseStyle(mapThemeTokens('light')).layers;
    const hidden = [
      'aerodrome_label',
      'aeroway',
      'building',
      'housenumber',
      'landcover',
      'landuse',
      'mountain_peak',
      'poi',
      'transportation_name',
    ];
    for (const layer of layers) expect(hidden).not.toContain(layer['source-layer']);

    const of = (sourceLayer: string): BaseStyleLayer[] =>
      layers.filter((layer) => layer['source-layer'] === sourceLayer);
    const roadClasses = of('transportation').flatMap((layer) => {
      const match = (layer.filter as unknown[])[1] as unknown[]; // ['all', ['match', ..., classes, ...], ...]
      return match[2] as string[];
    });
    expect(roadClasses.sort()).toEqual(
      ['minor', 'motorway', 'primary', 'secondary', 'tertiary', 'trunk'].sort(),
    );

    const placeStrings = of('place').flatMap((layer) => strings(layer.filter));
    const placeClasses = new Set(
      placeStrings.filter((s) => !['==', '<=', 'all', 'get', 'class', 'rank'].includes(s)),
    );
    expect([...placeClasses].sort()).toEqual(['city', 'state', 'town', 'village']);

    const boundary = of('boundary');
    expect(boundary.map((layer) => JSON.stringify(layer.filter)).sort()).toEqual(
      [
        JSON.stringify(['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]]),
        JSON.stringify(['all', ['==', ['get', 'admin_level'], 6], ['!=', ['get', 'maritime'], 1]]),
      ].sort(),
    );
  });

  it('light and dark differ only in paint colors', () => {
    const light = buildBaseStyle(mapThemeTokens('light'));
    const dark = buildBaseStyle(mapThemeTokens('dark'));
    const lightColors = tokenColors('light');
    const darkColors = tokenColors('dark');
    const differences: string[] = [];

    const walk = (a: unknown, b: unknown, path: readonly string[]): void => {
      if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
        expect(Array.isArray(a)).toBe(Array.isArray(b));
        expect(Object.keys(a)).toEqual(Object.keys(b));
        for (const key of Object.keys(a)) {
          walk(
            (a as Record<string, unknown>)[key], // both sides are plain JSON objects or arrays
            (b as Record<string, unknown>)[key],
            [...path, key],
          );
        }
        return;
      }
      if (a === b) return;
      const key = path.at(-1) ?? '';
      differences.push(path.join('.'));
      expect(path.at(-2)).toBe('paint');
      expect(key.endsWith('-color')).toBe(true);
      expect(lightColors.has(String(a))).toBe(true);
      expect(darkColors.has(String(b))).toBe(true);
    };

    walk({ ...light, name: 'base' }, { ...dark, name: 'base' }, []);
    expect(differences.length).toBeGreaterThan(0);
  });

  it('uses only token colors', () => {
    for (const theme of THEMES) {
      const allowed = tokenColors(theme);
      const found = strings(buildBaseStyle(mapThemeTokens(theme))).filter((s) =>
        COLOR_STRING.test(s),
      );
      expect(found.length).toBeGreaterThan(0);
      for (const value of found) expect(allowed.has(value)).toBe(true);
    }
  });

  it('the base style is portable', () => {
    for (const theme of THEMES) {
      expect(portabilityProblems(buildBaseStyle(mapThemeTokens(theme)))).toEqual([]);
    }
  });

  describe('portabilityProblems', () => {
    const style = (extra: Record<string, unknown>): Record<string, unknown> => ({
      version: 8,
      glyphs: 'https://glyphs.example/{fontstack}/{range}.pbf',
      sources: {},
      layers: [],
      ...extra,
    });

    const cases: Readonly<Record<MapPortabilityRule, readonly [unknown, string]>> = {
      'global-state': [
        [{ paint: { 'fill-color': ['global-state', 'theme'] } }],
        'global-state at [0].paint.fill-color',
      ],
      'interpolate-hcl': [
        [{ paint: { 'fill-color': ['interpolate-hcl', ['linear'], ['zoom'], 0, 'a', 1, 'b'] } }],
        'interpolate-hcl at [0].paint.fill-color',
      ],
      'interpolate-lab': [
        [{ paint: { 'line-color': ['interpolate-lab', ['linear'], ['zoom'], 0, 'a', 1, 'b'] } }],
        'interpolate-lab at [0].paint.line-color',
      ],
      'fill-layer-opacity': [
        [{ paint: { 'fill-layer-opacity': 0.5 } }],
        'fill-layer-opacity at [0].paint.fill-layer-opacity',
      ],
      'line-layer-opacity': [
        [{ paint: { 'line-layer-opacity': 0.5 } }],
        'line-layer-opacity at [0].paint.line-layer-opacity',
      ],
      '*-layer-blend': [
        [{ paint: { 'fill-layer-blend': 'multiply' } }],
        '*-layer-blend at [0].paint.fill-layer-blend',
      ],
      'icon-overlap': [
        [{ layout: { 'icon-overlap': 'always' } }],
        'icon-overlap at [0].layout.icon-overlap',
      ],
      'text-overlap': [
        [{ layout: { 'text-overlap': 'always' } }],
        'text-overlap at [0].layout.text-overlap',
      ],
      promoteId: [
        style({
          sources: { a: { type: 'vector', url: 'https://tiles.example/a.json', promoteId: 'id' } },
        }),
        'promoteId at sources.a.promoteId',
      ],
      projection: [style({ projection: { type: 'globe' } }), 'projection at projection'],
      'text-font:stack': [
        [{ layout: { 'text-font': ['Noto Sans Regular', 'Noto Sans Bold'] } }],
        'text-font:stack at [0].layout.text-font',
      ],
      '{bbox}': [
        style({ sources: { a: { type: 'raster', tiles: ['https://tiles.example/{bbox}.png'] } } }),
        '{bbox} at sources.a.tiles[0]',
      ],
      'line-dasharray:expression': [
        [{ paint: { 'line-dasharray': ['literal', [2, 1]] } }],
        'line-dasharray:expression at [0].paint.line-dasharray',
      ],
      'line-cap:expression': [
        [{ layout: { 'line-cap': ['get', 'cap'] } }],
        'line-cap:expression at [0].layout.line-cap',
      ],
    };

    it('lists the fourteen rules in order', () => {
      expect(MAP_PORTABILITY_RULES).toEqual([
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
      ]);
    });

    it.each(MAP_PORTABILITY_RULES.map((rule) => [rule]))('finds %s and names its path', (rule) => {
      const [input, expected] = cases[rule];
      const problems = portabilityProblems(input);
      expect(problems).toEqual([expected]);
      expect(problems[0]?.startsWith(`${rule} at `)).toBe(true);
    });

    it('flags a font outside MAP_FONTS and a text-font that is not an array', () => {
      expect(portabilityProblems([{ layout: { 'text-font': ['Arial Regular'] } }])).toEqual([
        'text-font:stack at [0].layout.text-font',
      ]);
      expect(portabilityProblems([{ layout: { 'text-font': 'Noto Sans Regular' } }])).toEqual([
        'text-font:stack at [0].layout.text-font',
      ]);
      expect(portabilityProblems([{ layout: { 'text-font': ['Noto Sans Bold'] } }])).toEqual([]);
    });

    it('passes a constant dash array and a constant line cap', () => {
      expect(
        portabilityProblems([
          { layout: { 'line-cap': 'round' }, paint: { 'line-dasharray': [2.5, 1.5] } },
        ]),
      ).toEqual([]);
    });

    it('reports a projection only on a style root', () => {
      expect(portabilityProblems([{ projection: 'mercator' }])).toEqual([]);
    });

    it('reports a style without glyphs', () => {
      expect(portabilityProblems({ version: 8, sources: {}, layers: [] })).toEqual([
        'glyphs:missing at glyphs',
      ]);
      expect(portabilityProblems({ version: 8, glyphs: 3, sources: {}, layers: [] })).toEqual([
        'glyphs:missing at glyphs',
      ]);
    });

    it('reports a transition that is not a duration and a delay', () => {
      const problems = portabilityProblems({ 'fill-opacity-transition': { duration: 300 } });
      expect(problems).toEqual(['transition:shape at fill-opacity-transition']);
      expect(
        portabilityProblems([
          { paint: { 'fill-opacity-transition': { duration: 300, delay: 0 } } },
        ]),
      ).toEqual([]);
      expect(
        portabilityProblems([
          { paint: { 'fill-opacity-transition': { duration: 300, delay: 0, extra: 1 } } },
        ]),
      ).toEqual(['transition:shape at [0].paint.fill-opacity-transition']);
    });

    it('reports problems in walk order', () => {
      expect(
        portabilityProblems(
          style({
            layers: [
              { paint: { 'line-layer-opacity': 1 } },
              { layout: { 'text-overlap': 'always', 'line-cap': ['get', 'c'] } },
            ],
          }),
        ),
      ).toEqual([
        'line-layer-opacity at layers[0].paint.line-layer-opacity',
        'text-overlap at layers[1].layout.text-overlap',
        'line-cap:expression at layers[1].layout.line-cap',
      ]);
    });

    it('gives nothing for null, a number or a plain string, and never throws', () => {
      expect(portabilityProblems(null)).toEqual([]);
      expect(portabilityProblems(3)).toEqual([]);
      expect(portabilityProblems('x')).toEqual([]);
      expect(portabilityProblems(undefined)).toEqual([]);
      expect(portabilityProblems('https://tiles.example/{bbox}')).toEqual(['{bbox} at $']);
    });
  });

  it('mapThemeTokens maps every key to its token', () => {
    const table: readonly (readonly [keyof MapThemeTokens, string])[] = [
      ['land', 'mapLand'],
      ['mask', 'mapMask'],
      ['water', 'mapWater'],
      ['park', 'mapPark'],
      ['road', 'mapRoad'],
      ['faintLine', 'ruleSoft'],
      ['noData', 'mapNoData'],
      ['noDataLine', 'mapNoDataLine'],
      ['label', 'mapLabel'],
      ['labelSecondary', 'mapLabelSecondary'],
      ['labelHalo', 'mapLabelHalo'],
      ['districtLine', 'mapDistrictLine'],
      ['levelLine', 'mapLevelLine'],
      ['selection', 'mapSelection'],
      ['chosen', 'mapChosen'],
      ['chosenLine', 'mapChosenLine'],
      ['placeLine', 'mapPlaceLine'],
      ['placeLineQuiet', 'mapPlaceLineQuiet'],
      ['lineCasing', 'mapLineCasing'],
      ['place', 'brand'],
      ['you', 'mapYou'],
      ['pinBg', 'pinBg'],
      ['pinGlyph', 'pinGlyph'],
      ['pinKeyline', 'pinKeyline'],
      ['bubbleBg', 'bubbleBg'],
      ['bubbleText', 'bubbleText'],
      ['bubbleTextQuiet', 'bubbleTextQuiet'],
      ['bubbleKeyline', 'bubbleKeyline'],
      ['bubbleKeylineQuiet', 'bubbleKeylineQuiet'],
      ['bubbleOpenBg', 'bubbleOpenBg'],
      ['bubbleOpenText', 'bubbleOpenText'],
      ['pulse', 'mapPulse'],
      ['youTagBg', 'inverseBg'],
      ['youTagText', 'inverseText'],
    ];
    for (const theme of THEMES) {
      const tokens = mapThemeTokens(theme);
      const themeColors = color[theme] as Readonly<Record<string, string>>; // read by the token names of the table
      expect(tokens.theme).toBe(theme);
      for (const [key, token] of table) expect(tokens[key]).toBe(themeColors[token]);
      for (const id of ISSUE_IDS) expect(tokens.ramp[id]).toEqual(mapRamp[id][theme]);
      expect(Object.keys(tokens.ramp)).toHaveLength(ISSUE_IDS.length);
      expect(tokens.neutralRamp).toEqual(mapRamp.neutral[theme]);
      expect(tokens.dims).toBe(mapStyle);
      expect(tokens.pin).toEqual({
        large: size.pin.large,
        medium: size.pin.medium,
        small: size.pin.small,
        glyphShare: size.pinGlyphShare,
      });
      expect(tokens.pin.large).toBe(36);
      expect(tokens.tint).toBe(opacity.mapTint);
      expect(tokens.dim).toBe(opacity.mapDim);
      expect(tokens.pulseLow).toBe(opacity.pulseLow);
      expect(Object.isFrozen(tokens)).toBe(true);
      expect(Object.isFrozen(tokens.ramp)).toBe(true);

      const allowed = tokenColors(theme);
      for (const value of strings({ ...tokens, theme: null }))
        expect(allowed.has(value)).toBe(true);
      expect(Object.keys(tokens).sort()).toEqual(
        [
          ...table.map(([key]) => key),
          'theme',
          'ramp',
          'neutralRamp',
          'dims',
          'pin',
          'tint',
          'dim',
          'pulseLow',
        ].sort(),
      );
    }
  });
});
