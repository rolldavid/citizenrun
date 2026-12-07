import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { STATE_CODES } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { insertUser } from './factories/index.ts';
import { KEEP_TABLES } from './keep-tables.ts';
import { resetDb } from './setup.ts';
import { getTestDb } from './worker.ts';

// resetDb() puts the reference rows a migration inserted back before every test
// (TEST-harness-db items 1 and 2).

type FlagRow = {
  key: string;
  enabled: boolean;
  message: string | null;
  updated_by: string | null;
  updated_at: Date;
  created_at: Date;
};

const LAUNCH_KEYS = [
  'signups_open',
  'posting_open',
  'uploads_open',
  'web_video_open',
  'dms_open',
  'ai_screening_on',
  'feed_events_on',
  'feed_features_on',
  'safety_registrations_done',
  'outside_media_seen',
];

async function rows<T extends Record<string, unknown>>(query: SQL): Promise<T[]> {
  return getTestDb().execute<T>(query, 'objects');
}

function readFlags(): Promise<FlagRow[]> {
  return rows<FlagRow>(
    sql`select key, enabled, message, updated_by::text, updated_at, created_at
        from app_flags order by key`,
  );
}

describe('resetDb', () => {
  it('app flags come back after every test', async () => {
    const db = getTestDb();
    const before = await readFlags();
    expect(before.map((flag) => flag.key)).toEqual(expect.arrayContaining(LAUNCH_KEYS));

    await db.execute(
      sql`update app_flags set enabled = false, message = 'Fixture pause', updated_at = now()
          where key = 'posting_open'`,
    );
    await db.execute(sql`delete from app_flags where key = 'dms_open'`);
    await db.execute(
      sql`update app_flags set enabled = true, updated_at = now() where key = 'outside_media_seen'`,
    );
    const changed = await readFlags();
    expect(changed).not.toEqual(before);
    expect(changed.some((flag) => flag.key === 'dms_open')).toBe(false);

    await resetDb();

    expect(await readFlags()).toEqual(before);
  });

  it('app flags come back after a users truncate', async () => {
    const db = getTestDb();
    const before = await readFlags();
    const user = await insertUser(db);
    await db.execute(
      sql`update app_flags set updated_by = ${user.id}::uuid where key = 'signups_open'`,
    );

    await resetDb();

    const after = await readFlags();
    expect(after).toHaveLength(before.length);
    expect(after.map((flag) => flag.key)).toEqual(expect.arrayContaining(LAUNCH_KEYS));
    expect(after.every((flag) => flag.updated_by === null)).toBe(true);
    expect(after).toEqual(before);
  });

  it('kept tables list app flags', () => {
    expect(KEEP_TABLES).toContain('app_flags');
    expect(KEEP_TABLES).toContain('state_rules');
  });

  it('state rules are still restored with the fixture row', async () => {
    const db = getTestDb();
    await db.execute(sql`delete from state_rules where state = 'CA'`);

    await resetDb();

    const states = await rows<{ state: string }>(
      sql`select state::text as state from state_rules order by state`,
    );
    expect(STATE_CODES).toHaveLength(56);
    expect(states).toHaveLength(57);
    expect(states.map((row) => row.state)).toEqual([...STATE_CODES, 'ZZ'].sort());
  });
});
