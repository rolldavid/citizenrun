import { describe, expect, it } from 'vitest';

import type { MapSelection } from '../map/office-map.types';

import { groupedPlaceOf, placeGroupOrder } from './use-place-groups';

function district(districtKind: string | null): MapSelection {
  return {
    kind: 'district',
    districtId: '00000000-0000-4000-8000-000000000101',
    tileId: 101,
    level: 'county',
    districtKind,
    name: 'Fixture County',
    officeCount: 6,
    outline: null,
  };
}

describe('groupedPlaceOf', () => {
  it('lists a state, a county, a city and a township by level', () => {
    for (const kind of ['state', 'county', 'city', 'township']) {
      expect(groupedPlaceOf(district(kind)), kind).toBe('00000000-0000-4000-8000-000000000101');
    }
  });

  it('keeps the flat list for every other district, a district of no known kind, a pin and no selection', () => {
    for (const kind of [
      'congress',
      'upper',
      'lower',
      'court',
      'school',
      'ward',
      'water',
      'precinct',
    ]) {
      expect(groupedPlaceOf(district(kind)), kind).toBeNull();
    }
    expect(groupedPlaceOf(district(null))).toBeNull();
    expect(
      groupedPlaceOf({
        kind: 'place',
        districtId: '00000000-0000-4000-8000-000000000101',
        tileId: 7,
        point: [0, 0],
        officeCount: 2,
        matchCount: null,
        officeSlug: null,
        glyphType: 'city-council',
        level: 'local',
        sizeBucket: 'medium',
      }),
    ).toBeNull();
    expect(groupedPlaceOf(null)).toBeNull();
  });
});

describe('placeGroupOrder', () => {
  it("starts with the place's own level, then the levels inside it, then those it lies in, nearest first", () => {
    expect(placeGroupOrder('county')).toEqual(['county', 'local', 'special', 'state', 'federal']);
    expect(placeGroupOrder('state')).toEqual(['state', 'county', 'local', 'special', 'federal']);
    expect(placeGroupOrder('local')).toEqual(['local', 'special', 'county', 'state', 'federal']);
    expect(placeGroupOrder('federal')).toEqual(['federal', 'state', 'county', 'local', 'special']);
    expect(placeGroupOrder('special')).toEqual(['special', 'local', 'county', 'state', 'federal']);
  });

  it('names every level once', () => {
    for (const level of ['federal', 'state', 'county', 'local', 'special'] as const) {
      expect([...placeGroupOrder(level)].sort()).toEqual([
        'county',
        'federal',
        'local',
        'special',
        'state',
      ]);
    }
  });
});
