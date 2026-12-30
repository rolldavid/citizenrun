import { chatIdentities, users } from '@citizenrun/db';
import { getTestDb, KeyLogDatabases } from '@citizenrun/db/testing';
import {
  beginLog,
  checkFollow,
  checkHistory,
  checkLookup,
  KeyLog,
  logAt,
  migrateLog,
  NameSecret,
  newSecrets,
  publicKeyOf,
  runLog,
  StateSigner,
} from '@citizenrun/key-log';
import type { LogName, LogValue, LogWriter } from '@citizenrun/key-log';
import { ERROR_CODES } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { FLAG_CACHE_MS } from '@citizenrun/db';
import { LOOKUPS_PER_HOUR } from '../../services/protected/key-log.ts';
import type { KeyLogOwn, KeyLogState, ProtectedIdentities } from '../../services/protected/wire.ts';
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
    expect(await lists(true)).toMatchObject({ proof: null, handleProof: null });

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
    // Only who asks for handles gets them, and nobody a proof of somebody whose list is not theirs to see.
    expect(await lists(false)).toMatchObject({ handleProof: null, proof: { type: 'lookup' } });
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
      Object.assign(deps, { keyLog });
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
