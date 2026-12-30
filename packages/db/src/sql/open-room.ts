import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { withheld } from '../rooms/subjects.ts';

// The survivor of a merged person is at most this many steps away (L-person-resolve).
const MAX_MERGE_HOPS = 5;

/**
 * SQL: a member can open the room `<alias>`: it is not hidden, and the office or person of a discussion
 * still has a public page, a retired one included. The rule of `readDiscussionRecords` in one condition.
 */
export function openRoomSql(alias: 'lst_rm' | 'r'): SQL {
  const r = sql.raw(alias);
  // index: offices_pkey, people_pkey, suppressions_target_key
  return sql`(${r}.state <> 'hidden' and case ${r}.subject_kind
    when 'office' then exists (select 1 from offices opn_o where opn_o.id = ${r}.subject_id)
    when 'person' then exists (
      with recursive opn (id, merged_into, roster_only, hops, shut) as (
        select p.id, p.merged_into, p.roster_only, 0, ${withheld(sql`p.source_key`)}
        from people p where p.id = ${r}.subject_id
        union all
        select p.id, p.merged_into, p.roster_only, c.hops + 1, c.shut or ${withheld(sql`p.source_key`)}
        from opn c join people p on p.id = c.merged_into
        where c.hops < ${sql.raw(String(MAX_MERGE_HOPS))}
      )
      select 1 from opn where opn.merged_into is null and not opn.roster_only and not opn.shut)
    else true end)`;
}

/** SQL: the person can still accept the invitation `lst_i` into the room `lst_rm`. */
export function openInvitationSql(inviteeId: string): SQL {
  return sql`(lst_i.invitee_id = ${inviteeId}::uuid and lst_i.status = 'pending' and not lst_i.silent
    and lst_i.expires_at > now() and lst_rm.state in ('open', 'read_only'))`;
}
