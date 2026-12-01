import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import type { StyleSpecification } from '@maplibre/maplibre-gl-style-spec';
import {
  BASE_LAYER_IDS,
  MAP_ANCHORS,
  MAP_SOURCE_IDS,
  OVERLAY_SOURCE_ID,
  buildBaseStyle,
  mapThemeTokens,
  portabilityProblems,
} from '@citizenrun/shared';
import type { BaseStyle } from '@citizenrun/shared';
import { seededRandom } from '@citizenrun/shared/testing';
import { describe, expect, it, vi } from 'vitest';

import type { MapLayerSpec, StyleTransition } from '@/platform/map';
import { motion } from '@/ui/motion';
import { ISSUE_IDS, color, mapRamp, opacity } from '@/ui/tokens';
import type { ThemeName } from '@/ui/tokens';

import { LAYER_TEST_STATES, fixtureDeps } from './__fixtures__/layer-states.fixtures';
import {
  MAP_LEVELS,
  SOURCE_ORDER,
  buildLayers,
  buildMaskLayers,
  buildRevealLayers,
  dataLayerIds,
  interactiveLayerIds,
} from './layers';
import type { ColorSlot, MapColorMode, MapLayerState, MapLevel, MapMetric } from './layers';

// The motion entry loads Reanimated, which a test without a DOM cannot import. The layer module reads
// only its duration and distance tokens, so the entry is replaced by those tokens alone.
vi.mock('@/ui/motion', async () => {
  const { motion: tokens } = await import('@citizenrun/shared');
  return { motion: tokens };
});

const THEMES: readonly ThemeName[] = ['light', 'dark'];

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

/** Token names of every color value of a theme: `color.<key>` and `mapRamp.<id>.<step>`. */
function tokenNames(theme: ThemeName): Map<string, Set<string>> {
  const names = new Map<string, Set<string>>();
  const add = (value: string, name: string): void => {
    const set = names.get(value) ?? new Set<string>();
    set.add(name);
    names.set(value, set);
  };
  for (const [key, value] of Object.entries(color[theme])) add(value, `color.${key}`);
  for (const [id, pair] of Object.entries(mapRamp)) {
    pair[theme].forEach((value, step) => {
      add(value, `mapRamp.${id}.${String(step)}`);
    });
  }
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
    ...buildRevealLayers(3, tokens),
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
  for (const id of MAP_SOURCE_IDS) {
    sources[id] = {
      type: 'vector',
      tiles: [`https://tiles.invalid/${id}/{z}/{x}/{y}.mvt`],
      minzoom: 3,
      maxzoom: 14,
      attribution: '',
    };
  }
  sources[OVERLAY_SOURCE_ID] = {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] },
  };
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
  if (/^cr-(federal|state|local|county)-fill-[ab]$/.test(id))
    return { 'fill-opacity-transition': X };
  if (/^cr-(federal|state|local|county)-(line|nodata)$/.test(id) || id === 'cr-outer-county') {
    return { 'line-opacity-transition': X };
  }
  if (/^cr-ring-(small|medium|large)-(casing|line)$/.test(id)) {
    return { 'circle-stroke-opacity-transition': P };
  }
  const disc = /^cr-(bubbles|pins)-(\d)-disc$/.exec(id);
  if (disc) {
    const e = E(Number(disc[2]));
    return {
      'circle-opacity-transition': e,
      'circle-stroke-opacity-transition': e,
      'circle-translate-transition': e,
    };
  }
  const count = /^cr-bubbles-(\d)-count$/.exec(id);
  if (count) {
    const e = E(Number(count[1]));
    return { 'text-opacity-transition': e, 'text-translate-transition': e };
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
  const mode = (): MapColorMode => {
    const kind = pick(['issue', 'mine', 'all'] as const);
    if (kind === 'all') return { kind };
    if (kind === 'issue') return { kind, issueId: pick(ISSUE_IDS) };
    const count = 1 + Math.floor(random() * 10);
    return { kind, issueIds: ISSUE_IDS.filter(() => flag()).slice(0, count) };
  };
  const slot = (): ColorSlot => ({
    mode: mode(),
    metric: pick([
      'opportunity',
      'ease',
      'pay',
      'deadline',
    ] as const satisfies readonly MapMetric[]),
  });
  const ids = (): number[] =>
    Array.from({ length: Math.floor(random() * 4) }, () => 1 + Math.floor(random() * 500));
  const level = (): { visible: boolean; shown: boolean } => ({ visible: flag(), shown: flag() });
  const levelPick = pick(MAP_LEVELS);
  const fixMine = (s: ColorSlot): ColorSlot =>
    s.mode.kind === 'mine' && s.mode.issueIds.length === 0 ? { ...s, mode: { kind: 'all' } } : s;
  return {
    levels: { federal: level(), state: level(), local: level(), county: level() },
    slots: { a: fixMine(slot()), b: fixMine(slot()), active: flag() ? 'a' : 'b' },
    dimmed: flag(),
    selectedDistrict: flag() ? { level: levelPick, tileId: 1 + Math.floor(random() * 500) } : null,
    selectedPlaceTileId: flag() ? 1 + Math.floor(random() * 5000) : null,
    viewerTileIds: { federal: ids(), state: ids(), local: ids(), county: ids() },
    today: 20000 + Math.floor(random() * 2000),
    pinsShown: flag(),
    pulse: flag() ? 'high' : 'low',
    reducedMotion: flag(),
  };
}

describe('layers', () => {
  it('layers validate', () => {
    for (const theme of THEMES) {
      const tokens = mapThemeTokens(theme);
      const cases: { name: string; layers: MapLayerSpec[] }[] = [
        ...LAYER_TEST_STATES.flatMap(({ name, state }) => [
          { name: `${name} hover`, layers: buildLayers(state, fixtureDeps(theme, true)) },
          { name, layers: buildLayers(state, fixtureDeps(theme, false)) },
        ]),
        { name: 'reveal', layers: buildRevealLayers(3, tokens) },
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

  it('light and dark differ only in paint colors', () => {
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
      const at = path.indexOf('paint');
      expect(at, path.join('.')).toBeGreaterThan(-1);
      expect(path[at + 1]?.endsWith('-color'), path.join('.')).toBe(true);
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
      buildRevealLayers(2, mapThemeTokens('light')),
      buildRevealLayers(2, mapThemeTokens('dark')),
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
    expect(withHover).toHaveLength(83);
    expect(without).toHaveLength(75);
    expect(new Set(withHover).size).toBe(83);
    expect(new Set(without).size).toBe(75);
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
        expect(ids.indexOf('cr-outer-county')).toBe(ids.indexOf('cr-county-nodata') + 1);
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
    expect(seen.size).toBe(83 * 2);
  });

  it('level constants', () => {
    const stateShown = buildLayers(stateNamed('state'), fixtureDeps('light', true));
    for (const spec of stateShown) {
      const level = /^cr-(federal|state|local|county)-/.exec(spec.id)?.[1];
      if (level === undefined) continue;
      expect(spec.layout.visibility, spec.id).toBe(level === 'state' ? 'visible' : 'none');
    }
    expect(byId(stateShown, 'cr-state-fill-a').paint['fill-opacity']).toBe(1);
    expect(byId(stateShown, 'cr-state-fill-b').paint['fill-opacity']).toBe(0);
    expect(byId(stateShown, 'cr-state-line').paint['line-opacity']).toBe(1);
    expect(byId(stateShown, 'cr-state-nodata').paint['line-opacity']).toBe(1);
    expect(byId(stateShown, 'cr-federal-line').paint['line-opacity']).toBe(0);
    expect(byId(stateShown, 'cr-federal-fill-a').paint['fill-opacity']).toBe(0);
    expect(byId(stateShown, 'cr-outer-county').layout.visibility).toBe('none');
    expect(byId(stateShown, 'cr-outer-county').paint['line-opacity']).toBe(0);

    const localShown = buildLayers(stateNamed('local'), fixtureDeps('light', true));
    expect(byId(localShown, 'cr-outer-county').layout.visibility).toBe('visible');
    expect(byId(localShown, 'cr-outer-county').paint['line-opacity']).toBe(1);
    expect(byId(localShown, 'cr-county-line').layout.visibility).toBe('none');

    const countyShown = buildLayers(stateNamed('county'), fixtureDeps('light', true));
    expect(byId(countyShown, 'cr-outer-county').layout.visibility).toBe('none');
  });

  it('dim and selection', () => {
    const selected = buildLayers(stateNamed('district-selected'), fixtureDeps('light', true));
    expect(byId(selected, 'cr-local-fill-a').paint['fill-opacity']).toBe(opacity.mapDim);
    for (const id of ['cr-local-sel-fill', 'cr-local-sel-casing', 'cr-local-sel-line']) {
      expect(byId(selected, id).filter, id).toEqual(['==', ['id'], 101]);
    }
    for (const level of MAP_LEVELS.filter((candidate) => candidate !== 'local')) {
      for (const part of ['sel-fill', 'sel-casing', 'sel-line']) {
        expect(byId(selected, `cr-${level}-${part}`).filter).toEqual(['==', ['id'], -1]);
      }
    }
    expect(byId(selected, 'cr-local-sel-fill').paint['fill-opacity']).toBe(1);
    expect(byId(selected, 'cr-local-sel-fill').paint['fill-color']).toEqual(
      byId(selected, 'cr-local-fill-a').paint['fill-color'],
    );

    const place = buildLayers(stateNamed('place-selected'), fixtureDeps('light', true));
    const pinOrRing = place.filter((spec) => /^cr-(pins-\d-(disc|glyph)|ring-)/.test(spec.id));
    expect(pinOrRing).toHaveLength(18);
    for (const spec of pinOrRing) {
      expect(spec.filter, spec.id).toContainEqual(['!=', ['id'], 1030]);
    }
    expect(byId(place, 'cr-pins-hit').filter).not.toContainEqual(['!=', ['id'], 1030]);
    expect(byId(place, 'cr-local-fill-a').paint['fill-opacity']).toBe(1);
    for (const level of MAP_LEVELS) {
      expect(byId(place, `cr-${level}-sel-fill`).filter).toEqual(['==', ['id'], -1]);
    }
  });

  it('your districts', () => {
    const layers = buildLayers(stateNamed('local'), fixtureDeps('light', false));
    const casing = byId(layers, 'cr-local-you-casing');
    const line = byId(layers, 'cr-local-you-line');
    for (const spec of [casing, line]) {
      expect(spec.filter).toEqual(['match', ['id'], 101, true, 102, true, false]);
      expect(spec.layout['line-join']).toBe('miter');
      expect(spec.layout['line-cap']).toBe('butt');
    }
    expect(line.paint['line-dasharray']).toEqual([2.5, 1.5]);
    expect(byId(layers, 'cr-county-you-line').filter).toEqual(['==', ['id'], -1]);
    const tag = byId(layers, 'cr-you-tag');
    expect(tag.source).toBe('cr-overlay');
    expect(tag.sourceLayer).toBeNull();
    expect(tag.layout['icon-image']).toBe('map-box');
    expect(tag.layout['icon-text-fit']).toBe('both');
    expect(tag.layout['text-offset']).toEqual([0, -(36 / 2 + 4 + 4.5 / 2 + 2) / 12]);
    const label = byId(layers, 'cr-sel-label');
    expect(label.layout['text-offset']).toEqual([
      'case',
      ['==', ['get', 'below'], true],
      ['literal', [0, (44 / 2 + 4 + 4.5 / 2 + 2) / 12]],
      ['literal', [0, 0]],
    ]);
  });

  it('hover only where supported', () => {
    const without = buildLayers(stateNamed('local'), fixtureDeps('light', false));
    expect(without.some((spec) => spec.id.includes('-hover-'))).toBe(false);
    const withHover = buildLayers(stateNamed('local'), fixtureDeps('light', true));
    const hover = withHover.filter((spec) => spec.id.includes('-hover-'));
    expect(hover).toHaveLength(8);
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

  it('pins hidden and the pulse', () => {
    const hidden = buildLayers(stateNamed('pins-hidden'), fixtureDeps('light', true));
    for (const spec of hidden) {
      if (/^cr-(bubbles|pins)-\d-disc$/.test(spec.id)) {
        expect(spec.paint['circle-opacity'], spec.id).toBe(0);
        expect(spec.paint['circle-stroke-opacity'], spec.id).toBe(0);
        expect(spec.paint['circle-translate'], spec.id).toEqual([0, motion.distance.risePin]);
      }
      if (/^cr-bubbles-\d-count$/.test(spec.id)) {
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
          /^cr-(federal|state|local|county)-(fill-[ab]|line|nodata)$|^cr-outer-county$/.test(
            spec.id,
          );
        expect(value, `${spec.id} ${key}`).toEqual(
          crossfade ? { duration: motion.duration.fade, delay: 0 } : { duration: 0, delay: 0 },
        );
      }
    }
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

    const reveal = buildRevealLayers(2, tokens);
    expect(reveal.map((spec) => spec.id)).toEqual([
      'cr-mask',
      'cr-mask-edge',
      'cr-reveal-casing',
      'cr-reveal-line',
    ]);
    for (const spec of reveal.slice(2)) {
      expect(spec.source).toBe('cr-overlay');
      expect(spec.sourceLayer).toBeNull();
      expect(spec.before).toBe('anchor-line');
      expect(spec.layout).toEqual({ 'line-join': 'miter' });
      expect(spec.filter).toEqual([
        'all',
        ['==', ['get', 'kind'], 'reveal'],
        ['<=', ['get', 'order'], 2],
      ]);
    }
    expect(reveal[2]?.paint).toEqual({
      'line-color': tokens.lineCasing,
      'line-width': tokens.dims.selectionCasing,
    });
    expect(reveal[3]?.paint).toEqual({
      'line-color': tokens.selection,
      'line-width': tokens.dims.selectionLine,
    });
    // buildLayers draws the same two mask layers.
    const layers = buildLayers(stateNamed('federal'), fixtureDeps('light', true));
    expect(layers.filter((spec) => spec.source === 'cr-mask')).toEqual(mask);
  });

  it('interactive layers', () => {
    expect(interactiveLayerIds('county')).toEqual([
      'cr-pins-hit',
      'cr-bubbles-hit',
      'cr-county-fill-a',
      'cr-county-fill-b',
    ]);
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
