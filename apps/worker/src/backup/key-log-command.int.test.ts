import {
  getTestBucket,
  getTestDb,
  insertChatDevice,
  insertUser,
  KeyLogDatabases,
  resetStorage,
} from '@citizenrun/db/testing';
import {
  isSigned,
  KeyLog,
  NameSecret,
  newSecrets,
  publicKeyOf,
  runLog,
  StateSigner,
} from '@citizenrun/key-log';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { deleteKeys, listKeys } from '../lib/bucket-ops.ts';
import { openKeyLog } from '../lib/key-log.ts';
import type { WorkerKeyLog } from '../lib/key-log.ts';
import type { Bucket } from '../lib/storage.ts';
import { keyLogRequestOf, runKeyLogCommand } from './key-log-command.ts';
import type { KeyLogRequest } from './key-log-command.ts';

const databases = new KeyLogDatabases();
afterAll(() => databases.end());

const db = () => getTestDb();
const START = 1_800_000_000;
let backups: Bucket;
let keyLog: WorkerKeyLog;
let secrets: ReturnType<typeof newSecrets>;
beforeEach(async () => {
  await resetStorage();
  backups = await getTestBucket('backups');
  const { pool } = await databases.make();
  secrets = newSecrets();
  keyLog = {
    pool,
    names: new NameSecret(secrets.names),
    signer: new StateSigner(secrets.signer),
    end: () => Promise.resolve(),
  };
});

const run = async () =>
  runLog(await openKeyLog(keyLog, { db: db(), backups, now: () => new Date(START * 1000) }));
const person = async (handle: string): Promise<void> => {
  const { id } = await insertUser(db(), { handle });
  await insertChatDevice(db(), { userId: id, now: new Date(START * 1000) });
};
const pages = async (): Promise<string[]> => {
  const keys: string[] = [];
  for await (const { key } of listKeys(backups, 'key-log/')) keys.push(key);
  return keys;
};
type Said = { isDone: boolean; lines: string[]; wrong: string[] };
async function ask(request: KeyLogRequest, log = keyLog): Promise<Said> {
  const [lines, wrong]: [string[], string[]] = [[], []];
  const deps = {
    ...{ db: db(), keyLog: log, backups },
    print: (line: string) => void lines.push(line),
    complain: (line: string) => void wrong.push(line),
  };
  return { isDone: await runKeyLogCommand(deps, request), lines, wrong };
}

describe('the key log for the person on duty', () => {
  it('takes one word and no other', () => {
    expect(keyLogRequestOf([])).toBe('status');
    expect(keyLogRequestOf(['--accept-lost-journal'])).toBe('accept');
    expect(keyLogRequestOf(['--public-keys'])).toBe('keys');
    for (const argv of [
      ['--public-keys', '--accept-lost-journal'],
      ['--apply'],
      ['--accept-lost-journal', '--accept-lost-journal'],
      [''],
    ]) {
      expect(keyLogRequestOf(argv)).toBeNull();
    }
  });

  it('says where the log stands, and names nobody', async () => {
    const lines = ['This database has no key log that was begun.'];
    expect(await ask('status')).toEqual({ isDone: true, lines, wrong: [] });
    expect(await ask('accept')).toEqual({ isDone: false, lines, wrong: [] });
    await person('ann_of_the_log');
    await run();
    await person('ben_of_the_log');
    expect(await ask('status')).toEqual({
      isDone: true,
      lines: [
        'newest epoch in the database: 1',
        'newest page of the journal: 1',
        'stands still: no',
        'names that wait: 2, not taken: 0',
      ],
      wrong: [],
    });
    // Nothing is missing, so there is no loss to accept.
    expect(await ask('accept')).toMatchObject({ isDone: false });
  });

  it('lets the log go on whose pages are lost, and only when its database is the newest', async () => {
    await person('ann');
    await run();
    await person('ben');
    await run();
    const [newest = ''] = await pages();
    await deleteKeys(backups, [newest]);
    expect(await run()).toMatchObject({ end: 'journal_gap' });
    expect((await ask('status')).lines).toContain('stands still: journal_gap');
    // Looking changed nothing.
    expect(await run()).toMatchObject({ end: 'journal_gap' });
    expect(await ask('accept')).toMatchObject({ isDone: true });
    await person('cat');
    expect(await run()).toMatchObject({ end: 'quiet', epochs: 1 });
    expect((await new KeyLog(keyLog).state())?.state.epoch).toBe(3);
  });

  it('gives the public keys of a log that they fit, as one line and without a secret', async () => {
    await person('ann');
    await run();
    const { isDone, lines, wrong } = await ask('keys');
    expect({ isDone, wrong, count: lines.length }).toEqual({ isDone: true, wrong: [], count: 1 });
    const [line = ''] = lines;
    const said = JSON.parse(line) as {
      vrf: string;
      first: { epoch: number; root: string };
      signer: string;
    };
    const newest = await new KeyLog(keyLog).state();
    if (newest === null) throw new Error('There is no state.');
    expect(said).toEqual({
      vrf: Buffer.from(await publicKeyOf(keyLog.names)).toString('base64'),
      first: newest.state,
      signer: keyLog.signer.publicKey,
    });
    // As an app uses them, which has nothing else.
    expect(isSigned(newest, Buffer.from(said.vrf, 'base64'), [said.signer])).toBe(true);
    for (const secret of Object.values(secrets)) {
      const bytes = Buffer.from(secret, 'base64');
      for (const form of ['base64', 'base64url', 'hex'] as const) {
        expect(line).not.toContain(bytes.toString(form));
      }
    }
    // Asking changed nothing.
    expect(await new KeyLog(keyLog).state()).toEqual(newest);
  });

  it('gives no keys that fit no log, and says why', async () => {
    expect(await ask('keys')).toEqual({
      ...{ isDone: false, lines: [] },
      wrong: ['no keys: this database has no key log that was begun.'],
    });
    await person('ann');
    await run();
    const other = newSecrets();
    for (const log of [
      { ...keyLog, signer: new StateSigner(other.signer) },
      { ...keyLog, names: new NameSecret(other.names) },
    ]) {
      expect(await ask('keys', log)).toEqual({
        ...{ isDone: false, lines: [] },
        wrong: ['no keys: the secrets set here did not make the newest state of this log.'],
      });
    }
    await person('ben');
    await run();
    await deleteKeys(backups, (await pages()).slice(0, 1));
    await run();
    expect(await ask('keys')).toEqual({
      ...{ isDone: false, lines: [] },
      wrong: ['no keys: the log stands still.'],
    });
  });
});
