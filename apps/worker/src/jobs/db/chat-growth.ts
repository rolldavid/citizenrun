import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';

/** How many bytes the tables of protected chats may gain between two hourly checks: 500 MB. */
export const CHAT_GROWTH_ALERT_BYTES = 500_000_000;
/** The counter that holds the last reading, under the day it was read. */
export const CHAT_BYTES_COUNTER = 'protected_chat_bytes';

// One email in six hours: whoever fills the tables goes on for a while.
const GROWTH_THROTTLE_SECONDS = 21_600;

/** Reads the size of the tables of protected chats, in bytes. */
export type ChatSizeReader = (db: Db) => Promise<number>;

/** The tables with their indexes, as they stand on the disk: what is deleted takes nothing off. */
export const pgChatSize: ChatSizeReader = async (db) => {
  const [row] = await db.execute<{ bytes: string }>(
    sql`select sum(pg_total_relation_size(name::regclass))::text as bytes
        from unnest(array['chat_envelopes', 'chat_tree_pieces', 'chat_invitations', 'chat_welcomes',
                          'chat_key_packages', 'chat_key_claims', 'chat_device_lists', 'chat_pairings',
                          'chat_device_proofs', 'chat_queues', 'chat_cursors', 'chat_people',
                          'chat_devices', 'chat_identities', 'chat_sealed_files', 'chat_copies', 'chat_copy_keys',
                          'chat_copy_pieces', 'chat_passkey_keys', 'chat_stores',
                          'chat_store_asks']) as t (name)`,
    'objects',
  );
  const bytes = Number(row?.bytes ?? Number.NaN);
  if (!Number.isFinite(bytes)) {
    throw new TypeError('the size read gave no byte count');
  }
  return bytes;
};

const megabytes = (bytes: number): number => Math.round(bytes / 1_000_000);

/**
 * Raises `protected_chats_growing` when the tables of protected chats gained CHAT_GROWTH_ALERT_BYTES or
 * more since the last check. The server cannot read what is in them, so their growth is the only sign
 * that somebody uses them as a store. The first run only notes the size.
 */
export async function checkChatGrowth(ctx: JobContext, reader: ChatSizeReader): Promise<void> {
  const size = await reader(ctx.db);
  const gained = await ctx.db.transaction(async (tx) => {
    // index: usage_counters_pkey
    const [last] = await tx.execute<{ bytes: string }>(
      sql`select count::text as bytes from usage_counters
          where name = ${CHAT_BYTES_COUNTER} order by period desc limit 1`,
      'objects',
    );
    await tx.execute<never>(
      sql`insert into usage_counters (name, period, count)
          values (${CHAT_BYTES_COUNTER}, ${ctx.now().toISOString().slice(0, 10)}::date, ${size})
          on conflict (name, period) do update set count = excluded.count`,
    );
    const more = last === undefined ? 0 : size - Number(last.bytes);
    if (more >= CHAT_GROWTH_ALERT_BYTES) {
      await ctx.enqueue(
        'ops.alert',
        {
          kind: 'protected_chats_growing',
          values: { gained: megabytes(more), total: megabytes(size) },
        },
        { tx, throttle: { seconds: GROWTH_THROTTLE_SECONDS, key: 'protected_chats_growing' } },
      );
    }
    return more;
  });
  ctx.log.info('db.chat_size.checked', { bytes: size, gained });
}
