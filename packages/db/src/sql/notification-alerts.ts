import type { VoteBasis } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import type { FlagReader } from '../flags.ts';
import { targetSchemaFor } from '../notifications/storage.ts';
import { readableTitleSql, recordedVoteSql, voteBasisSql } from './vote-facts.ts';
import { periodLinkWithdrawnSql } from './withdrawn-links.ts';

// What a `new_vote` and a `new_money` row may show now (D-948): the one read of the Activity list,
// the unread count and the push, so the three agree on every row. The two statements open with the
// alert markers (INV-85); neither runs while its switch is off or when no row asks for it.

/** The switches the alert reads ask; a reader, or what `readAhead` read. */
export type AlertSwitches = Pick<FlagReader, 'isOn'>;

export type AlertVoteRef = { rollCallId: string; personId: string };
export type AlertMoneyRef = { personId: string; scope: string; cycle: number };

export type AlertVote = {
  option: string;
  /** How the record names the vote; one worked out from the result is no notice (D-1180). */
  voteBasis: VoteBasis;
  measureIdentifier: string;
  measureTitle: string;
  sourceUrl: string;
};

export type AlertMoney = {
  totalReceiptsCents: number;
  /** The period's `through`; null where the reports state none. The day they were read is no such day. */
  asOf: string | null;
  /** The lower total before the newest report, and its day; null where the reports do not say it. */
  before: { totalReceiptsCents: number; asOf: string } | null;
  candidateIds: readonly string[];
  stateSiteUrl: string | null;
};

/** The key of a vote in readAlertVotes' answer. */
export function alertVoteKey(ref: AlertVoteRef): string {
  return `${ref.rollCallId}|${ref.personId}`;
}

/** The key of a total in readAlertMoney's answer. */
export function alertMoneyKey(ref: AlertMoneyRef): string {
  return `${ref.personId}|${ref.scope}|${String(ref.cycle)}`;
}

/** No active hold and no active withdrawal on the target (L-record-hold). */
function notHeld(targetType: string, targetKey: SQL): SQL {
  return sql`not exists (
      select 1 from record_holds h
      where h.status = 'active' and h.target_type = ${targetType} and h.target_key = ${targetKey})
    and not exists (
      select 1 from record_overrides o
      where o.status = 'active' and o.target_type = ${targetType} and o.action = 'withdraw'
        and o.target_key = ${targetKey})`;
}

/**
 * Each headline vote still shown, by alertVoteKey: one the record names (D-1180), `records_on`, the
 * body not `off`, its scope's lists on, a readable title, and neither the vote nor its measure's
 * label held or withdrawn (D-414 rule 11, D-1137).
 */
export async function readAlertVotes(
  db: Db | Tx,
  refs: readonly AlertVoteRef[],
  switches: AlertSwitches,
): Promise<Map<string, AlertVote>> {
  if (refs.length === 0 || !(await switches.isOn('records_on'))) {
    return new Map();
  }
  // index: roll_calls_pkey, member_votes_pkey, record_holds_one_target, record_overrides_one_target
  const rows = await db.execute<{
    roll_call_id: string;
    person_id: string;
    option: string;
    vote_basis: AlertVote['voteBasis'];
    identifier: string;
    title: string;
    source_url: string;
  }>(
    sql`/* alert-new-vote */
        select rc.id as roll_call_id, mv.person_id, mv.option,
               ${voteBasisSql('mv', 'rc')} as vote_basis, m.identifier, m.title, rc.source_url
        from unnest(${sql.param(refs.map((ref) => ref.rollCallId))}::uuid[],
                    ${sql.param(refs.map((ref) => ref.personId))}::uuid[]) as w(rc, person)
        join roll_calls rc on rc.id = w.rc
        join record_bodies b on b.id = rc.body_id and b.stage <> 'off' and b.retired_at is null
        join record_scope_rules sr on sr.scope = b.scope and sr.lists = 'on'
        join measures m on m.id = rc.measure_id and ${readableTitleSql('m')}
        join member_votes mv on mv.roll_call_id = rc.id and mv.person_id = w.person
                            and ${recordedVoteSql('mv', 'rc')}
        join people p on p.id = mv.person_id
        where ${notHeld('member_vote', sql`rc.source_key || '|' || p.source_key`)}
          and ${notHeld('measure_label', sql`m.source_key`)}`,
    'objects',
  );
  return new Map(
    rows.map((row) => [
      alertVoteKey({ rollCallId: row.roll_call_id, personId: row.person_id }),
      {
        option: row.option,
        voteBasis: row.vote_basis,
        measureIdentifier: row.identifier,
        measureTitle: row.title,
        sourceUrl: row.source_url,
      },
    ]),
  );
}

/**
 * Each cycle total still shown, by alertMoneyKey, as the Funding section shows it (fundingShown):
 * `funding_on`, the scope with a loaded cycle, the period covered, no finance link of the person
 * held and none of the period withdrawn, and the person with one campaign, or account, in the period:
 * of several nothing says which of them the total holds (D-1169). The total before the newest report
 * is said only where every report of the person's campaign states what it took in and they add up to
 * the total to the cent, the newest of them ending on the total's own day: a gap or a transfer
 * between two committees of the person would make it another number. Every committee's reports before
 * that day must end on one day and none may cover a day of another of its own: else the earlier total
 * is of no one day (D-1169).
 * Where it is not lower than the total nothing was raised since, and it is left out.
 */
export async function readAlertMoney(
  db: Db | Tx,
  refs: readonly AlertMoneyRef[],
  switches: AlertSwitches,
): Promise<Map<string, AlertMoney>> {
  if (refs.length === 0 || !(await switches.isOn('funding_on'))) {
    return new Map();
  }
  // index: money_person_cycles_person_key, money_scopes_scope_key, record_holds_active_person,
  // finance_filer_links_person, record_overrides_one_target, money_reports_fec, money_reports_state
  const rows = await db.execute<{
    person_id: string;
    scope: string;
    cycle: number;
    total: number | string;
    as_of: string | null;
    before_total: number | string | null;
    before_as_of: string | null;
    candidate_ids: string[];
    state_site_url: string | null;
  }>(
    sql`/* alert-new-money */
        select pc.person_id, pc.scope, pc.cycle, pc.total_receipts_cents::float8 as total,
               pc.through::text as as_of,
               earlier.total::float8 as before_total, earlier.through::text as before_as_of,
               pc.candidate_ids, ms.state_site_url
        from unnest(${sql.param(refs.map((ref) => ref.personId))}::uuid[],
                    ${sql.param(refs.map((ref) => ref.scope))}::text[],
                    ${sql.param(refs.map((ref) => ref.cycle))}::int[]) as w(person, scope, cycle)
        join money_person_cycles pc on pc.person_id = w.person and pc.scope = w.scope
                                   and pc.cycle = w.cycle and pc.coverage = 'covered'
                                   and pc.total_receipts_cents is not null
        join money_scopes ms on ms.scope = pc.scope and cardinality(ms.cycles) > 0
        left join lateral (
          select sum(f.earlier) as total, max(f.earlier_through) as through
          from (
            select sum(r.receipts_cents) as total,
                   count(r.id) = count(r.receipts_cents) and count(r.id) > 0
                     and not coalesce(bool_or(r.coverage_from <= r.previous_through), false) as whole,
                   max(r.coverage_through) as through,
                   sum(r.receipts_cents) filter (where r.coverage_through < pc.through) as earlier,
                   max(r.coverage_through) filter (where r.coverage_through < pc.through)
                     as earlier_through
            from (
              select distinct coalesce(l.fec_committee_id, l.state_filer_id) as filer
              from finance_filer_links l
              where l.person_id = pc.person_id and l.scope = pc.scope and l.cycle = pc.cycle
                and l.link_kind = 'campaign') l
            left join lateral (
              select m.id, m.receipts_cents, m.coverage_from, m.coverage_through,
                     lag(m.coverage_through)
                       over (order by m.coverage_from, m.coverage_through) as previous_through
              from money_reports m
              where m.scope = pc.scope and m.cycle = pc.cycle
                and (m.fec_committee_id = l.filer or m.state_filer_id = l.filer)) r on true
            group by l.filer) f
          having bool_and(f.whole) and sum(f.total) = pc.total_receipts_cents
             and max(f.through) = pc.through
             and count(*) = count(f.earlier_through)
             and min(f.earlier_through) = max(f.earlier_through)) earlier
          on earlier.total >= 0 and earlier.total < pc.total_receipts_cents
        where case when pc.scope = 'federal'
                   then (select count(distinct id) from unnest(pc.candidate_ids) id)
                   else coalesce(jsonb_array_length(pc.linked_committees), 0) end <= 1
          and not exists (
          select 1 from record_holds h
          where h.status = 'active' and h.target_type = 'finance_link'
            and h.person_id = pc.person_id)
          and not ${periodLinkWithdrawnSql('pc')}`,
    'objects',
  );
  return new Map(
    rows.map((row) => [
      alertMoneyKey({ personId: row.person_id, scope: row.scope, cycle: row.cycle }),
      {
        totalReceiptsCents: Number(row.total),
        asOf: row.as_of,
        before:
          row.before_total === null || row.before_as_of === null
            ? null
            : { totalReceiptsCents: Number(row.before_total), asOf: row.before_as_of },
        candidateIds: row.candidate_ids,
        stateSiteUrl: row.state_site_url,
      },
    ]),
  );
}

/** The alert types whose switch is on; every row of another one is among `hiddenAlertIds`. */
export async function alertTypesOn(
  switches: AlertSwitches,
): Promise<Array<'new_vote' | 'new_money'>> {
  return [
    ...((await switches.isOn('records_on')) ? (['new_vote'] as const) : []),
    ...((await switches.isOn('funding_on')) ? (['new_money'] as const) : []),
  ];
}

/** The headline vote a stored `new_vote` target names; null for another type or a bad target. */
export function alertVoteRefOf(row: { type: string; target: unknown }): AlertVoteRef | null {
  if (row.type !== 'new_vote') {
    return null;
  }
  const parsed = targetSchemaFor('new_vote').safeParse(row.target);
  return parsed.success
    ? { rollCallId: parsed.data.headline_roll_call_id, personId: parsed.data.person_id }
    : null;
}

/** The cycle total a stored `new_money` target names; null for another type or a bad target. */
export function alertMoneyRefOf(row: { type: string; target: unknown }): AlertMoneyRef | null {
  if (row.type !== 'new_money') {
    return null;
  }
  const parsed = targetSchemaFor('new_money').safeParse(row.target);
  return parsed.success
    ? { personId: parsed.data.person_id, scope: parsed.data.scope, cycle: parsed.data.cycle }
    : null;
}

/** The ids of the `new_vote` and `new_money` rows whose vote or total is not shown now. */
export async function hiddenAlertIds(
  db: Db | Tx,
  rows: ReadonlyArray<{ id: string; type: string; target: unknown }>,
  switches: AlertSwitches,
): Promise<string[]> {
  const read = rows.map((row) => ({
    id: row.id,
    vote: alertVoteRefOf(row),
    money: alertMoneyRefOf(row),
  }));
  const votes = await readAlertVotes(
    db,
    read.flatMap((row) => (row.vote === null ? [] : [row.vote])),
    switches,
  );
  const totals = await readAlertMoney(
    db,
    read.flatMap((row) => (row.money === null ? [] : [row.money])),
    switches,
  );
  return read
    .filter(
      (row) =>
        !(row.vote !== null && votes.has(alertVoteKey(row.vote))) &&
        !(row.money !== null && totals.has(alertMoneyKey(row.money))),
    )
    .map((row) => row.id);
}
