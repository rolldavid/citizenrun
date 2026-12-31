import { recordSystemAdminAction } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import {
  DeviceIdTakenError,
  deviceLists,
  dropUsedOnce,
  leaveCopiesBehind,
  markRestored,
} from '@citizenrun/messaging/server/protected';
import type { LostEntry, Replayed, SignatureChecks } from '@citizenrun/messaging/server/protected';
import { sql } from 'drizzle-orm';
import { NIL_ADMIN_ID, noLists } from './reconcile-run.ts';
import type { ReplayedLists, SettledChats } from './reconcile-run.ts';

// The part of a restore for the protected chats (D-1200), whose devices are ahead of the database: what
// was lost of the lists of devices is put back, what may be used once is emptied, every chat gets a mark,
// and every sealed copy is set aside, so that the devices write another one. No session is closed here, so no device is told to erase what it has.

const CHATS_PER_PAGE = 1000;
const COPIES_PER_PAGE = 1000;

/** Puts back what one account's lists lost. An entry whose turn has not come waits for the next round. */
export async function replayLists(
  tx: Tx,
  checks: SignatureChecks,
  entries: readonly LostEntry[],
  now: Date,
): Promise<ReplayedLists> {
  const { replayEntry } = deviceLists({
    checks,
    // Whatever stands in the log was let in once, by the switches of that day.
    isOpen: () => sql`true`,
    // Nobody is connected during a restore.
    emit: () => Promise.resolve(),
    endSessions: () => Promise.reject(new Error('A restore ends no session of its own accord.')),
  });
  const again = async (entry: LostEntry): Promise<Replayed> => {
    try {
      return await tx.transaction((inner) => replayEntry(inner, { ...entry, now }));
    } catch (error) {
      if (error instanceof DeviceIdTakenError) {
        return 'refused';
      }
      throw error;
    }
  };
  const outcomes = noLists();
  let left = entries;
  for (;;) {
    const waiting: LostEntry[] = [];
    for (const entry of left) {
      const outcome = await again(entry);
      if (outcome === 'gap') {
        waiting.push(entry);
      } else {
        outcomes[outcome] += 1;
      }
    }
    if (waiting.length === 0 || waiting.length === left.length) {
      return { ...outcomes, gap: waiting.length };
    }
    left = waiting;
  }
}

/**
 * Null: it was done for this restore point before. The row that says so names the point. A backup taken
 * after the repair of an earlier restore holds that one's row, and it is another point.
 */
export async function settleChats(tx: Tx, since: Date, now: Date): Promise<SettledChats | null> {
  const id = since.toISOString();
  // index: admin_actions_target
  const [done] = await tx.execute<{ one: number }>(
    sql`select 1 as one from admin_actions
        where target ->> 'type' = 'chats' and target ->> 'id' = ${id}
          and action = 'restore.reconcile'
        limit 1`,
    'objects',
  );
  if (done !== undefined) {
    return null;
  }
  const emptied = await dropUsedOnce(tx);
  let marked = 0;
  let after: string | null = null;
  do {
    const page: { next: string | null; marked: number } = await markRestored(tx, {
      now,
      after,
      chats: CHATS_PER_PAGE,
    });
    marked += page.marked;
    after = page.next;
  } while (after !== null);
  let copies = 0;
  after = null;
  do {
    const page: { next: string | null; left: number } = await leaveCopiesBehind(tx, {
      now,
      after,
      copies: COPIES_PER_PAGE,
    });
    copies += page.left;
    after = page.next;
  } while (after !== null);
  await recordSystemAdminAction(tx, {
    adminId: NIL_ADMIN_ID,
    action: 'restore.reconcile',
    target: { type: 'chats', id },
  });
  return { ...emptied, marked, copies };
}
