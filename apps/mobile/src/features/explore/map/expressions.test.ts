import { expression, featureFilter, latest } from '@maplibre/maplibre-gl-style-spec';
import type { Feature, StylePropertySpecification } from '@maplibre/maplibre-gl-style-spec';
import { mapThemeTokens } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import type { StyleExpression } from '@/platform/map';
import { level as levelColor } from '@/ui/tokens';
import type { ThemeName } from '@/ui/tokens';

import { NO_FILTER, RENT_PAID, fixtureMatch } from './__fixtures__/layer-states.fixtures';
import {
  FIXTURE_FILTER_KEYS,
  FIXTURE_OFFICE_TYPES,
  FIXTURE_SPRITE_NAMES,
  FIXTURE_TODAY,
  TILE_PROPERTY_FIXTURES,
} from './__fixtures__/tile-properties.fixtures';
import type { TilePropertyFixture } from './__fixtures__/tile-properties.fixtures';
import {
  bubbleTextExpression,
  dayExpression,
  idSetFilter,
  kindFilter,
  numberDiscSizeExpression,
  numberFilter,
  numberPaddingExpression,
  numberRadiusOf,
  numberTextLayout,
  pinColorExpression,
  pinFilter,
  pinIconExpression,
  pinIconSizeExpression,
  pinLevelOf,
  pinRadiusExpression,
  pinSizeFor,
  pinTypeOf,
  ringFilter,
  stateNameFilter,
} from './expressions';
import type { PinLevel, PinOfficeTypes, PinSize } from './expressions';
import { LEVEL_ORDER } from './layer-ids';
import type { MapLevel } from './layer-ids';
import { mapLevelTokens } from './level-tokens';
import { COHORTS, NO_DAY } from './map-constants';
import { matchCountOf } from './match-count';
import { FAR_MOVES, NAMED_NUMBERS, NO_FAR_NUMBER } from './state-names';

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
const RING_SIZES: readonly PinSize[] = ['medium', 'large'];

const NUMBER_SPEC: StylePropertySpecification = {
  type: 'number',
  'property-type': 'data-driven',
  expression: { interpolated: false, parameters: ['zoom', 'feature'] },
  transition: false,
};
const SPECS = {
  circleColor: latest.paint_circle['circle-color'],
  circleRadius: latest.paint_circle['circle-radius'],
  textField: latest.layout_symbol['text-field'],
  iconImage: latest.layout_symbol['icon-image'],
  iconSize: latest.layout_symbol['icon-size'],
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
function evaluate(value: string | number | StyleExpression, spec: unknown, at: Feature): unknown {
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

const NONE = fixtureMatch(NO_FILTER);
const FILTERED = fixtureMatch(RENT_PAID);
const TYPES: PinOfficeTypes = FIXTURE_OFFICE_TYPES;

/** All: each pin is of its own level. */
const EVERY: PinLevel = { chosen: null, narrowed: false };
/** A chosen level over tiles that carry no keys: pins of other levels stay. */
function on(chosen: MapLevel): PinLevel {
  return { chosen, narrowed: false };
}
/** A chosen level over tiles that count by level: every pin drawn stands for that level. */
function only(chosen: MapLevel): PinLevel {
  return { chosen, narrowed: true };
}

function typeOf(level: MapLevel): string {
  const type = TYPES.find((each) => each.level === level);
  if (type === undefined) throw new Error(`no fixture office type of level ${level}`);
  return type.id;
}

function fixtureSet(set: number): TilePropertyFixture {
  const fixture = TILE_PROPERTY_FIXTURES.find((entry) => entry.set === set);
  if (!fixture) throw new Error(`set ${String(set)} is missing`);
  return fixture;
}

/** What the map draws of a pin, for the golden file. */
function pinEntry(properties: Properties, chosen: MapLevel): Record<string, unknown> {
  const at = feature(properties, 1, 7);
  const tokens = mapThemeTokens('light');
  const ring = RING_SIZES.filter((size) =>
    passes(ringFilter(size, TYPES, on(chosen), NONE, null, FIXTURE_TODAY, null), at),
  );
  return {
    chosen,
    level: pinLevelOf(properties, TYPES, EVERY),
    light: hex(
      evaluate(
        pinColorExpression(TYPES, EVERY, mapLevelTokens('light').color),
        SPECS.circleColor,
        at,
      ),
    ),
    dark: hex(
      evaluate(
        pinColorExpression(TYPES, EVERY, mapLevelTokens('dark').color),
        SPECS.circleColor,
        at,
      ),
    ),
    radius: evaluate(pinRadiusExpression(TYPES, on(chosen), tokens.pin), SPECS.circleRadius, at),
    icon: imageName(
      evaluate(pinIconExpression(TYPES, EVERY, FIXTURE_SPRITE_NAMES), SPECS.iconImage, at),
    ),
    iconSize: evaluate(pinIconSizeExpression(TYPES, on(chosen), tokens.pin), SPECS.iconSize, at),
    ring: ring.length === 1 ? ring[0] : ring.length === 0 ? null : ring,
  };
}

describe('the name of a state', () => {
  const { dims } = mapThemeTokens('light');
  const layout = numberTextLayout(
    ['to-string', ['get', 'count']],
    ['get', 'count'],
    '#123456',
    dims,
  );
  const symbol = latest.layout_symbol;
  const stateAt = (st: string, name: string, count: number, kind = 'state'): Feature =>
    ({ type: 1, properties: { cluster: true, st, name, kind, count } }) as unknown as Feature;
  const read = (key: keyof typeof symbol, zoom: number, at: Feature): unknown => {
    const all: typeof layout = {
      ...layout,
      'icon-size': numberDiscSizeExpression(['get', 'count'], dims),
      'icon-padding': numberPaddingExpression(['get', 'count'], dims),
    };
    const parsed = expression.createExpression(all[key], 'test', symbol[key] as never);
    if (parsed.result !== 'success') throw new Error(parsed.value.map(String).join());
    return parsed.value.evaluate({ zoom }, at);
  };
  const written = (zoom: number, at: Feature): string => String(read('text-field', zoom, at));

  it('stands under its number only where both fit inside the state', () => {
    const texas = stateAt('TX', 'Texas', 10764);
    const kansas = stateAt('KS', 'Kansas', 7281);
    const florida = stateAt('FL', 'Florida', 1679);
    expect(written(3, texas)).toBe('10764\nTEXAS');
    expect(written(3, kansas)).toBe('7281');
    expect(written(4, kansas)).toBe('7281\nKANSAS');
    expect(written(4, florida)).toBe('1679');
    // The number of a county in the same state is a number and nothing else.
    expect(written(3, stateAt('TX', 'Travis County', 40, 'county'))).toBe('40');
    expect(written(5, texas)).toBe('10764');
  });

  it('moves disc and words together, whatever the size of the disc', () => {
    for (const count of [40, 995, 7281]) {
      const texas = stateAt('TX', 'Texas', count);
      const [x, y] = read('icon-offset', 3, texas) as [number, number];
      const size = Number(read('icon-size', 3, texas));
      expect([x * size, y * size].map(Math.round)).toEqual([0, -dims.numberRise]);
      expect((read('text-offset', 3, texas) as [number, number])[1]).toBeGreaterThan(0);
    }
    expect(read('icon-offset', 3, stateAt('KS', 'Kansas', 7281))).toEqual([0, 0]);
    expect(read('text-offset', 3, stateAt('KS', 'Kansas', 7281))).toEqual([0, 0]);
  });

  it('leaves the numbers of the far view room beside each other, each inside its own state', () => {
    const tennessee = stateAt('TN', 'Tennessee', 1500);
    const [x, y] = read('icon-offset', 3, tennessee) as [number, number];
    const size = Number(read('icon-size', 3, tennessee));
    expect([x * size, y * size].map(Math.round)).toEqual([...(FAR_MOVES['TN'] ?? [])]);
    const [right, down] = read('text-offset', 3, tennessee) as [number, number];
    expect([right * dims.labelSize, down * dims.labelSize]).toEqual([...(FAR_MOVES['TN'] ?? [])]);
    expect(written(3, tennessee)).toBe('1500');
    expect(read('icon-offset', 4, tennessee)).toEqual([0, 0]);
    // A state has one place for its number: beside the next one, or over its own name.
    const named = [...NAMED_NUMBERS[3].usual, ...Object.keys(NAMED_NUMBERS[3].moved)];
    expect(Object.keys(FAR_MOVES).filter((code) => named.includes(code))).toEqual([]);
    expect(Object.keys(FAR_MOVES).filter((code) => NO_FAR_NUMBER.includes(code))).toEqual([]);
  });

  it('has a box as wide as the disc with its keyline and the clear space, and no wider', () => {
    const imageHalf = 18;
    const room = dims.bubbleKeyline + dims.numberGap;
    for (const [zoom, radii] of [
      [3, [12, 14, 14]],
      [4, [12, 14, 17]],
    ] as const) {
      [40, 995, 7281].forEach((count, index) => {
        const at = stateAt('KS', 'Kansas', count);
        const radius = radii[index] ?? 0;
        expect(Number(read('icon-size', zoom, at)) * 12).toBeCloseTo(radius, 10);
        // Both map libraries size the box as one zoom further in.
        const box = Number(read('icon-size', zoom + 1, at)) * imageHalf;
        const { values } = read('icon-padding', zoom, at) as { values: number[] };
        expect(values.map((side) => Math.round((box + side) * 100) / 100)).toEqual(
          Array.from({ length: 4 }, () => radius + room),
        );
      });
    }
    // The numbers of counties and places stand as far apart as before.
    const county = stateAt('KS', 'Butler County', 310, 'county');
    expect((read('icon-padding', 5, county) as { values: number[] }).values).toEqual([0, 0, 0, 0]);
  });

  it('is not shown in the far view where its disc would lie on the neighbours', () => {
    const shown = (st: string, zoom: number): boolean =>
      featureFilter(numberFilter(NONE, null) as never, 'test').filter({ zoom }, stateAt(st, st, 1));
    expect(NO_FAR_NUMBER.map((st) => shown(st, 3))).toEqual([false, false, false]);
    expect(NO_FAR_NUMBER.map((st) => shown(st, 4))).toEqual([true, true, true]);
    expect(shown('MA', 3)).toBe(true);
  });

  it('stands alone from the zoom it fits inside the state', () => {
    const named = (st: string, zoom: number): boolean =>
      featureFilter(stateNameFilter() as never, 'test').filter({ zoom }, stateAt(st, st, 1));
    expect([4, 5].map((zoom) => named('KS', zoom))).toEqual([false, true]);
    expect([5, 6].map((zoom) => named('VT', zoom))).toEqual([false, true]);
    expect([7, 8].map((zoom) => named('RI', zoom))).toEqual([false, true]);
    expect([5, 13].map((zoom) => named('DC', zoom))).toEqual([false, false]);
  });
});

describe('expressions', () => {
  it('a pin takes the color of its level, in both themes', () => {
    for (const theme of THEMES) {
      const colors = mapLevelTokens(theme).color;
      for (const level of LEVEL_ORDER) {
        const at = feature({ cluster: false, top_type: typeOf(level) }, 1);
        expect(hex(evaluate(pinColorExpression(TYPES, EVERY, colors), SPECS.circleColor, at))).toBe(
          theme === 'light' ? levelColor[level].light : levelColor[level].dark,
        );
      }
    }
  });

  it('a pin of a type this build does not know takes the first level it holds an office of', () => {
    const colors = mapLevelTokens('light').color;
    const cases: readonly [Properties, MapLevel][] = [
      [{ top_type: 'not-a-type', 'l:f': 1, 'l:l': 4 }, 'federal'],
      [{ top_type: 'not-a-type', 'l:s': 2, 'l:c': 1 }, 'state'],
      [{ top_type: 'not-a-type', 'l:c': 1, 'l:x': 3 }, 'county'],
      [{ top_type: 'not-a-type', 'l:l': 1 }, 'local'],
      [{ top_type: 'not-a-type', 'l:x': 2 }, 'special'],
      [{ top_type: 'not-a-type' }, 'special'],
      [{}, 'special'],
    ];
    for (const [properties, level] of cases) {
      expect(pinLevelOf(properties, TYPES, EVERY), JSON.stringify(properties)).toBe(level);
      expect(
        hex(
          evaluate(
            pinColorExpression(TYPES, EVERY, colors),
            SPECS.circleColor,
            feature(properties, 1),
          ),
        ),
        JSON.stringify(properties),
      ).toBe(levelColor[level].light);
    }
    // With no office type at all, only the counts by level tell.
    expect(
      hex(
        evaluate(
          pinColorExpression([], EVERY, colors),
          SPECS.circleColor,
          feature({ 'l:c': 1 }, 1),
        ),
      ),
    ).toBe(levelColor.county.light);
  });

  it('pin sizes: large on the chosen level, medium on any other', () => {
    const tokens = mapThemeTokens('light');
    for (const chosen of LEVEL_ORDER) {
      for (const level of LEVEL_ORDER) {
        const properties = { top_type: typeOf(level) };
        const at = feature(properties, 1);
        const px = level === chosen ? tokens.pin.large : tokens.pin.medium;
        expect(
          evaluate(pinRadiusExpression(TYPES, on(chosen), tokens.pin), SPECS.circleRadius, at),
          `${chosen} ${level}`,
        ).toBe(px / 2);
        expect(
          evaluate(pinIconSizeExpression(TYPES, on(chosen), tokens.pin), SPECS.iconSize, at),
        ).toBeCloseTo((px * tokens.pin.glyphShare) / 24, 10);
        expect(pinSizeFor(properties, TYPES, on(chosen))).toBe(
          level === chosen ? 'large' : 'medium',
        );
      }
    }
    expect(tokens.pin.large / 2).toBe(18);
    expect(tokens.pin.medium / 2).toBe(14);
  });

  it('with All a pin is of its own level, and no level has larger pins', () => {
    const { pin } = mapThemeTokens('light');
    for (const level of LEVEL_ORDER) {
      const properties = { top_type: typeOf(level) };
      expect(pinLevelOf(properties, TYPES, EVERY)).toBe(level);
      expect(pinSizeFor(properties, TYPES, EVERY)).toBe('medium');
      expect(pinTypeOf(typeOf(level), TYPES, EVERY)).toBe(typeOf(level));
    }
    expect(pinRadiusExpression(TYPES, EVERY, pin)).toBe(pin.medium / 2);
    expect(pinIconSizeExpression(TYPES, EVERY, pin)).toBe((pin.medium * pin.glyphShare) / 24);
  });

  it('narrowed to a level, every pin has its color, its size and a glyph of it', () => {
    const { pin } = mapThemeTokens('light');
    const colors = mapLevelTokens('light').color;
    for (const chosen of LEVEL_ORDER) {
      expect(pinColorExpression(TYPES, only(chosen), colors)).toBe(levelColor[chosen].light);
      expect(pinRadiusExpression(TYPES, only(chosen), pin)).toBe(pin.large / 2);
      for (const level of LEVEL_ORDER) {
        // The tile names the place's largest office, which can be of another level.
        const properties = { cluster: false, top_type: typeOf(level) };
        const name = `${chosen} ${level}`;
        expect(pinLevelOf(properties, TYPES, only(chosen)), name).toBe(chosen);
        expect(pinSizeFor(properties, TYPES, only(chosen)), name).toBe('large');
        expect(pinTypeOf(typeOf(level), TYPES, only(chosen)), name).toBe(
          level === chosen ? typeOf(level) : null,
        );
        const icon = imageName(
          evaluate(
            pinIconExpression(TYPES, only(chosen), FIXTURE_SPRITE_NAMES),
            SPECS.iconImage,
            feature(properties, 1),
          ),
        );
        const own = TYPES.find((type) => type.id === typeOf(level))?.illustration;
        expect(icon, name).toBe(level === chosen ? own : `level-${chosen}`);
      }
      expect(pinIconExpression([], only(chosen), FIXTURE_SPRITE_NAMES)).toBe(`level-${chosen}`);
    }
  });

  it('narrowed to a level, the ring is of an office of that level', () => {
    const match = fixtureMatch({ ...NO_FILTER, level: 'local' });
    const at = (key: string): Feature =>
      feature(
        { cluster: false, top_type: typeOf('county'), d: FIXTURE_TODAY + 3, 'l:l': 1, [key]: 1 },
        1,
        7,
      );
    const ringed = (size: PinSize, key: string): boolean =>
      passes(ringFilter(size, TYPES, only('local'), match, null, FIXTURE_TODAY, null), at(key));
    expect(ringed('large', `t:${String(FIXTURE_TODAY + 10)}.l2112.1`)).toBe(true);
    expect(ringed('medium', `t:${String(FIXTURE_TODAY + 10)}.l2112.1`)).toBe(false);
    // The place's own soonest day is the county office's: it rings no local pin.
    expect(ringed('large', 'l:c')).toBe(false);
    expect(ringed('large', `t:${String(FIXTURE_TODAY + 10)}.c1101.2`)).toBe(false);
  });

  it("the deadline ring: 0 to 14 days away, on the ring of the pin's size", () => {
    const local = typeOf('local');
    const ringsOf = (properties: Properties, chosen: MapLevel, id = 7): PinSize[] =>
      RING_SIZES.filter((size) =>
        passes(
          ringFilter(size, TYPES, on(chosen), NONE, null, FIXTURE_TODAY, null),
          feature(properties, 1, id),
        ),
      );
    const pin = (days: number | null): Properties => ({
      cluster: false,
      top_type: local,
      ...(days === null ? {} : { d: FIXTURE_TODAY + days }),
    });
    expect(ringsOf(pin(0), 'local')).toEqual(['large']);
    expect(ringsOf(pin(14), 'local')).toEqual(['large']);
    expect(ringsOf(pin(14), 'county')).toEqual(['medium']);
    expect(ringsOf(pin(15), 'local')).toEqual([]);
    expect(ringsOf(pin(-1), 'local')).toEqual([]);
    expect(ringsOf(pin(null), 'local')).toEqual([]);
    expect(ringsOf({ ...pin(3), cluster: true }, 'local')).toEqual([]);

    // The chosen issue's own day is read in place of the place's.
    const issue = { ...pin(40), 'd:rent-housing': FIXTURE_TODAY + 5 };
    const at = feature(issue, 1, 7);
    expect(
      passes(
        ringFilter('large', TYPES, on('local'), NONE, 'rent-housing', FIXTURE_TODAY, null),
        at,
      ),
    ).toBe(true);
    expect(
      passes(ringFilter('large', TYPES, on('local'), NONE, null, FIXTURE_TODAY, null), at),
    ).toBe(false);
    expect(evaluate(dayExpression('climate'), NUMBER_SPEC, at)).toBe(NO_DAY);

    // The selected place has a marker of its own, and a place the filters leave out has no ring.
    expect(passes(ringFilter('large', TYPES, on('local'), NONE, null, FIXTURE_TODAY, 7), at)).toBe(
      false,
    );
    // Under a filter the ring is of a matching office's own day, which the tile counts by profile.
    const matching = { ...pin(3), 'c:l2112.1': 2, [`t:${String(FIXTURE_TODAY + 10)}.l2112.1`]: 1 };
    expect(
      passes(
        ringFilter('large', TYPES, on('local'), FILTERED, null, FIXTURE_TODAY, null),
        feature(matching, 1, 7),
      ),
    ).toBe(true);
    expect(
      passes(
        ringFilter('large', TYPES, on('local'), FILTERED, null, FIXTURE_TODAY, null),
        feature({ ...pin(3), 'c:l2112.1': 2 }, 1, 7),
      ),
    ).toBe(false);
    expect(
      passes(
        ringFilter('large', TYPES, on('local'), FILTERED, null, FIXTURE_TODAY, null),
        feature(pin(3), 1, 7),
      ),
    ).toBe(false);
  });

  it('bubble text', () => {
    const dims = mapThemeTokens('light').dims;
    const counts = [7, 99, 100, 999, 1000, 12499, 12500];
    const texts = ['7', '99', '100', '999', '1K', '12K', '13K'];
    const radii = [12, 12, 14, 14, 17, 17, 17];
    counts.forEach((count, index) => {
      const at = feature({ count }, 1);
      expect(text(evaluate(bubbleTextExpression(NONE.office, 'K'), SPECS.textField, at))).toBe(
        texts[index],
      );
      // The sprite's dot has a radius of 12 at size 1.
      const size = evaluate(numberDiscSizeExpression(NONE.office, dims), SPECS.iconSize, at);
      expect(Number(size) * 12).toBeCloseTo(radii[index] ?? 0, 10);
      expect(numberRadiusOf(count, dims, 4)).toBe((radii[index] ?? 0) + dims.bubbleKeyline);
      // With the whole country in view no disc is larger than one of three digits.
      expect(numberRadiusOf(count, dims, 3.9)).toBe(
        Math.min(radii[index] ?? 0, dims.bubbleRadius3) + dims.bubbleKeyline,
      );
    });
  });

  it('a bubble under a filter counts the offices that pass it', () => {
    const cluster = fixtureSet(29);
    // Only the local profile with pay of the second band and the rent issue passes.
    const properties = { ...cluster.properties, 'c:l0000.1': 300, 'c:l2112.1': 41, 'c:c1101.2': 9 };
    const at = feature(properties, 1, cluster.id);
    expect(FILTERED.active).toBe(true);
    expect(text(evaluate(bubbleTextExpression(FILTERED.office, 'K'), SPECS.textField, at))).toBe(
      '41',
    );
    expect(matchCountOf(properties, RENT_PAID, FIXTURE_FILTER_KEYS, FIXTURE_TODAY)).toBe(41);
    expect(text(evaluate(bubbleTextExpression(NONE.office, 'K'), SPECS.textField, at))).toBe('13K');
    expect(matchCountOf(properties, NO_FILTER, FIXTURE_FILTER_KEYS, FIXTURE_TODAY)).toBe(12500);
  });

  it('glyph names', () => {
    const at = fixtureFeature(fixtureSet(30));
    const iconOf = (types: PinOfficeTypes): string =>
      imageName(
        evaluate(pinIconExpression(types, EVERY, FIXTURE_SPRITE_NAMES), SPECS.iconImage, at),
      );

    expect(iconOf(TYPES)).toBe('city-council');
    expect(
      iconOf([{ id: 'city-council', illustration: 'not-in-the-sprite', level: 'local' }]),
    ).toBe('map-dot');
    expect(pinIconExpression([], EVERY, FIXTURE_SPRITE_NAMES)).toBe('map-dot');

    // Grouped by illustration, groups and ids sorted, only illustrations the sprite holds.
    expect(
      pinIconExpression(
        [
          { id: 'b-office', illustration: 'mayor', level: 'local' },
          { id: 'z-office', illustration: 'congress', level: 'federal' },
          { id: 'a-office', illustration: 'mayor', level: 'local' },
          { id: 'x-office', illustration: 'not-in-the-sprite', level: 'county' },
        ],
        EVERY,
        FIXTURE_SPRITE_NAMES,
      ),
    ).toEqual([
      'match',
      ['get', 'top_type'],
      ['z-office'],
      'congress',
      ['a-office', 'b-office'],
      'mayor',
      'map-dot',
    ]);
  });

  it('with no filter every pin and bubble is drawn; under one, only those with a match', () => {
    const fixture = fixtureSet(25);
    const cohort = fixture.id % COHORTS;
    const asBubble = fixtureFeature(fixture, { cluster: true });
    const asPin = fixtureFeature(fixture, { cluster: false });

    expect(passes(numberFilter(NONE, null), asBubble)).toBe(true);
    // The chosen place's own number is left out: its list says it.
    const numbered = fixtureFeature(fixture, { cluster: true, district_id: 'fixture-district-9' });
    expect(passes(numberFilter(NONE, 'fixture-district-8'), numbered)).toBe(true);
    expect(passes(numberFilter(NONE, 'fixture-district-9'), numbered)).toBe(false);
    expect(passes(numberFilter(NONE, 'fixture-district-9'), asBubble)).toBe(true);
    expect(passes(numberFilter(NONE, null), asPin)).toBe(false);
    expect(passes(pinFilter(NONE, cohort, null), asPin)).toBe(true);
    expect(passes(pinFilter(NONE, null, null), asPin)).toBe(true);
    expect(passes(pinFilter(NONE, cohort, null), asBubble)).toBe(false);
    // Another cohort and the selected place are left out; the hit layer keeps the selected place.
    expect(passes(pinFilter(NONE, (cohort + 1) % COHORTS, null), asPin)).toBe(false);
    expect(passes(pinFilter(NONE, cohort, fixture.id), asPin)).toBe(false);
    expect(passes(pinFilter(NONE, null, fixture.id), asPin)).toBe(true);

    expect(passes(numberFilter(FILTERED, null), asBubble)).toBe(false);
    expect(passes(pinFilter(FILTERED, cohort, null), asPin)).toBe(false);
    expect(passes(pinFilter(FILTERED, null, null), asPin)).toBe(false);
    const match = { 'c:l2112.1': 1 };
    expect(
      passes(numberFilter(FILTERED, null), fixtureFeature(fixture, { cluster: true, ...match })),
    ).toBe(true);
    expect(
      passes(
        pinFilter(FILTERED, cohort, null),
        fixtureFeature(fixture, { cluster: false, ...match }),
      ),
    ).toBe(true);
    expect(
      passes(
        pinFilter(FILTERED, null, null),
        fixtureFeature(fixture, { cluster: false, ...match }),
      ),
    ).toBe(true);
  });

  it('kinds: the kinds named, and a feature of a tile made before kinds were written', () => {
    const counties = kindFilter(['county']);
    expect(passes(counties, feature({ kind: 'county' }))).toBe(true);
    expect(passes(counties, feature({}))).toBe(true);
    expect(passes(counties, feature({ kind: 'court' }))).toBe(false);
    expect(passes(counties, feature({ kind: 'other' }))).toBe(false);
    const places = kindFilter(['city', 'township']);
    expect(passes(places, feature({ kind: 'township' }))).toBe(true);
    expect(passes(places, feature({ kind: 'school' }))).toBe(false);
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

  it('golden pins', async () => {
    const entries = LEVEL_ORDER.flatMap((level) => [
      pinEntry({ cluster: false, top_type: typeOf(level), d: FIXTURE_TODAY + 3 }, 'county'),
      pinEntry({ cluster: false, top_type: typeOf(level) }, level),
    ]);
    await expectGolden('map-expressions.json', `${JSON.stringify(entries, null, 2)}\n`);
  });
});
