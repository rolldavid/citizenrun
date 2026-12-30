import type { Tx } from '@citizenrun/db';
import { getTestDb } from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';

// Waits at most 200 rounds of 10 ms for the requests to reach the held lock.
const ROUNDS = 200;
const ROUND_MS = 10;

/** The statements of this worker's database that wait on a lock. */
async function lockWaiters(): Promise<number> {
  const rows = await getTestDb().execute<{ count: number }>(
    sql`select count(*)::int as count from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`,
    'objects',
  );
  return rows[0]?.count ?? 0;
}

async function untilWaiting(waiters: number): Promise<void> {
  for (let round = 0; round < ROUNDS && (await lockWaiters()) < waiters; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, ROUND_MS));
  }
}

/**
 * Sends the request of `send` after `change` has run in a transaction that commits only once the
 * request waits on a row it changed: the request began before the change and finishes after it. `then` runs
 * in the transaction while the request waits.
 */
export async function duringChange<T>(
  change: (tx: Tx) => Promise<unknown>,
  send: () => Promise<T>,
  then: (tx: Tx) => Promise<unknown> = () => Promise.resolve(),
): Promise<T> {
  const sent: Promise<T>[] = [];
  await getTestDb().transaction(async (tx) => {
    await change(tx);
    sent.push(send());
    await untilWaiting(1);
    await then(tx);
  });
  const [answer] = await Promise.all(sent);
  if (answer === undefined) {
    throw new Error('The request was never sent.');
  }
  return answer;
}

/**
 * Sends the requests of `send` while a transaction of its own holds back every write to `table`
 * (reads go on), and lets the writes go once `waiters` statements wait on a lock, so requests sent
 * at once meet at their first write whatever the timing. Answers the requests' results in order.
 * Uses the harness pool, not the test app's, so the held transaction never takes a request's
 * connection.
 */
export async function withWritesHeld<T>(
  table: 'data_exports' | 'uploads' | 'email_codes' | 'auth_challenges' | 'sessions',
  waiters: number,
  send: () => Promise<T>[],
): Promise<T[]> {
  let sent: Promise<T>[] = [];
  await getTestDb().transaction(async (tx) => {
    await tx.execute(sql`lock table ${sql.identifier(table)} in share row exclusive mode`);
    sent = send();
    await untilWaiting(waiters);
  });
  return Promise.all(sent);
}
