import { chatLogSeen } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import type { LogName, LogSource, LogValue, Pending } from '@citizenrun/key-log';
import { lt, sql } from 'drizzle-orm';

// What the key log is told of (T-chat_log_names). The triggers note that a name changed; what is true of it
// is read here, when it is logged.

type TrueRow = {
  mark: string;
  kind: 'account' | 'handle';
  name: string;
  identity: string | null;
  number: number | null;
  listHash: string | null;
  account: string | null;
};

const nameOf = ({ kind, name }: Pick<TrueRow, 'kind' | 'name'>): LogName =>
  kind === 'account' ? { type: kind, account: name } : { type: kind, handle: name };

function valueOf({ kind, identity, number, listHash, account }: TrueRow): LogValue | null {
  if (identity === null || number === null || listHash === null || account === null) {
    return null;
  }
  return kind === 'account' ? { type: kind, identity, number, listHash } : { type: kind, account };
}

/** The names that wait, the oldest first, with what is true of them now. */
export function createLogSource(db: Db): LogSource {
  return {
    pending: (most) =>
      db.transaction(async (tx): Promise<Pending[]> => {
        // From here on the log may hold them, whatever happens to this process: a name that goes away
        // after this is given up there. Whoever changes one of them now waits, and gets a later mark.
        // index: chat_log_names_wanted
        const marked = await tx.execute<{ mark: string }>(
          sql`with next as (
                select kind, name from chat_log_names where wanted is not null
                order by wanted limit ${most} for update skip locked)
              update chat_log_names n set is_logged = true from next
              where n.kind = next.kind and n.name = next.name
              returning n.wanted::text as mark`,
          'objects',
        );
        if (marked.length === 0) {
          return [];
        }
        // A statement of its own: it sees every change whose mark was read above.
        // index: chat_log_names_wanted, chat_identities_current, users_handle_key
        const rows = await tx.execute<TrueRow>(
          sql`select n.wanted::text as mark, n.kind, n.name, encode(i.identity, 'hex') as identity,
                     i.list_number as number, encode(i.list_hash, 'hex') as "listHash",
                     i.account_id as account
              from chat_log_names n
              left join users u on n.kind = 'handle' and u.handle = n.name::citext
              left join chat_identities i on i.state = 'current' and i.account_id =
                case when n.kind = 'account' then n.name::uuid else u.id end
              where n.wanted = any(${sql.param(marked.map(({ mark }) => mark))}::bigint[])
              order by n.wanted`,
          'objects',
        );
        return rows.map((row) => ({ mark: row.mark, name: nameOf(row), value: valueOf(row) }));
      }),

    done: (logged, refused) =>
      db.transaction(async (tx) => {
        // A name that changed again has a later mark, and waits still. One that is being changed at this
        // moment is passed over: whoever changes it holds a second one, and must not wait for this.
        const held = (marks: string[]) =>
          sql`with held as materialized (
                select kind, name, wanted from chat_log_names
                where wanted = any(${sql.param(marks)}::bigint[]) for update skip locked)`;
        const marks = [...logged];
        // index: chat_log_names_wanted, chat_log_names_pkey
        await tx.execute(
          sql`${held(marks)} update chat_log_names n set wanted = null, wanted_at = null from held
              where n.kind = held.kind and n.name = held.name
                and chat_log_is_there(n.kind, n.name)`,
        );
        // index: chat_log_names_wanted, chat_log_names_pkey
        await tx.execute(
          sql`${held(marks)} delete from chat_log_names n using held
              where n.kind = held.kind and n.name = held.name
                and not chat_log_is_there(n.kind, n.name)`,
        );
        if (refused.length > 0) {
          const whys = refused.map(({ why }) => why);
          const refusedMarks = refused.map(({ mark }) => mark);
          // index: chat_log_names_wanted, chat_log_names_pkey
          await tx.execute(
            sql`${held(refusedMarks)} update chat_log_names n
                set wanted = null, wanted_at = null, refused = r.why, refused_at = now()
                from held join unnest(${sql.param(refusedMarks)}::bigint[],
                                      ${sql.param(whys)}::text[]) as r (mark, why)
                  on r.mark = held.wanted
                where n.kind = held.kind and n.name = held.name`,
          );
        }
      }),

    seen: async () => {
      // index: chat_log_seen_pkey
      const [row] = await db
        .select({ epoch: chatLogSeen.epoch, root: chatLogSeen.root })
        .from(chatLogSeen);
      return row === undefined
        ? null
        : { epoch: row.epoch, root: Buffer.from(row.root).toString('hex') };
    },

    saw: async ({ epoch, root }) => {
      const state = { epoch, root: Buffer.from(root, 'hex'), seenAt: sql`now()` };
      // index: chat_log_seen_pkey
      await db
        .insert(chatLogSeen)
        .values(state)
        .onConflictDoUpdate({
          target: chatLogSeen.id,
          set: state,
          setWhere: lt(chatLogSeen.epoch, epoch),
        });
    },
  };
}

/** Some names that stand in the log as they are, each time others. */
export async function someLogged(db: Db, most: number): Promise<LogName[]> {
  // index: none, once a day it reads the table from end to end
  const rows = await db.execute<Pick<TrueRow, 'kind' | 'name'>>(
    sql`select kind, name from chat_log_names
        where is_logged and wanted is null and refused is null order by random() limit ${most}`,
    'objects',
  );
  return rows.map(nameOf);
}

const PEOPLE_PER_BATCH = 500;

/**
 * Wants the names again of everybody whose list or handle changed since, and says of how many people. A
 * note that got lost on its way is made good by it, and a name that stands in the log as it is makes no
 * epoch. What the log refused stays refused.
 */
export async function wantChanged(db: Db, since: Date): Promise<number> {
  // index: none, once a day it reads both tables from end to end
  const people = await db.execute<{ id: string }>(
    sql`select i.account_id as id from chat_identities i join users u on u.id = i.account_id
        where i.state = 'current' and (u.handle_changed_at >= ${since} or i.account_id in
          (select account_id from chat_device_lists where created_at >= ${since}))
        order by i.account_id`,
    'objects',
  );
  for (let at = 0; at < people.length; at += PEOPLE_PER_BATCH) {
    const ids = people.slice(at, at + PEOPLE_PER_BATCH).map(({ id }) => id);
    // The account before the handle, as the triggers do it: two that wait for each other cannot come about.
    // index: users_pkey, chat_log_names_pkey
    await db.execute(
      sql`select chat_log_want(n.kind, n.name) from (
            select u.id, 1 as place, 'account' as kind, u.id::text as name from users u
              where u.id = any(${sql.param(ids)}::uuid[])
            union all
            select u.id, 2, 'handle', lower(u.handle::text) from users u
              where u.id = any(${sql.param(ids)}::uuid[]) and u.handle is not null
            order by id, place) n
          where not exists (select 1 from chat_log_names l
            where l.kind = n.kind and l.name = n.name and l.refused is not null)`,
    );
  }
  return people.length;
}

/** Wants these names again, with what is true of them now: after a restore (contracts/09 section 5.5). */
export async function wantAgain(db: Db, names: readonly LogName[]): Promise<void> {
  const kinds = names.map(({ type }) => type);
  const values = names.map((name) => (name.type === 'account' ? name.account : name.handle));
  await db.transaction(async (tx) => {
    // They stand in the log. One that is not there any more is given up there.
    // index: chat_log_names_pkey
    await tx.execute(
      sql`insert into chat_log_names (kind, name, is_logged)
          select kind, name, true from unnest(${sql.param(kinds)}::text[], ${sql.param(values)}::text[]) as n (kind, name)
          on conflict (kind, name) do update set is_logged = true`,
    );
    await tx.execute(
      sql`select chat_log_want(kind, name)
          from unnest(${sql.param(kinds)}::text[], ${sql.param(values)}::text[]) as n (kind, name)`,
    );
  });
}
