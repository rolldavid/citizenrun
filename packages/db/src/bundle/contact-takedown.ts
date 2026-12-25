import { contactTakedownKey } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../client.ts';

// The takedown of a contact point (T-suppressions, D-1125): a `*` suppression whose key is
// contactTakedownKey, the unit, the kind and the hash of the value. It holds for every row of the
// unit with that value, whether it is the unit's, a body's or an office's, and whatever its label.

/** SQL: contactTakedownKey of a row, from its unit's source key, its kind and its own source key. */
export function contactTakedownKeySql(unitKey: SQL, kind: SQL, sourceKey: SQL): SQL {
  return sql`((${unitKey}) || '|' || (${kind}) || '|' || substring((${sourceKey}) from '[^|]+$'))`;
}

/** The key an admin's takedown of this contact point is written under; null when it is gone. */
export async function contactTakedownKeyOf(tx: Tx, contactPointId: string): Promise<string | null> {
  // index: contact_points_pkey; offices_pkey; jurisdictions_pkey
  const [row] = await tx.execute<{ unit: string; source_key: string; kind: 'phone' }>(
    sql`select j.source_key as unit, c.source_key, c.kind
        from contact_points c
        left join offices o on o.id = c.office_id
        join jurisdictions j on j.id = coalesce(c.jurisdiction_id, o.jurisdiction_id)
        where c.id = ${contactPointId}::uuid
        for update of c`,
    'objects',
  );
  return row === undefined ? null : contactTakedownKey(row.unit, row);
}

/**
 * Retires every live contact point a takedown names, in the caller's transaction: the admin's
 * decision, once its suppression is written, and every load and revert, whether or not the bundle
 * has the file. Once the takedown is lifted, the next load that has the row brings it back. Answers
 * how many went.
 */
export async function applyContactTakedowns(tx: Tx, input: { now: Date }): Promise<number> {
  // index: suppressions_target_key; jurisdictions_source_key_key; offices_jurisdiction;
  // contact_points_jurisdiction; contact_points_office
  const gone = await tx.execute<{ id: string }>(
    sql`with named as (
          select j.id as unit, split_part(x.target_key, '|', 2) as kind,
                 split_part(x.target_key, '|', 3) as hash
          from suppressions x
          join jurisdictions j on j.source_key = split_part(x.target_key, '|', 1)
          where x.target_table = 'contact_points' and x.field = '*'),
        found as (
          select c.id from named n
          join contact_points c on c.jurisdiction_id = n.unit and c.retired_at is null
          where c.kind = n.kind and substring(c.source_key from '[^|]+$') = n.hash
          union
          select c.id from named n
          join offices o on o.jurisdiction_id = n.unit
          join contact_points c on c.office_id = o.id and c.retired_at is null
          where c.kind = n.kind and substring(c.source_key from '[^|]+$') = n.hash)
        update contact_points c set retired_at = ${input.now.toISOString()}::timestamptz
        from found f where c.id = f.id
        returning c.id`,
    'objects',
  );
  return gone.length;
}
