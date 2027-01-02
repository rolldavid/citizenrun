import { randomUUID } from 'node:crypto';
import { chatIdentities, sessions, users } from '@citizenrun/db';
import { getTestDb, KeyLogDatabases } from '@citizenrun/db/testing';
import {
  beginLog,
  checkFollow,
  checkHistory,
  checkLookup,
  KeyLog,
  logAt,
  LogError,
  migrateLog,
  NameSecret,
  newSecrets,
  publicKeyOf,
  runLog,
  StateSigner,
} from '@citizenrun/key-log';
import type { LogName, LogState, LogValue, LogWriter, Proof } from '@citizenrun/key-log';
import { ERROR_CODES } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { FLAG_CACHE_MS } from '@citizenrun/db';
import { LOOKUPS_PER_HOUR, proofsOf } from '../../services/protected/key-log.ts';
import type { KeyLogOwn, KeyLogState, ProtectedIdentities } from '../../services/protected/wire.ts';
import type { Viewer } from '../../middleware/session.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import { openProtected, refused, two } from '../../testing/protected-chats.ts';
import type { TestPhone } from '../../testing/protected-phone.ts';

const databases = new KeyLogDatabases();
afterAll(() => databases.end());
const db = () => getTestDb();
const turn = (enabled: boolean) =>
  db().execute(sql`update app_flags set enabled = ${enabled} where key = 'protected_key_log'`);

type World = { testApp: TestApp; writer: LogWriter; put(...names: LogName[]): Promise<void> };
/** An app beside a log of its own, which holds what `put` is given, as it is true in the tables. */
async function world(): Promise<World> {
  const { pool } = await databases.make();
  const secrets = newSecrets();
  const names = new NameSecret(secrets.names);
  const testApp = await createTestApp({ keyLog: new KeyLog({ pool, names }) });
  const pages = new Map<string, Uint8Array>();
  let waiting: LogName[] = [];
  let shown: LogState | null = null;
  const writer: LogWriter = {
    ...{ pool, names, signer: new StateSigner(secrets.signer) },
    now: () => Math.floor(testApp.deps.clock.now().getTime() / 1000),
    store: {
      put: (key, page) =>
        Promise.resolve(pages.has(key) ? 'exists' : (pages.set(key, page), 'stored')),
      get: (key) => Promise.resolve(pages.get(key) ?? null),
      first: () => Promise.resolve([...pages.keys()].sort()[0] ?? null),
    },
    source: {
      pending: async () =>
        Promise.all(
          waiting.map(async (name, at) => ({ mark: String(at), name, value: await truth(name) })),
        ),
      done: () => Promise.resolve(void (waiting = [])),
      seen: () => Promise.resolve(shown),
      saw: (state) => Promise.resolve(void (shown = state)),
    },
  };
  await migrateLog(pool);
  await beginLog(writer);
  const put = async (...given: LogName[]): Promise<void> => {
    waiting = given;
    expect(await runLog(writer)).toMatchObject({ end: 'quiet', refused: 0 });
  };
  return { testApp, writer, put };
}
async function truth(name: LogName): Promise<LogValue | null> {
  if (name.type === 'handle') {
    const [row] = await db().select().from(users).where(eq(users.handle, name.handle));
    return row === undefined ? null : { type: 'handle', account: row.id };
  }
  const [row] = await db()
    .select()
    .from(chatIdentities)
    .where(and(eq(chatIdentities.accountId, name.account), eq(chatIdentities.state, 'current')));
  if (row === undefined) return null;
  const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');
  const { identity, listNumber: number, listHash } = row;
  return { type: 'account', identity: hex(identity), number, listHash: hex(listHash) };
}
const handleOf = async (account: string): Promise<string> => {
  const [row] = await db().select().from(users).where(eq(users.id, account));
  return row?.handle ?? '';
};
/** As an app checks it, which has the public keys and no secret. */
async function keysOf({ writer }: World) {
  const first = await new KeyLog(writer).state(0);
  if (first === null) throw new Error('The log was not begun.');
  const vrf = await publicKeyOf(writer.names);
  return { vrf, first: first.state, signers: [writer.signer.publicKey] };
}
const read = <T extends KeyLogState & { bytes: string }>(proof: T) => ({
  ...proof,
  signature: Buffer.from(proof.signature, 'base64url'),
  bytes: Buffer.from(proof.bytes, 'base64url'),
});
/** As an app asks that has the log's keys. */
const asked = (people: readonly TestPhone[], handles = true) => ({
  people: people.map(({ account }) => ({ account, known: 0, identity: null })),
  handles,
  proofs: true,
});

let at: World;
beforeEach(async () => {
  await openProtected(true);
  await turn(true);
  at = await world();
});

describe('the key log beside the lists of devices', () => {
  it('proves the list and the handle of a contact with the list itself', async () => {
    const { ann, ben } = await two(at.testApp);
    const handle = await handleOf(ben.account);
    const lists = async (handles: boolean) =>
      (
        await ann.took<ProtectedIdentities>(
          await ann.post('/chat-identities', asked([ben], handles)),
        )
      ).lists[0];
    // Not logged yet, a minute at most: the list comes all the same.
    const early = await lists(true);
    expect(early).toMatchObject({ proof: null, handleProof: null });
    expect(early).not.toHaveProperty('provenHandle');

    await at.put({ type: 'account', account: ben.account }, { type: 'handle', handle });
    const list = await lists(true);
    const keys = await keysOf(at);
    if (list?.proof == null || list.handleProof == null) throw new Error('There is no proof.');
    const account: LogName = { type: 'account', account: ben.account };
    expect((await checkLookup(keys, account, read(list.proof))).value).toEqual(
      await truth(account),
    );
    expect(
      (await checkLookup(keys, { type: 'handle', handle }, read(list.handleProof))).value,
    ).toEqual({ type: 'handle', account: ben.account });
    // Which handle that is stands beside it, as the account may have another by now.
    expect(list.provenHandle).toBe(handle);
    // Only who asks for handles gets them, and nobody a proof of somebody whose list is not theirs to see.
    const without = await lists(false);
    expect(without).toMatchObject({ handleProof: null, proof: { type: 'lookup' } });
    expect(without).not.toHaveProperty('provenHandle');
  });

  it('gives no proof to an app that does not ask for one, for it would refuse the list with it', async () => {
    const { ann, ben } = await two(at.testApp);
    const handle = await handleOf(ben.account);
    await at.put({ type: 'account', account: ben.account }, { type: 'handle', handle });
    const { people, handles } = asked([ben]);
    // Without the field, as every app before the log asks.
    for (const body of [
      { people, handles },
      { people, handles, proofs: false },
    ]) {
      const { lists } = await ann.took<ProtectedIdentities>(
        await ann.post('/chat-identities', body),
      );
      expect(lists).toHaveLength(1);
      expect(lists[0]?.entries).toHaveLength(1);
      expect(lists[0]).toMatchObject({ proof: null, handleProof: null });
    }
    // The log was not asked: nothing is counted against what this person may look up.
    const counted = await db().execute<{ key: string }>(
      sql`select key from rate_limits where key like '%keylog_lookups%'`,
      'objects',
    );
    expect(counted).toEqual([]);
  });

  it('never gives a proof of a newer list than the one it gives', async () => {
    const { ann, ben } = await two(at.testApp);
    const name: LogName = { type: 'account', account: ben.account };
    await at.put(name);
    const { deps } = at.testApp;
    const real = deps.keyLog;
    if (real === null) throw new Error('There is no log.');
    // Ben's list grows, and the log has it, at the moment in which ann's question is answered.
    const lookup = async (asks: LogName) => {
      await db().execute(sql`with next as (
          insert into chat_device_lists (account_id, identity, number, entry, hash, created_at)
          select account_id, identity, number + 1, entry, hash, created_at from chat_device_lists
          where account_id = ${ben.account}::uuid returning account_id)
        update chat_identities i set list_number = 2 from next where i.account_id = next.account_id`);
      await at.put(name);
      return real.lookup(asks);
    };
    const state = (epoch?: number) => real.state(epoch);
    Object.assign(deps, { keyLog: { lookup, state } });
    const { lists } = await ann.took<ProtectedIdentities>(
      await ann.post('/chat-identities', asked([ben], false)),
    );
    const [list] = lists;
    if (list?.proof == null) throw new Error('There is no proof.');
    const { value } = await checkLookup(await keysOf(at), name, read(list.proof));
    expect(value).toMatchObject({ number: 2 });
    expect(list.entries).toHaveLength(2);
  });

  it('gives a device what stands under its own account and handle, from the number it knows on', async () => {
    const { ann } = await two(at.testApp);
    await refused(await ann.get('/chat-log/own'), 'not_found');
    const names: LogName[] = [
      { type: 'account', account: ann.account },
      { type: 'handle', handle: await handleOf(ann.account) },
    ];
    await at.put(...names);
    const own = await ann.took<KeyLogOwn>(await ann.get('/chat-log/own?account=0'));
    const keys = await keysOf(at);
    if (own.handle === null || names[0] === undefined) throw new Error('There is no proof.');
    const { entries } = await checkHistory(keys, names[0], read(own.account), 0);
    expect(entries.map(({ value }) => value)).toEqual([await truth(names[0])]);
    expect(own.handle.type).toBe('history');
    await refused(await ann.get('/chat-log/own?account=-1'), 'invalid_request');
    await refused(await ann.get('/chat-log/own?person=1'), 'invalid_request');
    await refused(await at.testApp.request.get('/v1/chat-log/own'), 'unauthenticated');
  });

  it('never keeps a list from coming: off, without its secret, standing still or silent', async () => {
    const { ann, ben } = await two(at.testApp);
    await at.put({ type: 'account', account: ben.account });
    const bare = async (): Promise<void> => {
      const answer = await ann.took<ProtectedIdentities>(
        await ann.post('/chat-identities', asked([ben])),
      );
      expect(answer.lists).toHaveLength(1);
      expect(answer.lists[0]).toMatchObject({ proof: null, handleProof: null });
      await refused(await ann.get('/chat-log/own'), 'unavailable');
      await refused(await at.testApp.request.get('/v1/chat-log/state'), 'unavailable');
      await refused(await at.testApp.request.get('/v1/chat-log/follow?from=0&to=1'), 'unavailable');
    };
    await turn(false);
    at.testApp.deps.clock.advance(FLAG_CACHE_MS);
    await bare();
    await turn(true);
    at.testApp.deps.clock.advance(FLAG_CACHE_MS);

    const { deps } = at.testApp;
    const real = deps.keyLog;
    const setLog = (keyLog: KeyLog | null): void => {
      Object.assign(deps, { keyLog, openKeyLog: keyLog });
    };
    setLog(null);
    await bare();
    // Told once, however many ask.
    expect((await queuedJobs(db(), 'ops.alert')).map(({ data }) => data)).toEqual([
      { kind: 'key_log_unset', values: {} },
    ]);
    setLog(real);
    await at.writer.pool.connect().then(async (client) => {
      await client.query(`update log_head set stopped = 'split', stopped_at = now()`);
      client.release();
    });
    await bare();
    const silent = { connect: () => new Promise<never>(() => undefined) };
    setLog(new KeyLog({ pool: silent, names: at.writer.names }));
    const from = performance.now();
    expect((await ann.post('/chat-identities', asked([ben]))).status).toBe(200);
    expect(performance.now() - from).toBeLessThan(6000);
    // Whoever comes next does not wait for it as well.
    const next = performance.now();
    expect((await ann.post('/chat-identities', asked([ben]))).status).toBe(200);
    expect(performance.now() - next).toBeLessThan(2500);
    // Said in the log, with a word and nobody's name.
    const said = at.testApp.logs.filter(({ parsed }) => parsed.event === 'keylog.unavailable');
    expect(new Set(said.map(({ parsed }) => parsed.why))).toEqual(
      new Set(['no_log', 'stopped', 'no_answer']),
    );
    expect(JSON.stringify(said)).not.toContain(ben.account);
  }, 30_000);

  it('leaves out the proof of a name that is damaged and no other, and says so once', async () => {
    const { ann, ben } = await two(at.testApp);
    const handle = await handleOf(ben.account);
    await at.put({ type: 'account', account: ben.account });
    await at.put({ type: 'account', account: ann.account }, { type: 'handle', handle });
    // What the log does when a row that this name needs cannot be read. Which rows those are is chance.
    class DamagedAtBen extends KeyLog {
      #refuses(name: LogName): boolean {
        return name.type === 'account' && name.account === ben.account;
      }
      override lookup(name: LogName): Promise<Proof | null> {
        return this.#refuses(name) ? Promise.reject(new LogError('damaged')) : super.lookup(name);
      }
      override history(name: LogName, known: number | null): Promise<Proof | null> {
        return this.#refuses(name)
          ? Promise.reject(new LogError('damaged'))
          : super.history(name, known);
      }
    }
    const { deps } = at.testApp;
    Object.assign(deps, { keyLog: new DamagedAtBen(at.writer) });
    const [viewer] = await db()
      .select({ userId: sessions.userId, sessionId: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, ann.account));
    const accounts = [ben.account, ann.account];
    for (let time = 0; time < 2; time += 1) {
      const said = await proofsOf(deps, viewer as Viewer, { accounts, handles: true });
      expect(said.get(ben.account)).toMatchObject({ proof: null, provenHandle: handle });
      expect(said.get(ann.account)?.proof).toMatchObject({ type: 'lookup' });
    }
    // The own line of whoever's it is.
    await refused(await ben.get('/chat-log/own'), 'unavailable');
    expect((await ann.get('/chat-log/own')).status).toBe(200);
    expect((await queuedJobs(db(), 'ops.alert')).map(({ data }) => data)).toEqual([
      { kind: 'key_log_damaged', values: {} },
    ]);
    const lines = JSON.stringify(at.testApp.logs.filter(({ parsed }) => parsed.why === 'damaged'));
    expect(lines).toContain('keylog.unavailable');
    expect(lines).not.toContain(ben.account);
    expect(lines).not.toContain(handle);
  });

  it('answers somebody who asks for very many without the proofs, and with the lists', async () => {
    const { ann, ben } = await two(at.testApp);
    await at.put({ type: 'account', account: ben.account });
    const ask = async () => {
      const answer = await ann.took<ProtectedIdentities>(
        await ann.post('/chat-identities', asked([ben])),
      );
      expect(answer.lists).toHaveLength(1);
      return answer.lists[0]?.proof;
    };
    expect(await ask()).not.toBeNull();
    await db().execute(
      sql`update rate_limits set count = ${LOOKUPS_PER_HOUR - 1} where key like '%keylog_lookups%'`,
    );
    expect(await ask()).toBeNull();
    at.testApp.deps.clock.advance(3_600_000);
    expect(await ask()).not.toBeNull();
  });
});

/** The log's pool, on a machine so busy that each connection takes this long. */
const slowly = (pool: LogWriter['pool'], ms: number): LogWriter['pool'] => ({
  connect: async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
    return pool.connect();
  },
});

describe('the key log on a slow day', () => {
  it('answers a question about very many in part, and nobody else has to wait for it', async () => {
    const { ann, ben } = await two(at.testApp);
    await at.put({ type: 'account', account: ben.account });
    const { deps } = at.testApp;
    const { names, pool } = at.writer;
    Object.assign(deps, { keyLog: new KeyLog({ pool: slowly(pool, 100), names }) });
    const [viewer] = await db()
      .select({ userId: sessions.userId, sessionId: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, ann.account));
    if (viewer === undefined) throw new Error('There is no session.');
    const many = [ben.account, ...Array.from({ length: 99 }, () => randomUUID())];
    const from = performance.now();
    const said = await proofsOf(deps, viewer as Viewer, { accounts: many, handles: false });
    expect(performance.now() - from).toBeLessThan(2900);
    expect(said.get(ben.account)?.proof).toMatchObject({ type: 'lookup' });
    expect(said.size).toBeGreaterThan(1);
    expect(said.size).toBeLessThan(many.length);
    // Only what was answered counts, for the app has to ask for the others again.
    const [count] = await db().execute<{ count: number }>(
      sql`select count from rate_limits where key like '%keylog_lookups%'`,
      'objects',
    );
    expect(count?.count).toBe(said.size);
    const next = await proofsOf(deps, viewer as Viewer, { accounts: [ben.account], handles: true });
    expect(next.get(ben.account)?.proof).toMatchObject({ type: 'lookup' });
  }, 30_000);

  it('makes a proof of one state once, and another one when the log has gone on', async () => {
    const { ann, ben } = await two(at.testApp);
    await at.put({ type: 'account', account: ben.account });
    let reads = 0;
    const { names, pool } = at.writer;
    const counted = {
      connect: () => {
        reads += 1;
        return pool.connect();
      },
    };
    Object.assign(at.testApp.deps, { keyLog: new KeyLog({ pool: counted, names }) });
    const proofBy = async (one: TestPhone, other: TestPhone) => {
      const { lists } = await one.took<ProtectedIdentities>(
        await one.post('/chat-identities', asked([other])),
      );
      return lists[0]?.proof;
    };
    const first = await proofBy(ann, ben);
    const before = reads;
    expect(await proofBy(ann, ben)).toEqual(first);
    // The newest state is asked for once a second, and nothing else.
    expect(reads - before).toBeLessThanOrEqual(1);
    await at.put({ type: 'account', account: ann.account });
    await expect
      .poll(async () => (await proofBy(ann, ben))?.state.epoch, { timeout: 5000 })
      .toBe(2);
    const later = await proofBy(ann, ben);
    const keys = await keysOf(at);
    if (later == null) throw new Error('There is no proof.');
    const account: LogName = { type: 'account', account: ben.account };
    expect((await checkLookup(keys, account, read(later))).value).toEqual(await truth(account));
  });

  it('goes on answering for a state while somebody asks for very many steps', async () => {
    const { ann } = await two(at.testApp);
    await at.put({ type: 'account', account: ann.account });
    const { deps, request } = at.testApp;
    const { names, pool } = at.writer;
    Object.assign(deps, { openKeyLog: new KeyLog({ pool: slowly(pool, 400), names }) });
    const flood = Array.from({ length: 25 }, () => request.get('/v1/chat-log/follow?from=0&to=1'));
    const states = Array.from({ length: 3 }, () => request.get('/v1/chat-log/state?epoch=1'));
    expect((await Promise.all(states)).map(({ status }) => status)).toEqual([200, 200, 200]);
    const statuses = (await Promise.all(flood)).map(({ status }) => status);
    expect(new Set(statuses)).toEqual(new Set([200, ERROR_CODES.unavailable.status]));
    expect((await request.get('/v1/chat-log/state?epoch=1')).status).toBe(200);
  }, 30_000);
});

describe('the key log for whoever watches it', () => {
  it('is read without an account, as the witness reads it, and names nobody', async () => {
    const { ann, ben } = await two(at.testApp);
    for (const { account } of [ann, ben]) await at.put({ type: 'account', account });
    const answers: string[] = [];
    // The very client a watcher runs, on this app instead of a network.
    const log = logAt('http://localhost/v1', async (url) => {
      const { pathname, search } = new URL(url instanceof Request ? url.url : url);
      const answer = await at.testApp.app.request(`${pathname}${search}`);
      answers.push(await answer.clone().text());
      return answer;
    });
    const [zero, newest] = [await log.state(0), await log.state(null)];
    if (zero === null || newest === null) throw new Error('There is no state.');
    expect([zero.state.epoch, newest.state.epoch]).toEqual([0, 2]);
    const keys = await keysOf(at);
    expect(await checkFollow(keys, zero.state, await log.follow(0, 2))).toEqual(newest.state);
    for (const { account } of [ann, ben]) {
      expect(answers.join()).not.toContain(account);
    }
  });

  it('takes nothing from the proofs, however much is asked of it without an account', async () => {
    const { ann, ben } = await two(at.testApp);
    await at.put({ type: 'account', account: ben.account });
    const silent = { connect: () => new Promise<never>(() => undefined) };
    Object.assign(at.testApp.deps, {
      openKeyLog: new KeyLog({ pool: silent, names: at.writer.names }),
    });
    const { request } = at.testApp;
    const flood = [
      ...Array.from({ length: 40 }, () => request.get('/v1/chat-log/state?epoch=1')),
      ...Array.from({ length: 10 }, () => request.get('/v1/chat-log/follow?from=0&to=1')),
    ];
    const proofOfBen = async () => {
      const { lists } = await ann.took<ProtectedIdentities>(
        await ann.post('/chat-identities', asked([ben])),
      );
      return lists[0]?.proof;
    };
    // While the others wait for an answer, and also when they were told that there is none.
    expect(await proofOfBen()).toMatchObject({ type: 'lookup' });
    for (const answer of await Promise.all(flood)) await refused(answer, 'unavailable');
    expect(await proofOfBen()).toMatchObject({ type: 'lookup' });
    await refused(await request.get('/v1/chat-log/state'), 'unavailable');
  });

  it('reads the newest state once for all who ask within a second', async () => {
    let reads = 0;
    const { pool } = at.writer;
    const counted = {
      connect: () => {
        reads += 1;
        return pool.connect();
      },
    };
    Object.assign(at.testApp.deps, {
      openKeyLog: new KeyLog({ pool: counted, names: at.writer.names }),
    });
    const { request } = at.testApp;
    const ask = async (): Promise<number> => {
      const answer = await request.get('/v1/chat-log/state');
      expect(answer.status).toBe(200);
      return (await answer.json<KeyLogState>()).state.epoch;
    };
    expect(new Set(await Promise.all(Array.from({ length: 60 }, ask)))).toEqual(new Set([0]));
    expect(reads).toBe(1);
    // And not longer: a device compares what it is shown with what others saw.
    const { ann } = await two(at.testApp);
    await at.put({ type: 'account', account: ann.account });
    await expect.poll(ask, { timeout: 5000 }).toBe(1);
  });

  it('refuses what is no epoch, and says when the log has not come that far', async () => {
    const { request } = at.testApp;
    await refused(await request.get('/v1/chat-log/state?epoch=7'), 'not_found');
    for (const path of [
      ...['state?epoch=-1', 'state?epoch=1.5', 'state?epoch=x', `state?epoch=${'9'.repeat(20)}`],
      ...['state?name=ann', 'follow', 'follow?from=1', 'follow?from=2&to=2', 'follow?from=3&to=1'],
    ]) {
      await refused(await request.get(`/v1/chat-log/${path}`), 'invalid_request');
    }
    expect((await request.get('/v1/chat-log/follow?from=0&to=999')).status).toBe(200);
  });

  it('counts for each address, on each of two replicas', async () => {
    const { request } = at.testApp;
    const statuses: number[] = [];
    for (let time = 0; time < 32; time += 1) {
      statuses.push((await request.get('/v1/chat-log/follow?from=0&to=1')).status);
    }
    expect(statuses.filter((status) => status === 200)).toHaveLength(30);
    expect(statuses.at(-1)).toBe(ERROR_CODES.rate_limited.status);
    // The state is counted for itself.
    expect((await request.get('/v1/chat-log/state')).status).toBe(200);
  });
});
