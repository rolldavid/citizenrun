import type { Db } from '@citizenrun/db';
import {
  acceptLostJournal,
  isSigned,
  KeyLog,
  LogError,
  publicKeyOf,
  standing,
} from '@citizenrun/key-log';
import { sql } from 'drizzle-orm';
import type { WorkerKeyLog } from '../lib/key-log.ts';
import { createLogStore } from '../lib/key-log-store.ts';
import type { Bucket } from '../lib/storage.ts';

// What a person on duty asks of the key log (RB-key-log): where it stands, that it goes on without the
// pages that are lost for good, and the public keys an app checks it with.

export const KEY_LOG_USAGE = 'usage: key-log.js [--accept-lost-journal | --public-keys]';
export type KeyLogRequest = 'status' | 'accept' | 'keys';

const WORDS: Readonly<Record<string, KeyLogRequest>> = {
  '--accept-lost-journal': 'accept',
  '--public-keys': 'keys',
};

/** Null for anything this command does not take. */
export function keyLogRequestOf(argv: readonly string[]): KeyLogRequest | null {
  if (argv.length === 0) {
    return 'status';
  }
  const [word = ''] = argv;
  return argv.length === 1 && Object.hasOwn(WORDS, word) ? (WORDS[word] ?? null) : null;
}

/** Its database has no tables yet, or no first state in them. */
const isNoLog = (error: unknown): boolean =>
  error instanceof LogError
    ? error.code === 'no_log'
    : error instanceof Error && 'code' in error && error.code === '42P01';

export type KeyLogCommandDeps = {
  db: Db;
  keyLog: Pick<WorkerKeyLog, 'pool' | 'names' | 'signer'>;
  backups: Bucket;
  /** One line for the person, with numbers and words and nobody's name. */
  print: (line: string) => void;
  /** Why there is no answer, where the answer itself is read by a program. */
  complain: (line: string) => void;
};

/** What an app carries of a log: nothing in it is secret (D-1256). */
type PublicKeys = { vrf: string; first: { epoch: number; root: string }; signer: string };

/** The public keys, when the newest state is signed with them: others would fit no log. Or why not. */
async function readPublicKeys({
  pool,
  names,
  signer,
}: KeyLogCommandDeps['keyLog']): Promise<PublicKeys | string> {
  try {
    const newest = await new KeyLog({ pool, names }).state();
    const vrf = await publicKeyOf(names);
    if (newest === null || !isSigned(newest, vrf, [signer.publicKey])) {
      return 'the secrets set here did not make the newest state of this log.';
    }
    const { epoch, root } = newest.state;
    return {
      vrf: Buffer.from(vrf).toString('base64'),
      first: { epoch, root },
      signer: signer.publicKey,
    };
  } catch (error) {
    if (isNoLog(error)) {
      return 'this database has no key log that was begun.';
    }
    if (error instanceof LogError && error.code === 'stopped') {
      return 'the log stands still.';
    }
    throw error;
  }
}

/**
 * False when it was asked to accept a loss that is none, or one that this database cannot stand in for, and
 * when there are no public keys that fit.
 */
export async function runKeyLogCommand(
  { db, keyLog, backups, print, complain }: KeyLogCommandDeps,
  request: KeyLogRequest,
): Promise<boolean> {
  if (request === 'keys') {
    const keys = await readPublicKeys(keyLog);
    if (typeof keys === 'string') {
      complain(`no keys: ${keys}`);
      return false;
    }
    print(JSON.stringify(keys));
    return true;
  }
  const { pool } = keyLog;
  let now: Awaited<ReturnType<typeof standing>>;
  try {
    now = await standing({ pool, store: createLogStore(backups) });
  } catch (error) {
    if (isNoLog(error)) {
      print('This database has no key log that was begun.');
      return request === 'status';
    }
    throw error;
  }
  const { epoch, journal, stopped } = now;
  // index: chat_log_names_wanted, chat_log_names_refused
  const [names] = await db.execute<{ waiting: number; refused: number }>(
    sql`select count(*) filter (where wanted is not null)::int as waiting,
               count(*) filter (where refused is not null)::int as refused from chat_log_names`,
    'objects',
  );
  print(`newest epoch in the database: ${String(epoch)}`);
  print(`newest page of the journal: ${journal === 0 ? 'none' : String(journal)}`);
  print(`stands still: ${stopped ?? 'no'}`);
  print(
    `names that wait: ${String(names?.waiting ?? 0)}, not taken: ${String(names?.refused ?? 0)}`,
  );
  if (request === 'status') {
    return true;
  }
  if (stopped !== 'journal_gap') {
    print('refused: no page is missing.');
    return false;
  }
  if (journal > epoch) {
    print('refused: the journal is further than this database, so this is not the newest one.');
    return false;
  }
  await acceptLostJournal(pool);
  print('accepted: the log goes on from this database with the next run.');
  return true;
}
