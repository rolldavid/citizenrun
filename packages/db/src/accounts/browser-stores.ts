import {
  setStoresAside,
  storesOfSession,
  storesOfYes,
} from '@citizenrun/messaging/server/protected';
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

/** Sets stores aside, and leaves it to the log a restore reads, after the sessions are gone. */
export async function setAside(
  tx: Tx,
  input: Omit<Parameters<typeof setStoresAside>[1], 'now'>,
  enqueue: Enqueue,
): Promise<void> {
  const { accountId } = input;
  const { stores, identity } = await setStoresAside(tx, { ...input, now: await nowOf(tx) });
  const list = identity === null ? null : Buffer.from(identity).toString('hex');
  for (const some of inEntries(stores)) {
    const entry = { kind: 'stores_aside', accountId, stores: some } as const;
    await enqueue('replay.log', { ...entry, identity: list }, { tx });
  }
}
