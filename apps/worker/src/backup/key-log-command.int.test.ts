import {
  getTestBucket,
  getTestDb,
  insertChatDevice,
  insertUser,
  KeyLogDatabases,
  resetStorage,
} from '@citizenrun/db/testing';
import { KeyLog, NameSecret, newSecrets, runLog, StateSigner } from '@citizenrun/key-log';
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
beforeEach(async () => {
  await resetStorage();
  backups = await getTestBucket('backups');
  const { pool } = await databases.make();
  const secrets = newSecrets();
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
async function ask(request: KeyLogRequest): Promise<{ isDone: boolean; lines: string[] }> {
  const lines: string[] = [];
  const print = (line: string) => void lines.push(line);
  return { isDone: await runKeyLogCommand({ db: db(), keyLog, backups, print }, request), lines };
}

describe('the key log for the person on duty', () => {
  it('takes one word and no other', () => {
    expect(keyLogRequestOf([])).toBe('status');
    expect(keyLogRequestOf(['--accept-lost-journal'])).toBe('accept');
    for (const argv of [['--apply'], ['--accept-lost-journal', '--accept-lost-journal'], ['']]) {
      expect(keyLogRequestOf(argv)).toBeNull();
    }
  });

  it('says where the log stands, and names nobody', async () => {
    const lines = ['This database has no key log that was begun.'];
    expect(await ask('status')).toEqual({ isDone: true, lines });
    expect(await ask('accept')).toEqual({ isDone: false, lines });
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
});
