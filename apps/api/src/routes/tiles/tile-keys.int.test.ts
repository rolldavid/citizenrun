import { refreshDistrictLabels, refreshDistrictOfficeCounts } from '@citizenrun/db';
import {
  TILE_WORLD_TODAY,
  insertElection,
  insertNextVote,
  insertOfficeholder,
  insertTileVersion,
  insertTileWorld,
  resetStorage,
} from '@citizenrun/db/testing';
import { TILE_KEYS_READ, tileOf } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  decodeTile,
  gunzipIfNeeded,
  requestTile,
} from '../../services/tiles/testing/decode-tile.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// TEST-tiles `tile keys match the client` (D-552): every property name the client reads is in a
// decoded fixture tile: a tile of districts, of offices or of names.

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
    // One seat fell empty in the term the last vote filled, for its counts.
    const officeId = world.offices.city.id;
    await app.deps.db.execute(
      sql`update offices set vacant_seats_up_next = 1 where id = ${officeId}::uuid`,
    );
    await insertElection(app.deps.db, { officeId, electionDate: '2025-11-04' });
    await insertOfficeholder(app.deps.db, { officeId, until: '2027-02-01' });
    // And its next vote.
    await insertNextVote(app.deps.db, {
      officeId,
      voteOn: TILE_WORLD_TODAY,
    });
    await refreshDistrictLabels(app.deps.db);
    await refreshDistrictOfficeCounts(app.deps.db, {
      state: 'ZZ',
      issues: [],
      today: TILE_WORLD_TODAY,
    });
    await insertTileVersion(app.deps.db, {
      version: VERSION,
      status: 'current',
      activatedAt: app.deps.clock.now(),
    });
    const local = tileOf(world.labelPoints.city, 8);
    const city = tileOf(world.labelPoints.city, 13);
    const wide = tileOf(world.labelPoints.county, 8);
    const numbers = await propertyNames(
      app,
      `/tiles/${VERSION}/offices/8/${String(wide.x)}/${String(wide.y)}.mvt`,
      'offices',
    );
    // A number says which place it stands for.
    for (const name of ['cluster', 'count', 'district_id', 'name', 'level', 'kind']) {
      expect(numbers, name).toContain(name);
    }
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
      ...numbers,
      ...(await propertyNames(
        app,
        `/tiles/${VERSION}/labels/13/${String(city.x)}/${String(city.y)}.mvt`,
        'labels',
      )),
    ]);
    for (const name of TILE_KEYS_READ.plain) {
      expect(names.has(name), name).toBe(true);
    }
    const prefixes = [
      ...TILE_KEYS_READ.perIssue.map((family) => `${family}:`),
      ...TILE_KEYS_READ.filterPrefixes,
    ];
    for (const prefix of prefixes) {
      expect(
        [...names].some((name) => name.startsWith(prefix) && name.length > prefix.length),
        prefix,
      ).toBe(true);
    }
  });
});
