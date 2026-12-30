import { localDateTimeIn } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import type { NoticeReader } from '../sql/listed-notifications.ts';
import { officeZoneSql } from '../sql/office-zone.ts';
import { loadReminderElections, reminderRowOf } from './reminder-deadline.ts';
import { DeadlineReminderTargetSchema } from './storage.ts';

// Which stored reminders Activity draws nothing of now: the list, the pinned rows and the unread count
// leave the same ones out, so the badge never holds a row nobody can open.

type ReminderDbRow = {
  id: string;
  target: unknown;
  /** Whether the run the reminder names is the user's, and its ballot line. */
  declared: boolean;
  ballotLine: string | null;
  timezone: string | null;
};

/** The election a reminder `n` names; read as a uuid only when it is one. */
const ELECTION_ID = sql`(case when n.target ->> 'id' ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
                              then (n.target ->> 'id')::uuid end)`;

/** Of the row `n`: a reminder of a day that sources differ on, or did when it was written. */
export const REMINDER_MAY_HIDE = sql`n.type = 'deadline_reminder'
  and (n.target ->> 'unsettled' = 'true'
       or exists (select 1 from elections lst_e
                  where lst_e.id = ${ELECTION_ID} and lst_e.deadline_conflict is not null))`;

/**
 * The ids of the user's reminders that show nothing at `now`: one whose dispute ended with the election
 * or with the last of the days, one of an unsettled day that is gone, all but the newest of the
 * unsettled ones of one election, and every unsettled one for an app that has no words for it: the
 * first with Chats is the first that does. A caller asks only where a row of `REMINDER_MAY_HIDE` is.
 */
export async function hiddenReminderIds(
  db: Db | Tx,
  userId: string,
  reader: NoticeReader,
  now: Date,
): Promise<string[]> {
  // index: notifications_user, elections_pkey, offices_pkey, jurisdictions_pkey, declarations_pkey
  const rows = await db.execute<ReminderDbRow>(
    sql`select n.id, n.target, d.id is not null as declared, d.ballot_line as "ballotLine",
               ${officeZoneSql('j')} as timezone
        from notifications n
        join elections e on e.id = ${ELECTION_ID}
        join offices o on o.id = e.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        left join declarations d on d.id::text = n.target ->> 'declaration_id'
                                and d.user_id = n.user_id
        where n.user_id = ${userId}::uuid and ${REMINDER_MAY_HIDE}
        order by n.id desc`,
    'objects',
  );
  const reminders = rows.flatMap((row) => {
    const target = DeadlineReminderTargetSchema.safeParse(row.target);
    return target.success ? [{ ...row, target: target.data }] : [];
  });
  const elections = await loadReminderElections(db, [
    ...new Set(reminders.map(({ target }) => target.id)),
  ]);
  const drawn = new Set<string>();
  return reminders.flatMap(({ id, target, declared, ballotLine, timezone }) => {
    const { kind } = reminderRowOf(
      elections.get(target.id),
      {
        closesOn: target.closes_on,
        closesTime: target.closes_time,
        unsettled: target.unsettled === true,
      },
      declared ? { ballotLine } : null,
      localDateTimeIn(timezone, now).date,
    );
    if (kind === 'day') {
      return [];
    }
    if (kind === 'unsettled' && reader.hasChats && !drawn.has(target.id)) {
      drawn.add(target.id);
      return [];
    }
    return [id];
  });
}
