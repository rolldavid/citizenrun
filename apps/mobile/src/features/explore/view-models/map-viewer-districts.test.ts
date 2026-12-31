import type { Level, ViewerDistrict } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { toHomeDistricts, toMapViewerDistrict, toMapViewerDistricts } from './map-viewer-districts';

type Quality = ViewerDistrict['district']['geometryQuality'];

function item(n: number, geometryQuality: Quality, approximate: boolean): ViewerDistrict {
  return {
    district: {
      id: `d${String(n)}`,
      tileId: n,
      name: `Fixture District ${String(n)}`,
      level: 'local',
      geometryQuality,
    },
    approximate,
    outline: { svg: 'M0 0 L10 0 L10 10 Z', bbox: [0, 0, 1000, 1000] },
    labelPoint: [-80.5, 35.25],
  };
}

describe('toMapViewerDistrict', () => {
  it('marks only an exact, not approximate district as exact', () => {
    expect(toMapViewerDistrict(item(1, 'exact', false)).exact).toBe(true);
    expect(toMapViewerDistrict(item(2, 'parent_fallback', false)).exact).toBe(false);
    expect(toMapViewerDistrict(item(3, 'exact', true)).exact).toBe(false);
  });

  it('copies the district and keeps the label point as [lng, lat]', () => {
    const source = item(4, 'exact', false);
    expect(toMapViewerDistrict(source)).toEqual({
      districtId: 'd4',
      tileId: 4,
      name: 'Fixture District 4',
      level: 'local',
      exact: true,
      outline: source.outline,
      labelPoint: [-80.5, 35.25],
    });
  });

  it('keeps the order', () => {
    expect(
      toMapViewerDistricts([item(3, 'exact', false), item(1, 'exact', false)]).map(
        (district) => district.districtId,
      ),
    ).toEqual(['d3', 'd1']);
  });
});

describe('toHomeDistricts', () => {
  const at = (n: number, level: Level, approximate: boolean, quality: Quality = 'exact') => {
    const source = item(n, quality, approximate);
    return { ...source, district: { ...source.district, level } };
  };
  const opensOn = (items: readonly ViewerDistrict[]): string[] =>
    toHomeDistricts(items, 'approx')
      .filter((district) => district.exact)
      .map((district) => district.districtId);

  it('opens on the certain local districts of an approximate place', () => {
    expect(opensOn([at(1, 'local', false), at(2, 'state', false), at(3, 'local', true)])).toEqual([
      'd1',
      'd2',
    ]);
  });

  it('opens on the first local district, else the first county, where no local one is certain', () => {
    const state = at(9, 'state', false);
    // A shape that is not the district's own is no place to open on.
    const fallback = at(1, 'local', true, 'parent_fallback');
    expect(opensOn([state, fallback, at(2, 'local', true), at(3, 'local', true)])).toEqual(['d2']);
    expect(opensOn([state, fallback, at(4, 'county', true), at(5, 'county', true)])).toEqual([
      'd4',
    ]);
    expect(opensOn([state, fallback])).toEqual(['d9']);
  });

  it('opens on the certain ones of an exact place', () => {
    const items = [at(1, 'local', true), at(3, 'local', false)];
    for (const precision of ['exact', null] as const) {
      expect(toHomeDistricts(items, precision)).toEqual(toMapViewerDistricts(items));
    }
  });
});
