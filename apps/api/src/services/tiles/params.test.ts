import { ApiError } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { TILE_DISTRICT_LEVELS, parseTileParams } from './params.ts';

const VERSION = 't0abcdef0001';

function fieldsOf(fn: () => unknown): Readonly<Record<string, string>> {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    if (error instanceof ApiError) {
      expect(error.code).toBe('invalid_request');
      return error.fields;
    }
  }
  throw new Error('The parameters were accepted.');
}

describe('parseTileParams', () => {
  it('parses a district tile', () => {
    expect(
      parseTileParams('districts', {
        version: VERSION,
        level: 'local',
        z: '9',
        x: '120',
        y: '190.mvt',
      }),
    ).toEqual({ layer: 'districts', level: 'local', version: VERSION, z: 9, x: 120, y: 190 });
    expect(
      parseTileParams('offices', { version: VERSION, z: '13', x: '1880', y: '3087.mvt' }),
    ).toEqual({ layer: 'offices', version: VERSION, z: 13, x: 1880, y: 3087 });
    expect(parseTileParams('mask', { version: VERSION, z: '8', x: '1', y: '2.mvt' })).toEqual({
      layer: 'mask',
      version: VERSION,
      z: 8,
      x: 1,
      y: 2,
    });
  });

  it('zoom above 22', () => {
    expect(
      fieldsOf(() => parseTileParams('offices', { version: VERSION, z: '23', x: '0', y: '0.mvt' })),
    ).toEqual({ z: 'out_of_range' });
    expect(
      parseTileParams('offices', { version: VERSION, z: '22', x: '4194303', y: '0.mvt' }),
    ).toMatchObject({ z: 22, x: 4_194_303 });
  });

  it('x or y outside the zoom', () => {
    expect(
      fieldsOf(() => parseTileParams('offices', { version: VERSION, z: '3', x: '8', y: '0.mvt' })),
    ).toEqual({ x: 'out_of_range' });
    expect(
      fieldsOf(() => parseTileParams('offices', { version: VERSION, z: '3', x: '7', y: '8.mvt' })),
    ).toEqual({ y: 'out_of_range' });
    expect(
      fieldsOf(() => parseTileParams('mask', { version: VERSION, z: '3', x: '1', y: '1.pbf' })),
    ).toEqual({ y: 'out_of_range' });
  });

  it('a level is one of the five', () => {
    expect(
      fieldsOf(() =>
        parseTileParams('districts', {
          version: VERSION,
          level: 'galactic',
          z: '9',
          x: '1',
          y: '1.mvt',
        }),
      ),
    ).toEqual({ level: 'invalid_value' });
    expect(TILE_DISTRICT_LEVELS).toEqual(['federal', 'state', 'county', 'local', 'special']);
  });

  it('zoom 0 is valid', () => {
    expect(parseTileParams('offices', { version: VERSION, z: '0', x: '0', y: '0.mvt' })).toEqual({
      layer: 'offices',
      version: VERSION,
      z: 0,
      x: 0,
      y: 0,
    });
    expect(
      fieldsOf(() => parseTileParams('offices', { version: VERSION, z: '0', x: '1', y: '0.mvt' })),
    ).toEqual({ x: 'out_of_range' });
  });
});
