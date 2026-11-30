import { insertTileVersion, insertTileWorld, resetStorage } from '@citizenrun/db/testing';
import { TILE_KEYS_READ, tileOf } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  decodeTile,
  gunzipIfNeeded,
  requestTile,
} from '../../services/tiles/testing/decode-tile.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// TEST-tiles `tile keys match the client` (D-552): every property name the client reads is in a
// decoded fixture tile.

const VERSION = 't0abcdef0001';

async function propertyNames(app: TestApp, path: string, layer: string): Promise<string[]> {
  const response = await requestTile(app, path, { headers: { 'accept-encoding': 'gzip' } });
  expect(response.status, path).toBe(200);
  return decodeTile(await gunzipIfNeeded(response), layer).flatMap((feature) =>
    Object.keys(feature.properties),
  );
}

describe('tile keys', () => {
  it('tile keys match the client', async () => {
    await resetStorage();
    const app = await createTestApp();
    const world = await insertTileWorld(app.deps.db);
    await insertTileVersion(app.deps.db, {
      version: VERSION,
      status: 'current',
      activatedAt: app.deps.clock.now(),
    });
    const local = tileOf(world.labelPoints.city, 8);
    const city = tileOf(world.labelPoints.city, 13);
    const wide = tileOf(world.labelPoints.county, 5);
    const names = new Set([
      ...(await propertyNames(
        app,
        `/tiles/${VERSION}/districts/local/8/${String(local.x)}/${String(local.y)}.mvt`,
        'districts',
      )),
      ...(await propertyNames(
        app,
        `/tiles/${VERSION}/offices/13/${String(city.x)}/${String(city.y)}.mvt`,
        'offices',
      )),
      ...(await propertyNames(
        app,
        `/tiles/${VERSION}/offices/5/${String(wide.x)}/${String(wide.y)}.mvt`,
        'offices',
      )),
    ]);
    for (const name of TILE_KEYS_READ.plain) {
      expect(names.has(name), name).toBe(true);
    }
    for (const family of TILE_KEYS_READ.perIssue) {
      const prefix = `${family}:`;
      expect(
        [...names].some((name) => name.startsWith(prefix) && name.length > prefix.length),
        family,
      ).toBe(true);
    }
  });
});
