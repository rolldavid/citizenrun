import { governmentEndSourceSql } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { UNREAD_NOTIFICATIONS_CAP } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// E-ME-01 step 4 and E-NOTIF-02 step 3 (D-435). A row Activity never lists is never counted, as an
// admin_alert row is not (D-801): otherwise the badge would hold a row nobody can open to read.
// The row tests below are E-NOTIF-01's: L-notification-groups' active actor, and the hydrated
// target's live office, listed declaration and sourced last day of a government.

// A target id is read as a uuid only when it is one, so a malformed target is left out, as the
// list leaves it out, instead of failing the count.
const UUID_PATTERN =
  '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';

const TARGET_OFFICE_ID = sql`case when n.target ->> 'office_id' ~ ${UUID_PATTERN}
                                   then (n.target ->> 'office_id')::uuid end`;
const TARGET_ID = sql`case when n.target ->> 'id' ~ ${UUID_PATTERN}
                            then (n.target ->> 'id')::uuid end`;

/** Rows of the user with read_at null that Activity lists, counted up to UNREAD_NOTIFICATIONS_CAP. */
export async function countUnreadNotifications(db: Db | Tx, userId: string): Promise<number> {
  // index: notifications_unread; users_pkey; offices_pkey; jurisdictions_pkey; declarations_pkey
  const rows = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from (
          select 1 from notifications n
          where n.user_id = ${userId}::uuid and n.read_at is null and n.type <> 'admin_alert'
            and (n.actor_id is null
                 or exists (select 1 from users au where au.id = n.actor_id and au.status = 'active'))
            and (n.type not in ('public_declaration', 'deadline_reminder', 'deadline_changed')
                 or exists (select 1 from offices o
                            where o.id = ${TARGET_OFFICE_ID} and o.retired_at is null))
            and (n.type <> 'government_ends'
                 or exists (select 1 from offices o join jurisdictions j on j.id = o.jurisdiction_id
                            where o.id = ${TARGET_OFFICE_ID}
                              and (${governmentEndSourceSql('j')}) is not null))
            and (n.type <> 'public_declaration'
                 or (n.actor_id is not null
                     and exists (select 1 from declarations d
                                 where d.id = ${TARGET_ID} and d.is_public
                                   and d.ended_at is null and d.hidden_at is null)))
          limit ${UNREAD_NOTIFICATIONS_CAP}
        ) t`,
    'objects',
  );
  return rows[0]?.n ?? 0;
}
