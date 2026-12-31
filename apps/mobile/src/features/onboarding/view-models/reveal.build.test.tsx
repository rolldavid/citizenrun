import { MAP_LEGEND } from '@citizenrun/shared';
import type { Level, MapMeta, ViewerDistrict } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import {
  FIXTURE_REVEAL_APPROXIMATE,
  FIXTURE_REVEAL_DISTRICTS,
  fixtureLocationResult,
} from './__fixtures__/reveal-districts';
import { REVEAL_LEVEL_ORDER, buildDistrictReveal, revealRows } from './reveal.build';

// The explore feature's index, which the reveal reads, also exports its screens and its map, so
// this file runs where React Native's web build loads. react-native-safe-area-context 5.11.1 and
// react-native-svg 15.16.0 name their CommonJS builds as `main`, which load the phone files; the module
// builds are the ones that run on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module only the app's bundler provides on the web;
// nothing here draws.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing here loads an asset');
  },
}));

const noop = (): void => undefined;
const NO_META = { status: 'loading', data: null } as const;

/** An exact district whose outline box is `side` by `side` metres; no outline when side is null. */
function district(name: string, level: Level, side: number | null, n: number): ViewerDistrict {
  return {
    district: {
      id: `01890000-0000-7000-8000-${String(400 + n).padStart(12, '0')}`,
      tileId: 400 + n,
      name,
      level,
      geometryQuality: 'exact',
    },
    approximate: false,
    outline:
      side === null
        ? null
        : {
            svg: 'M0 0 L1000 0 L1000 1000 L0 1000 Z',
            bbox: [-8_783_000, 4_300_000, -8_783_000 + side, 4_300_000 + side],
          },
    labelPoint: null,
  };
}

function rowNames(districts: readonly ViewerDistrict[]): string[] {
  return revealRows(fixtureLocationResult(districts, 1, 'exact')).map((row) => row.name);
}

const META: MapMeta = {
  tileVersion: 'ab12cd34',
  styles: {
    light: 'https://api.example.test/map/style-light.json',
    dark: 'https://api.example.test/map/style-dark.json',
  },
  sources: [
    {
      id: 'cr-offices',
      layer: 'offices',
      level: null,
      minzoom: 3,
      maxzoom: 14,
      tiles: 'https://api.example.test/tiles/ab12cd34/offices/{z}/{x}/{y}.pbf',
    },
  ],
  clusterBelowZoom: 11,
  legend: {
    opportunity: [...MAP_LEGEND.opportunity],
    ease: [...MAP_LEGEND.ease],
    payBandsCents: [...MAP_LEGEND.payBandsCents],
    deadlineDays: [...MAP_LEGEND.deadlineDays],
  },
};

describe('buildDistrictReveal', () => {
  it('draws only exact districts with an outline', () => {
    const noOutline = district('Fixture Unmapped District', 'local', null, 1);
    const result = fixtureLocationResult(
      [...FIXTURE_REVEAL_DISTRICTS, ...FIXTURE_REVEAL_APPROXIMATE, noOutline],
      38,
      'exact',
    );
    const reveal = buildDistrictReveal(result, NO_META, noop);
    expect(reveal.districts).toHaveLength(14);
    expect(reveal.districts.every((each) => each.exact && each.outline !== null)).toBe(true);
    const approximateIds = FIXTURE_REVEAL_APPROXIMATE.map((item) => item.district.id);
    expect(reveal.districts.some((each) => approximateIds.includes(each.districtId))).toBe(false);
    // Rows: the fourteen and the one without an outline; never an approximate district.
    expect(reveal.rows).toHaveLength(15);
    expect(reveal.rows.some((row) => approximateIds.includes(row.id))).toBe(false);
  });

  it('tells the number of a body from the number of its district', () => {
    expect(rowNames([district('Fire District 1 District 1', 'local', 1, 1)])).toEqual([
      'Fire District 1, District 1',
    ]);
  });

  it('orders rows smallest first', () => {
    expect(
      rowNames([
        district('Fixture Nine', 'local', 3, 1),
        district('Fixture One', 'local', 1, 2),
        district('Fixture Four', 'local', 2, 3),
      ]),
    ).toEqual(['Fixture One', 'Fixture Four', 'Fixture Nine']);
    expect(
      rowNames([
        district('Fixture County', 'county', 2, 1),
        district('Fixture Town', 'local', 2, 2),
      ]),
    ).toEqual(['Fixture Town', 'Fixture County']);
    // Code-unit order: an upper-case letter comes before every lower-case one.
    expect(
      rowNames([
        district('Fixture b', 'local', 2, 1),
        district('Fixture a', 'local', 2, 2),
        district('Fixture Z', 'local', 2, 3),
      ]),
    ).toEqual(['Fixture Z', 'Fixture a', 'Fixture b']);
  });

  it('rows without an outline follow', () => {
    expect(
      rowNames([
        district('Fixture Congress', 'federal', null, 1),
        district('Fixture State', 'state', null, 2),
        district('Fixture Big', 'federal', 100, 3),
        district('Fixture Small', 'local', 1, 4),
      ]),
    ).toEqual(['Fixture Small', 'Fixture Big', 'Fixture State', 'Fixture Congress']);
  });

  it('counts come from the answer', () => {
    const result = {
      ...fixtureLocationResult(
        [...FIXTURE_REVEAL_DISTRICTS, ...FIXTURE_REVEAL_APPROXIMATE],
        38,
        'exact',
      ),
      // Not the number of districts given: the map never computes a count.
      exactDistrictCount: 17,
      officeCount: 41,
    };
    const reveal = buildDistrictReveal(result, NO_META, noop);
    expect(reveal.exactDistrictCount).toBe(17);
    expect(reveal.officeCount).toBe(41);
    expect(reveal.mayInclude.map((row) => [row.name, row.level])).toEqual([
      ['Fixture Fire District', 'special'],
      ['Fixture Library District', 'special'],
    ]);
  });

  it('approximate precision', () => {
    const approx = fixtureLocationResult(FIXTURE_REVEAL_DISTRICTS, 38, 'approx');
    expect(buildDistrictReveal(approx, NO_META, noop).precision).toBe('approx');
    const exact = fixtureLocationResult(FIXTURE_REVEAL_DISTRICTS, 38, 'exact');
    expect(buildDistrictReveal(exact, NO_META, noop).precision).toBe('exact');
  });

  it('style URLs carry the tile version', () => {
    const result = fixtureLocationResult(FIXTURE_REVEAL_DISTRICTS, 38, 'exact');
    const ready = buildDistrictReveal(result, { status: 'ready', data: META }, noop);
    expect(ready.map).toEqual({
      status: 'ready',
      styleUrl: 'https://api.example.test/map/style-light.json?v=ab12cd34',
      styleUrlDark: 'https://api.example.test/map/style-dark.json?v=ab12cd34',
      sources: META.sources,
    });
    expect(buildDistrictReveal(result, NO_META, noop).map).toEqual({
      status: 'loading',
      styleUrl: null,
      styleUrlDark: null,
      sources: [],
    });
    expect(buildDistrictReveal(result, { status: 'error', data: null }, noop).map.status).toBe(
      'error',
    );
  });

  it('the reveal plays its sequence', () => {
    const result = fixtureLocationResult(FIXTURE_REVEAL_DISTRICTS, 38, 'exact');
    expect(result.outcome).toBe('matched');
    expect(buildDistrictReveal(result, NO_META, noop).sequence).toBe(true);
    // Whatever the map's addresses are doing: the screen decides what can play.
    expect(buildDistrictReveal(result, { status: 'ready', data: META }, noop).sequence).toBe(true);
    expect(buildDistrictReveal(result, { status: 'error', data: null }, noop).sequence).toBe(true);
  });

  it('passes the done callback through', () => {
    const onDone = (): void => undefined;
    const result = fixtureLocationResult(FIXTURE_REVEAL_DISTRICTS, 38, 'exact');
    expect(buildDistrictReveal(result, NO_META, onDone).onDone).toBe(onDone);
  });

  it('breaks level ties from home outward', () => {
    expect(REVEAL_LEVEL_ORDER).toEqual(['local', 'county', 'special', 'state', 'federal']);
  });
});
