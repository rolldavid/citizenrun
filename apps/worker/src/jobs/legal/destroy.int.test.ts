import { adminActions, legalHolds } from '@citizenrun/db';
import {
  getTestBucket,
  getTestDb,
  insertLegalHold,
  listTestKeys,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { runJob } from '../../testing/job.ts';
import { legalDestroyJob } from './destroy.ts';

// TEST-legal-hold `expiry alerts, destroy deletes`, the destroy half: the held objects go, the row
// stays with its snapshot and keys cleared, and one audit row records it.

const NOW = new Date('2028-03-06T10:00:00.000Z');

beforeEach(async () => {
  await resetStorage();
});

/** An active hold with `count` objects in `legal` and a snapshot carrying the marker. */
async function activeHold(count: number): Promise<{ id: string; keys: string[] }> {
  const id = newId();
  const keys: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const key = `holds/${id}/posts/${newId()}/${newId()}/1080.jpg`;
    await putTestObject('legal', key, new Uint8Array([index, 1, 2, 3]), 'image/jpeg');
    keys.push(key);
  }
  await insertLegalHold(getTestDb(), {
    id,
    userSnapshot: { user: { email: `fixture.${marker()}@example.test` } },
    objectKeys: keys,
  });
  return { id, keys: keys.sort() };
}

async function destroy(holdId: string, adminId: string) {
  return runJob(legalDestroyJob, { holdId, adminId }, { clock: new FakeClock(NOW) });
}

async function holdRow(holdId: string) {
  const [row] = await getTestDb().select().from(legalHolds).where(eq(legalHolds.id, holdId));
  return row;
}

async function destroyActions() {
  return getTestDb()
    .select({ adminId: adminActions.adminId, target: adminActions.target })
    .from(adminActions)
    .where(eq(adminActions.action, 'legal_hold.destroy'));
}

describe('J-legal.destroy', () => {
  it('objects gone, row kept', async () => {
    const held = await activeHold(3);
    // Another hold's objects stay.
    const other = await activeHold(1);
    const result = await destroy(held.id, newId());
    expect(result.outcome, String(result.error)).toBe('completed');

    expect(await listTestKeys('legal', `holds/${held.id}/`)).toEqual([]);
    expect(await listTestKeys('legal', `holds/${other.id}/`)).toEqual(other.keys);
    const row = await holdRow(held.id);
    expect(row?.status).toBe('destroyed');
    expect(row?.destroyedAt).toEqual(NOW);
    expect(row?.userSnapshot).toBeNull();
    expect(row?.objectKeys).toEqual([]);
    expect((await holdRow(other.id))?.status).toBe('active');
    const done = result.logs.filter((line) => line.parsed.event === 'legal.destroy.done');
    expect(done.map((line) => line.parsed['objectCount'])).toEqual([3]);
    expect(result.logs.some((line) => line.raw.includes(marker()))).toBe(false);
  });

  it('one legal_hold.destroy row', async () => {
    const held = await activeHold(1);
    const adminId = newId();
    expect((await destroy(held.id, adminId)).outcome).toBe('completed');
    expect(await destroyActions()).toEqual([
      { adminId, target: { type: 'legal_hold', id: held.id } },
    ]);
  });

  it('a destroyed hold is a no-op', async () => {
    const id = newId();
    // An object left under the prefix of a hold already destroyed is not touched.
    await putTestObject('legal', `holds/${id}/fixture.jpg`, new Uint8Array([1]), 'image/jpeg');
    await insertLegalHold(getTestDb(), { id, status: 'destroyed' });
    const result = await destroy(id, newId());
    expect(result.outcome).toBe('completed');
    expect(await listTestKeys('legal', `holds/${id}/`)).toEqual([`holds/${id}/fixture.jpg`]);
    expect(await destroyActions()).toEqual([]);
  });

  it('a run twice', async () => {
    const held = await activeHold(2);
    const adminId = newId();
    expect((await destroy(held.id, adminId)).outcome).toBe('completed');
    expect((await destroy(held.id, adminId)).outcome).toBe('completed');
    expect(await destroyActions()).toHaveLength(1);
    expect((await holdRow(held.id))?.status).toBe('destroyed');
  });

  it('a hold that does not exist is a no-op', async () => {
    expect((await destroy(newId(), newId())).outcome).toBe('completed');
    expect(await destroyActions()).toEqual([]);
  });

  it('a store that cannot list the hold is retried and leaves the hold active', async () => {
    const held = await activeHold(1);
    const legal = await getTestBucket('legal');
    const result = await runJob(
      legalDestroyJob,
      { holdId: held.id, adminId: newId() },
      {
        clock: new FakeClock(NOW),
        legal: { client: legal.client, bucket: `${legal.bucket}_gone` },
      },
    );
    expect(result.outcome).toBe('failed');
    expect((await holdRow(held.id))?.status).toBe('active');
    expect(await listTestKeys('legal', `holds/${held.id}/`)).toEqual(held.keys);
  });

  it('is idempotent', async () => {
    const held = await activeHold(1);
    const adminId = newId();
    expect((await destroy(held.id, adminId)).outcome).toBe('completed');
    const row = await holdRow(held.id);
    const second = await destroy(held.id, adminId);
    expect(second.outcome).toBe('completed');
    expect(second.logs.some((line) => line.parsed.event === 'legal.destroy.skipped')).toBe(true);
    expect(await holdRow(held.id)).toEqual(row);
    expect(await destroyActions()).toHaveLength(1);
  });
});
