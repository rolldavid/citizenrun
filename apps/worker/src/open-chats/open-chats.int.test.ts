import { AUTOMATIC_ADMIN_ID, adminActions, backfillStatus, roomMembers } from '@citizenrun/db';
import { getTestDb, insertFollow, insertOffice, insertUser } from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { requestOf } from './env.ts';
import { closeChats, openChats } from './open-chats.ts';

const db = getTestDb;
const NOW = new Date('2026-12-29T12:00:00.000Z');
const KEYS = [
  'room_joins_open',
  'room_sends_open',
  'room_files_open',
  'activity_reader_on',
  'dms_open',
  'uploads_open',
];
let lines: string[];

const deps = () => ({ db: db(), now: () => NOW, print: (line: string) => void lines.push(line) });

async function setAll(enabled: boolean): Promise<void> {
  await db().execute(
    sql`update app_flags set enabled = ${enabled} where key = any(${sql.param(KEYS)}::text[])`,
  );
}

async function switches(): Promise<Record<string, boolean>> {
  const rows = await db().execute<{ key: string; enabled: boolean }>(
    sql`select key, enabled from app_flags where key = any(${sql.param(KEYS)}::text[])`,
    'objects',
  );
  return Object.fromEntries(rows.map(({ key, enabled }) => [key, enabled]));
}

const all = (enabled: boolean) => Object.fromEntries(KEYS.map((key) => [key, enabled]));
const actions = () => db().select().from(adminActions).orderBy(adminActions.id);

/** Followers of one office from before the discussions. */
async function followers(count: number): Promise<string[]> {
  const officeId = (await insertOffice(db())).id;
  const userIds: string[] = [];
  for (let n = 0; n < count; n += 1) {
    const followerId = (await insertUser(db())).id;
    await insertFollow(db(), { followerId, targetType: 'office', targetId: officeId });
    userIds.push(followerId);
  }
  return userIds.sort();
}

async function members(): Promise<string[]> {
  return (await db().select().from(roomMembers)).map(({ userId }) => userId).sort();
}

beforeEach(async () => {
  lines = [];
  await setAll(false);
});

describe('opening the chats', () => {
  it('counts, opens joining, adds the older follows, then opens the rest', async () => {
    const userIds = await followers(3);
    await openChats(deps());
    expect(await switches()).toEqual(all(true));
    expect(await members()).toEqual(userIds);
    expect(lines.map((line) => line.split(':')[0])).toEqual([
      'dry run of the fill-in',
      'room_joins_open',
      'fill-in',
      ...KEYS.slice(1),
    ]);
    expect(lines[0]).toContain('was never run, is done');
    expect(lines[0]).toContain('follows 3, joins 3');
    expect(lines[1]).toBe('room_joins_open: was off, is on');
  });

  it('leaves the rows an admin leaves, with nobody behind them', async () => {
    await openChats(deps());
    const rows = await actions();
    expect(rows.every(({ adminId }) => adminId === AUTOMATIC_ADMIN_ID)).toBe(true);
    expect(rows.map(({ action }) => action)).toEqual([
      'room_backfill.start_dry',
      'app_flag.update',
      'room_backfill.start_run',
      ...KEYS.slice(1).map(() => 'app_flag.update'),
    ]);
    expect(rows[1]?.target).toEqual({
      type: 'app_flag',
      id: 'room_joins_open',
      before: { enabled: false, message: null },
      after: { enabled: true, message: null },
    });
  });

  it('changes nothing the second time', async () => {
    await followers(2);
    await openChats(deps());
    const before = await actions();
    lines = [];
    await openChats(deps());
    expect(await actions()).toEqual(before);
    expect(lines).toEqual([
      'fill-in: was done, is done',
      ...KEYS.map((key) => `${key}: was on, is on`),
    ]);
  });

  it('goes on with a fill-in that was cut off', async () => {
    const userIds = await followers(2);
    await openChats(deps());
    await db().execute(sql`delete from room_members`);
    await db().execute(
      sql`update room_backfills set status = 'paused', cursor = null, finished_at = null
          where mode = 'run'`,
    );
    lines = [];
    await openChats(deps());
    expect(lines[1]).toContain('fill-in: was run paused, is done');
    expect((await backfillStatus(db(), NOW)).latest).toMatchObject({ mode: 'run', status: 'done' });
    expect(await members()).toEqual(userIds);
  });
});

describe('closing the chats', () => {
  it('closes in the reverse order, keeps everybody in, and leaves what others use', async () => {
    const userIds = await followers(2);
    await openChats(deps());
    lines = [];
    await closeChats(deps());
    expect(await switches()).toEqual({ ...all(false), dms_open: true, uploads_open: true });
    expect(lines.slice(2)).toEqual([
      'activity_reader_on: was on, is off',
      'room_files_open: was on, is off',
      'room_sends_open: was on, is off',
      'room_joins_open: was on, is off',
    ]);
    expect(await members()).toEqual(userIds);
    const before = await actions();
    await closeChats(deps());
    expect(await actions()).toEqual(before);
  });
});

describe('where it may run', () => {
  const HERE = { APP_ENV: 'staging', RAILWAY_ENVIRONMENT_NAME: 'staging' };
  const NAMED = ['--environment', 'staging'];

  it('runs on staging, named', () => {
    expect(requestOf(NAMED, HERE)).toBe('open');
    expect(requestOf([...NAMED, '--close'], HERE)).toBe('close');
  });

  it('refuses every other place and every other word', () => {
    for (const env of [
      {},
      { APP_ENV: 'staging' },
      { RAILWAY_ENVIRONMENT_NAME: 'staging' },
      { APP_ENV: 'production', RAILWAY_ENVIRONMENT_NAME: 'production' },
      { APP_ENV: 'staging', RAILWAY_ENVIRONMENT_NAME: 'production' },
      { APP_ENV: 'production', RAILWAY_ENVIRONMENT_NAME: 'staging' },
      { APP_ENV: 'local', RAILWAY_ENVIRONMENT_NAME: 'staging' },
    ]) {
      expect(requestOf(NAMED, env), JSON.stringify(env)).toBeNull();
    }
    for (const args of [[], ['--close'], ['--environment', 'production'], [...NAMED, '--force']]) {
      expect(requestOf(args, HERE), args.join(' ')).toBeNull();
    }
  });
});
