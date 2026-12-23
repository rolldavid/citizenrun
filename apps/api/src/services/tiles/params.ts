import { ApiError } from '@citizenrun/shared';
import type { FieldCode } from '@citizenrun/shared';
import type { TileRequest } from './serve-tile.ts';

// E-TILE-01, E-TILE-02 and E-TILE-07 "Request": the path parameters of a tile, already shaped by
// the route patterns.

export const TILE_DISTRICT_LEVELS = ['federal', 'state', 'county', 'local', 'special'] as const;

const MAX_ZOOM = 22;
const DIGITS = /^[0-9]+$/;
const Y_SEGMENT = /^([0-9]+)\.mvt$/;

function integerOf(value: string | undefined): number | null {
  if (value === undefined || !DIGITS.test(value)) {
    return null;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function invalid(fields: Readonly<Record<string, FieldCode>>): ApiError {
  return new ApiError('invalid_request', { fields });
}

function isDistrictLevel(value: string): value is (typeof TILE_DISTRICT_LEVELS)[number] {
  return (TILE_DISTRICT_LEVELS as readonly string[]).includes(value); // widened to test any string
}

/** Parses version, z, x, the y segment ending '.mvt' and, for districts, level; throws ApiError('invalid_request', { fields }) on a bad value. */
export function parseTileParams(
  route: 'offices' | 'districts' | 'mask' | 'precincts' | 'labels',
  params: Record<string, string>,
): TileRequest {
  const z = integerOf(params['z']);
  if (z === null || z > MAX_ZOOM) {
    throw invalid({ z: 'out_of_range' });
  }
  const last = 2 ** z - 1;
  const x = integerOf(params['x']);
  if (x === null || x > last) {
    throw invalid({ x: 'out_of_range' });
  }
  const y = integerOf(Y_SEGMENT.exec(params['y'] ?? '')?.[1]);
  if (y === null || y > last) {
    throw invalid({ y: 'out_of_range' });
  }
  const version = params['version'] ?? '';
  if (route !== 'districts') {
    return { layer: route, version, z, x, y };
  }
  const level = params['level'] ?? '';
  if (!isDistrictLevel(level)) {
    throw invalid({ level: 'invalid_value' });
  }
  return { layer: 'districts', level, version, z, x, y };
}
