import {
  adminActions,
  chatDeviceLists,
  chatIdentities,
  endSessions,
  sessions,
} from '@citizenrun/db';
import type { Enqueue } from '@citizenrun/db';
import {
  getTestBucket,
  getTestDb,
  getTestObject,
  insertAdminAction,
  insertPost,
  insertSessionRow,
  insertUser,
  listTestKeys,
  resetStorage,
} from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { keyedHash, openBytes, randomToken, sha256Hex } from '@citizenrun/shared/crypto';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEVICE_LIST_SEAL,
  StoresReplayEntrySchema,
  DeviceListReplayEntrySchema,
  DeviceListSealedSchema,
  ModerationReplayEntrySchema,
} from '../../lib/replay.ts';
import { runJob } from '../../testing/job.ts';
import { replayLogJob } from './replay-log.ts';

// J-replay.log (OPS-replay-log, INV-50): one object per moderation change under
// `replay/moderation/<UTC date>/<job id>.json`, with no user id in clear.

const NOW = new Date('2027-03-05T23:59:30.000Z');

beforeEach(async () => {
  await resetStorage();
});

async function adminActionAt(createdAt: Date): Promise<string> {
  const row = await insertAdminAction(getTestDb(), { createdAt });
  const [stored] = await getTestDb()
    .select({ createdAt: adminActions.createdAt })
    .from(adminActions)
    .where(eq(adminActions.id, row.id));
  expect(stored?.createdAt).toEqual(createdAt);
  return row.id;
}

async function readEntry(key: string): Promise<{ text: string; entry: unknown }> {
  const bytes = await getTestObject('backups', key);
  const text = Buffer.from(bytes ?? new Uint8Array()).toString('utf8');
  return { text, entry: JSON.parse(text) as unknown };
}

describe('J-replay.log', () => {
  it('each of the eight kinds writes one object of the moderation entry shape', async () => {
    const actionAt = new Date('2027-03-04T21:15:00.000Z');
    const actionId = await adminActionAt(actionAt);
    const user = await insertUser(getTestDb());
    const targetId = newId();
    const cases: {
      payload: JobPayload<'replay.log'>;
      expected: Record<string, unknown>;
    }[] = [
      {
        payload: { kind: 'post_removed', targetId, adminActionId: actionId, reason: null },
        expected: { targetType: 'post', targetId, userHash: null, reason: null },
      },
      {
        payload: { kind: 'post_restored', targetId, adminActionId: actionId, reason: null },
        expected: { targetType: 'post', targetId, userHash: null, reason: null },
      },
      {
        payload: { kind: 'post_deleted', targetId, adminActionId: actionId, reason: null },
        expected: { targetType: 'post', targetId, userHash: null, reason: null },
      },
      {
        payload: { kind: 'comment_removed', targetId, adminActionId: actionId, reason: null },
        expected: { targetType: 'comment', targetId, userHash: null, reason: null },
      },
      {
        payload: { kind: 'comment_restored', targetId, adminActionId: actionId, reason: null },
        expected: { targetType: 'comment', targetId, userHash: null, reason: null },
      },
      {
        payload: { kind: 'comment_deleted', targetId, adminActionId: actionId, reason: null },
        expected: { targetType: 'comment', targetId, userHash: null, reason: null },
      },
      {
        payload: { kind: 'message_removed', targetId, adminActionId: actionId, reason: null },
        expected: { targetType: 'message', targetId, userHash: null, reason: null },
      },
      {
        payload: {
          kind: 'user_suspended',
          targetId: user.id,
          adminActionId: actionId,
          reason: 'content_policy',
        },
        expected: { targetType: 'user', targetId: null, reason: 'content_policy' },
      },
      {
        // A restore carries no reason even when the payload names one.
        payload: {
          kind: 'user_restored',
          targetId: user.id,
          adminActionId: actionId,
          reason: 'spam',
        },
        expected: { targetType: 'user', targetId: null, reason: null },
      },
    ];
    for (const { payload, expected } of cases) {
      const jobId = newId();
      const result = await runJob(replayLogJob, payload, {
        clock: new FakeClock(NOW),
        job: { id: jobId },
      });
      expect(result.outcome, payload.kind).toBe('completed');
      const key = `replay/moderation/2027-03-04/${jobId}.json`;
      const { text, entry } = await readEntry(key);
      expect(ModerationReplayEntrySchema.safeParse(entry).success, payload.kind).toBe(true);
      // The keys in the shape's order.
      expect(Object.keys(entry as object), payload.kind).toEqual([
        'v',
        'kind',
        'targetType',
        'targetId',
        'userHash',
        'reason',
        'at',
      ]);
      const userHash =
        expected['targetType'] === 'user'
          ? keyedHash(result.ctx.keys, { kind: 'user', userId: user.id })
          : null;
      expect(entry, payload.kind).toEqual({
        v: 1,
        kind: payload.kind,
        userHash,
        ...expected,
        at: actionAt.toISOString(),
      });
      expect(text).not.toContain(user.id);
    }
    expect(await listTestKeys('backups', 'replay/moderation/')).toHaveLength(9);
  });

  it('a decision about a room says which, for whom by hash alone, and until when', async () => {
    const user = await insertUser(getTestDb());
    const [roomId, messageId] = [newId(), newId()];
    const until = '2027-04-01T00:00:00.000Z';
    const facts = { room_id: roomId, sanction: 'read_only', until, reason: 'harassment' };
    const sanction = { roomId, kind: 'read_only', until, reason: 'harassment' };
    const cases = [
      ['room_sanctioned', user.id, { type: 'user', id: user.id, ...facts }, { sanction }],
      ['room_sanction_lifted', user.id, { type: 'user', id: user.id, ...facts }, { sanction }],
      [
        'room_state_set',
        roomId,
        { type: 'room', id: roomId, state: 'hidden' },
        { roomState: 'hidden' },
      ],
      ['room_message_removed', messageId, { type: 'room_message', id: messageId }, {}],
      ['room_message_restored', messageId, { type: 'room_message', id: messageId }, {}],
    ] as const;
    for (const [kind, targetId, target, expected] of cases) {
      const action = await insertAdminAction(getTestDb(), { createdAt: NOW, target });
      const jobId = newId();
      const result = await runJob(
        replayLogJob,
        { kind, targetId, adminActionId: action.id, reason: null },
        { clock: new FakeClock(NOW), job: { id: jobId } },
      );
      expect(result.outcome, kind).toBe('completed');
      const { text, entry } = await readEntry(`replay/moderation/2027-03-05/${jobId}.json`);
      const person = targetId === user.id;
      expect(entry, kind).toEqual({
        v: 1,
        kind,
        targetType: person ? 'user' : kind === 'room_state_set' ? 'room' : 'room_message',
        targetId: person ? null : targetId,
        userHash: person ? keyedHash(result.ctx.keys, { kind: 'user', userId: user.id }) : null,
        reason: null,
        at: NOW.toISOString(),
        ...expected,
      });
      expect(text).not.toContain(user.id);
    }
  });

  it('the end of a session is written with its hash, its time and whether it was asked for', async () => {
    for (const isClosed of [true, false]) {
      const jobId = newId();
      const tokenHash = (isClosed ? 'a' : 'b').repeat(64);
      const result = await runJob(
        replayLogJob,
        { kind: 'session_ended', tokenHash, isClosed },
        { clock: new FakeClock(NOW), job: { id: jobId, createdOn: NOW } },
      );
      expect(result.outcome).toBe('completed');
      const { entry } = await readEntry(`replay/sessions/2027-03-05/${jobId}.json`);
      const at = NOW.toISOString();
      expect(entry).toEqual({ v: 1, kind: 'session_ended', tokenHash, isClosed, at });
      expect(result.logs.some((line) => line.raw.includes(tokenHash))).toBe(false);
    }
  });

  it('the end of a session with a way to sign in is written with that reason', async () => {
    const [jobId, tokenHash] = [newId(), 'c'.repeat(64)];
    const ended = { kind: 'session_ended', tokenHash, isClosed: true } as const;
    const result = await runJob(
      replayLogJob,
      { ...ended, reason: 'way_in_removed' },
      { clock: new FakeClock(NOW), job: { id: jobId, createdOn: NOW } },
    );
    expect(result.outcome).toBe('completed');
    const { entry } = await readEntry(`replay/sessions/2027-03-05/${jobId}.json`);
    expect(entry).toEqual({ v: 1, ...ended, reason: 'way_in_removed', at: NOW.toISOString() });
  });

  it('an ended session gives away neither its token nor whose it was', async () => {
    const db = getTestDb();
    const user = await insertUser(db);
    const { id: sessionId } = await insertSessionRow(db, { userId: user.id });
    const token = randomToken();
    const tokenHash = sha256Hex(token);
    await db.update(sessions).set({ tokenHash }).where(eq(sessions.id, sessionId));
    const payloads: unknown[] = [];
    const enqueue: Enqueue = (_name, payload) => {
      payloads.push(payload);
      return Promise.resolve(null);
    };
    await db.transaction((tx) => endSessions(tx, { userId: user.id }, { isClosed: true, enqueue }));
    const [payload] = payloads as JobPayload<'replay.log'>[];
    if (payload === undefined) throw new Error('Nothing was queued.');
    const jobId = newId();
    const job = { id: jobId, createdOn: NOW };
    const result = await runJob(replayLogJob, payload, { clock: new FakeClock(NOW), job });
    const key = `replay/sessions/2027-03-05/${jobId}.json`;
    const { text, entry } = await readEntry(key);
    // Five fields and no sixth. The hash is that of the table, of 32 random bytes nobody can guess.
    const at = NOW.toISOString();
    expect(entry).toEqual({ v: 1, kind: 'session_ended', tokenHash, isClosed: true, at });
    const written = [text, key, ...result.logs.map(({ raw }) => raw)].join();
    const { id, email, handle } = user;
    const userHash = keyedHash(result.ctx.keys, { kind: 'user', userId: id });
    for (const secret of [token, id, email, handle, sessionId, userHash]) {
      expect(secret).toBeTruthy();
      expect(written).not.toContain(secret);
    }
  });

  it('an entry of a list of devices is written sealed, at the time it was made', async () => {
    const user = await insertUser(getTestDb());
    const identity = Buffer.alloc(48, 7);
    const account = { accountId: user.id, identity };
    const createdAt = new Date('2027-03-04T21:15:00.000Z');
    const hash = Buffer.alloc(48, 8);
    await getTestDb()
      .insert(chatIdentities)
      .values({ ...account, state: 'current', createdAt, listNumber: 1, listHash: hash });
    const entry = Buffer.from(`an entry of ${user.id}`);
    await getTestDb()
      .insert(chatDeviceLists)
      .values({ ...account, number: 1, hash, entry, createdAt });
    const payload = {
      kind: 'device_list',
      accountId: user.id,
      identity: identity.toString('hex'),
      number: 1,
    } as const;
    const jobId = newId();
    const result = await runJob(replayLogJob, payload, {
      clock: new FakeClock(NOW),
      job: { id: jobId },
    });
    expect(result.outcome).toBe('completed');
    const { text, entry: written } = await readEntry(`replay/devices/2027-03-04/${jobId}.json`);
    const { sealed, at } = DeviceListReplayEntrySchema.parse(written);
    expect(at).toBe(createdAt.toISOString());
    const blob = Buffer.from(sealed, 'base64');
    expect(blob.includes(Buffer.from(user.id))).toBe(false);
    expect(text).not.toContain(user.id);
    const opened = openBytes(result.ctx.keys, 'replay-seal', blob, DEVICE_LIST_SEAL);
    const said = DeviceListSealedSchema.parse(
      JSON.parse(new TextDecoder().decode(opened ?? new Uint8Array())),
    );
    const { accountId, number } = payload;
    expect(said).toEqual({
      accountId,
      identity: payload.identity,
      number,
      entry: entry.toString('base64'),
    });
    expect(openBytes(result.ctx.keys, 'replay-seal', blob, 'something else')).toBeNull();
    expect(result.logs.some((line) => line.raw.includes(user.id))).toBe(false);
  });

  it('the stores of browsers that were set aside are written sealed', async () => {
    const payload: Extract<JobPayload<'replay.log'>, { kind: 'stores_aside' }> = {
      kind: 'stores_aside',
      accountId: newId(),
      stores: [newId(), newId()],
      identity: 'c'.repeat(96),
      cause: 'fresh_start',
    };
    const jobId = newId();
    const job = { id: jobId, createdOn: NOW };
    const result = await runJob(replayLogJob, payload, { clock: new FakeClock(NOW), job });
    expect(result.outcome).toBe('completed');
    const { text, entry } = await readEntry(`replay/stores/2027-03-05/${jobId}.json`);
    const { sealed, at } = StoresReplayEntrySchema.parse(entry);
    expect(at).toBe(NOW.toISOString());
    const blob = Buffer.from(sealed, 'base64');
    const { kind, ...rest } = payload;
    expect(entry).toMatchObject({ v: 1, kind });
    const written = [text, blob.toString('latin1'), ...result.logs.map(({ raw }) => raw)].join();
    for (const secret of [rest.accountId, ...rest.stores, rest.identity]) {
      expect(written).not.toContain(secret);
    }
    const opened = openBytes(result.ctx.keys, 'replay-seal', blob, 'stores_aside');
    expect(JSON.parse(new TextDecoder().decode(opened ?? new Uint8Array()))).toEqual(rest);
    expect(openBytes(result.ctx.keys, 'replay-seal', blob, DEVICE_LIST_SEAL)).toBeNull();
  });

  it('the stores that were given back are written sealed, and under their own name', async () => {
    const rest = { accountId: newId(), stores: [newId()] };
    const jobId = newId();
    const job = { id: jobId, createdOn: NOW };
    const payload = { kind: 'stores_back', ...rest } as const;
    const result = await runJob(replayLogJob, payload, { clock: new FakeClock(NOW), job });
    const { text, entry } = await readEntry(`replay/stores/2027-03-05/${jobId}.json`);
    const { kind, sealed } = StoresReplayEntrySchema.parse(entry);
    expect(kind).toBe('stores_back');
    expect(text).not.toContain(rest.accountId);
    const blob = Buffer.from(sealed, 'base64');
    const opened = openBytes(result.ctx.keys, 'replay-seal', blob, 'stores_back');
    expect(JSON.parse(new TextDecoder().decode(opened ?? new Uint8Array()))).toEqual(rest);
    expect(openBytes(result.ctx.keys, 'replay-seal', blob, 'stores_aside')).toBeNull();
  });

  it('an entry of a list that is gone with its account writes nothing', async () => {
    const payload = {
      kind: 'device_list',
      accountId: newId(),
      identity: 'd'.repeat(96),
      number: 2,
    } as const;
    const result = await runJob(replayLogJob, payload, { clock: new FakeClock(NOW) });
    expect(result.outcome).toBe('completed');
    expect(await listTestKeys('backups', 'replay/')).toEqual([]);
  });

  it('no user id appears in clear in any object or log line', async () => {
    const user = await insertUser(getTestDb());
    expect(user.email).toContain(marker());
    const post = await insertPost(getTestDb(), { authorId: user.id });
    const actionId = await adminActionAt(new Date('2027-03-05T08:00:00.000Z'));
    const payloads: JobPayload<'replay.log'>[] = [
      { kind: 'user_suspended', targetId: user.id, adminActionId: actionId, reason: 'legal' },
      { kind: 'post_removed', targetId: post.id, adminActionId: actionId, reason: null },
    ];
    for (const payload of payloads) {
      const result = await runJob(replayLogJob, payload, { clock: new FakeClock(NOW) });
      expect(result.outcome).toBe('completed');
      expect(result.logs.some((line) => line.raw.includes(user.id))).toBe(false);
      expect(result.logs.some((line) => line.raw.includes(marker()))).toBe(false);
      expect(
        result.logs.filter((line) => line.parsed.event === 'replay.logged').at(-1)?.parsed['kind'],
      ).toBe(payload.kind);
    }
    for (const key of await listTestKeys('backups', 'replay/moderation/')) {
      const { text } = await readEntry(key);
      expect(text).not.toContain(user.id);
      expect(text).not.toContain(marker());
    }
  });

  it('a retry writes the same key with the same bytes', async () => {
    const actionId = await adminActionAt(new Date('2027-03-05T08:00:00.000Z'));
    const jobId = newId();
    const payload: JobPayload<'replay.log'> = {
      kind: 'comment_removed',
      targetId: newId(),
      adminActionId: actionId,
      reason: null,
    };
    await runJob(replayLogJob, payload, { clock: new FakeClock(NOW), job: { id: jobId } });
    const key = `replay/moderation/2027-03-05/${jobId}.json`;
    const first = (await readEntry(key)).text;
    const retried = await runJob(replayLogJob, payload, {
      clock: new FakeClock(new Date(NOW.getTime() + 60_000)),
      job: { id: jobId, retryCount: 1 },
    });
    expect(retried.outcome).toBe('completed');
    expect((await readEntry(key)).text).toBe(first);
    expect(await listTestKeys('backups', 'replay/moderation/')).toEqual([key]);
  });

  it('a missing admin_actions row is a permanent failure', async () => {
    const result = await runJob(replayLogJob, {
      kind: 'post_removed',
      targetId: newId(),
      adminActionId: newId(),
      reason: null,
    });
    expect(result.outcome).toBe('permanent');
    expect(await listTestKeys('backups', 'replay/moderation/')).toEqual([]);
  });

  it("an automatic entry takes the job's createdOn", async () => {
    const user = await insertUser(getTestDb());
    const createdOn = new Date('2027-03-06T00:00:01.000Z');
    const jobId = newId();
    const result = await runJob(
      replayLogJob,
      { kind: 'user_suspended', targetId: user.id, adminActionId: null, reason: 'under_18' },
      { clock: new FakeClock(NOW), job: { id: jobId, createdOn } },
    );
    expect(result.outcome).toBe('completed');
    const { entry } = await readEntry(`replay/moderation/2027-03-06/${jobId}.json`);
    expect(entry).toMatchObject({
      kind: 'user_suspended',
      reason: 'under_18',
      at: createdOn.toISOString(),
    });
  });

  it('a suspension says whether the account was found to be under 13', async () => {
    const user = await insertUser(getTestDb());
    const found = async (
      under13: boolean,
      by: 'admin' | 'signal',
      kind: 'user_suspended' | 'user_restored' = 'user_suspended',
    ): Promise<unknown> => {
      const action = await insertAdminAction(getTestDb(), {
        action: 'user.suspend',
        target: {
          type: 'user',
          id: user.id,
          reason: 'under_18',
          ...(under13 ? { under_13: true } : {}),
        },
        createdAt: NOW,
      });
      const jobId = newId();
      const payload: JobPayload<'replay.log'> = {
        kind,
        targetId: user.id,
        adminActionId: by === 'admin' ? action.id : null,
        reason: 'under_18',
        ...(by === 'signal' && under13 ? { under13: true } : {}),
      };
      const result = await runJob(replayLogJob, payload, { job: { id: jobId, createdOn: NOW } });
      expect(result.outcome).toBe('completed');
      const { entry } = await readEntry(`replay/moderation/2027-03-05/${jobId}.json`);
      return (entry as Record<string, unknown>)['under13'];
    };
    expect(await found(true, 'admin')).toBe(true);
    expect(await found(true, 'signal')).toBe(true);
    expect(await found(false, 'admin')).toBeUndefined();
    expect(await found(false, 'signal')).toBeUndefined();
    expect(await found(true, 'admin', 'user_restored')).toBeUndefined();
  });

  it('a suspension says whether it is a late ban', async () => {
    const user = await insertUser(getTestDb());
    const lateBan = async (
      late: boolean,
      kind: 'user_suspended' | 'user_restored',
    ): Promise<unknown> => {
      const target = { type: 'user', id: user.id, reason: 'under_18' };
      const action = await insertAdminAction(getTestDb(), {
        action: 'user.suspend',
        target: late ? { ...target, late_ban: true } : target,
        createdAt: NOW,
      });
      const jobId = newId();
      const payload: JobPayload<'replay.log'> = {
        kind,
        targetId: user.id,
        adminActionId: action.id,
        reason: 'under_18',
      };
      const result = await runJob(replayLogJob, payload, { job: { id: jobId, createdOn: NOW } });
      expect(result.outcome).toBe('completed');
      const { entry } = await readEntry(`replay/moderation/2027-03-05/${jobId}.json`);
      expect(ModerationReplayEntrySchema.safeParse(entry).success).toBe(true);
      return (entry as Record<string, unknown>)['lateBan'];
    };
    expect(await lateBan(true, 'user_suspended')).toBe(true);
    expect(await lateBan(false, 'user_suspended')).toBeUndefined();
    expect(await lateBan(true, 'user_restored')).toBeUndefined();
  });

  it('a store that refuses the write is retried', async () => {
    const backups = await getTestBucket('backups');
    const result = await runJob(
      replayLogJob,
      { kind: 'post_removed', targetId: newId(), adminActionId: null, reason: null },
      { storage: { backups: { client: backups.client, bucket: `${backups.bucket}_gone` } } },
    );
    expect(result.outcome).toBe('failed');
  });

  it('is idempotent', async () => {
    const user = await insertUser(getTestDb());
    const jobId = newId();
    const payload: JobPayload<'replay.log'> = {
      kind: 'user_restored',
      targetId: user.id,
      adminActionId: null,
      reason: null,
    };
    const options = { clock: new FakeClock(NOW), job: { id: jobId, createdOn: NOW } };
    expect((await runJob(replayLogJob, payload, options)).outcome).toBe('completed');
    const key = `replay/moderation/2027-03-05/${jobId}.json`;
    const first = (await readEntry(key)).text;
    expect((await runJob(replayLogJob, payload, options)).outcome).toBe('completed');
    expect((await readEntry(key)).text).toBe(first);
    expect(await listTestKeys('backups', 'replay/moderation/')).toEqual([key]);
  });
});
