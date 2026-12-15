import type { Db } from '@citizenrun/db';
import {
  insertDeclaration,
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertUser,
  setUserDistricts,
} from '@citizenrun/db/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../../testing/app.ts';
import { loadViewerContext } from './viewer-context.ts';
import type { ViewerContext } from './viewer-context.ts';

// The viewer context every feed source reads (L-feed-sources): the user's state and the open
// declarations. Fixture districts sit in the fixture states ZX, ZY and ZZ.

let db: Db;

beforeEach(async () => {
  db = (await createTestApp()).deps.db;
});

async function contextOf(viewerId: string): Promise<ViewerContext> {
  return db.transaction(async (tx) => loadViewerContext(tx, viewerId, new Date()));
}

async function districtIn(state: string, level: string): Promise<string> {
  const jurisdiction = await insertJurisdiction(db, { state });
  return (await insertDistrict(db, { jurisdictionId: jurisdiction.id, level })).id;
}

describe('loadViewerContext', () => {
  it("the state is the state-level district's", async () => {
    const viewer = await insertUser(db);
    await setUserDistricts(db, viewer.id, [
      await districtIn('ZY', 'county'),
      await districtIn('ZZ', 'state'),
    ]);
    const ctx = await contextOf(viewer.id);
    expect(ctx.state).toBe('ZZ');
    expect(ctx.districts).toHaveLength(2);
    expect(ctx.hasDistrictRows).toBe(true);
  });

  it('else the most frequent state, ties to the smaller code', async () => {
    const viewer = await insertUser(db);
    await setUserDistricts(db, viewer.id, [
      await districtIn('ZY', 'county'),
      await districtIn('ZY', 'local'),
      await districtIn('ZX', 'county'),
      await districtIn('ZX', 'local'),
    ]);
    expect((await contextOf(viewer.id)).state).toBe('ZX');
  });

  it('no districts gives no state', async () => {
    const viewer = await insertUser(db);
    const ctx = await contextOf(viewer.id);
    expect(ctx.state).toBeNull();
    expect(ctx.districts).toEqual([]);
    expect(ctx.hasDistrictRows).toBe(false);
    expect(ctx.personalize).toBe(true);
    expect(ctx.districtsStaleAt).toBeNull();
    expect(ctx.issueSort.size).toBeGreaterThan(0);
  });

  it('open declarations only', async () => {
    const viewer = await insertUser(db);
    const open = await insertOffice(db);
    const ended = await insertOffice(db);
    await insertDeclaration(db, { userId: viewer.id, officeId: open.id });
    await insertDeclaration(db, { userId: viewer.id, officeId: ended.id, endedAt: new Date() });
    const ctx = await contextOf(viewer.id);
    expect(ctx.declaredOfficeIds.has(open.id)).toBe(true);
    expect(ctx.declaredOfficeIds.has(ended.id)).toBe(false);
  });
});
