import { asc, sql } from 'drizzle-orm';
import { tileOf, tilesInBox } from '@citizenrun/shared';
import type { LngLat, LngLatBounds } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { issues } from '../schema/reference.ts';
import {
  TILE_WORLD_BOXES,
  getTestDb,
  insertJurisdiction,
  insertOffice,
  insertTileWorld,
} from '../testing/index.ts';
import type { TileWorld } from '../testing/index.ts';
import { selectTileIssueIds } from './tiles.ts';
import {
  selectCoveredDistrictTiles,
  selectCoveredOfficeTiles,
  selectCoveredStates,
} from './tiles-covered.ts';
import type { TileXYRow } from './tiles-covered.ts';

// The covered tiles of the pre-warm (D-480) and the covered states of E-TILE-06, on the tile world.

let world: TileWorld;

function db() {
  return getTestDb();
}

beforeEach(async () => {
  world = await insertTileWorld(db());
});

function sorted(rows: readonly TileXYRow[]): TileXYRow[] {
  const unique = new Map(rows.map((row) => [`${String(row.x)}/${String(row.y)}`, row]));
  return [...unique.values()]
    .map((row) => ({ x: row.x, y: row.y }))
    .sort((a, b) => a.x - b.x || a.y - b.y);
}

function boxTiles(boxes: readonly LngLatBounds[], z: number): TileXYRow[] {
  return sorted(boxes.flatMap((box) => tilesInBox(box, z)));
}

function pointTiles(points: readonly LngLat[], z: number): TileXYRow[] {
  return sorted(points.map((point) => tileOf(point, z)));
}

describe('selectCoveredDistrictTiles', () => {
  it('covered district tiles', async () => {
    for (const z of [5, 6, 7]) {
      const rows = await selectCoveredDistrictTiles(db(), { z, level: 'county', band: 1 });
      expect(rows, `zoom ${String(z)}`).toEqual(boxTiles([TILE_WORLD_BOXES.county], z));
    }
    const local = await selectCoveredDistrictTiles(db(), { z: 8, level: 'local', band: 2 });
    expect(local).toEqual(
      boxTiles([TILE_WORLD_BOXES.township, TILE_WORLD_BOXES.city, TILE_WORLD_BOXES.village], 8),
    );
  });

  it('a band the level is not stored in covers nothing', async () => {
    expect(await selectCoveredDistrictTiles(db(), { z: 4, level: 'local', band: 0 })).toEqual([]);
  });
});

describe('selectCoveredOfficeTiles', () => {
  it('covered office tiles', async () => {
    const withOffices = [
      world.labelPoints.federal,
      world.labelPoints.county,
      world.labelPoints.township,
      world.labelPoints.city,
      world.labelPoints.village,
    ];
    for (let z = 3; z <= 8; z += 1) {
      const rows = await selectCoveredOfficeTiles(db(), { z });
      expect(rows, `zoom ${String(z)}`).toEqual(pointTiles(withOffices, z));
    }
  });

  it('a district with no office covers nothing', async () => {
    // The state district's label point is alone in its zoom 10 tile and has no office.
    const z = 10;
    const stateTile = tileOf([-98.75, 39.75], z);
    const rows = await selectCoveredOfficeTiles(db(), { z });
    expect(rows).not.toContainEqual({ x: stateTile.x, y: stateTile.y });
  });

  it('a retired office does not cover its place', async () => {
    const before8 = await selectCoveredOfficeTiles(db(), { z: 8 });
    const village10 = tileOf(world.labelPoints.village, 10);
    expect(await selectCoveredOfficeTiles(db(), { z: 10 })).toContainEqual({
      x: village10.x,
      y: village10.y,
    });
    await db().execute(
      sql`update offices set retired_at = now() where id = ${world.offices.village.id}::uuid`,
    );
    expect(await selectCoveredOfficeTiles(db(), { z: 10 })).not.toContainEqual({
      x: village10.x,
      y: village10.y,
    });
    expect(await selectCoveredOfficeTiles(db(), { z: 8 })).toEqual(before8);
  });
});

describe('selectCoveredStates', () => {
  it('covered states', async () => {
    for (const state of ['NC', 'PR', 'AK']) {
      const jurisdiction = await insertJurisdiction(db(), {
        state,
        name: `Fixture County ${state}`,
      });
      await insertOffice(db(), {
        jurisdictionId: jurisdiction.id,
        ...(state === 'AK' ? { retiredAt: new Date('2027-03-01T00:00:00.000Z') } : {}),
      });
    }
    // The harness gives the fixture state ZZ a state_rules row, so the world's offices cover it.
    expect(await selectCoveredStates(db())).toEqual(['NC', 'PR', 'ZZ']);
    // Without its state_rules row, ZZ's offices cover nothing.
    await db().execute(sql`delete from state_rules where state = 'ZZ'`);
    expect(await selectCoveredStates(db())).toEqual(['NC', 'PR']);
  });
});

describe('selectTileIssueIds', () => {
  it('issue ids in sort order', async () => {
    const expected = await db().select({ id: issues.id }).from(issues).orderBy(asc(issues.sort));
    const ids = await selectTileIssueIds(db());
    expect(ids).toEqual(expected.map((row) => row.id));
    expect(ids).toHaveLength(19);
  });
});
