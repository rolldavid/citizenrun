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

const column = (alias: string, name: string): SQL =>
  sql`${sql.identifier(alias)}.${sql.identifier(name)}`;

/**
 * `(<live values>) is distinct from (<staged values>)` over `names`, the staged ones read from
 * `stagedRows`; a reference column takes its resolved id from `refs`, `retired_at` compares "is
 * retired" with false (a staged row is live), and the candidates of a result compare without their
 * person keys.
 */
function recordedDiffers(
  live: string,
  staged: string,
  names: readonly string[],
  refs: Readonly<Record<string, SQL>> = {},
): SQL {
  const pairs = names.map((name) => {
    if (name === 'retired_at') {
      return { left: sql`${column(live, name)} is not null`, right: sql`false` };
    }
    if (name === 'candidates') {
      return {
        left: candidatesAsShown(column(live, name)),
        right: candidatesAsShown(column(staged, name)),
      };
    }
    return { left: column(live, name), right: refs[name] ?? column(staged, name) };
  });
  return sql`(${sql.join(
    pairs.map(({ left }) => left),
    sql`, `,
  )}) is distinct from (${sql.join(
    pairs.map(({ right }) => right),
    sql`, `,
  )})`;
}

/**
 * The staged rows of a file as `alias`: their key and the values of `columns`, read over `s`, alone.
 * `offset 0` keeps it a query of its own, so a join takes these values with it and never the row's
 * whole JSON, which a join too large for memory would write to disk. `where` is a condition on `s`.
 */
function stagedRows(
  bundleId: string,
  file: string,
  alias: string,
  columns: Readonly<Record<string, SQL>>,
  where: SQL = sql`true`,
): SQL {
  const values = Object.entries(columns).map(
    ([name, value]) => sql`, ${value} as ${sql.identifier(name)}`,
  );
  // `|| '{}'` decompresses the row's JSON once, and not again for each value read out of it.
  // index: bundle_rows_key
  return sql`(select s.source_key${sql.join(values)}
    from (select s.id, s.source_key, s.data || '{}'::jsonb as data from staging.bundle_rows s
          where s.bundle_id = ${bundleId}::uuid and s.file = ${nameLiteral(file)} and ${where}
          offset 0) s
    offset 0) ${sql.identifier(alias)}`;
}

/** The staged values of `names` but those in `not`, which a join resolves. */
function stagedValues(
  table: LoaderTable,
  names: readonly string[],
  not: readonly string[] = [],
): Record<string, SQL> {
  return Object.fromEntries(
    names
      .filter((name) => !not.includes(name))
      .map((name) => [name, stagedValue('s', name, columnTypeOf(table, name))]),
  );
}

const stagedText = (name: string): SQL => sql`s.data ->> ${nameLiteral(name)}`;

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

/** What of an office can change; each kind is found by a statement of its own (listChangedOffices). */
type Change =
  | 'own_columns'
  | 'elections'
  | 'new_results'
  | 'restated_results'
  | 'tracks'
  | 'removed_tracks'
  | 'holders'
  | 'removed_holders';

/** The changes that are material (T-offices). */
const MATERIAL_CHANGES = [
  'own_columns',
  'elections',
  'new_results',
  'tracks',
  'removed_tracks',
  'holders',
  'removed_holders',
] as const satisfies readonly Change[];

/** The changes of an office by something other than its holders, a restated result too. */
const CHANGES_BESIDE_HOLDERS = [
  'own_columns',
  'elections',
  'new_results',
  'restated_results',
  'tracks',
  'removed_tracks',
] as const satisfies readonly Change[];

type ChangeInput = {
  readonly bundleId: string;
  /** The Pacific/Pago_Pago calendar date of the load. */
  readonly today: string;
  /** Whether the load leaves the office file out as unchanged (D-1135): its offices are the live ones. */
  readonly officesLeftOut: boolean;
};

/**
 * Lists in the temporary table `load_changed_offices`, which it creates for the transaction, every
 * live office of the staged file with one of `changes`: by default a material one (T-offices). A
 * suppression is never a material change: a suppressed column compares as the null the load writes,
 * and a '*'-suppressed staged officeholder is left out (PIPE-loader-suppressions). A holder of a
 * government ended by `today` compares with the `until` the load writes. One the file lacks is
 * removed when the file names another holder of the office, and otherwise closed (D-1111). When the
 * load leaves the office file out, only the holders and results of an office can have changed.
 *
 * A nationwide edition's joins do not fit in memory. The temporary files of a statement stay until
 * it ends, so each kind of change has a statement of its own.
 */
export async function listChangedOffices(
  tx: Tx,
  input: ChangeInput,
  changes: readonly Change[] = MATERIAL_CHANGES,
): Promise<void> {
  // A utility statement takes no parameters: create first, then fill with inserts that do.
  await tx.execute(
    sql`create temp table load_changed_offices (office_id uuid primary key, state char(2) not null) on commit drop`,
  );
  const day = sql`${input.today}::date`;
  const inFile = input.officesLeftOut
    ? sql``
    : sql`and exists (select 1 from staging.bundle_rows so
                      where so.bundle_id = ${input.bundleId}::uuid and so.file = 'offices'
                        and so.source_key = o.source_key
                        and not ${rowSuppressed('offices', sql`so.source_key`)})`;
  for (const change of changes) {
    if (change === 'own_columns' && input.officesLeftOut) {
      continue;
    }
    // index: offices_source_key_key; bundle_rows_key; jurisdictions_pkey
    await tx.execute(
      sql`insert into load_changed_offices (office_id, state)
          select o.id, o.state
          from (${CHANGED_KEYS[change](input)}) c
          join offices o on o.source_key = c.office_key
          -- An office retired with its government has a page that still changes (D-1111).
          where (o.retired_at is null
                 or exists (select 1 from jurisdictions oj
                            where oj.id = o.jurisdiction_id and oj.ended_on <= ${day}))
            ${inFile}
          on conflict (office_id) do nothing`,
    );
  }
}

/** Each kind's query of the keys of the offices it finds, `office_key`. */
const CHANGED_KEYS: { readonly [C in Change]: (input: ChangeInput) => SQL } = {
  own_columns: changedOwnColumns,
  elections: changedElections,
  new_results: newResults,
  restated_results: restatedResults,
  tracks: changedTracks,
  removed_tracks: removedTracks,
  holders: changedHolders,
  removed_holders: removedHolders,
};

/** The offices with a changed column no admin overrides. */
function changedOwnColumns({ bundleId }: ChangeInput): SQL {
  // A staged column as the load writes it: null when a suppression names it (PIPE-loader-suppressions).
  const values = Object.fromEntries(
    MATERIAL_OFFICE_COLUMNS.map((name) => {
      const staged = stagedValue('s', name, columnTypeOf('offices', name));
      return [
        name,
        suppressionFieldOf('offices', name) === null
          ? staged
          : suppressedValue('offices', sql`s.source_key`, name, staged),
      ];
    }),
  );
  const differs = MATERIAL_OFFICE_COLUMNS.map((name) => {
    const staged =
      name === 'seats_known'
        ? seatsKnownValue(column('n', name), seatsOverridden('l'))
        : column('n', name);
    return sql`(${column('l', name)} is distinct from ${staged} and not l.overrides ? ${nameLiteral(name)})`;
  });
  // index: offices_source_key_key
  return sql`select n.source_key as office_key
    from ${stagedRows(bundleId, 'offices', 'n', values)}
    join offices l on l.source_key = n.source_key
    where ${sql.join(differs, sql` or `)}`;
}

function changedElections({ bundleId }: ChangeInput): SQL {
  const values = stagedValues('elections', MATERIAL_ELECTION_COLUMNS, ['office_id', 'retired_at']);
  // index: elections_source_key_key; offices_source_key_key
  return sql`select n.office_key
    from ${stagedRows(bundleId, 'elections', 'n', { office_key: stagedText('office_key'), ...values })}
    left join elections l on l.source_key = n.source_key
    left join offices lo on lo.source_key = n.office_key
    where l.id is null
       or ${recordedDiffers('l', 'n', MATERIAL_ELECTION_COLUMNS, { office_id: sql`lo.id` })}
    group by 1`;
}

function newResults({ bundleId }: ChangeInput): SQL {
  // index: results_pkey
  return sql`select n.office_key
    from ${stagedRows(bundleId, 'results', 'n', { id: sql`s.id`, office_key: stagedText('office_key') })}
    where not exists (select 1 from results l where l.id = n.id)
    group by 1`;
}

function restatedResults({ bundleId }: ChangeInput): SQL {
  const values = stagedValues('results', MATERIAL_RESULT_COLUMNS, ['office_id']);
  // index: results_pkey; offices_source_key_key
  return sql`select n.office_key
    from ${stagedRows(bundleId, 'results', 'n', { id: sql`s.id`, office_key: stagedText('office_key'), ...values })}
    join results l on l.id = n.id
    left join offices lo on lo.source_key = n.office_key
    where ${recordedDiffers('l', 'n', MATERIAL_RESULT_COLUMNS, { office_id: sql`lo.id` })}
    group by 1`;
}

/** The offices with a new or changed track, by the staged election it names, else by the live one. */
function changedTracks({ bundleId }: ChangeInput): SQL {
  const own = MATERIAL_TRACK_COLUMNS.filter((name) => name !== 'election_id');
  const staged = {
    election_key: stagedText('election_key'),
    ...stagedValues('filing_tracks', own),
  };
  // The dates and texts are compared first, so that the join to the elections carries none of them.
  // index: filing_tracks_source_key_key; elections_source_key_key; offices_pkey
  return sql`with compared as (
      select n.election_key, l.election_id,
             (l.id is null or ${recordedDiffers('l', 'n', own)}) as differs
      from ${stagedRows(bundleId, 'filing_tracks', 'n', staged)}
      left join filing_tracks l on l.source_key = n.source_key
      offset 0),
    changed as materialized (
      select c.election_key
      from compared c
      left join elections le on le.source_key = c.election_key
      where c.differs or c.election_id is distinct from le.id
      group by 1)
    select coalesce(se.office_key, lo.source_key) as office_key
    from changed c
    left join ${stagedRows(bundleId, 'elections', 'se', { office_key: stagedText('office_key') })}
      on se.source_key = c.election_key
    left join elections le on le.source_key = c.election_key
    left join offices lo on lo.id = le.office_id
    group by 1`;
}

/** The offices of a staged election with a live track the file lacks. */
function removedTracks({ bundleId }: ChangeInput): SQL {
  const b = sql`${bundleId}::uuid`;
  // index: bundle_rows_key; elections_pkey
  return sql`with gone as materialized (
      select l.election_id
      from filing_tracks l
      where exists (select 1 from staging.bundle_rows x where x.bundle_id = ${b} and x.file = 'filing_tracks')
        and not exists (select 1 from staging.bundle_rows t
                        where t.bundle_id = ${b} and t.file = 'filing_tracks' and t.source_key = l.source_key)
      group by 1)
    select se.office_key
    from gone
    join elections le on le.id = gone.election_id
    join ${stagedRows(bundleId, 'elections', 'se', { office_key: stagedText('office_key') })}
      on se.source_key = le.source_key
    group by 1`;
}

/**
 * The common table expressions `so`, the offices the load has with their government's key, and
 * `ended_offices`, those of a government ended by `today`; `was` is the last day the live row has,
 * on which its holders were closed.
 */
function endedOfficesOf({ bundleId, today, officesLeftOut }: ChangeInput): SQL {
  const b = sql`${bundleId}::uuid`;
  const day = sql`${today}::date`;
  const offices = officesLeftOut
    ? sql`select o.source_key, j.source_key as jurisdiction_key
          from offices o join jurisdictions j on j.id = o.jurisdiction_id
          where o.retired_at is null or j.ended_on <= ${day}`
    : sql`select n.source_key, n.jurisdiction_key
          from ${stagedRows(
            bundleId,
            'offices',
            'n',
            { jurisdiction_key: stagedText('jurisdiction_key') },
            sql`not ${rowSuppressed('offices', sql`s.source_key`)}`,
          )}`;
  // index: bundle_rows_key; jurisdictions_source_key_key
  return sql`so as (${offices}),
    ended_units as (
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
      from so join ended_units u on u.source_key = so.jurisdiction_key)`;
}

/** The staged holders no '*' suppression names, with the values of `columns`. */
function stagedHolders(bundleId: string, columns: Readonly<Record<string, SQL>>): SQL {
  return stagedRows(
    bundleId,
    'officeholders',
    'n',
    columns,
    sql`not ${rowSuppressed('officeholders', sql`s.source_key`)}`,
  );
}

function changedHolders(input: ChangeInput): SQL {
  const { bundleId, today } = input;
  const until = sql`coalesce(n.until, ${closingDay(sql`n.since`, sql`eo.ended_on`, sql`${today}::date`)})`;
  // index: people_source_key_key; people_pkey; bundle_rows_key; officeholders_source_key_key
  return sql`with recursive ${endedOfficesOf(input)},
    pchain(person_key, cur_id, depth) as (
      select h.person_key, coalesce(p.id, sp.id), 0
      from (select distinct s.data ->> 'person_key' as person_key from staging.bundle_rows s
            where s.bundle_id = ${bundleId}::uuid and s.file = 'officeholders') h
      left join people p on p.source_key = h.person_key
      left join staging.bundle_rows sp on sp.bundle_id = ${bundleId}::uuid and sp.file = 'people'
                                       and sp.source_key = h.person_key
      union
      select c.person_key, p.merged_into, c.depth + 1
      from pchain c join people p on p.id = c.cur_id
      where p.merged_into is not null and c.depth < 10),
    ptarget as (select distinct on (person_key) person_key, cur_id as person_id
                from pchain order by person_key, depth desc)
    select n.office_key
    from ${stagedHolders(bundleId, {
      office_key: stagedText('office_key'),
      person_key: stagedText('person_key'),
      since: stagedValue('s', 'since', 'date'),
      ...stagedValues('officeholders', MATERIAL_HOLDER_COLUMNS, ['person_id']),
    })}
    left join officeholders l on l.source_key = n.source_key
    left join ptarget pt on pt.person_key = n.person_key
    left join ended_offices eo on eo.office_key = n.office_key
    where l.id is null
       or ${recordedDiffers('l', 'n', MATERIAL_HOLDER_COLUMNS, { person_id: sql`pt.person_id`, until })}
    group by 1`;
}

function removedHolders(input: ChangeInput): SQL {
  const { bundleId, today } = input;
  const b = sql`${bundleId}::uuid`;
  // index: offices_source_key_key; officeholders_office; bundle_rows_key
  return sql`with ${endedOfficesOf(input)},
    named_holders as (
      select n.office_key
      from ${stagedHolders(bundleId, { office_key: stagedText('office_key') })}
      group by 1)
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
                     and l.until is distinct from ${closingDay(sql`l.since`, sql`eo.ended_on`, sql`${today}::date`)})))
           or ${rowSuppressed('officeholders', sql`l.source_key`)})
    group by 1`;
}

async function futureDeadlines(
  db: Db | Tx,
  bundleId: string,
  today: string,
): Promise<{ c: number; d: number }> {
  const b = sql`${bundleId}::uuid`;
  const tracks = stagedRows(bundleId, 'filing_tracks', 't', {
    election_key: stagedText('election_key'),
    closes_on: stagedValue('s', 'closes_on', 'date'),
    closes_time: stagedValue('s', 'closes_time', 'time'),
  });
  // The headline of an election is its first closing day and the first time stated for that day.
  // index: elections_deadline; bundle_rows_key
  const [row] = await db.execute<{ c: number; d: number }>(
    sql`with head as (
          select distinct on (t.election_key) t.election_key, t.closes_on as deadline,
                 case when t.closes_on is not null then t.closes_time end as deadline_time
          from ${tracks}
          order by t.election_key, t.closes_on nulls last, t.closes_time nulls last),
        live as (select e.id, e.source_key, e.filing_deadline, e.filing_deadline_time
                 from elections e where e.retired_at is null and e.filing_deadline >= ${today}::date)
        select (select count(*) from live)::int as d,
               (count(*) filter (where (l.filing_deadline, l.filing_deadline_time)
                                   is distinct from (h.deadline, h.deadline_time)))::int as c
        from live l
        join staging.bundle_rows s on s.bundle_id = ${b} and s.file = 'elections' and s.source_key = l.source_key
        left join head h on h.election_key = l.source_key`,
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
  const beside = await db.transaction(async (tx) => {
    await listChangedOffices(tx, { bundleId, today, officesLeftOut }, CHANGES_BESIDE_HOLDERS);
    // index: load_changed_offices_pkey
    return tx.execute<{ id: string }>(
      sql`select c.office_id as id from load_changed_offices c
          where c.office_id = any(${sql.param(turnovers)}::uuid[])`,
      'objects',
    );
  });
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
  return db.transaction(async (tx) => {
    await listChangedOffices(tx, { bundleId, today, officesLeftOut });
    // index: offices_state_rank (state, live offices)
    return tx.execute<{ state: string; c: number; d: number }>(
      sql`select o.state::text as state,
                 (count(*) filter (where o.id in (select m.office_id from load_changed_offices m)
                                     and o.id <> all(${sql.param([...turnovers])}::uuid[])))::int as c,
                 count(*)::int as d
          from offices o
          where o.retired_at is null
          group by o.state
          order by o.state`,
      'objects',
    );
  });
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
