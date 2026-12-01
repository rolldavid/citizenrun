import { expression, featureFilter, latest } from '@maplibre/maplibre-gl-style-spec';
import type { Feature, StylePropertySpecification } from '@maplibre/maplibre-gl-style-spec';
import { MAP_LEGEND, mapThemeTokens } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import type { StyleExpression } from '@/platform/map';
import { color, mapRamp } from '@/ui/tokens';
import type { ThemeName } from '@/ui/tokens';

import { fixtureDeps } from './__fixtures__/layer-states.fixtures';
import {
  FIXTURE_OFFICE_TYPES,
  FIXTURE_SPRITE_NAMES,
  FIXTURE_TODAY,
  TILE_PROPERTY_FIXTURES,
} from './__fixtures__/tile-properties.fixtures';
import type { TilePropertyFixture } from './__fixtures__/tile-properties.fixtures';
import {
  bubbleFilter,
  bubbleRadiusExpression,
  bubbleTextExpression,
  bucketOf,
  colorExpression,
  countExpression,
  idSetFilter,
  noDataFilter,
  pinFilter,
  pinIconColorExpression,
  pinIconExpression,
  pinIconSizeExpression,
  pinRadiusExpression,
  pinSizeFor,
  rampFor,
  ringFilter,
  valueExpression,
} from './expressions';
import type { PinSize } from './expressions';
import type { ColorSlot, MapColorMode, MapMetric } from './layers';
import { COHORTS } from './map-constants';

// The motion entry loads Reanimated, which a test without a DOM cannot import. The layer module reads
// only its duration tokens, so the entry is replaced by those tokens alone.
vi.mock('@/ui/motion', async () => {
  const { motion } = await import('@citizenrun/shared');
  return { motion };
});

type Properties = Readonly<Record<string, unknown>>;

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

const GLOBALS = { zoom: 14 };
const THEMES: readonly ThemeName[] = ['light', 'dark'];
const METRICS: readonly MapMetric[] = ['opportunity', 'ease', 'pay', 'deadline'];
const MINE: MapColorMode = { kind: 'mine', issueIds: ['rent-housing', 'climate', 'schools'] };
const ALL: MapColorMode = { kind: 'all' };
const RING_SIZES: readonly PinSize[] = ['small', 'medium', 'large'];
const T_DAYS = MAP_LEGEND.deadlineDays;

const NUMBER_SPEC: StylePropertySpecification = {
  type: 'number',
  'property-type': 'data-driven',
  expression: { interpolated: false, parameters: ['zoom', 'feature'] },
  transition: false,
};
const SPECS = {
  fillColor: latest.paint_fill['fill-color'],
  circleRadius: latest.paint_circle['circle-radius'],
  textField: latest.layout_symbol['text-field'],
  iconImage: latest.layout_symbol['icon-image'],
  iconSize: latest.layout_symbol['icon-size'],
  iconColor: latest.paint_symbol['icon-color'],
} as const;

function feature(properties: Properties, type: 1 | 3 = 3, id = 1): Feature {
  return { type, id, properties };
}

function fixtureFeature(fixture: TilePropertyFixture, extra: Properties = {}): Feature {
  return feature(
    { ...fixture.properties, ...extra },
    fixture.geometryType === 'Point' ? 1 : 3,
    fixture.id,
  );
}

/** Evaluates an expression with the style specification's evaluator, as both map libraries would. */
function evaluate(value: StyleExpression, spec: unknown, at: Feature): unknown {
  const parsed = expression.createExpression(value, 'test', spec as StylePropertySpecification);
  if (parsed.result !== 'success') {
    throw new Error(parsed.value.map((error) => `${error.key}: ${error.message}`).join('; '));
  }
  return parsed.value.evaluate(GLOBALS, at);
}

function passes(filter: StyleExpression, at: Feature): boolean {
  return featureFilter(filter as never, 'test').filter(GLOBALS, at);
}

function hex(value: unknown): string {
  const rgb = (value as { rgb: readonly number[] }).rgb;
  return `#${rgb
    .slice(0, 3)
    .map((channel) =>
      Math.round(channel * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase()}`;
}

function text(value: unknown): string {
  return (value as { sections: readonly { text: string }[] }).sections
    .map((section) => section.text)
    .join('');
}

function imageName(value: unknown): string {
  return (value as { name: string }).name;
}

function issueMode(issueId: string): MapColorMode {
  return { kind: 'issue', issueId };
}

function colorOf(slot: ColorSlot, theme: ThemeName, at: Feature): string {
  return hex(
    evaluate(colorExpression(slot, fixtureDeps(theme, true), FIXTURE_TODAY), SPECS.fillColor, at),
  );
}

function metricEntry(mode: MapColorMode, at: Feature): Record<string, unknown> {
  const entry: Record<string, unknown> = {};
  for (const metric of METRICS) {
    const slot: ColorSlot = { mode, metric };
    entry[metric] = {
      value: evaluate(valueExpression(metric, mode, FIXTURE_TODAY, T_DAYS), NUMBER_SPEC, at),
      light: colorOf(slot, 'light', at),
      dark: colorOf(slot, 'dark', at),
      noData: passes(noDataFilter(slot, FIXTURE_TODAY, T_DAYS), at),
    };
  }
  return entry;
}

function modesOf(fixture: TilePropertyFixture): Record<'issue' | 'mine' | 'all', MapColorMode> {
  return { issue: issueMode(fixture.issueId), mine: MINE, all: ALL };
}

function goldenEntry(fixture: TilePropertyFixture): Record<string, unknown> {
  const at = fixtureFeature(fixture);
  const modes = modesOf(fixture);
  const entry: Record<string, unknown> = { set: fixture.set };
  for (const [name, mode] of Object.entries(modes)) entry[name] = metricEntry(mode, at);
  const cohort = fixture.id % COHORTS;
  if (fixture.kind === 'cluster') {
    const bubble: Record<string, unknown> = {};
    for (const [name, mode] of Object.entries(modes)) {
      const n = countExpression(mode);
      bubble[name] = {
        visible: passes(bubbleFilter(mode, cohort), at),
        text: text(evaluate(bubbleTextExpression(n, 'K'), SPECS.textField, at)),
        radius: evaluate(
          bubbleRadiusExpression(n, mapThemeTokens('light').dims),
          SPECS.circleRadius,
          at,
        ),
      };
    }
    entry.bubble = bubble;
  }
  if (fixture.kind === 'place') {
    const pin: Record<string, unknown> = {};
    for (const [name, mode] of Object.entries(modes)) {
      const vo = valueExpression('opportunity', mode, FIXTURE_TODAY, T_DAYS);
      const tokens = mapThemeTokens('light');
      const ring = RING_SIZES.filter((size) =>
        passes(ringFilter(size, mode, FIXTURE_TODAY, null), at),
      );
      pin[name] = {
        visible: passes(pinFilter(mode, cohort, null), at),
        radius: evaluate(pinRadiusExpression(vo, tokens.pin), SPECS.circleRadius, at),
        icon: imageName(
          evaluate(
            pinIconExpression(vo, FIXTURE_OFFICE_TYPES, FIXTURE_SPRITE_NAMES),
            SPECS.iconImage,
            at,
          ),
        ),
        iconSize: evaluate(pinIconSizeExpression(vo, tokens.pin), SPECS.iconSize, at),
        iconColor: {
          light: hex(
            evaluate(pinIconColorExpression(vo, mapThemeTokens('light')), SPECS.iconColor, at),
          ),
          dark: hex(
            evaluate(pinIconColorExpression(vo, mapThemeTokens('dark')), SPECS.iconColor, at),
          ),
        },
        ring: ring.length === 1 ? ring[0] : ring.length === 0 ? null : ring,
      };
    }
    entry.pin = pin;
  }
  return entry;
}

describe('expressions', () => {
  it("07b's worked values", () => {
    const wages = issueMode('wages-workers');
    const opportunity: ColorSlot = { mode: wages, metric: 'opportunity' };
    const deadline: ColorSlot = { mode: wages, metric: 'deadline' };
    const light = color.light;
    const ramp = mapRamp['wages-workers'].light;
    const neutral = mapRamp.neutral.light;

    const scored = feature({ 'o:wages-workers': 3, o: 4, n: 6 });
    expect(colorOf(opportunity, 'light', scored)).toBe(ramp[3]);
    expect(passes(noDataFilter(opportunity, FIXTURE_TODAY, T_DAYS), scored)).toBe(false);

    const otherIssue = feature({ o: 2, n: 4 });
    expect(colorOf(opportunity, 'light', otherIssue)).toBe(light.mapLand);
    expect(passes(noDataFilter(opportunity, FIXTURE_TODAY, T_DAYS), otherIssue)).toBe(false);

    const noData = feature({ n: 3 });
    expect(colorOf(opportunity, 'light', noData)).toBe(light.mapNoData);
    expect(passes(noDataFilter(opportunity, FIXTURE_TODAY, T_DAYS), noData)).toBe(true);

    expect(colorOf({ mode: ALL, metric: 'opportunity' }, 'light', feature({ o: 4, n: 6 }))).toBe(
      neutral[4],
    );

    const sevenDays = feature({ 'd:wages-workers': 20889, d: 20885 });
    expect(
      evaluate(valueExpression('deadline', wages, FIXTURE_TODAY, T_DAYS), NUMBER_SPEC, sevenDays),
    ).toBe(4);
    expect(colorOf(deadline, 'light', sevenDays)).toBe(ramp[4]);
    const eightDays = feature({ 'd:wages-workers': 20890, d: 20885 });
    expect(
      evaluate(valueExpression('deadline', wages, FIXTURE_TODAY, T_DAYS), NUMBER_SPEC, eightDays),
    ).toBe(3);
    expect(colorOf(deadline, 'light', eightDays)).toBe(ramp[3]);
    const passed = feature({ 'd:wages-workers': 20881, d: 20881 });
    expect(colorOf(deadline, 'light', passed)).toBe(light.mapLand);

    const mineEase: ColorSlot = {
      mode: { kind: 'mine', issueIds: ['climate', 'schools'] },
      metric: 'ease',
    };
    expect(colorOf(mineEase, 'light', feature({ 'e:climate': 1, 'e:schools': 4, e: 4 }))).toBe(
      neutral[4],
    );
  });

  it('expressions agree on fixture properties', async () => {
    expect(TILE_PROPERTY_FIXTURES).toHaveLength(30);
    const actual = { today: FIXTURE_TODAY, sets: TILE_PROPERTY_FIXTURES.map(goldenEntry) };
    await expectGolden('map-expressions.json', `${JSON.stringify(actual, null, 2)}\n`);
  });

  it('the TypeScript mirror agrees', () => {
    const radiusOf: Record<number, PinSize> = { 10: 'small', 14: 'medium', 18: 'large' };
    const pin = mapThemeTokens('light').pin;
    for (const fixture of TILE_PROPERTY_FIXTURES) {
      const at = fixtureFeature(fixture);
      for (const mode of Object.values(modesOf(fixture))) {
        for (const metric of METRICS) {
          const evaluated = evaluate(
            valueExpression(metric, mode, FIXTURE_TODAY, T_DAYS),
            NUMBER_SPEC,
            at,
          );
          expect(
            bucketOf(fixture.properties, metric, mode, FIXTURE_TODAY, T_DAYS),
            `${String(fixture.set)} ${metric}`,
          ).toBe(evaluated);
        }
        const vo = valueExpression('opportunity', mode, FIXTURE_TODAY, T_DAYS);
        const radius = evaluate(pinRadiusExpression(vo, pin), SPECS.circleRadius, at) as number;
        expect(pinSizeFor(fixture.properties, mode)).toBe(radiusOf[radius]);
      }
    }
    const place = TILE_PROPERTY_FIXTURES.find((fixture) => fixture.set === 30);
    expect(place && pinSizeFor(place.properties, issueMode('rent-housing'))).toBe('medium');
  });

  it('deadline buckets at every edge', () => {
    const daysLeft = [-1, 0, 7, 8, 14, 15, 30, 31, 60, 61, 400];
    const buckets = [-1, 4, 4, 3, 3, 2, 2, 1, 1, 0, 0];
    daysLeft.forEach((left, index) => {
      const properties = { d: FIXTURE_TODAY + left, 'd:climate': FIXTURE_TODAY + left };
      for (const mode of [ALL, issueMode('climate')]) {
        const value = evaluate(
          valueExpression('deadline', mode, FIXTURE_TODAY, T_DAYS),
          NUMBER_SPEC,
          feature(properties),
        );
        expect(value, `${String(left)} days`).toBe(buckets[index]);
        expect(bucketOf(properties, 'deadline', mode, FIXTURE_TODAY, T_DAYS)).toBe(buckets[index]);
      }
    });
    for (const mode of [ALL, issueMode('climate'), MINE]) {
      const missing = feature({ n: 1 });
      expect(
        evaluate(valueExpression('deadline', mode, FIXTURE_TODAY, T_DAYS), NUMBER_SPEC, missing),
      ).toBe(-1);
      expect(bucketOf({ n: 1 }, 'deadline', mode, FIXTURE_TODAY, T_DAYS)).toBe(-1);
    }
  });

  it('pin sizes', () => {
    const tokens = mapThemeTokens('light');
    const vo: StyleExpression = ['get', 'vo'];
    const radii = [10, 10, 10, 14, 14, 18];
    const sizes = [0.5, 0.5, 0.5, 0.7, 0.7, 0.9];
    [-1, 0, 1, 2, 3, 4].forEach((bucket, index) => {
      const at = feature({ vo: bucket }, 1);
      expect(evaluate(pinRadiusExpression(vo, tokens.pin), SPECS.circleRadius, at)).toBe(
        radii[index],
      );
      expect(evaluate(pinIconSizeExpression(vo, tokens.pin), SPECS.iconSize, at)).toBeCloseTo(
        sizes[index] ?? Number.NaN,
        10,
      );
    });
  });

  it('bubble text', () => {
    const dims = mapThemeTokens('light').dims;
    const n: StyleExpression = ['get', 'count'];
    const counts = [7, 99, 100, 999, 1000, 12499, 12500];
    const texts = ['7', '99', '100', '999', '1K', '12K', '13K'];
    const radii = [12, 12, 14, 14, 17, 17, 17];
    counts.forEach((count, index) => {
      const at = feature({ count }, 1);
      expect(text(evaluate(bubbleTextExpression(n, 'K'), SPECS.textField, at))).toBe(texts[index]);
      expect(evaluate(bubbleRadiusExpression(n, dims), SPECS.circleRadius, at)).toBe(radii[index]);
    });
  });

  it('glyph names', () => {
    const place = TILE_PROPERTY_FIXTURES.find((fixture) => fixture.set === 30);
    if (!place) throw new Error('set 30 is missing');
    const vo = valueExpression('opportunity', issueMode('rent-housing'), FIXTURE_TODAY, T_DAYS);
    const at = fixtureFeature(place);
    const iconOf = (types: readonly { id: string; illustration: string }[]): string =>
      imageName(evaluate(pinIconExpression(vo, types, FIXTURE_SPRITE_NAMES), SPECS.iconImage, at));

    expect(iconOf(FIXTURE_OFFICE_TYPES)).toBe('city-council');
    expect(iconOf([{ id: 'city-council', illustration: 'not-in-the-sprite' }])).toBe('map-dot');
    const none = pinIconExpression(vo, [], FIXTURE_SPRITE_NAMES);
    expect(none[4]).toBe('map-dot');
    expect(iconOf([])).toBe('map-dot');

    // Grouped by illustration, groups and ids sorted, only illustrations the sprite holds.
    const grouped = pinIconExpression(
      vo,
      [
        { id: 'b-office', illustration: 'mayor' },
        { id: 'z-office', illustration: 'congress' },
        { id: 'a-office', illustration: 'mayor' },
        { id: 'x-office', illustration: 'not-in-the-sprite' },
      ],
      FIXTURE_SPRITE_NAMES,
    );
    expect(grouped[4]).toEqual([
      'match',
      ['get', 'top_type'],
      ['z-office'],
      'congress',
      ['a-office', 'b-office'],
      'mayor',
      'map-dot',
    ]);
    // A small pin draws the dot whatever its office type.
    expect(
      imageName(
        evaluate(
          pinIconExpression(vo, FIXTURE_OFFICE_TYPES, FIXTURE_SPRITE_NAMES),
          SPECS.iconImage,
          feature({ top_type: 'city-council', 'o:rent-housing': 1 }, 1),
        ),
      ),
    ).toBe('map-dot');
  });

  it('issue mode hides pins and bubbles elsewhere', () => {
    const fixture = TILE_PROPERTY_FIXTURES.find((entry) => entry.set === 25);
    if (!fixture) throw new Error('set 25 is missing');
    const cohort = fixture.id % COHORTS;
    const asBubble = fixtureFeature(fixture, { cluster: true });
    const asPin = fixtureFeature(fixture, { cluster: false });
    const rent = issueMode('rent-housing');

    expect(passes(bubbleFilter(rent, cohort), asBubble)).toBe(false);
    expect(passes(bubbleFilter(rent, null), asBubble)).toBe(false);
    expect(passes(pinFilter(rent, cohort, null), asPin)).toBe(false);
    expect(passes(pinFilter(rent, null, null), asPin)).toBe(false);
    expect(passes(pinFilter(MINE, cohort, null), asPin)).toBe(false);

    expect(passes(bubbleFilter(ALL, cohort), asBubble)).toBe(true);
    expect(passes(bubbleFilter(ALL, null), asBubble)).toBe(true);
    expect(passes(pinFilter(ALL, cohort, null), asPin)).toBe(true);
    expect(passes(pinFilter(ALL, null, null), asPin)).toBe(true);
    // Another cohort and the selected place are left out.
    expect(passes(pinFilter(ALL, (cohort + 1) % COHORTS, null), asPin)).toBe(false);
    expect(passes(pinFilter(ALL, cohort, fixture.id), asPin)).toBe(false);
    expect(passes(pinFilter(ALL, null, fixture.id), asPin)).toBe(true);
  });

  it('id sets', () => {
    expect(idSetFilter([])).toEqual(['==', ['id'], -1]);
    expect(idSetFilter([101, 102])).toEqual(['match', ['id'], 101, true, 102, true, false]);
    expect(idSetFilter([101])).toEqual(['match', ['id'], 101, true, false]);
    expect(idSetFilter([101, 101, 102])).toEqual(idSetFilter([101, 102]));
    expect(passes(idSetFilter([101, 102]), feature({}, 3, 101))).toBe(true);
    expect(passes(idSetFilter([101, 102]), feature({}, 3, 103))).toBe(false);
    expect(passes(idSetFilter([]), feature({}, 3, 101))).toBe(false);
  });

  it('an unknown issue uses the neutral ramp', () => {
    for (const theme of THEMES) {
      const tokens = mapThemeTokens(theme);
      expect(rampFor({ kind: 'issue', issueId: 'not-an-issue' }, tokens)).toBe(tokens.neutralRamp);
      expect(rampFor(issueMode('climate'), tokens)).toBe(tokens.ramp.climate);
      expect(rampFor(MINE, tokens)).toBe(tokens.neutralRamp);
      expect(rampFor(ALL, tokens)).toBe(tokens.neutralRamp);
      const at = feature({ 'o:not-an-issue': 2, o: 2 });
      expect(colorOf({ mode: issueMode('not-an-issue'), metric: 'opportunity' }, theme, at)).toBe(
        mapRamp.neutral[theme][2],
      );
    }
  });
});
