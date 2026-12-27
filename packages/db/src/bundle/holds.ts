import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { certifiedTurnovers } from './certified-winners.ts';
import { LOADER_COLUMNS, nameLiteral, stagedValue } from './columns.ts';
import type { LoaderTable } from './columns.ts';
import { rowSuppressed, suppressedValue, suppressionFieldOf } from './suppressions.ts';

// The holds (PIPE-loader-hold-revert, P8-54). Evaluated on the staged rows
// against the live tables before anything is written; `today` is a date parameter, never the
// database's own date.

export const FUTURE_DEADLINES_PERCENT = 2; // PIPE-loader-hold-revert
export const FUTURE_DEADLINES_MIN = 10; // PIPE-loader-hold-revert
export const OFFICES_CHANGED_PERCENT = 20; // PIPE-loader-hold-revert
/** The share of the live contact points a load may retire before it is held, and the least number that counts (D-1125). */
export const CONTACT_POINTS_RETIRED_PERCENT = 20;
export const CONTACT_POINTS_RETIRED_MIN = 100;
/** The share of the file's contact points refused before the load is held, and the least number that counts (D-1125). */
export const CONTACT_POINTS_REFUSED_PERCENT = 0.5;
export const CONTACT_POINTS_REFUSED_MIN = 20;
/** The zone whose calendar date is "today" for the holds: the last United States zone to change date. */
export const HOLD_TODAY_ZONE = 'Pacific/Pago_Pago';

/**
 * The officeholder columns whose change is material (T-offices): an inserted or removed
 * officeholder, or a change of one of these. Filling since, term_end or their proof is not.
 */
const MATERIAL_HOLDER_COLUMNS = ['person_id', 'seat_label', 'until'] as const;

/**
 * The election columns whose change is material (D-968): never `field_meta` or
 * `deadline_conflict`, the proof a daily re-check rewrites with its new `checked_at`.
 */
const MATERIAL_ELECTION_COLUMNS = [
  'office_id',
  'election_date',
  'kind',
  'party',
  'turnout_class',
  'retired_at',
] as const;

/**
 * The filing track columns whose change is material (D-968): the dates, fee, signatures and place;
 * never the proof (`basis`, `source_url`, `quote`, `rule_citation`, `confidence`, `checked_at`,
 * `field_meta`), which a re-check confirms with a new date.
 */
const MATERIAL_TRACK_COLUMNS = [
  'election_id',
  'track',
  'opens_on',
  'closes_on',
  'closes_time',
  'petition_opens',
  'petition_due',
  'fee_cents',
  'signatures',
  'where_to_file',
] as const;

/**
 * The columns of a result that say what happened in the contest: never the election it is linked to,
 * its source, its check time or the day its winner takes office. A new result alone is material
 * (T-offices); a restated one tells only that an office did not change by its holders alone (D-1135).
 */
const MATERIAL_RESULT_COLUMNS = [
  'office_id',
  'election_date',
  'kind',
  'party',
  'total_votes',
  'winner_votes',
  'margin_votes',
  'contested',
  'yes_votes',
  'no_votes',
  'retained',
  'candidates',
  'certified',
] as const;

/** The candidates of a result without the person a winner is, which changes nothing a reader sees. */
const candidatesAsShown = (candidates: SQL): SQL => sql`
  case when jsonb_typeof(${candidates}) = 'array'
       then array(select c.v - 'person_key'
                  from jsonb_array_elements(${candidates}) with ordinality as c(v, i) order by c.i) end`;

/** The office columns whose change is material (T-offices). */
const MATERIAL_OFFICE_COLUMNS = [
  'title',
  'pay_annual_cents',
  'pay_kind',
  'pay_amount_cents',
  'pay_period',
  'pay_change_note',
  'pay_max_cents',
  'pay_max_period',
  'pay_max_annual_cents',
  'pay_min_cents',
  'pay_min_period',
  'pay_min_annual_cents',
  'benefits',
  'hours_per_week',
  'full_time',
  'meeting_times',
  'fits_day_job',
  'filing_fee_cents',
  'signatures_required',
  'where_to_file',
  'eligibility',
  'seats',
  'seats_known',
  'body_size',
  'seats_up_next',
  'vacant_seats_up_next',
  'term_years',
  'partisan',
  'party_selection',
] as const;

function columnTypeOf(table: LoaderTable, name: string) {
  const found = LOADER_COLUMNS[table].find((column) => column.name === name);
  if (found === undefined) {
    throw new RangeError('No such loader column.');
  }
  return found.type;
}

/**
 * `(<live recorded columns>) is distinct from (<staged values>)` over a table's LOADER_COLUMNS but
 * `source_key` (the join key), or over `only` when given; a reference column takes its resolved id
 * from `refs`, `retired_at` compares "is retired" with false (a staged row is live), and a result's
 * candidates compare without their person keys.
 */
function recordedDiffers(
  table: LoaderTable,
  live: string,
  staged: string,
  refs: Readonly<Record<string, SQL>>,
  only?: readonly string[],
): SQL {
  const left: SQL[] = [];
  const right: SQL[] = [];
  for (const { name, type } of LOADER_COLUMNS[table]) {
    if (name === 'source_key' || (only !== undefined && !only.includes(name))) {
      continue;
    }
    const liveValue = sql`${sql.identifier(live)}.${sql.identifier(name)}`;
    if (name === 'retired_at') {
      left.push(sql`${liveValue} is not null`);
      right.push(sql`false`);
      continue;
    }
    if (table === 'results' && name === 'candidates') {
      left.push(candidatesAsShown(liveValue));
      right.push(candidatesAsShown(stagedValue(staged, name, type)));
      continue;
    }
    left.push(liveValue);
    right.push(refs[name] ?? stagedValue(staged, name, type));
  }
  return sql`(${sql.join(left, sql`, `)}) is distinct from (${sql.join(right, sql`, `)})`;
}

/** Whether an admin has stated the number of seats of the office aliased `alias`. */
export function seatsOverridden(alias: string): SQL {
  return sql`(${sql.identifier(alias)}.overrides ? 'seats')`;
}

/** `seats_known` as the load writes it: absent or null is true, and so is a number an admin stated (D-1111). */
export function seatsKnownValue(staged: SQL, overridden: SQL): SQL {
  return sql`(coalesce(${staged}, true) or ${overridden})`;
}

/**
 * The day a holder with no end day of their own left a government that has ended by `today`: its
 * last day (D-1111). Null while it has not ended, and for a holder said to have begun after that
 * day, whose two dates cannot both be right.
 */
export function closingDay(since: SQL, endedOn: SQL, today: SQL): SQL {
  return sql`case when ${endedOn} <= ${today} and (${since} is null or ${since} <= ${endedOn}) then ${endedOn} end`;
}

/** A staged office column as the load writes it: null when a suppression names it (PIPE-loader-suppressions). */
function stagedOfficeValue(name: string): SQL {
  const staged = stagedValue('so', name, columnTypeOf('offices', name));
  if (name === 'seats_known') {
    return seatsKnownValue(staged, seatsOverridden('o'));
  }
  return suppressionFieldOf('offices', name) === null
    ? staged
    : suppressedValue('offices', sql`so.source_key`, name, staged);
}

/**
 * select office_id, state for every live office in the staged file with a material change
 * (T-offices). A suppression is never a material change: a suppressed column compares as the null
 * the load writes, and a '*'-suppressed staged officeholder is left out (PIPE-loader-suppressions).
 * A holder of a government ended by `today` compares with the `until` the load writes. One the file
 * lacks is removed when the file names another holder of the office, and otherwise closed (D-1111).
 * When the load leaves the office file out as unchanged (`officesLeftOut`, D-1135), its offices are
 * the live ones, and only their holders and results can have changed.
 */
export function materialChangeQuery(bundleId: string, today: string, officesLeftOut = false): SQL {
  return officeChangeQuery(bundleId, today, officesLeftOut, [
    'changed_elections',
    'new_results',
    'changed_tracks',
    'removed_tracks',
    'changed_holders',
    'removed_holders',
  ]);
}

/** The same of the offices that something other than their holders changes, a restated result too. */
function changeBesideHoldersQuery(bundleId: string, today: string, officesLeftOut: boolean): SQL {
  return officeChangeQuery(bundleId, today, officesLeftOut, [
    'changed_elections',
    'new_results',
    'restated_results',
    'changed_tracks',
    'removed_tracks',
  ]);
}

type ChildChange =
  | 'changed_elections'
  | 'new_results'
  | 'restated_results'
  | 'changed_tracks'
  | 'removed_tracks'
  | 'changed_holders'
  | 'removed_holders';

/** The offices with a change of their own columns or one of `children`, which name office keys. */
function officeChangeQuery(
  bundleId: string,
  today: string,
  officesLeftOut: boolean,
  children: readonly ChildChange[],
): SQL {
  const b = sql`${bundleId}::uuid`;
  const day = sql`${today}::date`;
  const own = sql.join(
    MATERIAL_OFFICE_COLUMNS.map(
      (name) =>
        sql`case when o.overrides ? ${nameLiteral(name)} then false
                 else o.${sql.identifier(name)} is distinct from ${stagedOfficeValue(name)} end`,
    ),
    sql` or `,
  );
  const direct = officesLeftOut ? sql`false` : own;
  const offices = officesLeftOut
    ? sql`select o.source_key, null::jsonb as data, j.source_key as jurisdiction_key
          from offices o join jurisdictions j on j.id = o.jurisdiction_id
          where o.retired_at is null or j.ended_on <= ${day}`
    : sql`select s.source_key, s.data, s.data ->> 'jurisdiction_key' as jurisdiction_key
          from staging.bundle_rows s
          where s.bundle_id = ${b} and s.file = 'offices'
            and not ${rowSuppressed('offices', sql`s.source_key`)}`;
  // index: bundle_rows_key; <table>_source_key_key; elections_contest_key; officeholders_office;
  // filing_tracks_track_key; results_pkey
  return sql`with recursive
    so as (${offices}),
    ended_units as (   -- was: the last day the live row has, on which its holders were closed
      select j.source_key, (j.data ->> 'ended_on')::date as ended_on,
             case when lj.ended_on <= ${day} then lj.ended_on end as was
      from staging.bundle_rows j
      left join jurisdictions lj on lj.source_key = j.source_key
      where j.bundle_id = ${b} and j.file = 'jurisdictions'
        and (j.data ->> 'ended_on')::date <= ${day}
      union all
      select lj.source_key, lj.ended_on, lj.ended_on
      from jurisdictions lj
      where lj.ended_on <= ${day}
        and not exists (select 1 from staging.bundle_rows j
                        where j.bundle_id = ${b} and j.file = 'jurisdictions' and j.source_key = lj.source_key)),
    ended_offices as (
      select so.source_key as office_key, u.ended_on, u.was
      from so join ended_units u on u.source_key = so.jurisdiction_key),
    pchain(person_key, cur_id, depth) as (
      select distinct h.data ->> 'person_key', coalesce(p.id, sp.id), 0
      from staging.bundle_rows h
      left join people p on p.source_key = h.data ->> 'person_key'
      left join staging.bundle_rows sp on sp.bundle_id = ${b} and sp.file = 'people'
                                       and sp.source_key = h.data ->> 'person_key'
      where h.bundle_id = ${b} and h.file = 'officeholders'
      union
      select c.person_key, p.merged_into, c.depth + 1
      from pchain c join people p on p.id = c.cur_id
      where p.merged_into is not null and c.depth < 10),
    ptarget as (select distinct on (person_key) person_key, cur_id as person_id
                from pchain order by person_key, depth desc),
    changed_elections as (
      select e.data ->> 'office_key' as office_key
      from staging.bundle_rows e
      left join elections l on l.source_key = e.source_key
      left join offices lo on lo.source_key = e.data ->> 'office_key'
      where e.bundle_id = ${b} and e.file = 'elections'
        and (l.id is null or ${recordedDiffers(
          'elections',
          'l',
          'e',
          { office_id: sql`lo.id` },
          MATERIAL_ELECTION_COLUMNS,
        )})
      group by 1),
    track_offices as (
      select t.source_key, t.data,
             coalesce(se.data ->> 'office_key', lo.source_key) as office_key
      from staging.bundle_rows t
      left join staging.bundle_rows se on se.bundle_id = ${b} and se.file = 'elections'
                                       and se.source_key = t.data ->> 'election_key'
      left join elections le on le.source_key = t.data ->> 'election_key'
      left join offices lo on lo.id = le.office_id
      where t.bundle_id = ${b} and t.file = 'filing_tracks'),
    changed_tracks as (
      select t.office_key
      from track_offices t
      left join filing_tracks l on l.source_key = t.source_key
      left join elections le on le.source_key = t.data ->> 'election_key'
      where l.id is null or ${recordedDiffers(
        'filing_tracks',
        'l',
        't',
        { election_id: sql`le.id` },
        MATERIAL_TRACK_COLUMNS,
      )}
      group by 1),
    removed_tracks as (
      select se.data ->> 'office_key' as office_key
      from staging.bundle_rows se
      join elections le on le.source_key = se.source_key
      join filing_tracks l on l.election_id = le.id
      where se.bundle_id = ${b} and se.file = 'elections'
        and exists (select 1 from staging.bundle_rows x where x.bundle_id = ${b} and x.file = 'filing_tracks')
        and not exists (select 1 from staging.bundle_rows t
                        where t.bundle_id = ${b} and t.file = 'filing_tracks' and t.source_key = l.source_key)
      group by 1),
    changed_holders as (
      select h.data ->> 'office_key' as office_key
      from staging.bundle_rows h
      left join officeholders l on l.source_key = h.source_key
      left join ptarget pt on pt.person_key = h.data ->> 'person_key'
      left join ended_offices eo on eo.office_key = h.data ->> 'office_key'
      where h.bundle_id = ${b} and h.file = 'officeholders'
        and not ${rowSuppressed('officeholders', sql`h.source_key`)}
        and (l.id is null or ${recordedDiffers(
          'officeholders',
          'l',
          'h',
          {
            person_id: sql`pt.person_id`,
            until: sql`coalesce((h.data ->> 'until')::date, ${closingDay(
              sql`(h.data ->> 'since')::date`,
              sql`eo.ended_on`,
              day,
            )})`,
          },
          MATERIAL_HOLDER_COLUMNS,
        )})
      group by 1),
    named_holders as (
      select h.data ->> 'office_key' as office_key
      from staging.bundle_rows h
      where h.bundle_id = ${b} and h.file = 'officeholders'
        and not ${rowSuppressed('officeholders', sql`h.source_key`)}
      group by 1),
    removed_holders as (
      select so.source_key as office_key
      from so
      join offices lo on lo.source_key = so.source_key
      join officeholders l on l.office_id = lo.id
      left join ended_offices eo on eo.office_key = so.source_key
      left join named_holders nh on nh.office_key = so.source_key
      where exists (select 1 from staging.bundle_rows x where x.bundle_id = ${b} and x.file = 'officeholders')
        and ((not exists (select 1 from staging.bundle_rows h
                          where h.bundle_id = ${b} and h.file = 'officeholders' and h.source_key = l.source_key)
              and (eo.office_key is null
                   or nh.office_key is not null
                   or ((l.until is null or l.until = eo.was)
                       and l.until is distinct from ${closingDay(sql`l.since`, sql`eo.ended_on`, day)})))
             or ${rowSuppressed('officeholders', sql`l.source_key`)})
      group by 1),
    new_results as (
      select r.data ->> 'office_key' as office_key
      from staging.bundle_rows r
      where r.bundle_id = ${b} and r.file = 'results'
        and not exists (select 1 from results l where l.id = r.id)
      group by 1),
    restated_results as (
      select r.data ->> 'office_key' as office_key
      from staging.bundle_rows r
      join results l on l.id = r.id
      left join offices lo on lo.source_key = r.data ->> 'office_key'
      where r.bundle_id = ${b} and r.file = 'results'
        and ${recordedDiffers(
          'results',
          'l',
          'r',
          { office_id: sql`lo.id` },
          MATERIAL_RESULT_COLUMNS,
        )}
      group by 1),
    child_changes as materialized (
      ${sql.join(
        children.map((name) => sql`select office_key from ${sql.identifier(name)}`),
        sql` union `,
      )})
    select o.id as office_id, o.state
    from so
    join offices o on o.source_key = so.source_key
    left join child_changes c on c.office_key = so.source_key   -- union: one row per office key at most
    -- An office retired with its government has a page that still changes (D-1111).
    where (o.retired_at is null
           or exists (select 1 from jurisdictions oj
                      where oj.id = o.jurisdiction_id and oj.ended_on <= ${day}))
      and ((${direct}) or c.office_key is not null)`;
}

async function futureDeadlines(
  db: Db | Tx,
  bundleId: string,
  today: string,
): Promise<{ c: number; d: number }> {
  const b = sql`${bundleId}::uuid`;
  const [row] = await db.execute<{ c: number; d: number }>(
    sql`with head as (
          select t.data ->> 'election_key' as election_key, min((t.data ->> 'closes_on')::date) as deadline
          from staging.bundle_rows t where t.bundle_id = ${b} and t.file = 'filing_tracks' group by 1),
        head_time as (
          select h.election_key, min((t.data ->> 'closes_time')::time) as deadline_time
          from head h join staging.bundle_rows t
            on t.bundle_id = ${b} and t.file = 'filing_tracks' and t.data ->> 'election_key' = h.election_key
           and (t.data ->> 'closes_on')::date = h.deadline
          group by 1),
        live as (select e.id, e.source_key, e.filing_deadline, e.filing_deadline_time
                 from elections e where e.retired_at is null and e.filing_deadline >= ${today}::date)   -- index: elections_deadline
        select (select count(*) from live)::int as d,
               (count(*) filter (where (l.filing_deadline, l.filing_deadline_time)
                                   is distinct from (h.deadline, ht.deadline_time)))::int as c
        from live l
        join staging.bundle_rows s on s.bundle_id = ${b} and s.file = 'elections' and s.source_key = l.source_key   -- index: bundle_rows_key
        left join head h on h.election_key = l.source_key
        left join head_time ht on ht.election_key = l.source_key`,
    'objects',
  );
  return { c: row?.c ?? 0, d: row?.d ?? 0 };
}

/**
 * The offices the hold does not count (D-1135): a term began there with a certified winner or the same
 * people in the seats (certifiedTurnovers), and nothing else about the office changes. The pipeline
 * seats a winner on the day it is in UTC, `utcDay`, when `today` can still be the day before.
 */
async function turnoversAlone(
  db: Db,
  bundleId: string,
  today: string,
  utcDay: string,
  officesLeftOut: boolean,
): Promise<string[]> {
  const turnovers = await certifiedTurnovers(db, bundleId, {
    begunBy: utcDay,
    zone: HOLD_TODAY_ZONE,
  });
  if (turnovers.length === 0) {
    return [];
  }
  const beside = await db.execute<{ id: string }>(
    sql`select c.office_id as id
        from (${changeBesideHoldersQuery(bundleId, today, officesLeftOut)}) c
        where c.office_id = any(${sql.param(turnovers)}::uuid[])`,
    'objects',
  );
  const others = new Set(beside.map(({ id }) => id));
  return turnovers.filter((id) => !others.has(id));
}

/** The changed offices of each state; `turnovers` are changed too and only left out of this count. */
async function officesChanged(
  db: Db | Tx,
  bundleId: string,
  today: string,
  officesLeftOut: boolean,
  turnovers: readonly string[],
): Promise<{ state: string; c: number; d: number }[]> {
  // index: offices_state_rank (state, live offices)
  return db.execute<{ state: string; c: number; d: number }>(
    sql`with m as materialized (${materialChangeQuery(bundleId, today, officesLeftOut)})
        select o.state::text as state,
               (count(*) filter (where o.id in (select m.office_id from m)
                                   and o.id <> all(${sql.param([...turnovers])}::uuid[])))::int as c,
               count(*)::int as d
        from offices o
        where o.retired_at is null
        group by o.state
        order by o.state`,
    'objects',
  );
}

/**
 * How many live contact points the staged file lacks, of how many: a file that lost a source must
 * not empty the office pages unseen (D-1125).
 */
async function contactPointsRetired(
  db: Db | Tx,
  bundleId: string,
): Promise<{ c: number; d: number }> {
  const b = sql`${bundleId}::uuid`;
  // index: bundle_rows_key
  const [row] = await db.execute<{ c: number; d: number }>(
    sql`select count(*)::int as d,
               (count(*) filter (where not exists (
                 select 1 from staging.bundle_rows s
                 where s.bundle_id = ${b} and s.file = 'contact_points'
                   and s.source_key = t.source_key)))::int as c
        from contact_points t
        where t.retired_at is null`,
    'objects',
  );
  return { c: row?.c ?? 0, d: row?.d ?? 0 };
}

/**
 * The holds the staged bundle crosses: `future_deadlines`, then `offices_changed:<ST>` in state
 * order, then `contact_points_refused` and `contact_points_retired`; `detail` gives each crossed
 * hold's `C of D`. `today` is the Pacific/Pago_Pago calendar date of the load, `utcDay` its date in
 * UTC, `contactPoints` the rows of the bundle's contact_points file and how many were refused, null
 * for a bundle without it, `officesLeftOut` whether the load leaves the office file out as unchanged
 * (D-1135).
 */
export async function evaluateHolds(
  db: Db,
  bundleId: string,
  today: string,
  utcDay: string,
  contactPoints: { readonly rows: number; readonly refused: number } | null = null,
  officesLeftOut = false,
): Promise<{ holds: string[]; detail: Record<string, string> }> {
  const holds: string[] = [];
  const detail: Record<string, string> = {};
  const deadlines = await futureDeadlines(db, bundleId, today);
  if (
    deadlines.c * 100 > deadlines.d * FUTURE_DEADLINES_PERCENT &&
    deadlines.c > FUTURE_DEADLINES_MIN
  ) {
    holds.push('future_deadlines');
    detail.future_deadlines = `${String(deadlines.c)} of ${String(deadlines.d)}`;
  }
  const turnovers = await turnoversAlone(db, bundleId, today, utcDay, officesLeftOut);
  const changed = await officesChanged(db, bundleId, today, officesLeftOut, turnovers);
  for (const { state, c, d } of changed) {
    // A state with no live offices is not counted: a first load of a state never holds.
    if (d > 0 && c * 100 > d * OFFICES_CHANGED_PERCENT) {
      const name = `offices_changed:${state}`;
      holds.push(name);
      detail[name] = `${String(c)} of ${String(d)}`;
    }
  }
  // A bundle without the file leaves the table as it is.
  if (contactPoints !== null) {
    const { rows, refused } = contactPoints;
    if (
      refused * 100 > rows * CONTACT_POINTS_REFUSED_PERCENT &&
      refused > CONTACT_POINTS_REFUSED_MIN
    ) {
      holds.push('contact_points_refused');
      detail.contact_points_refused = `${String(refused)} of ${String(rows)}`;
    }
    const { c, d } = await contactPointsRetired(db, bundleId);
    // A file with no row left is a mistake, however few contact points are on file.
    const emptied = rows === refused && c > 0;
    if (
      emptied ||
      (c * 100 > d * CONTACT_POINTS_RETIRED_PERCENT && c > CONTACT_POINTS_RETIRED_MIN)
    ) {
      holds.push('contact_points_retired');
      detail.contact_points_retired = `${String(c)} of ${String(d)}`;
    }
  }
  return { holds, detail };
}
