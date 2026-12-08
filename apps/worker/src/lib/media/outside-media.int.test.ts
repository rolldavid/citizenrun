import { createFlagReader } from '@citizenrun/db';
import { getTestDb, insertUser } from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { noteOutsideMedia } from './outside-media.ts';

// J-media.process "First outside upload" (D-556). resetDb() restores the row but not a
// reader's cache, so each step calls the reader's invalidate() first.

const OUTSIDE = { role: 'user', email: 'tester@elsewhere.test' };

type FlagRow = { enabled: boolean; updated_by: string | null; updated_at_ms: number };

async function flagRow(): Promise<FlagRow> {
  const [row] = await getTestDb().execute<FlagRow>(
    sql`select enabled, updated_by::text as updated_by,
          (extract(epoch from updated_at) * 1000000)::float8 as updated_at_ms
        from app_flags where key = 'outside_media_seen'`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('The outside_media_seen row is missing.');
  }
  return row;
}

function reader() {
  return createFlagReader(getTestDb(), new FakeClock('2027-03-05T12:00:00.000Z'));
}

describe('the first outside upload', () => {
  it("the owner's test accounts do not count", async () => {
    const flags = reader();
    expect((await flagRow()).enabled).toBe(false);
    flags.invalidate();
    await noteOutsideMedia(getTestDb(), { role: 'admin', email: 'someone@elsewhere.test' }, flags);
    flags.invalidate();
    await noteOutsideMedia(getTestDb(), { role: 'user', email: 'TESTER@EXAMPLE.TEST' }, flags);
    flags.invalidate();
    await noteOutsideMedia(getTestDb(), { role: 'admin', email: null }, flags);
    expect((await flagRow()).enabled).toBe(false);
  });

  it('an outside account sets it once', async () => {
    const flags = reader();
    // A row last written by an admin: the one-time update clears the writer.
    const admin = await insertUser(getTestDb(), { role: 'admin' });
    await getTestDb().execute(
      sql`update app_flags set updated_by = ${admin.id}::uuid where key = 'outside_media_seen'`,
    );
    expect((await flagRow()).updated_by).toBe(admin.id);
    flags.invalidate();
    await noteOutsideMedia(getTestDb(), OUTSIDE, flags);
    const first = await flagRow();
    expect(first).toMatchObject({ enabled: true, updated_by: null });
    flags.invalidate();
    // The reader now answers true, so the statement is saved.
    await noteOutsideMedia(getTestDb(), OUTSIDE, flags);
    // A stale reader that still answers false runs the statement, which changes nothing.
    await getTestDb().execute(sql`select pg_sleep(0.01)`);
    await noteOutsideMedia(getTestDb(), OUTSIDE, {
      outsideMediaSeen: () => Promise.resolve(false),
    });
    expect((await flagRow()).updated_at_ms).toBe(first.updated_at_ms);
  });

  it('an account with no email counts as outside', async () => {
    const flags = reader();
    flags.invalidate();
    await noteOutsideMedia(getTestDb(), { role: 'user', email: null }, flags);
    expect((await flagRow()).enabled).toBe(true);
  });

  it('a cached true issues no statement', async () => {
    const flags = reader();
    await getTestDb().execute(
      sql`update app_flags set enabled = true where key = 'outside_media_seen'`,
    );
    flags.invalidate();
    expect(await flags.outsideMediaSeen()).toBe(true);
    // The row is reset behind the reader's back; the cached true saves the statement.
    await getTestDb().execute(
      sql`update app_flags set enabled = false where key = 'outside_media_seen'`,
    );
    await noteOutsideMedia(getTestDb(), OUTSIDE, flags);
    expect((await flagRow()).enabled).toBe(false);
  });

  it('without a reader the statement still runs once', async () => {
    await noteOutsideMedia(getTestDb(), OUTSIDE);
    const first = await flagRow();
    expect(first).toMatchObject({ enabled: true, updated_by: null });
    await getTestDb().execute(sql`select pg_sleep(0.01)`);
    await noteOutsideMedia(getTestDb(), OUTSIDE);
    expect((await flagRow()).updated_at_ms).toBe(first.updated_at_ms);
  });
});
