import { randomUUID } from 'node:crypto';
import { createLogger } from '@citizenrun/shared';
import { keyedHash, loadKeyRing, sealBytes } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { describe, expect, it } from 'vitest';
import { DEVICE_LIST_SEAL } from '../lib/replay.ts';
import type {
  DeletionReplayEntry,
  ModerationReplayEntry,
  SessionReplayEntry,
} from '../lib/replay.ts';
import {
  REPLAY_KEEP_DAYS,
  SinceTooLateError,
  noLists,
  parseReconcileArgs,
  parseScratchUrl,
  runReconcile,
} from './reconcile-run.ts';
import type {
  DeletionOutcome,
  ModerationOutcome,
  NotifyJob,
  ReconcileDeps,
  ReconcileObjects,
  ReconcileOptions,
  ReconcileStore,
  ReplayListPrefix,
} from './reconcile-run.ts';

// OPS-restore-reconcile's steps against an in-memory store and buckets that record every call.

const NOW = new Date('2027-03-10T12:00:00.000Z');
const SINCE = new Date('2027-03-09T12:00:00.000Z');
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const RING = loadKeyRing('0'.repeat(64), null);

// Marker ids: none of them may reach a report or a log line.
const USER_A = '0195d2c4-0000-7000-8000-00000000aaa1';
const USER_B = '0195d2c4-0000-7000-8000-00000000bbb2';
const POST_1 = '0195d2c4-0000-7000-8000-0000000c0001';
const POST_2 = '0195d2c4-0000-7000-8000-0000000c0002';
const MEDIA_1 = '0195d2c4-0000-7000-8000-0000000d0001';
const MEDIA_2 = '0195d2c4-0000-7000-8000-0000000d0002';

type Call = { fn: string; args: unknown[] };

function at(offsetMs: number): string {
  return new Date(SINCE.getTime() + offsetMs).toISOString();
}

function deletion(userId: string, when: string, ring: KeyRing = RING): DeletionReplayEntry {
  return {
    v: 1,
    kind: 'account_deleted',
    userHash: keyedHash(ring, { kind: 'user', userId }),
    at: when,
  };
}

function postEntry(
  kind: 'post_removed' | 'post_restored',
  postId: string,
  when: string,
): ModerationReplayEntry {
  return {
    v: 1,
    kind,
    targetType: 'post',
    targetId: postId,
    userHash: null,
    reason: null,
    at: when,
  };
}

function userEntry(
  kind: 'user_suspended' | 'user_restored',
  userId: string,
  when: string,
): ModerationReplayEntry {
  return {
    v: 1,
    kind,
    targetType: 'user',
    targetId: null,
    userHash: keyedHash(RING, { kind: 'user', userId }),
    reason: kind === 'user_suspended' ? 'spam' : null,
    at: when,
  };
}

type World = {
  users: string[];
  notifyJobs: NotifyJob[];
  media: { mediaId: string; postId: string; keys: string[] }[];
  replay: Map<string, unknown>;
  objects: Set<string>;
  trashDates: string[];
};

function emptyWorld(): World {
  return {
    users: [],
    notifyJobs: [],
    media: [],
    replay: new Map(),
    objects: new Set(),
    trashDates: [],
  };
}

function harness(world: World, ring: KeyRing = RING, lastCounted: Date | null = null) {
  const calls: Call[] = [];
  const lines: string[] = [];
  const record = (fn: string, ...args: unknown[]): void => {
    calls.push({ fn, args });
  };
  const store: ReconcileStore = {
    findNotifyJobs(before) {
      record('findNotifyJobs', before);
      return Promise.resolve(world.notifyJobs);
    },
    cancelJobs(jobs) {
      record('cancelJobs', jobs);
      return Promise.resolve();
    },
    scanUserIds(after, limit) {
      record('scanUserIds', after, limit);
      const sorted = [...world.users].sort();
      const start = after === null ? 0 : sorted.findIndex((id) => id > after);
      return Promise.resolve(start < 0 ? [] : sorted.slice(start, start + limit));
    },
    applyDeletion(userId, when, apply): Promise<DeletionOutcome> {
      record('applyDeletion', userId, when, apply);
      return Promise.resolve('applied');
    },
    applyModeration(entry, userId, apply): Promise<ModerationOutcome> {
      record('applyModeration', entry, userId, apply);
      return Promise.resolve('applied');
    },
    endSession(entry, apply) {
      record('endSession', entry, apply);
      return Promise.resolve('applied');
    },
    setStoresAside(entry, apply) {
      record('setStoresAside', entry, apply);
      return Promise.resolve(entry.stores.length);
    },
    giveStoresBack(entry, apply) {
      record('giveStoresBack', entry, apply);
      return Promise.resolve(entry.stores.length);
    },
    renewStoresAside(since, apply) {
      record('renewStoresAside', since, apply);
      return Promise.resolve(7);
    },
    replayDeviceLists(entries, apply) {
      record('replayDeviceLists', entries, apply);
      return Promise.resolve({ ...noLists(), applied: entries.length });
    },
    settleChats(since, apply) {
      record('settleChats', since, apply);
      return Promise.resolve({ packages: 1, pairings: 2, proofs: 3, marked: 4, copies: 5 });
    },
    scanLiveMedia(after, limit) {
      record('scanLiveMedia', after, limit);
      const start = after === null ? 0 : world.media.findIndex((row) => row.mediaId > after);
      return Promise.resolve(start < 0 ? [] : world.media.slice(start, start + limit));
    },
    removePostForMissingMedia(postId, apply) {
      record('removePostForMissingMedia', postId, apply);
      return Promise.resolve(true);
    },
    openUsedParts(used) {
      record('openUsedParts', used);
      const turned = (is: boolean) => (is ? 'turned_on' : 'off');
      return Promise.resolve({
        protected_chats: turned(used.chats),
        protected_files: turned(used.files),
        protected_groups: 'not_known',
      });
    },
    leaveEarlyMedia(apply) {
      record('leaveEarlyMedia', apply);
      return Promise.resolve(0);
    },
  };
  const objects: ReconcileObjects = {
    async *listReplayKeys(prefix: ReplayListPrefix) {
      record('listReplayKeys', prefix);
      for (const key of [...world.replay.keys()].sort()) {
        if (key.startsWith(prefix)) {
          await Promise.resolve();
          yield key;
        }
      }
    },
    readReplayObject(key) {
      record('readReplayObject', key);
      return Promise.resolve(world.replay.get(key));
    },
    mediaExists(key) {
      record('mediaExists', key);
      return Promise.resolve(world.objects.has(key));
    },
    hasSealedFile() {
      record('hasSealedFile');
      return Promise.resolve([...world.objects].some((key) => key.startsWith('sealed/')));
    },
    listTrashDates() {
      record('listTrashDates');
      return Promise.resolve(world.trashDates);
    },
    copyFromTrash(trashKey, key) {
      record('copyFromTrash', trashKey, key);
      world.objects.add(key);
      return Promise.resolve();
    },
  };
  const log = createLogger({
    service: 'worker',
    level: 'debug',
    sink: (line) => {
      lines.push(line);
    },
  });
  const compareNames: ReconcileDeps['compareNames'] = (options) => {
    record('compareNames', options);
    return Promise.resolve({ changed: 3, caughtUp: 1, behind: 1, refused: 0 });
  };
  // How many calls there had been each time the database was accepted.
  const accepted: number[] = [];
  const acceptDatabase = (): Promise<void> => {
    accepted.push(calls.length);
    return Promise.resolve();
  };
  const run = (options: Partial<ReconcileOptions> = {}) =>
    runReconcile(
      {
        ...{ store, objects, keys: ring, compareNames, acceptDatabase, log, now: () => NOW },
        lastCounted: () => Promise.resolve(lastCounted),
      },
      { since: SINCE, target: 'live', apply: true, ...options },
    );
  const named = (fn: string): Call[] => calls.filter((call) => call.fn === fn);
  return { calls, lines, accepted, store, run, named };
}

function argsOf(argv: string[]) {
  return parseReconcileArgs(argv, NOW);
}

describe('parseReconcileArgs', () => {
  it('since is required', () => {
    expect(argsOf([]).ok).toBe(false);
  });

  it('rejects a since in the future', () => {
    expect(argsOf(['--since', new Date(NOW.getTime() + MINUTE_MS).toISOString()]).ok).toBe(false);
  });

  it('rejects a since older than the replay log', () => {
    const older = new Date(NOW.getTime() - (REPLAY_KEEP_DAYS + 1) * DAY_MS).toISOString();
    const oldest = new Date(NOW.getTime() - REPLAY_KEEP_DAYS * DAY_MS).toISOString();
    expect(argsOf(['--since', older]).ok).toBe(false);
    expect(argsOf(['--since', oldest]).ok).toBe(true);
  });

  it('rejects a since that is not an instant', () => {
    expect(argsOf(['--since', '2027-03-05']).ok).toBe(false);
    expect(argsOf(['--since', 'yesterday']).ok).toBe(false);
  });

  it('the target defaults to live', () => {
    const parsed = argsOf(['--since', '2027-03-09T11:50:00Z']);
    expect(parsed).toEqual({
      ok: true,
      options: { since: new Date('2027-03-09T11:50:00Z'), target: 'live', apply: false },
    });
    expect(
      argsOf(['--since', '2027-03-09T11:50:00+02:00', '--target', 'scratch', '--apply']),
    ).toEqual({
      ok: true,
      options: { since: new Date('2027-03-09T09:50:00Z'), target: 'scratch', apply: true },
    });
  });

  it('rejects an unknown or repeated flag', () => {
    const since = ['--since', '2027-03-09T11:50:00Z'];
    const cases: [string[], string][] = [
      [[...since, '--force'], '--force'],
      [[...since, '--apply', '--apply'], '--apply'],
      [[...since, '--target', 'staging'], 'staging'],
      [[...since, '--since', '2027-03-09T11:00:00Z'], '2027-03-09T11:00:00Z'],
      [['--since'], '--since'],
    ];
    for (const [argv, argument] of cases) {
      const parsed = argsOf(argv);
      expect(parsed.ok, argv.join(' ')).toBe(false);
      if (!parsed.ok) {
        expect(parsed.message).not.toContain(argument);
      }
    }
  });
});

describe('parseScratchUrl', () => {
  it('reads the scratch URL from the first line', () => {
    expect(parseScratchUrl('postgresql://u:p@h:5432/d\nmore')).toBe('postgresql://u:p@h:5432/d');
    expect(parseScratchUrl('  postgres://u:p@h/d  \r\n')).toBe('postgres://u:p@h/d');
    expect(parseScratchUrl('not a url')).toBeNull();
    expect(parseScratchUrl('')).toBeNull();
    expect(parseScratchUrl('mysql://u:p@h/d')).toBeNull();
  });
});

describe('a restore point after the backup', () => {
  it('is refused before anything is read or changed, and the last count is named', async () => {
    for (const [apply, target] of [
      [false, 'live'],
      [true, 'live'],
      [true, 'scratch'],
    ] as const) {
      const last = new Date(SINCE.getTime() - 1);
      const { calls, accepted, run } = harness(emptyWorld(), RING, last);
      const refused = await run({ apply, target }).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(SinceTooLateError);
      expect(refused).toMatchObject({ lastCounted: last });
      expect(calls).toEqual([]);
      expect(accepted).toEqual([]);
    }
  });

  it('is not one at the last count or before it, or where nothing was counted', async () => {
    for (const last of [SINCE, new Date(SINCE.getTime() + MINUTE_MS), null]) {
      const { accepted, run } = harness(emptyWorld(), RING, last);
      await run();
      expect(accepted).toHaveLength(1);
    }
  });
});

describe('runReconcile', () => {
  it('runs the steps in order', async () => {
    const world = emptyWorld();
    world.users = [USER_A];
    world.notifyJobs = [{ name: 'notify.push', id: 'job-1' }];
    world.replay.set('replay/deletions/2027-03-09/a.json', deletion(USER_A, at(HOUR_MS)));
    world.replay.set(
      'replay/moderation/2027-03-09/b.json',
      postEntry('post_removed', POST_1, at(HOUR_MS)),
    );
    world.media = [{ mediaId: MEDIA_1, postId: POST_2, keys: ['posts/x/1080.jpg'] }];
    world.objects.add('posts/x/1080.jpg');
    const { calls, run } = harness(world);

    await run();

    const order = calls.map((call) => call.fn);
    const first = (fn: string): number => order.indexOf(fn);
    expect(order.slice(0, 2)).toEqual(['findNotifyJobs', 'cancelJobs']);
    expect(first('listReplayKeys')).toBeGreaterThan(first('cancelJobs'));
    const lastRead = order.lastIndexOf('readReplayObject');
    expect(first('scanUserIds')).toBeGreaterThan(lastRead);
    expect(first('applyDeletion')).toBeGreaterThan(first('scanUserIds'));
    expect(first('applyModeration')).toBeGreaterThan(first('applyDeletion'));
    expect(first('listTrashDates')).toBeGreaterThan(first('applyModeration'));
    expect(first('scanLiveMedia')).toBeGreaterThan(first('listTrashDates'));
    expect(
      calls.filter((call) => call.fn === 'listReplayKeys').map((call) => call.args[0]),
    ).toEqual([
      'replay/deletions/',
      'replay/moderation/',
      'replay/sessions/',
      'replay/stores/',
      'replay/devices/',
    ]);
  });

  it('ends sessions again, and reads no day from before the restore point', async () => {
    const world = emptyWorld();
    const ended = (sign: string, when: string): SessionReplayEntry => ({
      v: 1,
      kind: 'session_ended',
      tokenHash: sign.repeat(64),
      isClosed: true,
      at: when,
    });
    const [early, late] = [ended('a', at(0)), ended('b', at(HOUR_MS))];
    world.replay.set('replay/sessions/2027-03-10/late.json', late);
    world.replay.set('replay/sessions/2027-03-09/early.json', early);
    world.replay.set('replay/sessions/2027-03-09/before.json', ended('c', at(-MINUTE_MS)));
    world.replay.set('replay/sessions/2027-03-08/old.json', ended('d', at(-DAY_MS)));
    world.replay.set('replay/sessions/2027-03-10/wrong.json', { v: 1, kind: 'session_ended' });
    const { lines, named, run } = harness(world);

    const report = await run();

    expect(named('endSession').map((call) => call.args)).toEqual([
      [early, true],
      [late, true],
    ]);
    expect(report.sessions).toEqual({ entries: 2, applied: 2, unchanged: 0 });
    expect(report.invalidEntries).toBe(1);
    // A folder from before the restore point is not even read.
    expect(named('readReplayObject').map((call) => call.args[0])).not.toContain(
      'replay/sessions/2027-03-08/old.json',
    );
    expect(lines.some((line) => line.includes('a'.repeat(64)))).toBe(false);
  });

  it('opens the entries of the lists and gives them by account, in the order they were made', async () => {
    const world = emptyWorld();
    const identity = '7'.repeat(96);
    const entry = (accountId: string, number: number, when: string, label = DEVICE_LIST_SEAL) => ({
      v: 1,
      kind: 'device_list',
      sealed: Buffer.from(
        sealBytes(
          RING,
          'replay-seal',
          Buffer.from(JSON.stringify({ accountId, identity, number, entry: 'AQI=' })),
          label,
        ),
      ).toString('base64'),
      at: when,
    });
    const put = (name: string, value: unknown) => world.replay.set(`replay/devices/${name}`, value);
    put('2027-03-09/1.json', entry(USER_A, 3, at(MINUTE_MS)));
    put('2027-03-09/2.json', entry(USER_A, 2, at(MINUTE_MS)));
    put('2027-03-09/3.json', entry(USER_B, 1, at(0)));
    put('2027-03-09/4.json', entry(USER_B, 9, at(-MINUTE_MS)));
    put('2027-03-09/5.json', entry(USER_A, 4, at(MINUTE_MS), 'another'));
    const { calls, lines, named, run } = harness(world);

    const report = await run();

    const given = (accountId: string, number: number, when: string) => ({
      accountId,
      identity,
      number,
      entry: Buffer.from([1, 2]),
      at: new Date(when),
    });
    expect(named('replayDeviceLists').map((call) => call.args)).toEqual([
      [[given(USER_B, 1, at(0))], true],
      [[given(USER_A, 2, at(MINUTE_MS)), given(USER_A, 3, at(MINUTE_MS))], true],
    ]);
    expect(report.deviceLists).toEqual({ ...noLists(), entries: 3, applied: 3 });
    expect(report.invalidEntries).toBe(1);
    // The chats come after the lists: what is emptied and marked is what those have left. Only the names
    // of the key log are compared later.
    expect(calls.slice(-2)).toMatchObject([
      { fn: 'settleChats', args: [SINCE, true] },
      { fn: 'compareNames' },
    ]);
    expect(report.chats).toEqual({ packages: 1, pairings: 2, proofs: 3, marked: 4, copies: 5 });
    expect([...lines, JSON.stringify(report)].some((line) => line.includes(identity))).toBe(false);
  });

  it('sets the stores of browsers aside again that were since, the last entry first', async () => {
    const world = emptyWorld();
    const [one, two] = [randomUUID(), randomUUID()];
    const entry = (accountId: string, stores: string[], when: string, label = 'stores_aside') => {
      const said = Buffer.from(JSON.stringify({ accountId, stores, identity: null }));
      const sealed = Buffer.from(sealBytes(RING, 'replay-seal', said, label)).toString('base64');
      return { v: 1, kind: 'stores_aside', sealed, at: when };
    };
    const put = (name: string, value: unknown) => world.replay.set(`replay/stores/${name}`, value);
    put('2027-03-09/1.json', entry(USER_A, [one], at(0)));
    put('2027-03-09/2.json', entry(USER_A, [one, two], at(MINUTE_MS)));
    put('2027-03-09/3.json', entry(USER_B, [two], at(-MINUTE_MS)));
    put('2027-03-09/4.json', entry(USER_B, [two], at(MINUTE_MS), DEVICE_LIST_SEAL));
    const { lines, named, run } = harness(world);

    const report = await run();

    expect(named('setStoresAside').map(({ args }) => args)).toMatchObject([
      [{ accountId: USER_A, stores: [one, two], identity: null }, true],
      // How a store is says its last entry alone.
      [{ accountId: USER_A, stores: [] }, true],
    ]);
    expect(report.stores).toEqual({ entries: 2, renewed: 7, aside: 2, back: 0 });
    expect(report.invalidEntries).toBe(1);
    const said = [...lines, JSON.stringify(report)].join('\n');
    for (const secret of [USER_A, one]) {
      expect(said).not.toContain(secret);
    }
  });

  it('opens again what was given back, unless it was closed once more since', async () => {
    const world = emptyWorld();
    const [back, again] = [randomUUID(), randomUUID()];
    const put = (minutes: number, kind: 'stores_aside' | 'stores_back', rest: object) => {
      const said = Buffer.from(JSON.stringify({ accountId: USER_A, ...rest }));
      const sealed = Buffer.from(sealBytes(RING, 'replay-seal', said, kind)).toString('base64');
      const entry = { v: 1, kind, sealed, at: at(minutes * MINUTE_MS) };
      world.replay.set(`replay/stores/2027-03-09/${String(minutes)}.json`, entry);
    };
    const both = [back, again];
    put(1, 'stores_aside', { stores: both, identity: null, cause: 'fresh_start' });
    put(2, 'stores_back', { stores: both });
    put(3, 'stores_aside', { stores: [again], identity: null });
    const { named, run } = harness(world);
    const report = await run();
    expect(named('setStoresAside').map(({ args }) => args[0])).toEqual([
      { accountId: USER_A, stores: [again], identity: null },
      { accountId: USER_A, stores: [], identity: null, cause: 'fresh_start' },
    ]);
    expect(named('giveStoresBack').map(({ args }) => args[0])).toEqual([
      { accountId: USER_A, stores: [back] },
    ]);
    expect(report.stores).toEqual({ entries: 3, renewed: 7, aside: 1, back: 1 });
  });

  it('says when the restore point is older than what is kept of sessions and lists', async () => {
    const old = { since: new Date(NOW.getTime() - 29 * DAY_MS) };
    expect((await harness(emptyWorld()).run(old)).shortLogComplete).toBe(false);
    expect((await harness(emptyWorld()).run()).shortLogComplete).toBe(true);
  });

  it('cancels queued push and email notices from before since', async () => {
    const world = emptyWorld();
    world.notifyJobs = [
      { name: 'notify.push', id: 'job-1' },
      { name: 'notify.email', id: 'job-2' },
      { name: 'notify.push', id: 'job-3' },
    ];
    const { lines, named, run } = harness(world);

    const report = await run();

    expect(named('findNotifyJobs')[0]?.args).toEqual([SINCE]);
    expect(named('cancelJobs').map((call) => call.args[0])).toEqual([world.notifyJobs]);
    expect(report.notifyJobs).toEqual({ push: 2, email: 1 });
    const step1 = lines.map((line) => JSON.parse(line) as Record<string, unknown>)[0];
    expect(step1).toMatchObject({ event: 'reconcile.step', step: 1, pushJobs: 2, emailJobs: 1 });
    const done = JSON.parse(lines.at(-1) ?? '{}') as Record<string, unknown>;
    expect(done.notifyJobs).toEqual({ pushJobs: 2, emailJobs: 1 });
  });

  it('report-only cancels nothing and writes nothing', async () => {
    const world = emptyWorld();
    world.users = [USER_A];
    world.notifyJobs = [{ name: 'notify.push', id: 'job-1' }];
    world.replay.set('replay/deletions/2027-03-09/a.json', deletion(USER_A, at(HOUR_MS)));
    world.replay.set(
      'replay/moderation/2027-03-09/b.json',
      postEntry('post_removed', POST_1, at(HOUR_MS)),
    );
    world.trashDates = ['2027-03-09'];
    world.media = [
      { mediaId: MEDIA_1, postId: POST_1, keys: ['posts/p1/1080.jpg'] },
      { mediaId: MEDIA_2, postId: POST_2, keys: ['posts/p2/1080.jpg'] },
    ];
    world.objects.add('trash/2027-03-09/posts/p1/1080.jpg');
    const reportOnly = harness(structuredClone(world));
    const applied = harness(structuredClone(world));

    const dry = await reportOnly.run({ apply: false });
    const wet = await applied.run({ apply: true });

    expect(reportOnly.named('cancelJobs')).toEqual([]);
    expect(reportOnly.named('copyFromTrash')).toEqual([]);
    for (const fn of ['applyDeletion', 'applyModeration', 'removePostForMissingMedia']) {
      const writes = reportOnly.named(fn);
      expect(writes.length, fn).toBeGreaterThan(0);
      expect(
        writes.every((call) => call.args.at(-1) === false),
        fn,
      ).toBe(true);
    }
    expect({ ...dry, apply: true }).toEqual(wet);
    expect(dry.media).toMatchObject({ copiedBack: 1, postsRemoved: 1 });
  });

  it('replays a deletion entry', async () => {
    const world = emptyWorld();
    world.users = [USER_B, USER_A];
    const when = at(HOUR_MS);
    world.replay.set('replay/deletions/2027-03-09/a.json', deletion(USER_A, when));
    const { named, run } = harness(world);

    const report = await run();

    expect(named('applyDeletion').map((call) => call.args)).toEqual([
      [USER_A, new Date(when), true],
    ]);
    expect(report.deletions).toEqual({
      entries: 1,
      applied: 1,
      alreadyDeleting: 0,
      userMissing: 0,
    });
  });

  it('skips a deletion entry for a user who no longer exists', async () => {
    const world = emptyWorld();
    world.users = [USER_B];
    world.replay.set('replay/deletions/2027-03-09/a.json', deletion(USER_A, at(HOUR_MS)));
    const { named, run } = harness(world);

    const report = await run();

    expect(report.deletions.userMissing).toBe(1);
    expect(named('applyDeletion')).toEqual([]);
  });

  it('matches a hash made under the previous key', async () => {
    const oldRing = loadKeyRing('1'.repeat(64), null);
    const ring = loadKeyRing('2'.repeat(64), '1'.repeat(64));
    const world = emptyWorld();
    world.users = [USER_A];
    world.replay.set('replay/deletions/2027-03-09/a.json', deletion(USER_A, at(HOUR_MS), oldRing));
    const { named, run } = harness(world, ring);

    const report = await run();

    expect(report.deletions.applied).toBe(1);
    expect(named('applyDeletion')[0]?.args[0]).toBe(USER_A);
  });

  it('ignores an entry before since whatever its folder', async () => {
    const world = emptyWorld();
    world.users = [USER_A];
    world.replay.set('replay/deletions/2027-03-10/a.json', deletion(USER_A, at(-MINUTE_MS)));
    const { named, run } = harness(world);

    const report = await run();

    expect(named('applyDeletion')).toEqual([]);
    expect(report.deletions.entries).toBe(0);
  });

  it('applies an entry after since in an older folder', async () => {
    const world = emptyWorld();
    world.users = [USER_A];
    world.replay.set('replay/deletions/2027-02-01/a.json', deletion(USER_A, at(MINUTE_MS)));
    const { named, run } = harness(world);

    await run();

    expect(named('applyDeletion')).toHaveLength(1);
  });

  it('applies moderation entries in at order', async () => {
    const world = emptyWorld();
    const t1 = at(HOUR_MS);
    const t2 = at(2 * HOUR_MS);
    // The later entry sorts first by key.
    world.replay.set('replay/moderation/2027-03-09/a.json', postEntry('post_removed', POST_1, t2));
    world.replay.set('replay/moderation/2027-03-09/b.json', postEntry('post_restored', POST_1, t1));
    const { named, run } = harness(world);

    await run();

    const applied = named('applyModeration').map((call) => call.args[0] as ModerationReplayEntry);
    expect(applied.map((entry) => [entry.kind, entry.at])).toEqual([
      ['post_restored', t1],
      ['post_removed', t2],
    ]);
  });

  it('resolves a user entry through the hash map', async () => {
    const world = emptyWorld();
    world.users = [USER_A, USER_B];
    world.replay.set(
      'replay/moderation/2027-03-09/a.json',
      userEntry('user_suspended', USER_B, at(HOUR_MS)),
    );
    world.replay.set(
      'replay/moderation/2027-03-09/b.json',
      userEntry('user_restored', '0195d2c4-0000-7000-8000-0000000000ff', at(HOUR_MS)),
    );
    const { named, run } = harness(world);

    const report = await run();

    expect(named('applyModeration').map((call) => call.args[1])).toEqual([USER_B]);
    expect(report.moderation).toEqual({ entries: 2, applied: 1, unchanged: 0, targetMissing: 1 });
  });

  it('hands on the under-13 finding of a suspension', async () => {
    const world = emptyWorld();
    world.users = [USER_B];
    const entry = {
      ...userEntry('user_suspended', USER_B, at(HOUR_MS)),
      reason: 'under_18',
      under13: true,
    };
    world.replay.set('replay/moderation/2027-03-09/a.json', entry);
    const { named, run } = harness(world);

    const report = await run();

    expect(report.invalidEntries).toBe(0);
    expect(named('applyModeration').map((call) => call.args[0])).toEqual([entry]);
  });

  it('an invalid entry is counted and skipped', async () => {
    const world = emptyWorld();
    world.users = [USER_A];
    world.replay.set('replay/deletions/2027-03-09/a.json', deletion(USER_A, at(HOUR_MS)));
    world.replay.set('replay/deletions/2027-03-09/b.json', { v: 2, kind: 'account_deleted' });
    world.replay.set(
      'replay/moderation/2027-03-09/c.json',
      postEntry('post_removed', POST_1, at(HOUR_MS)),
    );
    world.replay.set('replay/moderation/2027-03-09/d.json', null);
    const { named, run } = harness(world);

    const report = await run();

    expect(report.invalidEntries).toBe(2);
    expect(named('applyDeletion')).toHaveLength(1);
    expect(named('applyModeration')).toHaveLength(1);
  });

  it('copies a missing object back from the trash', async () => {
    const world = emptyWorld();
    const key = `posts/${POST_1}/${MEDIA_1}/1080.jpg`;
    world.media = [{ mediaId: MEDIA_1, postId: POST_1, keys: [key] }];
    world.trashDates = ['2027-03-09', '2027-03-08', '2027-03-07'];
    world.objects.add(`trash/2027-03-08/${key}`);
    world.objects.add(`trash/2027-03-07/${key}`);
    const { named, run } = harness(world);

    const report = await run({ target: 'live', apply: true });

    expect(named('copyFromTrash').map((call) => call.args)).toEqual([
      [`trash/2027-03-08/${key}`, key],
    ]);
    expect(report.media).toMatchObject({ rows: 1, objects: 1, missing: 1, copiedBack: 1 });
    expect(named('removePostForMissingMedia')).toEqual([]);
  });

  it('removes a post whose object is in no trash folder', async () => {
    const world = emptyWorld();
    const kept = `posts/${POST_1}/${MEDIA_1}/1080.jpg`;
    world.media = [
      { mediaId: MEDIA_1, postId: POST_1, keys: [kept, `posts/${POST_1}/${MEDIA_1}/320.jpg`] },
      { mediaId: MEDIA_2, postId: POST_1, keys: [`posts/${POST_1}/${MEDIA_2}/1080.jpg`] },
    ];
    world.objects.add(kept);
    world.trashDates = ['2027-03-09'];
    const { named, run } = harness(world);

    const report = await run();

    expect(named('removePostForMissingMedia').map((call) => call.args)).toEqual([[POST_1, true]]);
    expect(report.media).toMatchObject({ rows: 2, objects: 3, missing: 2, postsRemoved: 1 });
  });

  it('a scratch target never copies into the bucket', async () => {
    const world = emptyWorld();
    const key = `posts/${POST_1}/${MEDIA_1}/1080.jpg`;
    world.media = [{ mediaId: MEDIA_1, postId: POST_1, keys: [key] }];
    world.trashDates = ['2027-03-09'];
    world.objects.add(`trash/2027-03-09/${key}`);
    const { named, run } = harness(world);

    const report = await run({ target: 'scratch', apply: true });

    expect(named('copyFromTrash')).toEqual([]);
    expect(report.media).toMatchObject({ copiedBack: 0, copyBackSkipped: 1, postsRemoved: 0 });
    expect(named('removePostForMissingMedia')).toEqual([]);
  });

  it('the report and its lines name nobody', async () => {
    const world = emptyWorld();
    world.users = [USER_A, USER_B];
    world.notifyJobs = [{ name: 'notify.email', id: 'job-1' }];
    world.replay.set('replay/deletions/2027-03-09/a.json', deletion(USER_A, at(HOUR_MS)));
    world.replay.set(
      'replay/moderation/2027-03-09/b.json',
      userEntry('user_suspended', USER_B, at(HOUR_MS)),
    );
    world.replay.set(
      'replay/moderation/2027-03-09/c.json',
      postEntry('post_removed', POST_1, at(HOUR_MS)),
    );
    const lostKey = `posts/${POST_2}/${MEDIA_2}/1080.jpg`;
    const trashedKey = `posts/${POST_1}/${MEDIA_1}/1080.jpg`;
    world.media = [
      { mediaId: MEDIA_1, postId: POST_1, keys: [trashedKey] },
      { mediaId: MEDIA_2, postId: POST_2, keys: [lostKey] },
    ];
    world.trashDates = ['2027-03-09'];
    world.objects.add(`trash/2027-03-09/${trashedKey}`);
    const { lines, run } = harness(world);

    const report = await run();

    const markers = [
      USER_A,
      USER_B,
      POST_1,
      POST_2,
      MEDIA_1,
      MEDIA_2,
      lostKey,
      trashedKey,
      keyedHash(RING, { kind: 'user', userId: USER_A }),
    ];
    const outputs = [JSON.stringify(report), ...lines];
    expect(lines.length).toBeGreaterThanOrEqual(5);
    for (const marker of markers) {
      for (const output of outputs) {
        expect(output.includes(marker), marker).toBe(false);
      }
    }
    const events = lines.map((line) => JSON.parse(line) as { event: string; step?: number });
    expect(events.map((line) => [line.event, line.step ?? null])).toEqual([
      ['reconcile.step', 1],
      ['reconcile.step', 2],
      ['reconcile.step', 3],
      ['reconcile.step', 4],
      ['reconcile.step', 5],
      ['reconcile.step', 6],
      ['reconcile.step', 7],
      ['reconcile.step', 8],
      ['reconcile.step', 9],
      ['reconcile.done', null],
    ]);
  });

  it('compares the names of the key log last, as everything before it changes what is true', async () => {
    const { calls, lines, run } = harness(emptyWorld());
    const report = await run();
    const options = { since: SINCE, target: 'live', apply: true };
    const last = calls.findLast(({ fn }) => !['hasSealedFile', 'openUsedParts'].includes(fn));
    expect(last).toEqual({ fn: 'compareNames', args: [options] });
    const counts = { changed: 3, caughtUp: 1, behind: 1, refused: 0 };
    expect(report.keyLog).toEqual(counts);
    expect(JSON.parse(lines.at(-3) ?? '')).toMatchObject({ step: 8, hasKeyLog: true, ...counts });
  });

  describe('private chats may open again', () => {
    const withUnreadable = (): World => {
      const world = emptyWorld();
      world.replay.set(`replay/sessions/${at(HOUR_MS).slice(0, 10)}/one.json`, { v: 2 });
      return world;
    };

    it('after everything else, once it was all applied', async () => {
      const { calls, accepted, lines, run } = harness(emptyWorld());
      await run();
      expect(accepted).toEqual([calls.length]);
      expect(JSON.parse(lines.at(-2) ?? '')).toMatchObject({ step: 9, chatsMayOpen: true });
    });

    it.each([
      ['a report only', { apply: false }],
      ['a scratch database', { target: 'scratch' }],
      ['a report, whatever the owner accepts', { apply: false, acceptMissing: true }],
    ] as const)('never by %s', async (_, options) => {
      const { accepted, lines, run } = harness(emptyWorld());
      await run(options);
      expect(accepted).toEqual([]);
      expect(JSON.parse(lines.at(-2) ?? '')).toMatchObject({ step: 9, chatsMayOpen: false });
    });

    it('not while entries are missing, unless the owner accepts that', async () => {
      const old = { since: new Date(NOW.getTime() - 30 * DAY_MS) };
      for (const [world, options] of [
        [withUnreadable(), {}],
        [emptyWorld(), old],
      ] as const) {
        const closed = harness(world);
        await closed.run(options);
        expect(closed.accepted).toEqual([]);
        const open = harness(world);
        await open.run({ ...options, acceptMissing: true });
        expect(open.accepted).toHaveLength(1);
      }
    });

    it('not when a step failed, whatever the owner accepts', async () => {
      const { accepted, store, run } = harness(emptyWorld());
      store.settleChats = () => Promise.reject(new Error('no'));
      await expect(run({ acceptMissing: true })).rejects.toMatchObject({ step: 7 });
      expect(accepted).toEqual([]);
    });

    it('with the switches of what was in use since the backup, and says so in the last line', async () => {
      const unused = harness(emptyWorld());
      await unused.run();
      expect(unused.named('openUsedParts')).toMatchObject([
        { args: [{ chats: false, files: false }] },
      ]);
      const world = emptyWorld();
      world.objects.add('sealed/one');
      const { accepted, calls, lines, named, run } = harness(world);
      await run();
      // Files are those of private chats, so these were in use as well.
      expect(named('openUsedParts')).toMatchObject([{ args: [{ chats: true, files: true }] }]);
      expect(calls.at(-1)?.fn).toBe('openUsedParts');
      expect(accepted).toEqual([calls.length]);
      expect(JSON.parse(lines.at(-2) ?? '')).toMatchObject({
        step: 9,
        switches: {
          protected_chats: 'turned_on',
          protected_files: 'turned_on',
          protected_groups: 'not_known',
        },
      });
    });

    it('turns no switch in a report', async () => {
      const { named, run } = harness(emptyWorld());
      await run({ apply: false });
      expect(named('openUsedParts')).toEqual([]);
    });

    it('takes the word of the owner from a flag of its own', () => {
      const since = ['--since', '2027-03-09T11:50:00Z'];
      expect(argsOf([...since, '--apply', '--accept-missing'])).toMatchObject({
        options: { acceptMissing: true },
      });
      expect(argsOf([...since, '--accept-missing', '--accept-missing']).ok).toBe(false);
    });
  });
});
