import type { ViewerDistrict } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { toHomeDistricts, toMapViewerDistrict, toMapViewerDistricts } from './map-viewer-districts';

function item(
  n: number,
  geometryQuality: ViewerDistrict['district']['geometryQuality'],
  approximate: boolean,
): ViewerDistrict {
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
  const items = [item(1, 'exact', true), item(2, 'parent_fallback', true), item(3, 'exact', false)];

  it('opens on the districts at the centre of an approximate place', () => {
    expect(toHomeDistricts(items, 'approx').map((district) => district.exact)).toEqual([
      true,
      // A shape that is not the district's own is no place to open on.
      false,
      true,
    ]);
  });

  it('opens on the certain ones of an exact place', () => {
    for (const precision of ['exact', null] as const) {
      expect(toHomeDistricts(items, precision)).toEqual(toMapViewerDistricts(items));
    }
  });
});
