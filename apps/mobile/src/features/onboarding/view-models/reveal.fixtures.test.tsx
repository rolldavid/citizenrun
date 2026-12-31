import { outlineBoxArea } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import { FIXTURE_LIVE_STYLE_URL } from '@/features/explore/fixtures';

import {
  FIXTURE_REVEAL_APPROXIMATE,
  FIXTURE_REVEAL_DISTRICTS,
} from './__fixtures__/reveal-districts';
import * as revealFixtures from './reveal.fixtures';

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

describe('the reveal fixtures', () => {
  it('are the states of the reveal', () => {
    expect(Object.keys(revealFixtures).sort()).toEqual(
      [
        'revealFourteen',
        'revealLongText',
        'revealOne',
        'revealMapLoading',
        'revealMapError',
        'revealNoOutline',
        'revealApproximate',
        'revealZip',
        'revealSequence',
      ].sort(),
    );
  });

  it('every one asks for the sequence, as the builder does', () => {
    for (const [name, fixture] of Object.entries(revealFixtures)) {
      expect(fixture.sequence, name).toBe(true);
    }
  });

  it('the mid-sequence state is the fourteen, as an object of its own', () => {
    const { revealFourteen, revealSequence } = revealFixtures;
    expect(revealSequence).toEqual(revealFourteen);
    expect(revealSequence).not.toBe(revealFourteen);
    expect(revealSequence).toMatchObject({ exactDistrictCount: 14, officeCount: 38 });
  });

  it('carry the reference numbers', () => {
    const { revealFourteen, revealOne, revealNoOutline, revealApproximate, revealZip } =
      revealFixtures;
    expect(revealFourteen).toMatchObject({
      exactDistrictCount: 14,
      officeCount: 38,
      mayInclude: [],
      precision: 'exact',
      sequence: true,
    });
    expect(revealFourteen.districts).toHaveLength(14);
    expect(revealFourteen.rows).toHaveLength(14);
    expect(revealFourteen.map).toEqual({
      status: 'ready',
      styleUrl: FIXTURE_LIVE_STYLE_URL,
      styleUrlDark: FIXTURE_LIVE_STYLE_URL,
      sources: [],
    });
    expect(revealOne).toMatchObject({ exactDistrictCount: 1, officeCount: 1 });
    expect(revealOne.rows.map((row) => row.name)).toEqual(['Fixture City Ward 3']);
    expect(revealNoOutline).toMatchObject({ exactDistrictCount: 3, officeCount: 9 });
    expect(revealNoOutline.districts).toEqual([]);
    expect(revealNoOutline.rows).toHaveLength(3);
    expect(revealApproximate.precision).toBe('approx');
    expect(revealApproximate.mayInclude).toHaveLength(2);
    expect(revealApproximate.rows).toHaveLength(14);
    expect(revealZip).toMatchObject({
      exactDistrictCount: 1,
      officeCount: 9,
      precision: 'approx',
    });
    expect(revealZip.mayInclude).toHaveLength(15);
    // Only what is certain is a row and is drawn.
    expect(revealZip.rows.map((row) => row.name)).toEqual(['Fixture State']);
    expect(revealZip.districts).toHaveLength(1);
  });

  it('the map states differ from the ready one only in the map', () => {
    const { revealFourteen, revealMapLoading, revealMapError } = revealFixtures;
    expect(revealMapLoading.map).toEqual({
      status: 'loading',
      styleUrl: null,
      styleUrlDark: null,
      sources: [],
    });
    expect(revealMapError.map).toEqual({
      status: 'error',
      styleUrl: null,
      styleUrlDark: null,
      sources: [],
    });
    expect({ ...revealMapLoading, map: null }).toEqual({ ...revealFourteen, map: null });
    expect({ ...revealMapError, map: null }).toEqual({ ...revealFourteen, map: null });
  });

  it('every district is a fixture with a box of its own size', () => {
    expect(FIXTURE_REVEAL_DISTRICTS.map((item) => item.district.name)).toEqual([
      'Fixture City Ward 3',
      'Fixture City',
      'Fixture School District',
      'Fixture Water District',
      'Fixture Soil District',
      'Fixture Township',
      'Fixture County',
      'Fixture County District 2',
      'Fixture Judicial District',
      'Fixture State House District 30',
      'Fixture State Senate District 22',
      'Fixture Prosecutorial District',
      'Fixture Congressional District 4',
      'Fixture State',
    ]);
    expect(FIXTURE_REVEAL_DISTRICTS.map((item) => item.district.level)).toEqual([
      'local',
      'local',
      'special',
      'special',
      'special',
      'local',
      'county',
      'county',
      'state',
      'state',
      'state',
      'state',
      'federal',
      'state',
    ]);
    const areas = FIXTURE_REVEAL_DISTRICTS.map((item) =>
      item.outline === null ? null : outlineBoxArea(item.outline.bbox),
    );
    expect(new Set(areas).size).toBe(14);
    expect(areas.includes(null)).toBe(false);
    expect(new Set(FIXTURE_REVEAL_DISTRICTS.map((item) => item.district.tileId)).size).toBe(14);
    for (const item of FIXTURE_REVEAL_DISTRICTS) {
      expect(item).toMatchObject({ approximate: false, labelPoint: null });
      expect(item.district.geometryQuality).toBe('exact');
    }
    for (const item of FIXTURE_REVEAL_APPROXIMATE) {
      expect(item).toMatchObject({ approximate: true, outline: null });
      expect(item.district.geometryQuality).toBe('county_approx');
    }
  });
});
