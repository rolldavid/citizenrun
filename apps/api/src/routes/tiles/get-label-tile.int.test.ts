import {
  refreshDistrictLabels,
  refreshDistrictOfficeCounts,
  refreshSpecialShapes,
} from '@citizenrun/db';
import {
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertTileVersion,
  resetStorage,
} from '@citizenrun/db/testing';
import { tileOf } from '@citizenrun/shared';
import type { LngLat } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { EMPTY_TILE_STATUS } from '../../services/tiles/send-tile.ts';
import { TILE_CACHE_CONTROL_CURRENT } from '../../services/tiles/serve-tile.ts';
import {
  decodeTile,
  gunzipIfNeeded,
  requestTile,
} from '../../services/tiles/testing/decode-tile.ts';
import type { DecodedFeature } from '../../services/tiles/testing/decode-tile.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// The name tiles, the special district tiles and the precinct tiles on one square of land that is a
// city, a fire district and a precinct.

const VERSION = 't0abcdef0002';
const T0 = new Date('2027-03-05T12:00:30.000Z');
const CENTRE: LngLat = [-99.75, 40.25];
const SQUARE = 'POLYGON((-99.8 40.2, -99.7 40.2, -99.7 40.3, -99.8 40.3, -99.8 40.2))';

let testApp: TestApp;

beforeEach(async () => {
  await resetStorage();
  testApp = await createTestApp();
  testApp.deps.clock.set(T0);
  const { db } = testApp.deps;
  const jurisdictionId = (await insertJurisdiction(db, { state: 'ZZ' })).id;
  const place = { wkt: SQUARE, jurisdictionId };
  await insertDistrict(db, {
    ...place,
    sourceKey: 'tiger:place:9900001',
    level: 'local',
    name: 'Harbor city',
    population: 30_000,
  });
  const fire = await insertDistrict(db, {
    ...place,
    sourceKey: 'special:zz:fire-1',
    level: 'special',
    name: 'Harbor Fire District',
  });
  await insertOffice(db, { districtId: fire.id, officeTypeId: 'fire-district-board', state: 'ZZ' });
  await insertDistrict(db, {
    ...place,
    sourceKey: 'tiger:vtd:99001000001',
    level: 'special',
    name: 'Precinct 1',
  });
  await refreshDistrictLabels(db);
  await refreshSpecialShapes(db, 100);
  await refreshDistrictOfficeCounts(db, { state: 'ZZ', issues: [], today: '2027-03-05' });
  await insertTileVersion(db, { version: VERSION, status: 'current', activatedAt: T0 });
});

function path(layer: string, z: number): string {
  const { x, y } = tileOf(CENTRE, z);
  return `/tiles/${VERSION}/${layer}/${String(z)}/${String(x)}/${String(y)}.mvt`;
}

async function featuresOf(route: string, z: number, layer: string): Promise<DecodedFeature[]> {
  const response = await requestTile(testApp, path(route, z));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe(TILE_CACHE_CONTROL_CURRENT);
  return decodeTile(await gunzipIfNeeded(response), layer);
}

describe('the name, special district and precinct tiles', () => {
  it('serves each name as one point, from its first zoom', async () => {
    expect((await requestTile(testApp, path('labels', 7))).status).toBe(EMPTY_TILE_STATUS);
    const [city, ...others] = await featuresOf('labels', 8, 'labels');
    expect(others).toEqual([]);
    expect(city?.type).toBe(1);
    expect(city?.properties).toMatchObject({
      name: 'Harbor',
      level: 'local',
      kind: 'city',
      st: 'ZZ',
      rank: -30_000,
    });
    const all = await featuresOf('labels', 13, 'labels');
    expect(all.map((each) => each.properties['kind']).sort()).toEqual(['city', 'fire', 'precinct']);
  });

  it('serves special districts from zoom 9, without the precincts', async () => {
    const [fire, ...others] = await featuresOf('districts/special', 9, 'districts');
    expect(others).toEqual([]);
    expect(fire?.type).toBe(3);
    expect(fire?.properties).toMatchObject({ name: 'Harbor Fire District', kind: 'fire', n: 1 });
    // The colors by score were never on this level.
    expect(fire?.properties).not.toHaveProperty('o');
  });

  it('serves the precincts at zoom 12 alone', async () => {
    const [precinct, ...others] = await featuresOf('precincts', 12, 'precincts');
    expect(others).toEqual([]);
    expect(precinct?.properties).toMatchObject({ name: 'Precinct 1', kind: 'precinct' });
  });

  it('answers nothing outside the zooms of a layer', async () => {
    const outside = [
      ['labels', 2],
      ['labels', 14],
      ['districts/special', 8],
      ['districts/special', 13],
      ['precincts', 11],
    ] as const;
    for (const [layer, z] of outside) {
      const { status } = await requestTile(testApp, path(layer, z));
      expect(status, `${layer} ${String(z)}`).toBe(EMPTY_TILE_STATUS);
    }
  });
});
