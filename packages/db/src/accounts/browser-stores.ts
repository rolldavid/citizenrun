import {
  setStoresAside,
  settleStoresSince,
  storesOfSession,
  storesOfYes,
} from '@citizenrun/messaging/server/protected';
import type { AsideCause } from '@citizenrun/messaging/server/protected';
import { STORES_PER_ENTRY } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';

// The stores of private chats in the browsers of an account (D-1232), where its sessions end.

export type StoresOfYes = { accountId: string; sessionId: string; stores: string[] };

/** Holds the session, so that no yes comes for it any more, and gives the stores that one has opened. */
export async function holdStoresOfYes(tx: Tx, sessionId: string): Promise<StoresOfYes | null> {
  // index: sessions_pkey
  const [row] = await tx.execute<{ accountId: string }>(
    sql`select user_id as "accountId" from sessions where id = ${sessionId}::uuid for update`,
    'objects',
  );
  return row === undefined
    ? null
    : { ...row, sessionId, stores: await storesOfYes(tx, { ...row, sessionId }) };
}

/**
 * The stores of the browser that signs the others out: the one its page names, or else those that had their part
 * last in its session (D-1265), and those that a yes opened for it.
 */
export async function keptStores(
  tx: Tx,
  named: string | null,
  held: StoresOfYes | null,
): Promise<string[]> {
  if (named !== null) {
    return [named, ...(held?.stores ?? [])];
  }
  return held === null ? [] : [...(await storesOfSession(tx, held)), ...held.stores];
}

async function nowOf(tx: Tx): Promise<Date> {
  const [row] = await tx.execute<{ at: Date | string }>(sql`select now() as at`, 'objects');
  if (row === undefined) {
    throw new Error('The database did not say what time it is.');
  }
  return new Date(row.at);
}

/** In groups: however many there are, nothing may keep somebody from signing out. */
function inEntries(stores: readonly string[]): string[][] {
  const groups: string[][] = [];
  for (let from = 0; from < stores.length; from += STORES_PER_ENTRY) {
    groups.push(stores.slice(from, from + STORES_PER_ENTRY));
  }
  return groups;
}

type Aside = { stores: readonly string[]; identity: Uint8Array | null; cause: AsideCause };

// For the log a restore reads: it knows nothing else of what was closed since the backup.
async function noteAside(
  tx: Tx,
  accountId: string,
  { stores, identity, cause }: Aside,
  enqueue: Enqueue,
): Promise<void> {
  const list = identity === null ? null : Buffer.from(identity).toString('hex');
  const why = cause === null ? {} : { cause };
  for (const some of inEntries(stores)) {
    const entry = { kind: 'stores_aside', accountId, stores: some, identity: list } as const;
    await enqueue('replay.log', { ...entry, ...why }, { tx });
  }
}

/** Sets stores aside, after the sessions are gone. */
export async function setAside(
  tx: Tx,
  input: Omit<Parameters<typeof setStoresAside>[1], 'now'>,
  enqueue: Enqueue,
): Promise<void> {
  const { accountId, cause } = input;
  const done = await setStoresAside(tx, { ...input, now: await nowOf(tx) });
  await noteAside(tx, accountId, { ...done, cause }, enqueue);
}

/**
 * For "This wasn't me" (D-1265): the browsers that are known only since `since`, when the first of the ways that
 * go was added, are set aside, and those that a fresh start closed after it are given back. What their person
 * closed stays closed.
 */
export async function settleStores(
  tx: Tx,
  { accountId, since }: { accountId: string; since: Date },
  enqueue: Enqueue,
): Promise<void> {
  const now = await nowOf(tx);
  const { aside, back, identity } = await settleStoresSince(tx, { accountId, since, now });
  await noteAside(tx, accountId, { stores: aside, identity, cause: null }, enqueue);
  for (const stores of inEntries(back)) {
    await enqueue('replay.log', { kind: 'stores_back', accountId, stores }, { tx });
  }
}
