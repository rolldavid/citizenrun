import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import type { StyleSpecification } from '@maplibre/maplibre-gl-style-spec';
import {
  BASE_LAYER_IDS,
  MAP_ANCHORS,
  MAP_SOURCE_IDS,
  OVERLAY_SOURCE_ID,
  TILE_KEYS_READ,
  buildBaseStyle,
  contrastRatio,
  mapThemeTokens,
  portabilityProblems,
  tileKeysReadFor,
} from '@citizenrun/shared';
import type { BaseStyle } from '@citizenrun/shared';
import { seededRandom } from '@citizenrun/shared/testing';
import { describe, expect, it, vi } from 'vitest';

import type { MapLayerSpec, StyleTransition } from '@/platform/map';
import { motion } from '@/ui/motion';
import { ISSUE_IDS, color, fixed, level as levelColor, levelLine, opacity } from '@/ui/tokens';
import type { ThemeName } from '@/ui/tokens';

import {
  LAYER_TEST_STATES,
  NO_FILTER,
  fixtureDeps,
  fixtureMatch,
} from './__fixtures__/layer-states.fixtures';
import { LETTERS_END, NUMBERS_START } from './country';
import {
  COVER_SOURCE,
  LABEL_LAYERS,
  LABEL_LAYER_IDS,
  NUMBER_LAYER,
  STATE_NAMES_SOURCE,
  STATE_NAME_LAYERS,
} from './layer-ids';
import { COUNTRY_LAYER, COUNTRY_SOURCE, LETTERS_FROM, countryLettersLayerOf } from './layer-order';
import {
  COLUMN_ANCHORS,
  LABEL_ANCHORS,
  LABEL_STYLES,
  labelDrawn,
  LEVEL_ORDER,
  MAP_LEVELS,
  SOURCE_ORDER,
  buildLayers,
  buildMaskLayers,
  buildRevealLayers,
  contextLevels,
  dataLayerIds,
  interactiveLayerIds,
} from './layers';
import type { MapLayerState, MapLevel } from './layers';
import { mapLevelTokens } from './level-tokens';
import type { MapFilter } from './match-count';

// The motion entry loads Reanimated, which a test without a DOM cannot import. The layer module reads
// only its duration and distance tokens, so the entry is replaced by those tokens alone.
vi.mock('@/ui/motion', async () => {
  const { motion: tokens } = await import('@citizenrun/shared');
  return { motion: tokens };
});

const THEMES: readonly ThemeName[] = ['light', 'dark'];
/** The sources the app fills itself: no tile has their properties. */
const MADE_HERE: readonly string[] = [COUNTRY_SOURCE, OVERLAY_SOURCE_ID, COVER_SOURCE];

// MAP-parity: the golden files. This project carries no Node types, so the two Node modules the check
// needs are reached through the test runner and typed here.
type NodeProcess = { env: Readonly<Record<string, string | undefined>> };
type NodeFs = { writeFileSync: (file: URL, data: string) => void };

const GOLDEN_FILES = import.meta.glob('./__golden__/*.json', {
  query: '?raw',
  import: 'default',
  eager: true,
});

/**
 * Compares `actual` with the golden file `name`. The file is written only by a run with
 * UPDATE_GOLDEN=1, and the difference is read by hand before it is committed.
 */
async function expectGolden(name: string, actual: string): Promise<void> {
  const { env } = await vi.importActual<NodeProcess>('node:process');
  if (env.UPDATE_GOLDEN === '1') {
    const { writeFileSync } = await vi.importActual<NodeFs>('node:fs');
    writeFileSync(new URL(`./__golden__/${name}`, import.meta.url), actual);
    return;
  }
  const golden = GOLDEN_FILES[`./__golden__/${name}`];
  if (golden === undefined) {
    throw new Error(
      `Golden file ${name} is missing; run the test once with UPDATE_GOLDEN=1 and read the result before committing`,
    );
  }
  expect(actual, name).toBe(golden);
}
const COLOR_STRING = /^#[0-9A-Fa-f]{6}$|^rgba?\(|^hsl\(/;

function stateNamed(name: string): MapLayerState {
  const entry = LAYER_TEST_STATES.find((candidate) => candidate.name === name);
  if (!entry) throw new Error(`no layer test state ${name}`);
  return entry.state;
}

function byId(layers: readonly MapLayerSpec[], id: string): MapLayerSpec {
  const found = layers.find((spec) => spec.id === id);
  if (!found) throw new Error(`no layer ${id}`);
  return found;
}

/** Every string anywhere in a JSON value. */
function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value as unknown[]) strings(item, out);
  else if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) strings(child, out);
  }
  return out;
}

/** The property names a style value reads of a feature. */
function propertiesRead(value: unknown): string[] {
  if (Array.isArray(value)) {
    const [operator, name] = value as unknown[];
    return (operator === 'get' || operator === 'has') && typeof name === 'string'
      ? [name]
      : (value as unknown[]).flatMap(propertiesRead);
  }
  return typeof value === 'object' && value !== null
    ? Object.values(value).flatMap(propertiesRead)
    : [];
}

/** Token names of every color value of a theme: `color.<key>`, `level.<id>.<part>` and the glyph on a pin. */
function tokenNames(theme: ThemeName): Map<string, Set<string>> {
  const names = new Map<string, Set<string>>();
  const add = (value: string, name: string): void => {
    const set = names.get(value) ?? new Set<string>();
    set.add(name);
    names.set(value, set);
  };
  for (const [key, value] of Object.entries(color[theme])) add(value, `color.${key}`);
  for (const [id, pair] of Object.entries(levelColor)) {
    add(theme === 'light' ? pair.light : pair.dark, `level.${id}.color`);
    add(theme === 'light' ? pair.fillLight : pair.fillDark, `level.${id}.fill`);
    add(theme === 'light' ? pair.fillStrongLight : pair.fillStrongDark, `level.${id}.fillStrong`);
  }
  add(theme === 'light' ? fixed.white : fixed.ink, 'level.pinGlyph');
  return names;
}

/** Every layer output the module makes for one theme. */
function everyOutput(theme: ThemeName): MapLayerSpec[] {
  const tokens = mapThemeTokens(theme);
  return [
    ...LAYER_TEST_STATES.flatMap(({ state }) => [
      ...buildLayers(state, fixtureDeps(theme, true)),
      ...buildLayers(state, fixtureDeps(theme, false)),
    ]),
    ...buildMaskLayers(tokens),
    ...buildRevealLayers(3, tokens, mapLevelTokens(tokens.theme)),
  ];
}

/** The base style with the stand-in URLs of the generator's validation copy (fillForValidation). */
function fillForValidation(style: BaseStyle): BaseStyle {
  return {
    ...style,
    glyphs: 'https://glyphs.invalid/{fontstack}/{range}.pbf',
    sprite: 'https://sprite.invalid/sprite',
    sources: {
      ...style.sources,
      openmaptiles: { ...style.sources.openmaptiles, url: 'https://tiles.invalid/tiles.json' },
    },
  };
}

/** A layer in the style specification's shape. */
function toStyleLayer(spec: MapLayerSpec): Record<string, unknown> {
  return {
    id: spec.id,
    type: spec.type,
    source: spec.source,
    ...(spec.sourceLayer === null ? {} : { 'source-layer': spec.sourceLayer }),
    ...(spec.minzoom === null ? {} : { minzoom: spec.minzoom }),
    ...(spec.maxzoom === null ? {} : { maxzoom: spec.maxzoom }),
    ...(spec.filter === null ? {} : { filter: spec.filter }),
    layout: spec.layout,
    paint: spec.paint,
  };
}

/** A full style: the base style, stand-in sources, and each layer inserted just before its anchor. */
function fullStyle(theme: ThemeName, layers: readonly MapLayerSpec[]): Record<string, unknown> {
  const base = fillForValidation(buildBaseStyle(mapThemeTokens(theme)));
  const styleLayers: unknown[] = [];
  for (const baseLayer of base.layers) {
    for (const spec of layers)
      if (spec.before === baseLayer.id) styleLayers.push(toStyleLayer(spec));
    styleLayers.push(baseLayer);
  }
  const sources: Record<string, unknown> = { ...base.sources };
  for (const id of [...MAP_SOURCE_IDS, STATE_NAMES_SOURCE]) {
    sources[id] = {
      type: 'vector',
      tiles: [`https://tiles.invalid/${id}/{z}/{x}/{y}.mvt`],
      minzoom: 3,
      maxzoom: 14,
      attribution: '',
    };
  }
  for (const id of MADE_HERE) {
    sources[id] = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
  }
  return JSON.parse(JSON.stringify({ ...base, sources, layers: styleLayers })) as Record<
    string,
    unknown
  >;
}

function transitionsOf(spec: MapLayerSpec): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(spec.paint).filter(([key]) => key.endsWith('-transition')),
  );
}

/** The transitions each layer must carry (MAP-motion), written out by hand. */
function expectedTransitions(id: string, reducedMotion: boolean): Record<string, StyleTransition> {
  const none = { duration: 0, delay: 0 };
  const X = {
    duration: reducedMotion ? motion.duration.fade : motion.duration.levelCrossfade,
    delay: 0,
  };
  const P = reducedMotion ? none : { duration: motion.duration.mapPulse, delay: 0 };
  const E = (cohort: number): StyleTransition =>
    reducedMotion
      ? none
      : { duration: motion.duration.rise, delay: cohort * motion.duration.pinStagger };
  if (/^cr-(federal|state|county|local|special)-fill$/.test(id))
    return { 'fill-opacity-transition': X };
  if (/^cr-(federal|state|county|local|special)-(casing|line|line-far)$/.test(id)) {
    return { 'line-opacity-transition': X };
  }
  if (/^cr-(country|places-(state|county|local))-line$/.test(id))
    return { 'line-opacity-transition': X };
  if (/^cr-ring-(medium|large)-(casing|line)$/.test(id)) {
    return { 'circle-stroke-opacity-transition': P };
  }
  const disc = /^cr-pins-(\d)-disc$/.exec(id);
  if (disc) {
    const e = E(Number(disc[1]));
    return {
      'circle-opacity-transition': e,
      'circle-stroke-opacity-transition': e,
      'circle-translate-transition': e,
    };
  }
  if (id === NUMBER_LAYER) {
    const e = E(0);
    return {
      'icon-opacity-transition': e,
      'icon-translate-transition': e,
      'text-opacity-transition': e,
      'text-translate-transition': e,
    };
  }
  const glyph = /^cr-pins-(\d)-glyph$/.exec(id);
  if (glyph) {
    const e = E(Number(glyph[1]));
    return { 'icon-opacity-transition': e, 'icon-translate-transition': e };
  }
  return {};
}

function randomState(random: () => number): MapLayerState {
  const pick = <T>(list: readonly T[]): T => {
    const item = list[Math.floor(random() * list.length)];
    if (item === undefined) throw new Error('empty list');
    return item;
  };
  const flag = (): boolean => random() < 0.5;
  const level = (): { visible: boolean; shown: boolean } => ({ visible: flag(), shown: flag() });
  const issueId = flag() ? pick(ISSUE_IDS) : null;
  const filter: MapFilter = {
    ...NO_FILTER,
    issueId,
    fitsDayJob: flag(),
    minPayCents: flag() ? 4_000_000 : null,
    deadlineWithin: flag() ? 30 : null,
  };
  const today = 20000 + Math.floor(random() * 2000);
  return {
    levels: {
      all: level(),
      federal: level(),
      state: level(),
      county: level(),
      local: level(),
      special: level(),
    },
    chosen: pick([null, ...LEVEL_ORDER]),
    match: flag() ? fixtureMatch(filter) : fixtureMatch(NO_FILTER),
    issueId,
    selectedDistrict: flag()
      ? {
          source: pick([...LEVEL_ORDER, 'precinct'] as const),
          districtId: `fixture-district-${String(1 + Math.floor(random() * 500))}`,
          state: flag() ? 'ZZ' : null,
        }
      : null,
    selectedPlaceTileId: flag() ? 1 + Math.floor(random() * 5000) : null,
    today,
    pinsShown: flag(),
    pulse: flag() ? 'high' : 'low',
    reducedMotion: flag(),
  };
}

describe('layers', () => {
  it('every tile property a layer reads is one the tile test looks for', () => {
    const known = new Set(tileKeysReadFor(ISSUE_IDS));
    const read = everyOutput('light')
      .filter((spec) => !MADE_HERE.includes(spec.source))
      .flatMap((spec) => propertiesRead([spec.filter, spec.layout, spec.paint]));
    expect(read).toContain('kind');
    expect(
      [...new Set(read)].filter(
        (name) =>
          !known.has(name) && !TILE_KEYS_READ.filterPrefixes.some((p) => name.startsWith(p)),
      ),
    ).toEqual([]);
  });

  it('layers validate', () => {
    for (const theme of THEMES) {
      const tokens = mapThemeTokens(theme);
      const cases: { name: string; layers: MapLayerSpec[] }[] = [
        ...LAYER_TEST_STATES.flatMap(({ name, state }) => [
          { name: `${name} hover`, layers: buildLayers(state, fixtureDeps(theme, true)) },
          { name, layers: buildLayers(state, fixtureDeps(theme, false)) },
        ]),
        { name: 'reveal', layers: buildRevealLayers(3, tokens, mapLevelTokens(tokens.theme)) },
      ];
      for (const { name, layers } of cases) {
        const style = fullStyle(theme, layers);
        expect((style.layers as unknown[]).length, name).toBe(
          BASE_LAYER_IDS.length + layers.length,
        );
        const errors = validateStyleMin(style as unknown as StyleSpecification).map(
          (error) => error.message,
        );
        expect(errors, `${theme} ${name}`).toEqual([]);
        expect(portabilityProblems(style), `${theme} ${name}`).toEqual([]);
      }
    }
  });

  it('light and dark differ only in colors: of the paint, and of a name in the symbol of its number', () => {
    const lightNames = tokenNames('light');
    const darkNames = tokenNames('dark');
    let differences = 0;
    const walk = (a: unknown, b: unknown, path: readonly string[]): void => {
      if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
        expect(Array.isArray(a), path.join('.')).toBe(Array.isArray(b));
        expect(Object.keys(a), path.join('.')).toEqual(Object.keys(b));
        for (const key of Object.keys(a)) {
          walk((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], [
            ...path,
            key,
          ]);
        }
        return;
      }
      if (a === b) return;
      differences += 1;
      const written = path.includes('text-field') && path.at(-1) === 'text-color';
      const at = path.indexOf('paint');
      expect(written || path[at + 1]?.endsWith('-color'), path.join('.')).toBe(true);
      expect(written || at > -1, path.join('.')).toBe(true);
      const light = lightNames.get(String(a)) ?? new Set<string>();
      const dark = darkNames.get(String(b)) ?? new Set<string>();
      expect(
        [...light].some((name) => dark.has(name)),
        `${path.join('.')} ${String(a)} ${String(b)}`,
      ).toBe(true);
    };
    for (const { state } of LAYER_TEST_STATES) {
      for (const hover of [true, false]) {
        walk(
          buildLayers(state, fixtureDeps('light', hover)),
          buildLayers(state, fixtureDeps('dark', hover)),
          [],
        );
      }
    }
    walk(
      buildRevealLayers(2, mapThemeTokens('light'), mapLevelTokens('light')),
      buildRevealLayers(2, mapThemeTokens('dark'), mapLevelTokens('dark')),
      [],
    );
    expect(differences).toBeGreaterThan(0);
  });

  it('only token colors', () => {
    for (const theme of THEMES) {
      const allowed = tokenNames(theme);
      const found = strings(everyOutput(theme)).filter((value) => COLOR_STRING.test(value));
      expect(found.length).toBeGreaterThan(0);
      for (const value of found) expect(allowed.has(value), `${theme} ${value}`).toBe(true);
    }
  });

  it('no accent on the map', () => {
    for (const theme of THEMES) {
      const banned = new Set([
        color[theme].accent,
        color[theme].accentHover,
        color[theme].highlight,
      ]);
      for (const value of strings(everyOutput(theme))) expect(banned.has(value), value).toBe(false);
    }
  });

  it('layer ids are stable', () => {
    const withHover = dataLayerIds(true);
    const without = dataLayerIds(false);
    expect(withHover).toHaveLength(95);
    expect(without).toHaveLength(85);
    expect(new Set(withHover).size).toBe(95);
    expect(new Set(without).size).toBe(85);
    for (const { state } of LAYER_TEST_STATES) {
      expect(buildLayers(state, fixtureDeps('light', true)).map((spec) => spec.id)).toEqual(
        withHover,
      );
      expect(buildLayers(state, fixtureDeps('dark', false)).map((spec) => spec.id)).toEqual(
        without,
      );
    }
  });

  it('the order is shared by both libraries', () => {
    const sourceRank = (source: string): number =>
      (SOURCE_ORDER as readonly string[]).indexOf(source);
    const anchorRank = (before: string): number =>
      (MAP_ANCHORS as readonly string[]).indexOf(before);
    for (const { state } of LAYER_TEST_STATES) {
      for (const hover of [true, false]) {
        const layers = buildLayers(state, fixtureDeps('light', hover));
        for (const spec of layers) expect(sourceRank(spec.source), spec.id).toBeGreaterThan(-1);
        for (let i = 1; i < layers.length; i += 1) {
          const previous = layers[i - 1];
          const current = layers[i];
          if (!previous || !current) continue;
          expect(anchorRank(current.before), current.id).toBeGreaterThanOrEqual(
            anchorRank(previous.before),
          );
          if (current.before === previous.before) {
            expect(sourceRank(current.source), current.id).toBeGreaterThanOrEqual(
              sourceRank(previous.source),
            );
          }
        }
        const ids = layers.map((spec) => spec.id);
        // The mask lies under every name and pin, so a name is whole where it runs over water.
        expect(ids.indexOf('cr-mask-edge')).toBeLessThan(ids.indexOf('cr-label-precinct'));
        expect(ids.indexOf('cr-label-city')).toBeLessThan(ids.indexOf('cr-ring-medium-casing'));
        // A state is named before the numbers of its counties take the room.
        for (const id of STATE_NAME_LAYERS) {
          expect(ids.indexOf(id), id).toBeGreaterThan(ids.indexOf(NUMBER_LAYER));
        }
        expect([...new Set(layers.map((spec) => spec.before))]).toEqual([...MAP_ANCHORS]);
      }
    }
  });

  it('anchors exist', () => {
    for (const theme of THEMES) {
      for (const spec of everyOutput(theme)) {
        expect((MAP_ANCHORS as readonly string[]).includes(spec.before), spec.id).toBe(true);
      }
    }
    for (const anchor of MAP_ANCHORS) expect(BASE_LAYER_IDS).toContain(anchor);
  });

  it('transitions are declared once', () => {
    const random = seededRandom(20261116);
    const seen = new Map<string, Record<string, unknown>>();
    for (let i = 0; i < 50; i += 1) {
      const state = randomState(random);
      for (const spec of buildLayers(state, fixtureDeps(i % 2 === 0 ? 'light' : 'dark', true))) {
        const transitions = transitionsOf(spec);
        expect(transitions, spec.id).toEqual(expectedTransitions(spec.id, state.reducedMotion));
        const key = `${spec.id} ${String(state.reducedMotion)}`;
        const first = seen.get(key);
        if (first === undefined) seen.set(key, transitions);
        else expect(transitions, key).toEqual(first);
      }
    }
    // Both reduced-motion values and every layer id were drawn.
    expect(seen.size).toBe(95 * 2);
  });

  it('only the chosen level is filled, in its own color', () => {
    for (const chosen of LEVEL_ORDER) {
      const layers = buildLayers(stateNamed(chosen), fixtureDeps('light', false));
      for (const level of LEVEL_ORDER) {
        const fill = byId(layers, `cr-${level}-fill`);
        expect(fill.layout.visibility, `${chosen} ${level}`).toBe(
          level === chosen ? 'visible' : 'none',
        );
        expect(fill.paint['fill-color']).toBe(levelColor[level].fillLight);
        const full = level === 'special' ? opacity.mapDim : 1;
        expect(fill.paint['fill-opacity'], `${chosen} ${level}`).toBe(level === chosen ? full : 0);
      }
    }
    const dark = buildLayers(stateNamed('county'), fixtureDeps('dark', false));
    expect(byId(dark, 'cr-county-fill').paint['fill-color']).toBe(levelColor.county.fillDark);
  });

  it('All draws the borders of places in one neutral color, the larger place with the wider line', () => {
    for (const theme of THEMES) {
      const layers = buildLayers(stateNamed('all'), fixtureDeps(theme, true));
      const lines = (['state', 'county', 'local'] as const).map((level) =>
        byId(layers, `cr-places-${level}-line`),
      );
      for (const line of lines) {
        expect(line.layout.visibility, line.id).toBe('visible');
        expect(line.paint['line-opacity'], line.id).toBe(1);
        expect(line.paint['line-color'], line.id).toBe(color[theme].mapPlaceLine);
        expect(line.paint['line-dasharray'], line.id).toBeUndefined();
        // Each starts where its own tiles do.
        expect(line.minzoom, line.id).toBeNull();
      }
      const widths = lines.map((line) => Number(line.paint['line-width']));
      expect([...widths].sort((a, b) => b - a)).toEqual(widths);
      expect(new Set(widths).size).toBe(3);
      // Cities and townships, never a ward, a court or a school district.
      expect(lines[2]?.filter).toEqual([
        'match',
        ['coalesce', ['get', 'kind'], ''],
        ['', 'city', 'township'],
        true,
        false,
      ]);
      // No level's line and no fill is seen; the places' fills are there for the press.
      for (const level of LEVEL_ORDER) {
        expect(byId(layers, `cr-${level}-line`).layout.visibility, level).toBe('none');
        const fill = byId(layers, `cr-${level}-fill`);
        expect(fill.paint['fill-opacity'], level).toBe(0);
        expect(fill.layout.visibility, level).toBe(
          level === 'federal' || level === 'special' ? 'none' : 'visible',
        );
      }
      expect(byId(layers, 'cr-precinct-line').layout.visibility).toBe('none');
    }
    for (const chosen of LEVEL_ORDER) {
      const layers = buildLayers(stateNamed(chosen), fixtureDeps('light', true));
      for (const level of ['state', 'county', 'local']) {
        expect(byId(layers, `cr-places-${level}-line`).layout.visibility, chosen).toBe('none');
      }
    }
  });

  it('All outlines the selected district and lays a soft tint in it', () => {
    const layers = buildLayers(stateNamed('all-selected'), fixtureDeps('light', true));
    expect(byId(layers, 'cr-county-sel-line').filter).toEqual([
      '==',
      ['get', 'district_id'],
      'fixture-district-101',
    ]);
    expect(byId(layers, 'cr-county-sel-line').paint['line-color']).toBe(color.light.mapChosenLine);
    expect(byId(layers, 'cr-county-sel-fill').paint).toEqual({
      'fill-color': color.light.mapChosen,
      'fill-opacity': 1,
    });
    // A district that All does not draw is outlined as well while it is selected.
    const special = buildLayers(
      {
        ...stateNamed('all'),
        selectedDistrict: { source: 'special', districtId: 'fixture-district-7' },
      },
      fixtureDeps('light', true),
    );
    expect(byId(special, 'cr-special-sel-line').filter).toEqual([
      '==',
      ['get', 'district_id'],
      'fixture-district-7',
    ]);
    expect(byId(special, 'cr-special-line').layout.visibility).toBe('none');
  });

  it('All names places alone, in neutral colors', () => {
    const layers = buildLayers(stateNamed('all'), fixtureDeps('light', false));
    const drawn = LABEL_LAYERS.filter((name) => labelDrawn(LABEL_STYLES[name], null));
    const kinds = drawn.flatMap((name) => LABEL_STYLES[name].kinds);
    expect([...new Set(kinds)].sort()).toEqual(['city', 'county', 'place', 'state', 'township']);
    expect(new Set(kinds).size).toBe(kinds.length);
    for (const name of LABEL_LAYERS) {
      const spec = byId(layers, `cr-label-${name}`);
      expect(spec.layout.visibility, name).toBe(drawn.includes(name) ? 'visible' : 'none');
      expect([color.light.text, color.light.textSecondary], name).toContain(
        spec.paint['text-color'],
      );
    }
  });

  it('a chosen level counts, rings and colors its own offices alone', () => {
    const layers = buildLayers(stateNamed('county-narrowed'), fixtureDeps('light', false));
    for (const id of ['cr-pins-hit', 'cr-pins-0-disc', NUMBER_LAYER]) {
      expect(JSON.stringify(byId(layers, id).filter), id).toContain('l:c');
    }
    expect(JSON.stringify(byId(layers, NUMBER_LAYER).layout['text-field'])).toContain('l:c');
    expect(byId(layers, 'cr-pins-0-disc').paint['circle-color']).toBe(levelColor.county.light);
    expect(strings(byId(layers, 'cr-pins-0-glyph').layout['icon-image'])).toContain('level-county');
  });

  it('the name under a number is edged where the districts of a level lie over the states', () => {
    for (const theme of ['light', 'dark'] as const) {
      const deps = fixtureDeps(theme, false);
      const edge = (name: Parameters<typeof stateNamed>[0]): unknown[] => {
        const { paint } = byId(buildLayers(stateNamed(name), deps), NUMBER_LAYER);
        return [paint['text-halo-color'], paint['text-halo-width']];
      };
      for (const name of ['federal', 'county', 'local'] as const) {
        expect(edge(name), name).toEqual([color[theme].bubbleBg, deps.tokens.dims.labelHalo]);
      }
      for (const name of ['all', 'state'] as const) {
        expect(edge(name), name).toEqual([undefined, undefined]);
      }
    }
  });

  it('a level is told by its line as well as its color', () => {
    const layers = buildLayers(stateNamed('local'), fixtureDeps('light', false));
    const styles = LEVEL_ORDER.map((level) => {
      const line = byId(layers, `cr-${level}-line`);
      expect(line.paint['line-color']).toBe(levelColor[level].light);
      expect(line.paint['line-width']).toBe(levelLine[level].width);
      // Each line lies on a casing wider than itself, so it reads over land, water and a fill.
      const casing = byId(layers, `cr-${level}-casing`);
      expect(casing.paint['line-width']).toBeGreaterThan(levelLine[level].width);
      expect(casing.paint['line-color']).toBe(color.light.bg);
      return JSON.stringify([
        line.paint['line-width'],
        line.paint['line-dasharray'] ?? null,
        line.layout['line-cap'],
      ]);
    });
    expect(new Set(styles).size).toBe(LEVEL_ORDER.length);
    // Dashes are given in widths of their line, as the style specification wants them.
    for (const level of LEVEL_ORDER) {
      const { dash, width } = levelLine[level];
      expect(byId(layers, `cr-${level}-line`).paint['line-dasharray']).toEqual(
        dash.length === 0 ? undefined : dash.map((part) => part / width),
      );
    }
    // Local dots are a thin solid line where they would be too close to read.
    const far = byId(layers, 'cr-local-line-far');
    expect(far.maxzoom).toBe(byId(layers, 'cr-local-line').minzoom);
    expect(far.paint['line-dasharray']).toBeUndefined();
  });

  it('the lines of every larger level but the federal one frame the chosen level', () => {
    expect(contextLevels('federal')).toEqual([]);
    expect(contextLevels('state')).toEqual([]);
    expect(contextLevels('county')).toEqual(['state']);
    expect(contextLevels('local')).toEqual(['state', 'county']);
    expect(contextLevels('special')).toEqual(['state', 'county', 'local']);
    for (const chosen of LEVEL_ORDER) {
      const layers = buildLayers(stateNamed(chosen), fixtureDeps('light', true));
      for (const level of LEVEL_ORDER) {
        const on = level === chosen || contextLevels(chosen).includes(level);
        for (const part of ['casing', 'line']) {
          const spec = byId(layers, `cr-${level}-${part}`);
          expect(spec.layout.visibility, `${chosen} ${spec.id}`).toBe(on ? 'visible' : 'none');
          expect(spec.paint['line-opacity'], `${chosen} ${spec.id}`).toBe(on ? 1 : 0);
        }
      }
    }
    // A frame line fades with the level it frames: drawn while that level is, whole once it is shown.
    const local = stateNamed('local');
    const waiting = buildLayers(
      { ...local, levels: { ...local.levels, local: { visible: true, shown: false } } },
      fixtureDeps('light', true),
    );
    for (const id of ['cr-county-line', 'cr-state-casing', 'cr-local-line']) {
      expect(byId(waiting, id).layout.visibility, id).toBe('visible');
      expect(byId(waiting, id).paint['line-opacity'], id).toBe(0);
    }
    const leaving = buildLayers(
      {
        ...stateNamed('state'),
        levels: {
          ...local.levels,
          state: { visible: true, shown: true },
          local: { visible: true, shown: false },
        },
      },
      fixtureDeps('light', true),
    );
    expect(byId(leaving, 'cr-county-line').layout.visibility).toBe('visible');
    expect(byId(leaving, 'cr-county-line').paint['line-opacity']).toBe(0);
    expect(byId(leaving, 'cr-state-line').paint['line-opacity']).toBe(1);
  });

  it("only the kinds that make a level's picture are filled and lined", () => {
    const layers = buildLayers(stateNamed('local'), fixtureDeps('light', true));
    const kinds = (id: string): unknown => byId(layers, id).filter;
    expect(kinds('cr-state-fill')).toEqual([
      'match',
      ['coalesce', ['get', 'kind'], ''],
      ['', 'state'],
      true,
      false,
    ]);
    expect(kinds('cr-county-line')).toEqual([
      'match',
      ['coalesce', ['get', 'kind'], ''],
      ['', 'county'],
      true,
      false,
    ]);
    expect(kinds('cr-local-fill')).toEqual([
      'match',
      ['coalesce', ['get', 'kind'], ''],
      ['', 'city', 'township'],
      true,
      false,
    ]);
    expect(kinds('cr-local-line-far')).toEqual(kinds('cr-local-fill'));
    expect(kinds('cr-federal-fill')).toBeNull();
    expect(kinds('cr-special-line')).toBeNull();
  });

  it('filters: a district with no matching office fades, and nothing is recolored', () => {
    const plain = buildLayers(stateNamed('local'), fixtureDeps('light', false));
    const filtered = buildLayers(stateNamed('filtered'), fixtureDeps('light', false));
    expect(byId(plain, 'cr-local-fill').paint['fill-opacity']).toBe(1);
    const fade = byId(filtered, 'cr-local-fill').paint['fill-opacity'];
    expect(Array.isArray(fade)).toBe(true);
    expect(strings(fade).some((value) => value.startsWith('c:'))).toBe(true);
    expect(byId(filtered, 'cr-local-fill').paint['fill-color']).toBe(
      byId(plain, 'cr-local-fill').paint['fill-color'],
    );
    expect(byId(filtered, 'cr-local-line').paint['line-color']).toBe(
      byId(plain, 'cr-local-line').paint['line-color'],
    );
    // A frame line is whole whatever the filters say.
    expect(byId(filtered, 'cr-county-line').paint['line-opacity']).toBe(1);
    expect(Array.isArray(byId(filtered, 'cr-local-line').paint['line-opacity'])).toBe(true);
    // Only pins and bubbles with a match are drawn.
    for (const id of ['cr-pins-hit', 'cr-pins-0-disc', NUMBER_LAYER]) {
      expect(JSON.stringify(byId(filtered, id).filter)).toContain('c:');
      expect(JSON.stringify(byId(plain, id).filter)).not.toContain('c:');
    }
  });

  it('selection', () => {
    const selected = buildLayers(stateNamed('district-selected'), fixtureDeps('light', true));
    // A district of any level, whatever level is chosen: county 101 under the local level.
    for (const id of ['cr-county-sel-fill', 'cr-county-sel-casing', 'cr-county-sel-line']) {
      expect(byId(selected, id).filter, id).toEqual([
        '==',
        ['get', 'district_id'],
        'fixture-district-101',
      ]);
      expect(byId(selected, id).layout.visibility, id).toBeUndefined();
    }
    for (const level of MAP_LEVELS.filter((candidate) => candidate !== 'county')) {
      for (const part of ['sel-fill', 'sel-casing', 'sel-line']) {
        expect(byId(selected, `cr-${level}-${part}`).filter).toEqual(['==', ['id'], -1]);
      }
    }
    expect(byId(selected, 'cr-precinct-sel-line').filter).toEqual(['==', ['id'], -1]);
    // Under another level it is outlined alone: its fill would hide the chosen level's districts.
    expect(byId(selected, 'cr-county-sel-fill').paint['fill-opacity']).toBe(0);
    expect(byId(selected, 'cr-county-sel-line').paint['line-color']).toBe(
      color.light.mapChosenLine,
    );
    // A district of another level is selected: the chosen level's districts keep their fill.
    expect(byId(selected, 'cr-local-fill').paint['fill-opacity']).toBe(1);
    // A district of the chosen level is selected: the others dim, under its own strong fill.
    const own = buildLayers(
      {
        ...stateNamed('county'),
        selectedDistrict: { source: 'county', districtId: 'fixture-district-101' },
      },
      fixtureDeps('light', true),
    );
    expect(byId(own, 'cr-county-fill').paint['fill-opacity']).toBe(opacity.mapDim);
    expect(byId(own, 'cr-county-sel-fill').paint).toEqual({
      'fill-color': levelColor.county.fillStrongLight,
      'fill-opacity': 1,
    });
    // The selected district's name is drawn by the overlay, one size up, and left out of its layer.
    expect(byId(selected, 'cr-label-county').filter).toEqual([
      'all',
      ['match', ['get', 'kind'], ['county'], true, false],
      ['!=', ['get', 'district_id'], 'fixture-district-101'],
    ]);

    const precinct = buildLayers(stateNamed('precinct-selected'), fixtureDeps('light', true));
    for (const id of ['cr-precinct-sel-casing', 'cr-precinct-sel-line']) {
      expect(byId(precinct, id).filter, id).toEqual([
        '==',
        ['get', 'district_id'],
        'fixture-district-202',
      ]);
    }
    for (const level of MAP_LEVELS) {
      expect(byId(precinct, `cr-${level}-sel-fill`).filter).toEqual(['==', ['id'], -1]);
    }

    const place = buildLayers(stateNamed('place-selected'), fixtureDeps('light', true));
    const pinOrRing = place.filter((spec) => /^cr-(pins-\d-(disc|glyph)|ring-)/.test(spec.id));
    expect(pinOrRing).toHaveLength(16);
    for (const spec of pinOrRing) {
      expect(spec.filter, spec.id).toContainEqual(['!=', ['id'], 1030]);
    }
    expect(byId(place, 'cr-pins-hit').filter).not.toContainEqual(['!=', ['id'], 1030]);
    for (const level of MAP_LEVELS) {
      expect(byId(place, `cr-${level}-sel-fill`).filter).toEqual(['==', ['id'], -1]);
    }
    const label = byId(place, 'cr-sel-label');
    expect(label.source).toBe('cr-overlay');
    expect(label.layout['text-size']).toBe(14);
    expect(label.layout['text-offset']).toEqual([
      'case',
      ['==', ['get', 'below'], true],
      ['literal', [0, (44 / 2 + 4 + 4.5 / 2 + 2) / 14]],
      ['literal', [0, 0]],
    ]);
  });

  it('a chosen state leads: what lies in it keeps its tone and the rest steps back', () => {
    const inState = ['==', ['get', 'st'], 'KS'];
    const deps = fixtureDeps('light', false);
    const c = color.light;
    const state = {
      ...stateNamed('all'),
      selectedDistrict: { source: 'state' as const, districtId: 'fixture-district-9', state: 'KS' },
    };
    const layers = buildLayers(state, deps);
    for (const level of ['state', 'county', 'local']) {
      expect(byId(layers, `cr-places-${level}-line`).paint['line-color'], level).toEqual([
        'case',
        inState,
        c.mapPlaceLine,
        c.mapPlaceLineQuiet,
      ]);
    }
    const { paint, layout } = byId(layers, NUMBER_LAYER);
    expect(paint['text-color']).toEqual(['case', inState, c.bubbleText, c.bubbleTextQuiet]);
    expect(paint['icon-halo-color']).toEqual([
      'case',
      inState,
      c.bubbleKeyline,
      c.bubbleKeylineQuiet,
    ]);
    // Its towns' names stand on its tint.
    expect(byId(layers, 'cr-label-city').paint['text-halo-color']).toEqual([
      'case',
      inState,
      c.mapChosen,
      c.mapLabelHalo,
    ]);
    // Quieter, and as large to press as before.
    expect(layout).toEqual(byId(buildLayers(stateNamed('all'), deps), NUMBER_LAYER).layout);
  });

  it('round a chosen county its own towns keep their borders, and the numbers step back', () => {
    const c = color.light;
    for (const selected of [
      { selectedDistrict: { source: 'county' as const, districtId: 'fixture-district-9' } },
      // Drawn from its own outline, a place says nothing of what is smaller.
      { selectedDistrict: null, outlined: true },
    ]) {
      const layers = buildLayers(
        { ...stateNamed('all'), ...selected },
        fixtureDeps('light', false),
      );
      const line = (level: string): unknown =>
        byId(layers, `cr-places-${level}-line`).paint['line-color'];
      expect(line('state')).toBe(c.mapPlaceLineQuiet);
      expect(line('county')).toBe(c.mapPlaceLineQuiet);
      expect(line('local')).toBe(
        selected.selectedDistrict === null ? c.mapPlaceLineQuiet : c.mapPlaceLine,
      );
      expect(byId(layers, NUMBER_LAYER).paint['text-color']).toBe(c.bubbleTextQuiet);
    }
  });

  it('a pressed number answers in the brand color until its place is shown, then its name stands there', () => {
    const c = color.light;
    const state = {
      ...stateNamed('all'),
      selectedDistrict: { source: 'state' as const, districtId: 'fixture-district-9', state: 'KS' },
    };
    const pressed = ['==', ['get', 'district_id'], 'fixture-district-9'];
    const hovered = ['boolean', ['feature-state', 'hover'], false];
    const opening = byId(
      buildLayers(
        { ...state, openingDistrictId: 'fixture-district-9' },
        fixtureDeps('light', true),
      ),
      NUMBER_LAYER,
    );
    expect(JSON.stringify(opening.filter)).not.toContain('fixture-district-9');
    expect(opening.paint['icon-color']).toEqual([
      'case',
      pressed,
      c.bubbleOpenBg,
      hovered,
      c.mapChosen,
      c.bubbleBg,
    ]);
    expect(strings(opening.paint['text-color'])).toContain(c.bubbleOpenText);
    const there = byId(buildLayers(state, fixtureDeps('light', false)), NUMBER_LAYER);
    expect(JSON.stringify(there.filter)).toContain('fixture-district-9');
    expect(there.paint['icon-color']).toBe(c.bubbleBg);
  });

  it('the boxes of what lies over the map are placed before every number and name, and never seen', () => {
    for (const { state } of LAYER_TEST_STATES) {
      const layers = buildLayers(state, fixtureDeps('light', true));
      // The map library places the topmost layer first.
      const cover = layers.at(-1);
      expect(cover?.id).toBe('cr-cover');
      expect(cover?.layout['icon-allow-overlap']).toBe(true);
      expect(cover?.layout['icon-ignore-placement']).toBe(false);
      expect(cover?.paint).toEqual({ 'icon-opacity': ['get', 'opacity'] });
    }
    for (const level of [null, ...LEVEL_ORDER]) {
      expect(interactiveLayerIds(level)).not.toContain('cr-cover');
    }
  });

  it('names: states, counties, places and precincts always; the rest with their level', () => {
    for (const chosen of LEVEL_ORDER) {
      const layers = buildLayers(stateNamed(chosen), fixtureDeps('light', false));
      for (const name of LABEL_LAYERS) {
        const spec = byId(layers, `cr-label-${name}`);
        const style = LABEL_STYLES[name];
        expect(spec.source).toBe(
          STATE_NAME_LAYERS.includes(spec.id) ? STATE_NAMES_SOURCE : 'cr-labels',
        );
        expect(spec.sourceLayer).toBe('labels');
        // Above the mask and the base map's water, so a coast name is never cut.
        expect(spec.before).toBe('anchor-top');
        expect(spec.layout.visibility, `${chosen} ${name}`).toBe(
          labelDrawn(style, chosen) ? 'visible' : 'none',
        );
        expect(spec.layout['text-field']).toEqual(['get', 'name']);
        expect(spec.layout['symbol-sort-key']).toEqual(['get', 'rank']);
        // Names give way to each other and to pins: none is forced over another.
        expect(spec.layout['text-allow-overlap']).toBeUndefined();
        // An area's pin or number stands on its name's own point: the name may stand under or over it,
        // and beside it where it cannot be read as the next state's or county's.
        const large = style.kinds.some((kind) => kind === 'state' || kind === 'county');
        // A state's name has its own point and no other: it never reaches into the next state.
        expect(spec.layout['text-variable-anchor']).toEqual(
          STATE_NAME_LAYERS.includes(spec.id) ? undefined : large ? COLUMN_ANCHORS : LABEL_ANCHORS,
        );
        expect(LABEL_ANCHORS[0]).toBe('center');
        expect(spec.paint['text-color']).toBe(
          style.level === null ? color.light.textSecondary : levelColor[style.level].light,
        );
        expect(spec.paint['text-halo-color']).toBe(color.light.bg);
      }
    }
    const always = ['city', 'county', 'place', 'precinct', 'state', 'township'];
    for (const chosen of LEVEL_ORDER) {
      // With any level chosen a kind is drawn by one layer at most, and these always by one.
      const drawn = LABEL_LAYERS.filter((name) => labelDrawn(LABEL_STYLES[name], chosen)).flatMap(
        (name) => LABEL_STYLES[name].kinds,
      );
      expect(new Set(drawn).size, chosen).toBe(drawn.length);
      expect(drawn, chosen).toEqual(expect.arrayContaining(always));
    }
    const kinds = new Set(LABEL_LAYERS.flatMap((name) => LABEL_STYLES[name].kinds));
    expect([...kinds].sort()).toEqual(
      [
        'city',
        'congress',
        'county',
        'court',
        'fire',
        'hospital',
        'lower',
        'other',
        'place',
        'power',
        'precinct',
        'school',
        'soil',
        'state',
        'township',
        'transit',
        'upper',
        'ward',
        'water',
      ].sort(),
    );
    const layers = buildLayers(stateNamed('local'), fixtureDeps('light', false));
    const state = byId(layers, 'cr-label-state');
    expect(state.layout['text-transform']).toBe('uppercase');
    expect(state.layout['text-letter-spacing']).toBe(0.08);
    expect(state.layout['text-size']).toBe(13);
    expect(byId(layers, 'cr-label-city').layout['text-transform']).toBeUndefined();
    // A court district of another level also has the kind "other": only the special level's are named here.
    expect(byId(layers, 'cr-label-special').filter).toEqual([
      'all',
      ['match', ['get', 'kind'], [...LABEL_STYLES.special.kinds], true, false],
      ['==', ['get', 'level'], 'special'],
    ]);
  });

  it('the names of the chosen level win a place over every other name but the states', () => {
    for (const chosen of LEVEL_ORDER) {
      const ids = buildLayers(stateNamed(chosen), fixtureDeps('light', false)).map(({ id }) => id);
      const drawn = LABEL_LAYERS.filter(
        (name) => name !== 'state' && labelDrawn(LABEL_STYLES[name], chosen),
      );
      // The map library places the topmost layer first.
      const places = (own: boolean): number[] =>
        drawn
          .filter((name) => (LABEL_STYLES[name].level === chosen) === own)
          .map((name) => ids.indexOf(`cr-label-${name}`));
      expect(places(true).length, chosen).toBeGreaterThan(0);
      expect(Math.min(...places(true)), chosen).toBeGreaterThan(Math.max(...places(false)));
    }
  });

  it('a state is named alone from the zoom its counties have the numbers, until the pins', () => {
    for (const { state } of LAYER_TEST_STATES) {
      const deps = fixtureDeps('light', false);
      const layers = buildLayers(state, deps);
      for (const id of ['cr-label-state', 'cr-label-chosen-state']) {
        const spec = byId(layers, id);
        expect([spec.minzoom, spec.maxzoom], id).toEqual([5, deps.clusterBelowZoom]);
      }
      const sea = byId(layers, 'cr-label-state-sea');
      expect([sea.minzoom, sea.maxzoom]).toEqual([5, 7]);
      expect(sea.paint['text-halo-color']).toBe(color.light.mapWater);
    }
  });

  it('a name moved off its point clears the largest pin that can stand there', () => {
    const deps = fixtureDeps('light', false);
    const D = deps.tokens.dims;
    const { large, glyphShare } = deps.tokens.pin;
    const spec = byId(buildLayers(stateNamed('county'), deps), 'cr-label-chosen-county');
    const offset = Number(spec.layout['text-radial-offset']) * D.labelSize;
    // The library takes back 7/24 of an em from an offset up or down, where the line has room of its own.
    const vertical = offset - (7 / 24) * D.labelSize;
    // What the library keeps free round a pin's glyph, and round a count of one line.
    const glyph = (large * glyphShare) / 2 + D.collisionPadding;
    const count = (1.2 * D.labelSize) / 2 + D.collisionPadding;
    expect(vertical).toBeGreaterThanOrEqual(Math.max(glyph, count) + D.labelPadding);
    // What is drawn round it: the disc, or the largest bubble, with its keyline.
    expect(vertical).toBeGreaterThan(large / 2 + D.pinKeyline);
    expect(vertical).toBeGreaterThan(D.bubbleRadius4 + D.bubbleKeyline);
    // At a corner the offset is shared by both ways: it still clears the count of a bubble.
    expect(offset / Math.SQRT2).toBeGreaterThanOrEqual(count + D.labelPadding);
  });

  it('a tile version without the newer sources draws what it has', () => {
    const old = [
      'cr-districts-federal',
      'cr-districts-state',
      'cr-districts-county',
      'cr-districts-local',
      'cr-mask',
      'cr-offices',
    ];
    for (const { name, state } of LAYER_TEST_STATES) {
      const layers = buildLayers(state, { ...fixtureDeps('light', true), sources: old });
      const ids = layers.map((spec) => spec.id);
      for (const spec of layers) {
        expect([...old, ...MADE_HERE], `${name} ${spec.id}`).toContain(spec.source);
      }
      expect(
        ids.some((id) => /special|precinct|cr-label-/.test(id)),
        name,
      ).toBe(false);
      expect(ids).toEqual(
        dataLayerIds(true).filter((id) => !/special|precinct|cr-label-/.test(id)),
      );
    }
  });

  it('hover only where supported', () => {
    const without = buildLayers(stateNamed('local'), fixtureDeps('light', false));
    expect(without.some((spec) => spec.id.includes('-hover-'))).toBe(false);
    expect(byId(without, 'cr-local-fill').paint['fill-color']).toBe(levelColor.local.fillLight);
    const withHover = buildLayers(stateNamed('local'), fixtureDeps('light', true));
    expect(byId(withHover, 'cr-local-fill').paint['fill-color']).toEqual([
      'case',
      ['boolean', ['feature-state', 'hover'], false],
      levelColor.local.fillStrongLight,
      levelColor.local.fillLight,
    ]);
    const hover = withHover.filter((spec) => spec.id.includes('-hover-'));
    expect(hover).toHaveLength(10);
    for (const spec of hover) {
      expect(spec.paint['line-opacity'], spec.id).toEqual([
        'case',
        ['boolean', ['feature-state', 'hover'], false],
        1,
        0,
      ]);
      expect(
        Object.keys(spec.paint).some((key) => key.endsWith('-transition')),
        spec.id,
      ).toBe(false);
      expect(spec.webOnly).toBe(false);
    }
  });

  it('the pointer adds no line to the chosen place, whose own edge is there already', () => {
    const state = {
      ...stateNamed('local'),
      selectedDistrict: { source: 'county' as const, districtId: 'dst_chosen' },
    };
    const hover = buildLayers(state, fixtureDeps('light', true)).filter((spec) =>
      spec.id.includes('-hover-'),
    );
    for (const spec of hover) {
      expect(spec.filter, spec.id).toEqual(
        spec.id.startsWith('cr-county-') ? ['!=', ['get', 'district_id'], 'dst_chosen'] : null,
      );
    }
  });

  it("pins: a disc in the level's color with a surface keyline, a white glyph in light and an ink one in dark", () => {
    for (const theme of THEMES) {
      const layers = buildLayers(stateNamed('local'), fixtureDeps(theme, false));
      for (const spec of layers.filter((each) => /^cr-pins-\d-glyph$/.test(each.id))) {
        expect(spec.paint['icon-color'], spec.id).toBe(theme === 'light' ? fixed.white : fixed.ink);
      }
      for (const spec of layers.filter((each) => /^cr-pins-\d-disc$/.test(each.id))) {
        expect(spec.paint['circle-stroke-color'], spec.id).toBe(color[theme].surface);
        const colors = strings(spec.paint['circle-color']);
        for (const level of LEVEL_ORDER) {
          expect(colors, `${spec.id} ${level}`).toContain(
            theme === 'light' ? levelColor[level].light : levelColor[level].dark,
          );
        }
      }
    }
  });

  it('every pin glyph holds 3:1 on its disc, and every disc and mark on its ground, in both themes', () => {
    for (const theme of THEMES) {
      const { color: discs, pinGlyph } = mapLevelTokens(theme);
      for (const level of LEVEL_ORDER) {
        const disc = discs[level];
        const { tintLight, tintDark } = levelColor[level];
        const name = `${theme} ${level}`;
        expect(contrastRatio(pinGlyph, disc), name).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(disc, color[theme].mapLand), name).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(disc, color[theme].mapWater), name).toBeGreaterThanOrEqual(3);
        // The level control and the panel draw the level's color as the glyph, on its own tint.
        expect(
          contrastRatio(disc, theme === 'light' ? tintLight : tintDark),
          name,
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('names are bold while a district is selected', () => {
    const fontsOf = (state: string): Record<string, unknown> =>
      Object.fromEntries(
        LABEL_LAYERS.map((name) => [
          name,
          byId(buildLayers(stateNamed(state), fixtureDeps('light', true)), `cr-label-${name}`)
            .layout['text-font'],
        ]),
      );
    const bold = ['state', 'chosen-state', 'county', 'chosen-county', 'congress'];
    for (const state of ['local', 'county', 'place-selected']) {
      const fonts = fontsOf(state);
      for (const name of LABEL_LAYERS) {
        expect(fonts[name], `${state} ${name}`).toEqual([
          bold.includes(name) ? 'Noto Sans Bold' : 'Noto Sans Regular',
        ]);
      }
    }
    for (const [name, font] of Object.entries(fontsOf('district-selected'))) {
      expect(font, name).toEqual(['Noto Sans Bold']);
    }
  });

  it('a name is read against its own halo, whatever fill lies under it', () => {
    for (const theme of ['light', 'dark'] as const) {
      const layers = buildLayers(stateNamed('pins-hidden'), fixtureDeps(theme, true));
      for (const id of [...LABEL_LAYERS.map((name) => `cr-label-${name}`), 'cr-sel-label']) {
        const { layout, paint } = byId(layers, id);
        const ink = paint['text-color'];
        const halo = paint['text-halo-color'];
        if (typeof ink !== 'string' || typeof halo !== 'string') {
          throw new Error(`${id} has no plain color`);
        }
        expect(contrastRatio(ink, halo), `${theme} ${id}`).toBeGreaterThanOrEqual(4.5);
        // The map library cuts a halo at a quarter of the text's size.
        expect(paint['text-halo-width'], `${theme} ${id}`).toBe(2);
        expect(Number(layout['text-size']) / 4, `${theme} ${id}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('pins hidden and the pulse', () => {
    const hidden = buildLayers(stateNamed('pins-hidden'), fixtureDeps('light', true));
    for (const spec of hidden) {
      if (/^cr-pins-\d-disc$/.test(spec.id)) {
        expect(spec.paint['circle-opacity'], spec.id).toBe(0);
        expect(spec.paint['circle-stroke-opacity'], spec.id).toBe(0);
        expect(spec.paint['circle-translate'], spec.id).toEqual([0, motion.distance.risePin]);
      }
      if (spec.id === NUMBER_LAYER) {
        expect(spec.paint['icon-opacity'], spec.id).toBe(0);
        expect(spec.paint['icon-translate'], spec.id).toEqual([0, motion.distance.risePin]);
        expect(spec.paint['text-opacity'], spec.id).toBe(0);
        expect(spec.paint['text-translate'], spec.id).toEqual([0, motion.distance.risePin]);
      }
      if (/^cr-pins-\d-glyph$/.test(spec.id)) {
        expect(spec.paint['icon-opacity'], spec.id).toBe(0);
        expect(spec.paint['icon-translate'], spec.id).toEqual([0, motion.distance.risePin]);
      }
      if (spec.id.startsWith('cr-ring-'))
        expect(spec.paint['circle-stroke-opacity'], spec.id).toBe(0);
    }
    const shown = buildLayers(stateNamed('local'), fixtureDeps('light', true));
    expect(byId(shown, 'cr-pins-0-disc').paint['circle-opacity']).toBe(1);
    expect(byId(shown, 'cr-pins-0-disc').paint['circle-translate']).toEqual([0, 0]);
    expect(byId(shown, 'cr-ring-large-line').paint['circle-stroke-opacity']).toBe(1);

    const low = buildLayers(stateNamed('pulse-low'), fixtureDeps('light', true));
    for (const spec of low.filter((candidate) => candidate.id.startsWith('cr-ring-'))) {
      expect(spec.paint['circle-stroke-opacity'], spec.id).toBe(opacity.pulseLow);
    }

    const reduced = buildLayers(stateNamed('reduced-motion'), fixtureDeps('light', true));
    for (const spec of reduced) {
      for (const [key, value] of Object.entries(transitionsOf(spec))) {
        const crossfade =
          /^cr-(federal|state|county|local|special)-(fill|casing|line|line-far)$/.test(spec.id) ||
          /^cr-(places|country)-/.test(spec.id);
        expect(value, `${spec.id} ${key}`).toEqual(
          crossfade ? { duration: motion.duration.fade, delay: 0 } : { duration: 0, delay: 0 },
        );
      }
    }
  });

  it('the whole country: the letters are gone before the numbers come, and a pressed state waits for its tiles', () => {
    const ids = dataLayerIds(true).filter((id) => id.startsWith('cr-country-'));
    const numbersAt = (layers: readonly MapLayerSpec[]): unknown =>
      byId(layers, NUMBER_LAYER).paint['text-opacity'];
    // A map that shows the country with its numbers draws none of it.
    const none = buildLayers(stateNamed('all'), fixtureDeps('light', true));
    for (const id of ids) expect(byId(none, id).layout['visibility'], id).toBe('none');
    expect(numbersAt(none)).toBe(1);

    const country = buildLayers(stateNamed('country'), fixtureDeps('light', true));
    for (const id of ids) expect(byId(country, id).layout['visibility'], id).toBe('visible');
    const fade = (from: number, before: number, to: number, after: number): unknown => [
      'interpolate',
      ['linear'],
      ['zoom'],
      from,
      before,
      to,
      after,
    ];
    const letters = byId(country, countryLettersLayerOf(LETTERS_FROM[0]));
    expect(letters.paint['text-opacity']).toEqual(fade(LETTERS_END.from, 1, LETTERS_END.to, 0));
    expect(letters.maxzoom).toBe(LETTERS_END.to);
    expect(numbersAt(country)).toEqual(fade(NUMBERS_START.from, 0, NUMBERS_START.to, 1));
    expect(NUMBERS_START.from).toBeGreaterThanOrEqual(LETTERS_END.to);
    const lineOf = (layers: readonly MapLayerSpec[]): MapLayerSpec =>
      byId(layers, 'cr-country-line');
    expect(lineOf(country).paint['line-opacity']).toEqual(
      fade(NUMBERS_START.from, 1, NUMBERS_START.to, 0),
    );
    // It stands at the zoom its letters were measured from, and none is left out for want of room.
    for (const from of LETTERS_FROM) {
      const spec = byId(country, countryLettersLayerOf(from));
      expect(spec.minzoom).toBe(from);
      expect(spec.layout['text-allow-overlap']).toBe(true);
    }

    const pressed = buildLayers(stateNamed('country-pressed'), fixtureDeps('light', true));
    expect(lineOf(pressed).paint['line-opacity']).toBe(1);
    for (const id of ['cr-country-lit-fill', 'cr-country-lit-line']) {
      expect(byId(country, id).maxzoom, id).toBe(NUMBERS_START.to);
      expect(byId(pressed, id).maxzoom, id).toBeNull();
      expect(JSON.stringify(byId(pressed, id).filter), id).toContain('["CA","NV"]');
    }
    // A pressed state looks as a chosen place does.
    const chosen = buildLayers(stateNamed('all-selected'), fixtureDeps('light', true));
    expect(byId(pressed, 'cr-country-lit-fill').paint['fill-color']).toBe(
      byId(chosen, 'cr-county-sel-fill').paint['fill-color'],
    );
    // With the first open still to draw, the numbers stay away at every zoom.
    const hidden = { ...stateNamed('country'), pinsShown: false };
    expect(numbersAt(buildLayers(hidden, fixtureDeps('light', true)))).toBe(0);
  });

  it('mask and reveal', () => {
    const tokens = mapThemeTokens('light');
    const mask = buildMaskLayers(tokens);
    expect(
      mask.map((spec) => [
        spec.id,
        spec.type,
        spec.source,
        spec.sourceLayer,
        spec.before,
        spec.filter,
      ]),
    ).toEqual([
      ['cr-mask', 'fill', 'cr-mask', 'mask', 'anchor-top', null],
      ['cr-mask-edge', 'line', 'cr-mask', 'mask', 'anchor-top', null],
    ]);
    expect(mask[0]?.paint).toEqual({ 'fill-color': color.light.mapMask });
    expect(mask[1]?.paint).toEqual({
      'line-color': color.light.ruleSoft,
      'line-width': tokens.dims.faintLine,
    });

    // Explore lays the same two under the water, so that the sea and the lakes are seen.
    expect(buildMaskLayers(tokens, 'anchor-mask').map(({ before }) => before)).toEqual([
      'anchor-mask',
      'anchor-mask',
    ]);

    const reveal = buildRevealLayers(2, tokens, mapLevelTokens(tokens.theme));
    expect(reveal.map((spec) => spec.id)).toEqual([
      'cr-mask',
      'cr-mask-edge',
      'cr-reveal-federal-fill',
      'cr-reveal-state-fill',
      'cr-reveal-county-fill',
      'cr-reveal-local-fill',
      'cr-reveal-special-fill',
      'cr-reveal-statewide-line',
      'cr-reveal-special-casing',
      'cr-reveal-special-line',
      'cr-reveal-local-casing',
      'cr-reveal-local-line-far',
      'cr-reveal-local-line',
      'cr-reveal-county-casing',
      'cr-reveal-county-line',
      'cr-reveal-state-casing',
      'cr-reveal-state-line',
      'cr-reveal-federal-casing',
      'cr-reveal-federal-line',
    ]);
    const levels = mapLevelTokens(tokens.theme);
    for (const spec of reveal.slice(2)) {
      const level = spec.id.split('-')[2];
      const fill = spec.type === 'fill';
      expect(spec.source).toBe('cr-overlay');
      expect(spec.sourceLayer).toBeNull();
      expect(spec.before).toBe(fill ? 'anchor-fill' : 'anchor-line');
      expect(spec.filter).toEqual([
        'all',
        ['==', ['get', 'kind'], fill ? 'reveal-fill' : 'reveal'],
        ['==', ['get', 'level'], level],
        ['<=', ['get', 'order'], 2],
      ]);
    }
    // Each level's fill, color and line are the ones the map by level draws it with.
    const chosen = buildLayers(stateNamed('county'), fixtureDeps('light', false));
    for (const part of ['casing', 'line']) {
      const own = reveal.find((spec) => spec.id === `cr-reveal-county-${part}`);
      const by = chosen.find((spec) => spec.id === `cr-county-${part}`);
      expect(by?.paint).toMatchObject(own?.paint ?? { missing: part });
    }
    expect(reveal.find((spec) => spec.id === 'cr-reveal-county-fill')?.paint).toEqual({
      'fill-color': levels.fill.county,
      'fill-opacity': 1,
    });
    // The state is one thin whole line, with no casing and no fill.
    expect(reveal.find((spec) => spec.id === 'cr-reveal-statewide-line')?.paint).toEqual({
      'line-color': levels.color.state,
      'line-width': tokens.dims.districtLine,
    });
    // buildLayers draws the same two mask layers, under the water.
    const layers = buildLayers(stateNamed('federal'), fixtureDeps('light', true));
    expect(layers.filter((spec) => spec.source === 'cr-mask')).toEqual(
      buildMaskLayers(tokens, 'anchor-mask'),
    );
  });

  it('interactive layers', () => {
    // With All the places, smallest first (D-1142), and under them the whole country.
    expect(interactiveLayerIds(null).slice(-4)).toEqual([
      'cr-local-fill',
      'cr-county-fill',
      'cr-state-fill',
      COUNTRY_LAYER,
    ]);
    for (const id of interactiveLayerIds(null)) expect(dataLayerIds(false)).toContain(id);
    expect(interactiveLayerIds('county')).toEqual([
      'cr-pins-hit',
      'cr-numbers',
      'cr-label-state-sea',
      'cr-label-congress',
      'cr-label-chosen-state',
      'cr-label-chamber',
      'cr-label-chosen-county',
      'cr-label-chosen-city',
      'cr-label-chosen-township',
      'cr-label-local',
      'cr-label-special',
      'cr-label-state',
      'cr-label-city',
      'cr-label-county',
      'cr-label-township',
      'cr-label-precinct',
      'cr-county-fill',
      COUNTRY_LAYER,
    ]);
    // A place with no government of its own opens nothing, so the pointer and a press go through its name.
    expect(LABEL_LAYER_IDS).toHaveLength(LABEL_LAYERS.length + 1);
    expect(LABEL_LAYER_IDS).toContain('cr-label-place');
    const levels: readonly MapLevel[] = MAP_LEVELS;
    for (const level of levels) {
      for (const id of interactiveLayerIds(level)) expect(dataLayerIds(false)).toContain(id);
    }
  });

  it('golden layers', async () => {
    for (const theme of THEMES) {
      const layers = buildLayers(stateNamed('federal'), fixtureDeps(theme, true));
      await expectGolden(`layers-${theme}.json`, `${JSON.stringify(layers, null, 2)}\n`);
    }
  });
});
