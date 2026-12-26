import type { MapPlace, OfficeType } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { DEFAULT_EXPLORE_FILTERS } from './explore.types';
import { buildPlaceOffices, placeFilterParams, placeGroupListParams } from './place-offices.build';

const PLACE: MapPlace = {
  district: {
    id: '0b0c8a0e-0000-4000-8000-000000000001',
    tileId: 7,
    name: 'Fixture County',
    level: 'county',
    geometryQuality: 'exact',
  },
  kind: 'county',
  state: 'ZZ',
  complete: true,
  total: 6,
  groups: [
    {
      level: 'federal',
      count: 1,
      approximate: 0,
      types: [{ officeTypeId: 'us-house', count: 1, approximate: 0 }],
    },
    { level: 'state', count: 0, approximate: 0, types: [] },
    {
      level: 'county',
      count: 2,
      approximate: 0,
      types: [{ officeTypeId: 'sheriff', count: 2, approximate: 0 }],
    },
    { level: 'local', count: 0, approximate: 0, types: [] },
    {
      level: 'special',
      count: 3,
      approximate: 2,
      types: [{ officeTypeId: 'new-board', count: 3, approximate: 2 }],
    },
  ],
};
const TYPES = [
  { id: 'us-house', name: 'U.S. House' },
  { id: 'sheriff', name: 'Sheriff' },
] as OfficeType[]; // only the id and the name are read

describe('the offices of a place', () => {
  it('keeps the groups with an office in order, and names the empty levels', () => {
    const built = buildPlaceOffices(PLACE, TYPES);
    expect(built.groups.map((group) => [group.level, group.count])).toEqual([
      ['federal', 1],
      ['county', 2],
      ['special', 3],
    ]);
    expect(built.empty).toEqual(['state', 'local']);
    expect(built.approximate).toBe(2);
    expect(built.level).toBe('county');
  });

  it('leaves the name of an unknown office type null', () => {
    expect(buildPlaceOffices(PLACE, TYPES).groups[2]?.types[0]).toEqual({
      officeTypeId: 'new-board',
      name: null,
      count: 3,
      approximate: 2,
    });
  });

  it('sends the set filters only, and never the scope or the sort with the counts', () => {
    expect(placeFilterParams({ ...DEFAULT_EXPLORE_FILTERS, scope: 'mine' }, null)).toEqual({});
    expect(
      placeFilterParams({ ...DEFAULT_EXPLORE_FILTERS, fitsDayJob: true, minImpact: 25 }, 'climate'),
    ).toEqual({ issue: 'climate', fitsDayJob: 'true', minImpact: 25 });
    expect(placeFilterParams({ ...DEFAULT_EXPLORE_FILTERS, openSeat: true }, null)).toEqual({
      openSeat: 'true',
    });
    expect(placeFilterParams({ ...DEFAULT_EXPLORE_FILTERS, voteWithin: 30 }, null)).toEqual({
      voteWithin: 30,
    });
  });

  it('counts the one level chosen, and each group asks for its own', () => {
    const filters = { ...DEFAULT_EXPLORE_FILTERS, level: 'county' as const };
    expect(placeFilterParams(filters, null)).toEqual({ level: 'county' });
    expect(placeGroupListParams(PLACE.district.id, 'local', filters, null, 4).level).toBe('local');
  });

  it('asks for one level of the place in the chosen order', () => {
    const filters = { ...DEFAULT_EXPLORE_FILTERS, sort: 'pay' as const };
    expect(placeGroupListParams(PLACE.district.id, 'special', filters, null, 20)).toEqual({
      place: PLACE.district.id,
      level: 'special',
      sort: 'pay',
      limit: 20,
    });
  });
});
