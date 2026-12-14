import { userAffinities } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { applyAffinityEvents, splitAffinityKey } from '@citizenrun/shared';
import type { AffinityEvent, AffinityKind } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// L-affinity-nudge: the viewer's affinity weights after a batch of accepted feed events, applied
// with contracts/05's applyAffinityEvents (the steps and the ±0.5 limit live there and are not
// repeated in SQL). personalize is read fresh in the transaction, so a switch takes effect on the
// next batch (INV-20). Nothing here is logged: no key, event or weight.

/** The `<kind>:<key>` affinity keys the events name, in first-seen order; a null id names none. */
function keysOf(events: readonly AffinityEvent[]): string[] {
  const keys = new Set<string>();
  for (const event of events) {
    const named: readonly [AffinityKind, string | null][] = [
      ['issue', event.issueId],
      ['office_type', event.officeTypeId],
      ['card_type', event.cardType],
    ];
    for (const [kind, id] of named) {
      if (id !== null) {
        keys.add(`${kind}:${id}`);
      }
    }
  }
  return [...keys];
}

/** Applies the events to the viewer's weights (L-affinity-nudge steps 1 to 5); does nothing while personalize is false. */
export async function nudgeAffinities(
  tx: Tx,
  viewer: { id: string },
  events: readonly AffinityEvent[],
): Promise<void> {
  // 1. index: users_pkey
  const [user] = await tx.execute<{ personalize: boolean }>(
    sql`select personalize from users where id = ${viewer.id}::uuid`,
    'objects',
  );
  if (user?.personalize !== true || events.length === 0) {
    return;
  }

  // 2. Before the read: `for update` cannot lock a key that has no row yet (PC3C-51).
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('user_affinities:' || ${viewer.id}::text, 0))`,
  );

  // 3. The current weights of the keys the events name.
  const named = keysOf(events).map(splitAffinityKey);
  // index: user_affinities primary key
  const rows = await tx.execute<{ kind: string; key: string; weight: number | string }>(
    sql`select kind, key, weight from user_affinities
        where user_id = ${viewer.id}::uuid
          and (kind, key) in (select * from unnest(${sql.param(named.map((k) => k.kind))}::text[],
                                                   ${sql.param(named.map((k) => k.key))}::text[]))
        order by kind, key
        for update`,
    'objects',
  );
  const weights = new Map(rows.map((row) => [`${row.kind}:${row.key}`, Number(row.weight)]));

  // 4.
  const next = applyAffinityEvents(weights, events, true);
  if (next.size === 0) {
    return;
  }

  // 5. One statement for every changed key, in key order.
  const values = [...next.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([combined, weight]) => {
      const { kind, key } = splitAffinityKey(combined);
      return { userId: viewer.id, kind, key, weight };
    });
  await tx
    .insert(userAffinities)
    .values(values)
    .onConflictDoUpdate({
      target: [userAffinities.userId, userAffinities.kind, userAffinities.key],
      set: { weight: sql`excluded.weight` },
    });
}
