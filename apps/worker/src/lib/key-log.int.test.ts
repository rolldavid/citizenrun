import { randomBytes } from 'node:crypto';
import { chatIdentities, chatLogNames, users } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import {
  getTestBucket,
  getTestDb,
  insertChatDevice,
  insertUser,
  KeyLogDatabases,
  resetStorage,
} from '@citizenrun/db/testing';
import {
  beginLog,
  changedSince,
  checkLookup,
  KeyLog,
  migrateLog,
  NameSecret,
  newSecrets,
  publicKeyOf,
  runLog,
  StateSigner,
} from '@citizenrun/key-log';
import type { LogName, LogRun, LogValue, LogWriter } from '@citizenrun/key-log';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { createLogSource, wantAgain } from './key-log-source.ts';
import { createLogStore, KEY_LOG_PREFIX } from './key-log-store.ts';

const databases = new KeyLogDatabases();
afterAll(() => databases.end());

let writer: LogWriter;
const clock = { now: 1_800_000_000 };
const secrets = newSecrets();
beforeEach(async () => {
  await resetStorage();
  writer = {
    pool: (await databases.make()).pool,
    names: new NameSecret(secrets.names),
    signer: new StateSigner(secrets.signer),
    store: createLogStore(await getTestBucket('backups')),
    source: createLogSource(getTestDb()),
    now: () => clock.now,
  };
  await migrateLog(writer.pool);
  await beginLog(writer);
});

const NOW = new Date('2027-01-15T08:00:00.000Z');
const db = () => getTestDb();
const waiting = async (): Promise<string[]> => {
  const rows = await db()
    .select({ kind: chatLogNames.kind, name: chatLogNames.name })
    .from(chatLogNames)
    .where(sql`${chatLogNames.wanted} is not null`)
    .orderBy(chatLogNames.wanted);
  return rows.map(({ kind, name }) => `${kind} ${name}`);
};
const all = async (): Promise<number> => db().$count(chatLogNames);
/**
 * What the log proves of a name, with every signature checked. Null: it was given up, which stands there
 * as zeros. Undefined: it was never there.
 */
async function logged(name: LogName): Promise<LogValue | null | undefined> {
  const log = new KeyLog(writer);
  const [proof, first] = [await log.lookup(name), await log.state(0)];
  if (proof === null || first === null) return undefined;
  const vrf = await publicKeyOf(writer.names);
  const keys = { vrf, first: first.state, signers: [new StateSigner(secrets.signer).publicKey] };
  const { value } = await checkLookup(keys, name, proof);
  const text = value.type === 'account' ? value.identity : value.account;
  return /^[0-]+$/.test(text) ? null : value;
}
const run = async (): Promise<LogRun> => {
  clock.now += 60;
  return runLog(writer);
};
const accountOf = (account: string): LogName => ({ type: 'account', account });
const handleOf = (handle: string): LogName => ({ type: 'handle', handle });
async function person(handle: string): Promise<string> {
  const { id } = await insertUser(db(), { handle });
  await insertChatDevice(db(), { userId: id, now: NOW });
  return id;
}
/** A next entry of the list, as the rules of the lists store one. */
const nextEntry = (on: Tx | ReturnType<typeof db>, accountId: string) =>
  on
    .update(chatIdentities)
    .set({ listNumber: sql`${chatIdentities.listNumber} + 1`, listHash: randomBytes(48) })
    .where(and(eq(chatIdentities.accountId, accountId), eq(chatIdentities.state, 'current')));
async function listOf(accountId: string): Promise<LogValue> {
  const [row] = await db()
    .select()
    .from(chatIdentities)
    .where(and(eq(chatIdentities.accountId, accountId), eq(chatIdentities.state, 'current')));
  if (row === undefined) throw new Error('There is no list.');
  const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');
  const { identity, listNumber: number, listHash } = row;
  return { type: 'account', identity: hex(identity), number, listHash: hex(listHash) };
}

function gate(): { opened: Promise<void>; open: () => void } {
  let open = (): void => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

describe('the newest state that was shown', () => {
  it('is kept beside the lists, and never goes back', async () => {
    const { source } = writer;
    const state = (epoch: number, byte: string) => ({ epoch, root: byte.repeat(32) });
    expect(await source.seen()).toBeNull();
    await source.saw(state(3, 'ab'));
    await source.saw(state(2, 'cd'));
    await source.saw(state(3, 'ef'));
    expect(await source.seen()).toEqual(state(3, 'ab'));
    await source.saw(state(4, 'cd'));
    expect(await source.seen()).toEqual(state(4, 'cd'));
  });

  it('is that of each run', async () => {
    await person('ann');
    await run();
    expect(await writer.source.seen()).toEqual((await new KeyLog(writer).state())?.state);
  });

  it('keeps a lost log from being begun again under its old secrets', async () => {
    await person('ann');
    await run();
    await resetStorage();
    const { pool } = await databases.make();
    await migrateLog(pool);
    const store = createLogStore(await getTestBucket('backups'));
    await expect(beginLog({ ...writer, pool, store })).rejects.toMatchObject({ code: 'no_log' });
  });
});

describe('names go to the key log', () => {
  it('of whoever has a list, and of nobody else', async () => {
    await insertUser(db(), { handle: 'no_chats' });
    expect(await all()).toBe(0);
    const ann = await person('ann.one');
    expect(await waiting()).toEqual([`account ${ann}`, 'handle ann.one']);

    expect(await run()).toMatchObject({ end: 'quiet', entries: 2, refused: 0 });
    expect(await logged(accountOf(ann))).toEqual(await listOf(ann));
    expect(await logged(handleOf('ann.one'))).toEqual({ type: 'handle', account: ann });
    expect(await logged(handleOf('no_chats'))).toBeUndefined();
    expect(await waiting()).toEqual([]);
    expect(await all()).toBe(2);
  });

  it('with each entry of a list, in the transaction that stores it', async () => {
    const ann = await person('ann');
    await run();
    await expect(
      db().transaction(async (tx) => {
        await nextEntry(tx, ann);
        throw new Error('taken back');
      }),
    ).rejects.toThrow('taken back');
    expect(await waiting()).toEqual([]);

    await nextEntry(db(), ann);
    await nextEntry(db(), ann);
    // Two entries in a minute are one line, and the newest covers the one before.
    expect(await waiting()).toEqual([`account ${ann}`]);
    expect(await run()).toMatchObject({ epochs: 1, entries: 1 });
    expect(await logged(accountOf(ann))).toEqual(await listOf(ann));
    // Nothing a device is not told of: when somebody was seen, or a key that is no part of the list.
    await db().update(chatIdentities).set({ hasRecoveryKey: true });
    expect(await waiting()).toEqual([]);
  });

  it('with a reset, which takes the place of the identity before', async () => {
    const ann = await person('ann');
    await run();
    await db().transaction(async (tx) => {
      await tx.update(chatIdentities).set({ state: 'replaced' });
      await tx.insert(chatIdentities).values({
        ...{ accountId: ann, identity: randomBytes(48) },
        ...{ listNumber: 1, listHash: randomBytes(48) },
      });
    });
    expect(await run()).toMatchObject({ refused: 0 });
    expect(await logged(accountOf(ann))).toEqual(await listOf(ann));
    expect(await logged(accountOf(ann))).toMatchObject({ number: 1 });
  });

  it('with a new handle, and the one before is nobody\u2019s, or of the next who takes it', async () => {
    const [ann, ben] = [await person('ann'), await person('ben')];
    await run();
    await db().update(users).set({ handle: 'annie' }).where(eq(users.id, ann));
    expect(await waiting()).toEqual(['handle ann', 'handle annie']);
    await run();
    expect(await logged(handleOf('annie'))).toEqual({ type: 'handle', account: ann });
    expect(await logged(handleOf('ann'))).toBeNull();
    // Nothing of it is kept here either.
    expect(await all()).toBe(4);
    await db().update(users).set({ handle: 'ann' }).where(eq(users.id, ben));
    await run();
    expect(await logged(handleOf('ann'))).toEqual({ type: 'handle', account: ben });
    expect(await logged(handleOf('ben'))).toBeNull();
  });

  it('and are given up there and forgotten here with the account', async () => {
    const [ann, ben] = [await person('ann'), await person('ben')];
    await run();
    await db().delete(users).where(eq(users.id, ann));
    expect((await waiting()).sort()).toEqual([`account ${ann}`, 'handle ann']);
    await run();
    expect(await logged(accountOf(ann))).toBeNull();
    expect(await logged(handleOf('ann'))).toBeNull();
    expect(await all()).toBe(2);

    // Whoever goes before the log heard of them leaves nothing, so nothing waits for a log that is off.
    const cat = await person('cat');
    await db().delete(users).where(eq(users.id, cat));
    expect(await waiting()).toEqual([]);
    expect(await logged(accountOf(ben))).toEqual(await listOf(ben));
  });
});

describe('no change is lost', () => {
  it('that comes while the log is written', async () => {
    const ann = await person('ann');
    const { source } = writer;
    let changes = 0;
    const between = {
      ...writer,
      source: {
        ...source,
        pending: async (most: number) => {
          const names = await source.pending(most);
          if (names.length > 0 && changes < 3) {
            changes += 1;
            await nextEntry(db(), ann);
          }
          return names;
        },
      },
    };
    expect(await runLog(between)).toMatchObject({ end: 'quiet', refused: 0 });
    expect(await listOf(ann)).toMatchObject({ number: 4 });
    expect(await logged(accountOf(ann))).toEqual(await listOf(ann));
    expect(await waiting()).toEqual([]);
  });

  it('that is stored but not yet to be seen when its name is read', async () => {
    const ann = await person('ann');
    const [stored, seen] = [gate(), gate()];
    const change = db().transaction(async (tx) => {
      await nextEntry(tx, ann);
      stored.open();
      await seen.opened;
    });
    await stored.opened;
    // Opened in any case, so that a failure here leaves no transaction behind.
    onTestFinished(seen.open);
    // The name is held by the change, so it is passed over, and the handle goes alone.
    expect(await runLog(writer)).toMatchObject({ entries: 1 });
    expect(await logged(accountOf(ann))).toBeUndefined();
    seen.open();
    await change;
    await run();
    expect(await logged(accountOf(ann))).toEqual(await listOf(ann));
  });

  it('and nobody waits for the log: a name that is just being changed stays for the next run', async () => {
    const ann = await person('ann');
    const { source } = writer;
    const marks = (await source.pending(10)).map(({ mark }) => mark);
    const [held, over] = [gate(), gate()];
    onTestFinished(over.open);
    const change = db().transaction(async (tx) => {
      await nextEntry(tx, ann);
      held.open();
      await over.opened;
      throw new Error('taken back');
    });
    const ended = expect(change).rejects.toThrow('taken back');
    await held.opened;
    // Whoever waits here for the change, and holds the handle, can end in a deadlock with it.
    await source.done(marks, []);
    over.open();
    await ended;
    expect(await waiting()).toEqual([`account ${ann}`]);
    expect(await run()).toMatchObject({ end: 'quiet', refused: 0 });
    expect(await logged(accountOf(ann))).toEqual(await listOf(ann));
    expect(await waiting()).toEqual([]);
  });

  it('when the process ends before the names are ticked off', async () => {
    const ann = await person('ann');
    const { source } = writer;
    const done = () => Promise.reject(new Error('the process ended'));
    await expect(runLog({ ...writer, source: { ...source, done } })).rejects.toThrow('ended');
    expect(await logged(accountOf(ann))).toEqual(await listOf(ann));
    // The account goes before the next run: the log has it, so it is given up there.
    await db().delete(users).where(eq(users.id, ann));
    await run();
    expect(await logged(accountOf(ann))).toBeNull();
    expect(await logged(handleOf('ann'))).toBeNull();
    expect(await all()).toBe(0);
  });

  it('of many people who change at once, beside a log that runs all the time', async () => {
    const people = await Promise.all(
      Array.from({ length: 12 }, (_, at) => person(`many_${String(at)}`)),
    );
    const over = new AbortController();
    const running = (async () => {
      while (!over.signal.aborted) await runLog(writer);
    })();
    await Promise.all(
      people.map(async (id, at) => {
        for (let round = 0; round < 6; round += 1) await nextEntry(db(), id);
        if (at % 3 === 0)
          await db()
            .update(users)
            .set({ handle: `else_${String(at)}` })
            .where(eq(users.id, id));
        if (at % 4 === 0) await db().delete(users).where(eq(users.id, id));
      }),
    );
    over.abort();
    await running;
    await run();
    for (const [at, id] of people.entries()) {
      const isGone = at % 4 === 0;
      const handle = at % 3 === 0 ? `else_${String(at)}` : `many_${String(at)}`;
      const known = await logged(accountOf(id));
      if (isGone) expect(known ?? null).toBeNull();
      else expect(known).toEqual(await listOf(id));
      const holder = await logged(handleOf(handle));
      if (isGone) expect(holder ?? null).toBeNull();
      else expect(holder).toEqual({ type: 'handle', account: id });
    }
    expect(await waiting()).toEqual([]);
  });
});

describe('after a restore of the application', () => {
  it('every name that changed since is compared, and what the log knows better is noted', async () => {
    const [ann, ben] = [await person('ann'), await person('ben')];
    await run();
    const since = clock.now + 1;
    const [annBefore] = await db()
      .select()
      .from(chatIdentities)
      .where(eq(chatIdentities.accountId, ann));
    // After the backup: ann adds a device, ben takes another handle, cat comes.
    await nextEntry(db(), ann);
    await db().update(users).set({ handle: 'benny' }).where(eq(users.id, ben));
    const cat = await person('cat');
    await run();
    // The backup is put back.
    await db().delete(users).where(eq(users.id, cat));
    await db().update(users).set({ handle: 'ben' }).where(eq(users.id, ben));
    if (annBefore === undefined) throw new Error('There is no list.');
    await db().update(chatIdentities).set(annBefore).where(eq(chatIdentities.accountId, ann));
    await db().delete(chatLogNames);
    const { source } = writer;

    await wantAgain(db(), await changedSince(writer, since));
    expect(await run()).toMatchObject({ end: 'quiet', refused: 1 });

    expect(await logged(accountOf(cat))).toBeNull();
    expect(await logged(handleOf('cat'))).toBeNull();
    expect(await logged(handleOf('ben'))).toEqual({ type: 'handle', account: ben });
    expect(await logged(handleOf('benny'))).toBeNull();
    expect(await logged(accountOf(ann))).toMatchObject({ number: 2 });
    const refused = await db()
      .select({ name: chatLogNames.name, why: chatLogNames.refused })
      .from(chatLogNames)
      .where(sql`${chatLogNames.refused} is not null`);
    expect(refused).toEqual([{ name: ann, why: 'list_behind' }]);
    expect(await source.pending(10)).toEqual([]);
  });
});

describe('the journal in the bucket', () => {
  it('takes a page once, gives the newest first, and says what is not there', async () => {
    const { store } = writer;
    const [one, other] = [randomBytes(5000), randomBytes(5000)];
    expect(await store.first()).toBeNull();
    expect(await store.get('epoch-000000000002')).toBeNull();
    expect(await store.put('epoch-000000000002', one)).toBe('stored');
    expect(await store.put('epoch-000000000002', other)).toBe('exists');
    expect(Buffer.from((await store.get('epoch-000000000002')) ?? [])).toEqual(one);
    expect(await store.put('epoch-000000000001', other)).toBe('stored');
    expect(await store.first()).toBe('epoch-000000000001');
    // The backups beside it are not its business.
    expect(KEY_LOG_PREFIX).toBe('key-log/');
  });

  it('lets one of many writers of one page through', async () => {
    const { store } = writer;
    const pages = Array.from({ length: 12 }, () => randomBytes(3000));
    const puts = await Promise.allSettled(pages.map((page) => store.put('epoch-7', page)));
    const stored = puts.flatMap((put, at) =>
      put.status === 'fulfilled' && put.value === 'stored' ? [at] : [],
    );
    expect(stored).toHaveLength(1);
    expect(Buffer.from((await store.get('epoch-7')) ?? [])).toEqual(pages[stored[0] ?? 0]);
  });
});
