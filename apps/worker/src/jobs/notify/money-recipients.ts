import {
  endedTermSql,
  officeTodaySql,
  periodLinkWithdrawnSql,
  personTakenDown,
} from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { NOTIFY_BATCH_SIZE } from './batching.ts';

// The recipients of a `new_money` event (J-notify.event, `new_money`; D-948): for each person whose
// covered cycle total a money load changed, the followers of every office the person currently
// holds or is a filed candidate for in its next election, by one rule for every candidate in the
// race (D-414 rule 7). The one reader of the money tables on the notification path (INV-85): its
// statement opens with the `alert-new-money` marker and reads no record table. A person whose
// finance link is held sends nothing (L-record-hold: every row resting on it is under review), nor
// does one whose newest period rests on a withdrawn link.

/** The marker the money statements of the money alert open with. */
export const ALERT_NEW_MONEY_MARKER = '/* alert-new-money */';

const UUID = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

// The keyset start: no user id sorts before it.
const FIRST_USER_ID = '00000000-0000-0000-0000-000000000000';

/** The candidacy statuses of a filed candidate. */
const FILED_STATUSES = ['filed', 'qualified', 'on_ballot', 'advanced'] as const;

/** One person of the event in one office they hold or run for, with the cycle the total is of. */
export type MoneyOffice = { officeId: string; personId: string; cycle: number };

/** A follower of an office. */
export type MoneyFollower = { userId: string; notificationSettings: unknown };

/** One recipient of the event: a follower, an office and the person and cycle its row names. */
export type MoneyRecipient = MoneyFollower & MoneyOffice;

type MoneyOfficeDbRow = { office_id: string; person_id: string; cycle: number };

/**
 * The offices of the event's people: for each person id in `stats.new_money_people[scope]` of the
 * bundle, the newest covered cycle of the scope's loaded cycles with a total, unless a finance link
 * of the person is held or the period's was withdrawn (no older period stands in); then each unretired office the person holds (`officeholders.until` null, and
 * the term not ended at `now` on the office's own day, D-1114)
 * or has a filed candidacy for in the office's next election. One statement.
 */
export async function readMoneyOffices(
  db: Db | Tx,
  input: { bundleId: string; scope: string; now: Date },
): Promise<MoneyOffice[]> {
  const { inTerm } = endedTermSql('oh', officeTodaySql(sql`hj.timezone`, input.now));
  // index: data_bundles_pkey, money_person_cycles_person_key, money_scopes_scope_key,
  // record_holds_active_person, finance_filer_links_person, record_overrides_one_target, officeholders_person, offices_pkey, jurisdictions_pkey,
  // candidacies_person
  const rows = await db.execute<MoneyOfficeDbRow>(
    sql`/* alert-new-money */
        with ids as (
          select distinct v::uuid as id
          from data_bundles d
          cross join lateral jsonb_array_elements_text(
            case when jsonb_typeof(d.stats -> 'new_money_people' -> ${input.scope}) = 'array'
                 then d.stats -> 'new_money_people' -> ${input.scope} else '[]'::jsonb end) as v
          where d.id = ${input.bundleId}::uuid and v ~ ${UUID}
        ),
        newest as (
          select distinct on (pc.person_id) pc.person_id, pc.scope, pc.cycle
          from ids
          join money_person_cycles pc on pc.person_id = ids.id and pc.scope = ${input.scope}
                                     and pc.coverage = 'covered'
                                     and pc.total_receipts_cents is not null
          join money_scopes ms on ms.scope = pc.scope and pc.cycle = any(ms.cycles)
          where not ${personTakenDown(sql`pc.person_id`)} and not exists (
            select 1 from record_holds h
            where h.status = 'active' and h.target_type = 'finance_link'
              and h.person_id = pc.person_id)
          order by pc.person_id, pc.cycle desc
        ),
        cycles as (
          select newest.person_id, newest.cycle
          from newest
          where not ${periodLinkWithdrawnSql('newest')}
        ),
        seats as (
          select oh.person_id, oh.office_id
          from cycles
          join officeholders oh on oh.person_id = cycles.person_id and oh.until is null
          join offices ho on ho.id = oh.office_id
          join jurisdictions hj on hj.id = ho.jurisdiction_id
          where ${inTerm}
          union
          select c.person_id, e.office_id
          from cycles
          join candidacies c on c.person_id = cycles.person_id
                            and c.status in ${[...FILED_STATUSES]}
          join elections e on e.id = c.election_id
          join offices nx on nx.id = e.office_id and nx.next_election_id = e.id
        )
        select seats.office_id, seats.person_id, cycles.cycle
        from seats
        join cycles on cycles.person_id = seats.person_id
        join offices o on o.id = seats.office_id and o.retired_at is null
        order by seats.office_id, seats.person_id`,
    'objects',
  );
  return rows.map((row) => ({
    officeId: row.office_id,
    personId: row.person_id,
    cycle: row.cycle,
  }));
}

/** One batch of the office's active followers after `after`, by user id. A bookmark is not a follow. */
export async function moneyFollowerBatch(
  db: Db | Tx,
  officeId: string,
  after: string,
): Promise<MoneyFollower[]> {
  // index: follows_target; users_pkey
  const rows = await db.execute<{ user_id: string; notification_settings: unknown }>(
    sql`select f.follower_id as user_id, u.notification_settings
        from follows f
        join users u on u.id = f.follower_id and u.status = 'active'
        where f.target_type = 'office' and f.target_id = ${officeId}::uuid
          and f.follower_id > ${after}::uuid
        order by f.follower_id
        limit ${NOTIFY_BATCH_SIZE}`,
    'objects',
  );
  return rows.map((row) => ({
    userId: row.user_id,
    notificationSettings: row.notification_settings,
  }));
}

/**
 * Every recipient of a `new_money` event, per follower, office and person: the offices of
 * readMoneyOffices and their followers. J-notify.event walks the same readers a batch at a time;
 * this reads them whole.
 */
export async function moneyRecipients(
  db: Db | Tx,
  input: { bundleId: string; scope: string; now: Date },
): Promise<MoneyRecipient[]> {
  const out: MoneyRecipient[] = [];
  for (const office of await readMoneyOffices(db, input)) {
    let after = FIRST_USER_ID;
    for (;;) {
      const batch = await moneyFollowerBatch(db, office.officeId, after);
      out.push(...batch.map((follower) => ({ ...follower, ...office })));
      const last = batch.at(-1);
      if (batch.length < NOTIFY_BATCH_SIZE || last === undefined) {
        break;
      }
      after = last.userId;
    }
  }
  return out;
}
