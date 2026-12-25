import { OWN_UNIT, contactTakedownKeys } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../client.ts';

// The takedown of a contact point (T-suppressions, D-1125): `*` suppressions under
// contactTakedownKeys, which are its own key, and its unit and kind with each part of its value. They
// hold for every row with that value of the unit, of a unit that took its place, and of the units of
// its county, whoever the owner is and whatever the desk. A key that starts with OWN_UNIT holds in the
// unit itself alone: all its hours, all its streets, and a box without its town.

/** The keys an admin's takedown of this contact point is written under; null when it is not on file. */
export async function contactTakedownKeysOf(
  tx: Tx,
  contactPointId: string,
): Promise<string[] | null> {
  // index: contact_points_pkey; offices_pkey; jurisdictions_pkey
  const [row] = await tx.execute<{
    unit: string;
    source_key: string;
    kind: string;
    value_keys: string[];
  }>(
    sql`select j.source_key as unit, c.source_key, c.kind, c.value_keys
        from contact_points c
        left join offices o on o.id = c.office_id
        join jurisdictions j on j.id = coalesce(c.jurisdiction_id, o.jurisdiction_id)
        where c.id = ${contactPointId}::uuid
        for update of c`,
    'objects',
  );
  return row === undefined ? null : contactTakedownKeys(row.unit, row);
}

/** SQL: the website of a unit as two are compared: no scheme, no `www.`, no last slash; null for none. */
const siteOf = (website: SQL): SQL =>
  sql`regexp_replace(lower(${website}), '^https?://(www\\d?\\.)?|/+$', '', 'g')`;

/** Units of one kind whose points are this near are one place, in metres. */
const SAME_PLACE_M = 2000;

/**
 * SQL: `named` (kind, hash, unit) for each takedown of a value, a row for each unit it holds in.
 * `itself` is the unit in all its forms: the one the takedown was written for, its successor, the one of
 * its name and kind in its county, and, when it is gone, one of its kind with its website or at its
 * place. The others are its county and the units of that county, one of its name when it is gone, and,
 * as nothing may lead from a unit that is gone to the one with a new key and a new name, every unit of
 * its state unless both are known to lie in a county that is still there.
 */
const NAMED: SQL = sql`named as (
    select split_part(x.target_key, '|', 2) as kind, split_part(x.target_key, '|', 3) as hash,
           u.id as unit, u.source_key as unit_key
    from suppressions x
    join jurisdictions a on a.source_key = split_part(x.target_key, '|', 1)
    left join jurisdictions ac on ac.id = a.parent_id and ac.kind = 'county'
    cross join lateral (
      select a.id, a.source_key, true as itself
      union
      select n.id, n.source_key, true from jurisdictions n where n.id = a.successor_id
      union
      select n.id, n.source_key, true from jurisdictions n
      where n.state = a.state and n.kind = a.kind
        and ((n.name = a.name and n.parent_id = ac.id)
             or (a.retired_at is not null
                 and (${siteOf(sql`n.website`)} = ${siteOf(sql`a.website`)}
                      or st_dwithin(n.label_point::geography, a.label_point::geography, ${SAME_PLACE_M}))))
      union
      select n.id, n.source_key, false from jurisdictions n
      where a.retired_at is not null and n.state = a.state and n.kind = a.kind and n.name = a.name
      union
      select n.id, n.source_key, false from jurisdictions c
      join jurisdictions n on n.id = c.id or n.parent_id = c.id
      where c.kind = 'county' and (c.id = a.id or c.id = ac.id)
      union
      select n.id, n.source_key, false from jurisdictions n
      left join jurisdictions c on c.id = n.parent_id and c.kind = 'county' and c.retired_at is null
      where a.retired_at is not null and a.successor_id is null and n.state = a.state
        and (c.id is null or ac.id is null or ac.retired_at is not null)) u
    where x.target_table = 'contact_points' and x.field = '*'
      and (u.itself or split_part(x.target_key, '|', 3) not like ${`${OWN_UNIT}%`}))`;

/**
 * Takes the staged contact points a takedown names out of the file, before they are written. It runs
 * once the units and offices of the bundle are in their tables.
 */
export async function dropTakenDownContactPoints(tx: Tx, bundleId: string): Promise<void> {
  const b = sql`${bundleId}::uuid`;
  // index: suppressions_target_key; jurisdictions_source_key_key; jurisdictions_parent;
  // jurisdictions_state;
  // bundle_rows_key; offices_source_key_key
  await tx.execute(
    sql`with ${NAMED},
        gone as (
          select s.line from staging.bundle_rows s
          join suppressions x on x.target_table = 'contact_points' and x.field = '*'
            and x.target_key = s.source_key
          where s.bundle_id = ${b} and s.file = 'contact_points'
          union
          select s.line from staging.bundle_rows s
          cross join lateral jsonb_array_elements_text(s.data -> 'value_keys') as k (hash)
          join named n on n.hash = k.hash and n.kind = s.data ->> 'kind'
          left join offices o on s.data ->> 'owner_kind' = 'office'
            and o.source_key = s.data ->> 'owner_key'
          where s.bundle_id = ${b} and s.file = 'contact_points'
            and (n.unit = o.jurisdiction_id
                 or (s.data ->> 'owner_kind' <> 'office'
                     and n.unit_key = split_part(s.data ->> 'owner_key', '|', 1))))
        delete from staging.bundle_rows s using gone g
        where s.bundle_id = ${b} and s.file = 'contact_points' and s.line = g.line`,
  );
}

/**
 * Retires every live contact point a takedown names, in the caller's transaction (applyTakedowns).
 * Once the takedown is lifted, the next load that has the row brings it back. Answers how many went.
 */
export async function retireTakenDownContactPoints(tx: Tx, at: SQL): Promise<number> {
  // index: suppressions_target_key; contact_points_source_key_key; jurisdictions_source_key_key;
  // jurisdictions_parent; jurisdictions_state; contact_points_jurisdiction; offices_jurisdiction;
  // contact_points_office
  const gone = await tx.execute<{ id: string }>(
    sql`with ${NAMED},
        found as (
          select c.id from suppressions x
          join contact_points c on c.source_key = x.target_key
          where x.target_table = 'contact_points' and x.field = '*'
          union
          select c.id from named n
          join contact_points c on c.jurisdiction_id = n.unit and c.retired_at is null
          where c.kind = n.kind and n.hash = any(c.value_keys)
          union
          select c.id from named n
          join offices o on o.jurisdiction_id = n.unit
          join contact_points c on c.office_id = o.id and c.retired_at is null
          where c.kind = n.kind and n.hash = any(c.value_keys))
        update contact_points c set retired_at = ${at}
        from found f where c.id = f.id and c.retired_at is null
        returning c.id`,
    'objects',
  );
  return gone.length;
}
