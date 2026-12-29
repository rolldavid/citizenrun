import { localDateTimeIn } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import { recomputeHeadlineDeadlines } from '../sql/headline-deadline.ts';
import { rewriteOfficeSearch } from '../sql/office-search.ts';
import { seatOfResultKeySql } from '../sql/result-seat.ts';
import { refreshChangedPowerTops } from '../sql/search.ts';
import { nearDeadline, writesDiffering } from './check-dates.ts';
import { ID_CHUNK, chunk } from './chunk.ts';
import {
  KEY_COLUMNS,
  LOADER_COLUMNS,
  beforeObject,
  changedBeforeObject,
  keyMatch,
  loaderColumnNames,
  nameLiteral,
  rowKeyObject,
  stagedValue,
} from './columns.ts';
import type { LoaderTable } from './columns.ts';
import type { PhotoPlacement } from './copy-assets.ts';
import {
  HOLD_TODAY_ZONE,
  closingDay,
  listChangedOffices,
  seatsKnownValue,
  seatsOverridden,
} from './holds.ts';
import {
  contradictedJoins,
  joinPeople,
  noteLaterTerms,
  partPeople,
  planJoinsLocked,
} from './join-people.ts';
import type { JoinPlan } from './join-people.ts';
import { refreshPowerSearch } from './power-search.ts';
import { markRefusedContactPoints } from './contact-points.ts';
import { dropTakenDownContactPoints } from './contact-takedown.ts';
import { countSeatlessKept, seatlessGivesWay } from './result-changeover.ts';
import { rowSuppressed, suppressedValue, suppressionFieldOf } from './suppressions.ts';
import { factsStandSql } from '../sql/person-facts.ts';
import { applyTakedowns, pastHolderSuppressed, seatsTakenDown } from './takedown.ts';
import type { FullFile } from './tables.ts';

// The upsert of PIPE-loader (P8-53), run in one transaction. Each table's statement
// captures the prior values, upserts and writes its bundle_changes rows in one data-modifying
// statement; a row whose values all equal the live ones is dropped before the insert, so it is
// neither written, locked nor recorded, and a second load of the same rows writes nothing. Every
// statement binds the load's `now`, and no bucket is touched here.

export type UpsertContext = {
  bundleId: string;
  now: Date;
  files: ReadonlySet<FullFile>;
  /** Whether the office file is left out as unchanged, so its offices are the live ones (D-1135). */
  officesLeftOut: boolean;
  photos: ReadonlyMap<string, PhotoPlacement>;
  progress?: (step: string, counts?: Record<string, number>) => void;
};

/** The longest merged_into chain a staged person may follow (T-people). */
const MERGE_CHAIN_MAX = 10;

/** The six people columns an owner or admin override of photo_key keeps together (T-people). */
const PHOTO_COLUMNS = [
  'photo_key',
  'photo_width',
  'photo_height',
  'photo_credit',
  'photo_license',
  'photo_source_url',
] as const;

/** `today` is the load's Pacific/Pago_Pago calendar day, the one the holds read. */
type Bound = { b: SQL; now: SQL; today: SQL; officesLeftOut: boolean };

const id = (name: string): SQL => sql`${sql.identifier(name)}`;

function list(items: readonly SQL[]): SQL {
  return sql.join([...items], sql`, `);
}

type UpsertSpec = {
  table: LoaderTable;
  /** A select yielding every column of `columns`, each under its own name. */
  source: SQL;
  /** Every inserted column: KEY_COLUMNS first. */
  columns: readonly string[];
  /** The override test (on `t`) that keeps a column's live value; null when the column is always written. */
  kept?: (name: string) => SQL | null;
  /** A SET expression replacing the resolved value of a column. */
  set?: Readonly<Record<string, SQL>>;
  /** Columns left out of the change test. */
  notCompared?: readonly string[];
  /**
   * A further condition under which an unchanged row is still written: the columns of `set` alone. Its
   * check times wait like those of any row whose facts stay (D-1119).
   */
  orWhere?: SQL;
  /** The whole change test, replacing the default, over the live row `t` and the incoming row's alias. */
  where?: (incoming: string) => SQL;
  /**
   * A condition over `t` and the incoming row `src` under which a row is written for its check times
   * alone; without it such a row waits for its slot (D-1119).
   */
  lastChecked?: SQL;
  /** A condition on `t` that holds for the live row of every row of `source`: the part upsertInParts reads. */
  among?: SQL;
  /** The order new rows are written in, for a table that numbers its rows; without it the plan decides. */
  insertedBy?: SQL;
};

/**
 * The upsert of one table with its bundle_changes rows: `insert` (before null) or `update` (the prior
 * values of the LOADER columns whose value changes, and of no other). The steps after an upsert read
 * a key of `before` as "this column changed". The rows left as they are although their check times
 * moved are counted in load_waiting (D-1119).
 */
function upsertWithChanges(bound: Bound, spec: UpsertSpec): SQL {
  const { table } = spec;
  const keys = KEY_COLUMNS[table];
  const nonKey = spec.columns.filter((name) => !keys.includes(name));
  const resolved = (name: string, incoming: string): SQL => {
    const keep = spec.kept?.(name) ?? null;
    const value = sql`${id(incoming)}.${id(name)}`;
    return keep === null ? value : sql`case when ${keep} then t.${id(name)} else ${value} end`;
  };
  const written = (name: string, incoming: string): SQL =>
    spec.set?.[name] ?? resolved(name, incoming);
  const setItems = nonKey.map((name) => sql`${id(name)} = ${written(name, 'excluded')}`);
  const compared = nonKey.filter((name) => !(spec.notCompared ?? []).includes(name));
  const differs = (incoming: string): SQL => {
    if (spec.where !== undefined) {
      return spec.where(incoming);
    }
    const changed = sql`(${list(compared.map((name) => sql`t.${id(name)}`))}) is distinct from (${list(compared.map((name) => resolved(name, incoming)))})`;
    return spec.orWhere === undefined ? changed : sql`(${changed} or ${spec.orWhere})`;
  };
  const columns = list(spec.columns.map(id));
  const isNew = sql`(${list(keys.map((key) => sql`t.${id(key)}`))}) is null`;
  const prior = changedBeforeObject(table, 't', (name) =>
    keys.includes(name) ? null : written(name, 'src'),
  );
  // Whether a new or differing row is written now, or waits because its check times are all that moved.
  const own =
    spec.where === undefined
      ? sql.join(
          [
            isNew,
            ...(spec.lastChecked === undefined ? [] : [sql`(${spec.lastChecked})`]),
            writesDiffering(table, compared, (name) => resolved(name, 'src')),
          ],
          sql` or `,
        )
      : sql`true`;
  // A row written for `orWhere` alone keeps its live values, and only the columns of `set` move.
  const verdict =
    spec.orWhere === undefined
      ? sql`select w.own as ready, w.own from (select (${own}) as own offset 0) w`
      : sql`select w.own or (${spec.orWhere}) as ready, w.own from (select (${own}) as own offset 0) w`;
  const taken = (name: string): SQL =>
    spec.orWhere === undefined
      ? sql`case when v.ready then src.${id(name)} end`
      : sql`case when v.own then src.${id(name)} when v.ready then t.${id(name)} end`;
  const touched = changedBeforeObject(table, 't', (name) => spec.set?.[name] ?? null);
  const before =
    spec.orWhere === undefined ? prior : sql`case when v.own then ${prior} else ${touched} end`;
  // ON CONFLICT DO UPDATE locks every conflicting row, even one its WHERE then leaves alone: that
  // dirties the row's page and logs it. So only the rows to write reach the insert.
  // The prior values are taken in the same read of the live row that finds it differing. `offset 0`
  // keeps the source a query of its own, so a staged value is read out of its JSON once and not again
  // at each place that names it; the one on `v` keeps the verdict from being worked out per column. A
  // row that waits carries its key alone.
  return sql`with src as (${spec.source} offset 0),
    todo as materialized (
      select ${list([
        ...keys.map((key) => sql`src.${id(key)}`),
        ...nonKey.map((name) => sql`${taken(name)} as ${id(name)}`),
      ])}, v.ready, case when v.ready and not (${isNew}) then ${before} end as prior_values
      from src left join ${id(table)} t on ${keyMatch(table, 'src', 't')}${spec.among ?? sql``}
      cross join lateral (${verdict} offset 0) v
      where ${isNew} or ${differs('src')}),
    up as (
      insert into ${id(table)} as t (${columns})
      select ${columns} from todo where ready${spec.insertedBy === undefined ? sql`` : sql` order by ${spec.insertedBy}`}
      on conflict (${list(keys.map(id))}) do update set ${list(setItems)}
      where ${differs('excluded')}
      returning ${list(keys.map((key) => sql`t.${id(key)}`))}, (t.xmax = 0) as inserted),
    logged as (
      insert into bundle_changes (bundle_id, table_name, row_key, op, before)
      select ${bound.b}, ${nameLiteral(table)}, ${rowKeyObject(table, 'up')},
             case when up.inserted then 'insert' else 'update' end,
             case when up.inserted then null else todo.prior_values end
      from up join todo on ${keyMatch(table, 'todo', 'up')})
    insert into load_waiting (table_name, waiting)
    select ${nameLiteral(table)}, count(*) from todo where not ready having count(*) > 0
    on conflict (table_name) do update set waiting = load_waiting.waiting + excluded.waiting`;
}

/** Where the parts of upsertInParts begin. */
const PART_STARTS = [
  '00000000-0000-0000-0000-000000000000',
  '40000000-0000-0000-0000-000000000000',
  '80000000-0000-0000-0000-000000000000',
  'c0000000-0000-0000-0000-000000000000',
] as const;

/**
 * The upsert of a table too large to join in memory, a part of its rows at a time: the joins write
 * whole rows to temporary files, which stay until their statement ends. The parts are ranges of `by`,
 * a key column whose ids are hashes, so they are alike in size. `source` gets the condition that
 * keeps the staged rows of a part, on `stagedId`, the value `by` takes.
 */
async function upsertInParts(
  tx: Tx,
  bound: Bound,
  spec: Omit<UpsertSpec, 'source' | 'among'> & {
    by: 'id' | 'office_id';
    stagedId: SQL;
    source: (among: SQL) => SQL;
  },
): Promise<void> {
  const { by, stagedId, source, ...rest } = spec;
  for (const [n, start] of PART_STARTS.entries()) {
    const next = PART_STARTS[n + 1];
    const among = (key: SQL): SQL =>
      sql` and ${key} >= ${start}::uuid${next === undefined ? sql`` : sql` and ${key} < ${next}::uuid`}`;
    await run(
      tx,
      upsertWithChanges(bound, {
        ...rest,
        source: source(among(stagedId)),
        among: among(sql`t.${id(by)}`),
      }),
    );
  }
}

/**
 * Retires the live rows of a full file that the staged file lacks, one `retire` change each (A4).
 * `suppressed`, a condition on `t`, makes a staged row read as absent (PIPE-loader-suppressions).
 */
function retireWithChanges(
  bound: Bound,
  table:
    | 'jurisdictions'
    | 'districts'
    | 'district_registrations'
    | 'offices'
    | 'elections'
    | 'people'
    | 'finance_report_deadlines'
    | 'campaign_links'
    | 'legislative_committees'
    | 'contact_points'
    | 'person_facts',
  extra: SQL = sql``,
  suppressed: SQL = sql`false`,
): SQL {
  const alsoSet =
    table === 'offices'
      ? sql`, updated_at = greatest(t.updated_at, ${bound.now})`
      : table === 'people'
        ? sql`, reverted_at = case when ${suppressed} then ${bound.now} else t.reverted_at end`
        : sql``;
  // index: bundle_rows_key
  return sql`with gone as (
      update ${id(table)} t set retired_at = ${bound.now}${alsoSet}
      where t.retired_at is null
        and (not exists (select 1 from staging.bundle_rows s
                         where s.bundle_id = ${bound.b} and s.file = ${nameLiteral(table)}
                           and s.source_key = t.source_key)
             or ${suppressed})
        ${extra}
      returning t.id)
    insert into bundle_changes (bundle_id, table_name, row_key, op, before)
    select ${bound.b}, ${nameLiteral(table)}, jsonb_build_object('id', gone.id::text), 'retire',
           jsonb_build_object('retired_at', null)
    from gone`;
}

/** Deletes rows and records each as a `delete` change with its full LOADER columns; `ctes` are further CTEs the delete reads. */
function recordDeleted(
  bound: Bound,
  table: LoaderTable,
  alias: string,
  deleting: SQL,
  ctes: SQL = sql``,
): SQL {
  return sql`with ${ctes} gone as (${deleting} returning ${sql.identifier(alias)}.*)
    insert into bundle_changes (bundle_id, table_name, row_key, op, before)
    select ${bound.b}, ${nameLiteral(table)}, ${rowKeyObject(table, 'gone')}, 'delete',
           ${beforeObject(table, 'gone')}
    from gone`;
}

/** The select list of a staged file: each LOADER column from `refs` or the staged field of its name; retired_at null. */
function stagedColumns(
  table: LoaderTable,
  refs: Readonly<Record<string, SQL>>,
  extra: Readonly<Record<string, SQL>> = {},
): SQL {
  const items = LOADER_COLUMNS[table].map(({ name, type }) => {
    const value =
      refs[name] ?? (name === 'retired_at' ? sql`null::timestamptz` : stagedValue('s', name, type));
    return sql`${value} as ${id(name)}`;
  });
  for (const [name, value] of Object.entries(extra)) {
    items.push(sql`${value} as ${id(name)}`);
  }
  return list(items);
}

/**
 * `refs` with every column a suppression may name (SUPPRESSION_PAIRS) written null when its row,
 * keyed by `keyExpr`, is suppressed; a column not in `refs` takes the staged field of its name.
 */
function suppressedRefs(
  table: 'people' | 'offices',
  keyExpr: SQL,
  refs: Readonly<Record<string, SQL>>,
): Record<string, SQL> {
  const out: Record<string, SQL> = { ...refs };
  for (const { name, type } of LOADER_COLUMNS[table]) {
    if (suppressionFieldOf(table, name) !== null) {
      out[name] = suppressedValue(table, keyExpr, name, refs[name] ?? stagedValue('s', name, type));
    }
  }
  return out;
}

function overrideKept(name: string): SQL {
  return sql`t.overrides ? ${nameLiteral(name)}`;
}

async function run(tx: Tx, query: SQL): Promise<void> {
  await tx.execute(query);
}

async function ids(tx: Tx, query: SQL): Promise<string[]> {
  const rows = await tx.execute<{ id: string }>(query, 'objects');
  return rows.map((row) => row.id);
}

async function jurisdictionsStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  const columns = ['id', ...loaderColumnNames('jurisdictions'), 'label_point'];
  // index: bundle_rows_key
  const source = sql`select s.id, ${stagedColumns(
    'jurisdictions',
    { parent_id: sql`p.id`, successor_id: sql`n.id` },
    {
      label_point: sql`case when s.data ->> 'label_lng' is null then null
        else st_setsrid(st_makepoint((s.data ->> 'label_lng')::float8, (s.data ->> 'label_lat')::float8), 4326) end`,
    },
  )}
    from staging.bundle_rows s
    left join staging.bundle_rows p on p.bundle_id = ${b} and p.file = 'jurisdictions'
                                   and p.source_key = s.data ->> 'parent_key'
    left join staging.bundle_rows n on n.bundle_id = ${b} and n.file = 'jurisdictions'
                                   and n.source_key = s.data ->> 'successor_key'
    where s.bundle_id = ${b} and s.file = 'jurisdictions'`;
  await run(tx, upsertWithChanges(bound, { table: 'jurisdictions', source, columns }));
  await run(tx, retireWithChanges(bound, 'jurisdictions'));
}

async function districtsStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  // Never geom, geom_hash, outline_svg, outline_bbox or label_point: those are the geometry step's.
  // index: bundle_rows_key; jurisdictions_source_key_key
  const source = sql`select s.id, ${stagedColumns('districts', { jurisdiction_id: sql`j.id` })}
    from staging.bundle_rows s
    join jurisdictions j on j.source_key = s.data ->> 'jurisdiction_key'
    where s.bundle_id = ${b} and s.file = 'districts'`;
  await run(
    tx,
    upsertWithChanges(bound, {
      table: 'districts',
      source,
      columns: ['id', ...loaderColumnNames('districts')],
    }),
  );
  await run(tx, retireWithChanges(bound, 'districts'));
}

async function districtRegistrationsStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  // B-district_registrations (D-942): upsert by id; a row the full file lacks is retired.
  // index: bundle_rows_key; districts_source_key_key
  const source = sql`select s.id, ${stagedColumns('district_registrations', { district_id: sql`d.id` })}
    from staging.bundle_rows s
    join districts d on d.source_key = s.data ->> 'district_key'
    where s.bundle_id = ${b} and s.file = 'district_registrations'`;
  await run(
    tx,
    upsertWithChanges(bound, {
      table: 'district_registrations',
      source,
      columns: ['id', ...loaderColumnNames('district_registrations')],
    }),
  );
  await run(tx, retireWithChanges(bound, 'district_registrations'));
}

async function districtFallbacksStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  // No bundle_changes: fallbacks are replaced with the geometry (T-bundle_changes).
  // index: bundle_rows_key; districts_source_key_key; district_fallbacks_pkey
  const staged = sql`select d.id as district_id, v.id as via_district_id
    from staging.bundle_rows f
    join districts d on d.source_key = f.data ->> 'district_key'
    join districts v on v.source_key = f.data ->> 'via_district_key'
    where f.bundle_id = ${b} and f.file = 'district_fallbacks'`;
  await run(
    tx,
    sql`with staged as (${staged}),
      par as (
        select s.id from staging.bundle_rows s where s.bundle_id = ${b} and s.file = 'districts'
        union select district_id from staged)
      delete from district_fallbacks x using par
      where x.district_id = par.id
        and not exists (select 1 from staged
                        where staged.district_id = x.district_id and staged.via_district_id = x.via_district_id)`,
  );
  await run(
    tx,
    sql`insert into district_fallbacks (district_id, via_district_id)
        select distinct district_id, via_district_id from (${staged}) f
        on conflict (district_id, via_district_id) do nothing`,
  );
}

async function officesStep(tx: Tx, bound: Bound): Promise<void> {
  const { b, now } = bound;
  const columns = ['id', ...loaderColumnNames('offices'), 'updated_at'];
  // index: bundle_rows_key; jurisdictions_source_key_key; districts_source_key_key;
  // offices_source_key_key
  // A suppressed column is written null and compared as null (PIPE-loader-suppressions).
  const source = (among: SQL): SQL => sql`select s.id, ${stagedColumns(
    'offices',
    suppressedRefs('offices', sql`s.source_key`, {
      jurisdiction_id: sql`j.id`,
      district_id: sql`d.id`,
      state: sql`j.state`,
      // An office of a government that has ended is retired in the load itself, and keeps the time
      // it was: written as live, it would be offered again until the next scoring (D-1111).
      // `retireEndedOffices` does the same on the day itself.
      retired_at: sql`case when j.ended_on <= ${bound.today} then coalesce(lo.retired_at, ${now}) end`,
      seats_known: seatsKnownValue(
        stagedValue('s', 'seats_known', 'bool'),
        sql`coalesce(${seatsOverridden('lo')}, false)`,
      ),
      changed_at: now,
    }),
    { updated_at: now },
  )}
    from staging.bundle_rows s
    join jurisdictions j on j.source_key = s.data ->> 'jurisdiction_key'
    join districts d on d.source_key = s.data ->> 'district_key'
    left join offices lo on lo.source_key = s.source_key
    where s.bundle_id = ${b} and s.file = 'offices'
      and not ${rowSuppressed('offices', sql`s.source_key`)}${among}`;
  // index: load_changed_offices_pkey
  const material = sql`exists (select 1 from load_changed_offices c where c.office_id = t.id)`;
  await upsertInParts(tx, bound, {
    table: 'offices',
    by: 'id',
    stagedId: sql`s.id`,
    source,
    columns,
    kept: officesKept,
    set: {
      changed_at: sql`case when ${material} then greatest(t.changed_at, ${now}) else t.changed_at end`,
      updated_at: sql`greatest(t.updated_at, ${now})`,
    },
    notCompared: ['changed_at', 'updated_at'],
    orWhere: material,
    // `tile_id` counts the rows as they are written.
    insertedBy: sql`id`,
  });
  await run(
    tx,
    retireWithChanges(bound, 'offices', sql``, rowSuppressed('offices', sql`t.source_key`)),
  );
}

/**
 * The office file is left out as unchanged (D-1135): an office whose holders or results changed is
 * marked as officesStep marks it, and nothing else of it is written.
 */
async function touchChangedOffices(tx: Tx, bound: Bound): Promise<void> {
  const { b, now } = bound;
  const changedAt = sql`greatest(t.changed_at, ${now})`;
  // index: load_changed_offices_pkey; offices_pkey
  await run(
    tx,
    sql`with prior as (
        select t.id, ${changedBeforeObject('offices', 't', (name) => (name === 'changed_at' ? changedAt : null))} as before
        from offices t join load_changed_offices c on c.office_id = t.id),
      up as (
        update offices t set changed_at = ${changedAt}, updated_at = greatest(t.updated_at, ${now})
        from prior where t.id = prior.id
        returning t.id)
      insert into bundle_changes (bundle_id, table_name, row_key, op, before)
      select ${b}, 'offices', ${rowKeyObject('offices', 'up')}, 'update', prior.before
      from up join prior on prior.id = up.id`,
  );
}

/**
 * The offices whose children a full child file replaces: staged (every live one when the load leaves
 * the office file out as unchanged), retired by this load, named by a staged child row, or retired earlier with a government whose passed last day this load took back
 * or moved to a day later than today. The last are offices merely absent from the edition again, so
 * nothing kept for the end stays.
 */
function officeParents(
  bound: Bound,
  child: 'office_powers' | 'office_pay_years' | 'officeholders',
): SQL {
  const { b, today } = bound;
  const offices = bound.officesLeftOut
    ? sql`select o.id from offices o where o.retired_at is null`
    : sql`select s.id from staging.bundle_rows s where s.bundle_id = ${b} and s.file = 'offices'`;
  // index: bundle_rows_key; bundle_changes_bundle; offices_source_key_key; offices_jurisdiction
  return sql`${offices}
    union select (c.row_key ->> 'id')::uuid from bundle_changes c
          where c.bundle_id = ${b} and c.table_name = 'offices' and c.op = 'retire'
    union select o.id from staging.bundle_rows s join offices o on o.source_key = s.data ->> 'office_key'
          where s.bundle_id = ${b} and s.file = ${nameLiteral(child)}
    union select o.id from bundle_changes c
          join jurisdictions j on j.id = (c.row_key ->> 'id')::uuid
            and (j.ended_on is null or j.ended_on > ${today})
          join offices o on o.jurisdiction_id = j.id and o.retired_at is not null
          where c.bundle_id = ${b} and c.table_name = 'jurisdictions' and c.op = 'update'
            and (c.before ->> 'ended_on')::date <= ${today}`;
}

/**
 * The offices whose government has ended by the load's day (D-1111). Their powers, pay years and
 * holders are the last ones on file, so a file that says nothing about such an office deletes none
 * of them; a file that names it replaces them, as it does for a live office. A government that ends
 * on a later day is still a live one.
 */
function endedOffices(bound: Bound): SQL {
  // index: offices_jurisdiction
  return sql`select o.id from jurisdictions j join offices o on o.jurisdiction_id = j.id
             where j.ended_on <= ${bound.today}`;
}

/**
 * The ended offices no row of the file names: they keep the rows they have. One list, so that the
 * delete joins it once instead of asking the staged rows again for every row it reads.
 */
function sparedOffices(bound: Bound): SQL {
  return sql`${endedOffices(bound)} except select office_id from staged`;
}

async function officePowersStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  // index: bundle_rows_key; offices_source_key_key
  const source = (
    among: SQL,
  ): SQL => sql`select ${stagedColumns('office_powers', { office_id: sql`o.id` })}
    from staging.bundle_rows s
    join offices o on o.source_key = s.data ->> 'office_key'
    where s.bundle_id = ${b} and s.file = 'office_powers'${among}`;
  await upsertInParts(tx, bound, {
    table: 'office_powers',
    by: 'office_id',
    stagedId: sql`o.id`,
    source,
    columns: loaderColumnNames('office_powers'),
  });
  // index: office_powers_pkey
  await run(
    tx,
    recordDeleted(
      bound,
      'office_powers',
      'p',
      sql`delete from office_powers p using par
          where p.office_id = par.id
            and not exists (select 1 from spared where spared.id = p.office_id)
            and not exists (select 1 from staged
                            where staged.office_id = p.office_id and staged.power_id = p.power_id)`,
      sql`par as (${officeParents(bound, 'office_powers')}),
        staged as (select s.data ->> 'power_id' as power_id, o.id as office_id
                   from staging.bundle_rows s join offices o on o.source_key = s.data ->> 'office_key'
                   where s.bundle_id = ${b} and s.file = 'office_powers'),
        spared as materialized (${sparedOffices(bound)}),`,
    ),
  );
}

async function officePayYearsStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  // B-office_pay_years (D-1024): upsert by office, year and period; a year the full file lacks is
  // deleted with its office's other rows, like office_powers.
  // index: bundle_rows_key; offices_source_key_key
  const source = sql`select ${stagedColumns('office_pay_years', { office_id: sql`o.id` })}
    from staging.bundle_rows s
    join offices o on o.source_key = s.data ->> 'office_key'
    where s.bundle_id = ${b} and s.file = 'office_pay_years'`;
  await run(
    tx,
    upsertWithChanges(bound, {
      table: 'office_pay_years',
      source,
      columns: loaderColumnNames('office_pay_years'),
    }),
  );
  // index: office_pay_years_pkey
  await run(
    tx,
    recordDeleted(
      bound,
      'office_pay_years',
      'p',
      sql`delete from office_pay_years p using par
          where p.office_id = par.id
            and not exists (select 1 from spared where spared.id = p.office_id)
            and not exists (select 1 from staged
                            where staged.office_id = p.office_id and staged.year = p.year
                              and staged.period = p.period)`,
      sql`par as (${officeParents(bound, 'office_pay_years')}),
        staged as (select o.id as office_id, (s.data ->> 'year')::int as year,
                          s.data ->> 'period' as period
                   from staging.bundle_rows s join offices o on o.source_key = s.data ->> 'office_key'
                   where s.bundle_id = ${b} and s.file = 'office_pay_years'),
        spared as materialized (${sparedOffices(bound)}),`,
    ),
  );
}

/**
 * B-contact_points (D-1125): upsert by id; a row the full file lacks is retired. One a takedown names
 * is never written, and applyTakedowns retires it at the end of the load; one the rules refused is
 * marked, so that no revert brings it back. A contact point is no material change of an office
 * (T-offices `changed_at`).
 */
async function contactPointsStep(
  tx: Tx,
  bound: Bound,
  { bundleId, now }: { readonly bundleId: string; readonly now: Date },
): Promise<void> {
  await markRefusedContactPoints(tx, bundleId, now);
  await dropTakenDownContactPoints(tx, bundleId);
  const { b } = bound;
  const owner = sql`s.data ->> 'owner_kind'`;
  const key = sql`s.data ->> 'owner_key'`;
  // index: bundle_rows_key; jurisdictions_source_key_key; offices_source_key_key
  const source = sql`select s.id, ${stagedColumns('contact_points', {
    jurisdiction_id: sql`j.id`,
    office_type_id: sql`case when ${owner} = 'body' then split_part(${key}, '|', 2) end`,
    office_id: sql`o.id`,
  })}
    from staging.bundle_rows s
    left join jurisdictions j on ${owner} in ('unit', 'body')
                             and j.source_key = split_part(${key}, '|', 1)
    left join offices o on ${owner} = 'office' and o.source_key = ${key}
    where s.bundle_id = ${b} and s.file = 'contact_points'`;
  await run(
    tx,
    upsertWithChanges(bound, {
      table: 'contact_points',
      source,
      columns: ['id', ...loaderColumnNames('contact_points')],
    }),
  );
  await run(tx, retireWithChanges(bound, 'contact_points'));
}

/** The live elections with a track near its deadline, by the staged tracks, or by the live ones of a bundle without them. */
async function nearElectionsStep(tx: Tx, bound: Bound, staged: boolean): Promise<void> {
  await run(
    tx,
    sql`create temp table load_near_elections (election_id uuid primary key) on commit drop`,
  );
  // index: bundle_rows_key; elections_source_key_key
  const near = staged
    ? sql`select e.id from staging.bundle_rows s
          join elections e on e.source_key = s.data ->> 'election_key'
          where s.bundle_id = ${bound.b} and s.file = 'filing_tracks'
            and (${nearDeadline(stagedValue('s', 'opens_on', 'date'), stagedValue('s', 'closes_on', 'date'), bound.today)})`
    : sql`select f.election_id from filing_tracks f
          where ${nearDeadline(sql`f.opens_on`, sql`f.closes_on`, bound.today)}`;
  await run(tx, sql`insert into load_near_elections (election_id) ${near} on conflict do nothing`);
  await run(tx, sql`analyze load_near_elections`);
}

async function electionsStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  // The five headline columns are derived from the tracks (L-headline-deadline), never taken from the bundle.
  // index: bundle_rows_key; offices_source_key_key
  const source = (
    among: SQL,
  ): SQL => sql`select s.id, ${stagedColumns('elections', { office_id: sql`o.id` })}
    from staging.bundle_rows s
    join offices o on o.source_key = s.data ->> 'office_key'
    where s.bundle_id = ${b} and s.file = 'elections'${among}`;
  await upsertInParts(tx, bound, {
    table: 'elections',
    by: 'id',
    stagedId: sql`s.id`,
    source,
    columns: ['id', ...loaderColumnNames('elections')],
    // index: load_near_elections_pkey
    lastChecked: sql`exists (select 1 from load_near_elections e where e.election_id = t.id)`,
  });
  await run(tx, retireWithChanges(bound, 'elections'));
}

async function filingTracksStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  // index: bundle_rows_key; elections_source_key_key
  const source = (
    among: SQL,
  ): SQL => sql`select s.id, ${stagedColumns('filing_tracks', { election_id: sql`e.id` })}
    from staging.bundle_rows s
    join elections e on e.source_key = s.data ->> 'election_key'
    where s.bundle_id = ${b} and s.file = 'filing_tracks'${among}`;
  await upsertInParts(tx, bound, {
    table: 'filing_tracks',
    by: 'id',
    stagedId: sql`s.id`,
    source,
    columns: ['id', ...loaderColumnNames('filing_tracks')],
    lastChecked: nearDeadline(sql`src.opens_on`, sql`src.closes_on`, bound.today),
  });
  // Per parent election: staged, retired by this load, or named by a staged track.
  // index: bundle_rows_key; bundle_changes_bundle; elections_source_key_key; filing_tracks_track_key
  await run(
    tx,
    recordDeleted(
      bound,
      'filing_tracks',
      't',
      sql`delete from filing_tracks t using par
          where t.election_id = par.id
            and not exists (select 1 from staging.bundle_rows s
                            where s.bundle_id = ${b} and s.file = 'filing_tracks' and s.source_key = t.source_key)`,
      sql`par as (
        select s.id from staging.bundle_rows s where s.bundle_id = ${b} and s.file = 'elections'
        union select (c.row_key ->> 'id')::uuid from bundle_changes c
              where c.bundle_id = ${b} and c.table_name = 'elections' and c.op = 'retire'
        -- The keys alone, so that no staged row is written to disk by the join.
        union select e.id from (select distinct s.data ->> 'election_key' as election_key from staging.bundle_rows s
                                where s.bundle_id = ${b} and s.file = 'filing_tracks') s
              join elections e on e.source_key = s.election_key),`,
    ),
  );
}

/** Returns the contests that have a row without a seat beside those of its seats (result-changeover.ts). */
async function resultsStep(tx: Tx, bound: Bound, bundleId: string): Promise<number> {
  const { b } = bound;
  // The office and election ids: the staged row's, else the live row's of that source_key. A
  // result the bundle leaves out stays on file (T-results). The seat is read from the key.
  // index: bundle_rows_key; offices_source_key_key; elections_source_key_key
  const source = sql`select s.id, ${stagedColumns('results', {
    office_id: sql`coalesce(so.id, lo.id)`,
    election_id: sql`case when s.data ->> 'election_key' is null then null else coalesce(se.id, le.id) end`,
    seat: seatOfResultKeySql(sql`s.source_key`),
  })}
    from staging.bundle_rows s
    left join staging.bundle_rows so on so.bundle_id = ${b} and so.file = 'offices'
                                    and so.source_key = s.data ->> 'office_key'
    left join offices lo on lo.source_key = s.data ->> 'office_key'
    left join staging.bundle_rows se on se.bundle_id = ${b} and se.file = 'elections'
                                    and se.source_key = s.data ->> 'election_key'
    left join elections le on le.source_key = s.data ->> 'election_key'
    where s.bundle_id = ${b} and s.file = 'results'`;
  await run(
    tx,
    upsertWithChanges(bound, {
      table: 'results',
      source,
      columns: ['id', ...loaderColumnNames('results')],
      // The filing match closes candidacies from the results a load wrote (closeFromResults).
      lastChecked: sql`true`,
    }),
  );
  // The one result a load takes away: a contest that now has a row for each of its seats. No table
  // names a result by its id, and the id is made of the key, so the row cannot become a seat's.
  const { ctes, where } = seatlessGivesWay(bundleId);
  await run(
    tx,
    recordDeleted(bound, 'results', 't', sql`delete from results t where ${where}`, sql`${ctes},`),
  );
  return countSeatlessKept(tx, bundleId);
}

/** The track columns L-headline-deadline reads. */
const HEADLINE_TRACK_COLUMNS = [
  'election_id',
  'opens_on',
  'closes_on',
  'closes_time',
  'petition_due',
  'basis',
] as const;

/** Whether an `update` change of the upsert names one of these columns (upsertWithChanges). */
function changedOneOf(change: string, names: readonly string[]): SQL {
  return sql`${id(change)}.before ?| array[${list(names.map(nameLiteral))}]`;
}

async function headlineStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  // The five columns come from the tracks alone. A track whose proof date is all that changed cannot
  // move them, and nearly every track is like that when a new edition is loaded.
  // index: bundle_changes_bundle; filing_tracks_pkey
  const electionIds = await ids(
    tx,
    sql`select (c.row_key ->> 'id')::uuid as id from bundle_changes c
        where c.bundle_id = ${b} and c.table_name = 'elections' and c.op = 'insert'
        union
        select (c.before ->> 'election_id')::uuid from bundle_changes c
        where c.bundle_id = ${b} and c.table_name = 'filing_tracks' and c.before ->> 'election_id' is not null
        union
        select t.election_id from bundle_changes c join filing_tracks t on t.id = (c.row_key ->> 'id')::uuid
        where c.bundle_id = ${b} and c.table_name = 'filing_tracks'
          and (c.op = 'insert' or c.op = 'update' and ${changedOneOf('c', HEADLINE_TRACK_COLUMNS)})
        order by 1`,
  );
  for (const piece of chunk(electionIds, ID_CHUNK)) {
    await recomputeHeadlineDeadlines(tx, piece);
  }
}

/** Resolves every person key the bundle names to its target: its own row, or the end of its merged_into chain. */
async function personTargetsStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  // index: bundle_rows_key; people_source_key_key; people_pkey
  await run(
    tx,
    sql`insert into load_person_targets (person_key, target_id, depth)
      with recursive keys(person_key, start_id) as (
        select s.source_key, s.id from staging.bundle_rows s where s.bundle_id = ${b} and s.file = 'people'
          and not ${rowSuppressed('people', sql`s.source_key`)}
        union
        select p.source_key, p.id
        from staging.bundle_rows s join people p on p.source_key = s.data ->> 'person_key'
        where s.bundle_id = ${b} and s.file in ('person_aliases', 'officeholders', 'committee_memberships', 'office_past_terms')
          and not exists (select 1 from staging.bundle_rows sp
                          where sp.bundle_id = ${b} and sp.file = 'people' and sp.source_key = p.source_key)
        union
        -- The person key of a campaign link (D-945) or a fact, when the bundle does not stage that person.
        select p.source_key, p.id
        from staging.bundle_rows s join people p on p.source_key = s.data ->> 'subject_key'
        where s.bundle_id = ${b} and s.file in ('campaign_links', 'person_facts')
          and not starts_with(s.data ->> 'subject_key', 'filing:')
          and not exists (select 1 from staging.bundle_rows sp
                          where sp.bundle_id = ${b} and sp.file = 'people' and sp.source_key = p.source_key)
        union
        -- The filing: key of either, through candidacy_filings to its candidacy's person (D-945).
        select s.data ->> 'subject_key', c.person_id
        from staging.bundle_rows s
        join candidacy_filings f on f.filing_key = substr(s.data ->> 'subject_key', 8)
        join candidacies c on c.id = f.candidacy_id
        where s.bundle_id = ${b} and s.file in ('campaign_links', 'person_facts')
          and starts_with(s.data ->> 'subject_key', 'filing:')),
      chain(person_key, cur_id, depth) as (
        select person_key, start_id, 0 from keys
        union all
        select c.person_key, p.merged_into, c.depth + 1
        from chain c join people p on p.id = c.cur_id
        where p.merged_into is not null and c.depth <= ${MERGE_CHAIN_MAX}::int)
      select distinct on (person_key) person_key, cur_id, depth
      from chain order by person_key, depth desc`,
  );
  const [longest] = await tx.execute<{ depth: number | null }>(
    sql`select max(depth)::int as depth from load_person_targets`,
    'objects',
  );
  if ((longest?.depth ?? 0) > MERGE_CHAIN_MAX) {
    throw new Error('A merged_into chain of the bundle is longer than 10 steps.');
  }
}

/** The offices column an `overrides` entry keeps from a load and from a revert; null: never kept. */
export function officesKept(name: string): SQL | null {
  return name === 'source_key' || name === 'changed_at' || name === 'retired_at'
    ? null
    : overrideKept(name);
}

/** The people column an `overrides` entry keeps from a load and from a revert; null: never kept. */
export function peopleKept(name: string): SQL | null {
  if (name === 'source_key' || name === 'retired_at') {
    return null;
  }
  if (name === 'field_meta') {
    // The proof of party stays with an overridden party (D-944).
    return sql`(t.overrides ? ${nameLiteral(name)} or t.overrides ? ${nameLiteral('party')})`;
  }
  if ((PHOTO_COLUMNS as readonly string[]).includes(name)) {
    // An owner's or an admin's photo keeps its size, credit, licence and source with it.
    return sql`(t.overrides ? ${nameLiteral(name)}
                or t.overrides -> 'photo_key' ->> 'role' in ('owner', 'admin'))`;
  }
  return overrideKept(name);
}

async function peopleStep(tx: Tx, bound: Bound, ctx: UpsertContext): Promise<void> {
  const { b } = bound;
  const shas: string[] = [];
  const keys: string[] = [];
  const widths: number[] = [];
  const heights: number[] = [];
  for (const [sha, placement] of ctx.photos) {
    shas.push(sha);
    keys.push(placement.key);
    widths.push(placement.width);
    heights.push(placement.height);
  }
  const merged = sql`(tg.target_id <> s.id)`;
  const photo = (field: string): SQL =>
    sql`case when jsonb_typeof(s.data -> 'photo') = 'object' then s.data -> 'photo' ->> ${nameLiteral(field)} end`;
  const key = sql`case when ${merged} then sv.source_key else s.source_key end`;
  // A merged-away person writes to its survivor, keeping the survivor's own identity columns; one
  // staged row per target, the survivor's own row first (T-people). A '*'-suppressed person has
  // no target, so it is neither written nor un-retired; a suppressed photo or website is written
  // null (PIPE-loader-suppressions).
  // index: bundle_rows_key; load_person_targets_pkey; people_pkey
  const source = sql`select distinct on (tg.target_id) tg.target_id as id, ${stagedColumns(
    'people',
    suppressedRefs('people', key, {
      source_key: key,
      slug: sql`case when ${merged} then sv.slug else s.data ->> 'slug' end`,
      origin: sql`case when ${merged} then sv.origin else nullif(s.data -> 'origin', 'null'::jsonb) end`,
      retired_at: sql`case when ${merged} then sv.retired_at end`,
      photo_key: sql`ph.key`,
      photo_width: sql`ph.width`,
      photo_height: sql`ph.height`,
      photo_credit: photo('credit_text'),
      photo_license: photo('license'),
      photo_source_url: photo('source_url'),
    }),
  )}
    from staging.bundle_rows s
    join load_person_targets tg on tg.person_key = s.source_key
    left join people sv on sv.id = tg.target_id and tg.target_id <> s.id
    left join unnest(${sql.param(shas)}::text[], ${sql.param(keys)}::text[],
                     ${sql.param(widths)}::int[], ${sql.param(heights)}::int[]) as ph(sha, key, width, height)
      on jsonb_typeof(s.data -> 'photo') = 'object'
     and ph.sha = substring(s.data -> 'photo' ->> 'asset' from '([0-9a-f]{64})[.]jpg$')
    where s.bundle_id = ${b} and s.file = 'people'
    order by tg.target_id, (tg.target_id = s.id) desc, s.source_key`;
  await run(
    tx,
    upsertWithChanges(bound, {
      table: 'people',
      source,
      columns: ['id', ...loaderColumnNames('people')],
      kept: peopleKept,
    }),
  );
}

/**
 * Retires the people the edition lacks. Only those the bundle created are retired by absence, never a
 * merged row or a survivor a staged person writes to (PIPE-loader). A '*'-suppressed person is retired
 * whatever created them, unless their page is claimed, with the mark of a takedown (applyTakedowns).
 */
async function retirePeopleStep(tx: Tx, bound: Bound): Promise<void> {
  const takenDown = sql`(t.claimed_by is null and ${rowSuppressed('people', sql`t.source_key`)})`;
  await run(
    tx,
    retireWithChanges(
      bound,
      'people',
      sql`and t.merged_into is null
          and (${takenDown}
               or (t.origin ->> 'created_by' = 'bundle'
                   and not exists (select 1 from load_person_targets g where g.target_id = t.id)))`,
      takenDown,
    ),
  );
}

/**
 * Joins the pairs of the edition, once both of a pair are in the table and before anybody it lacks is
 * retired, and sends their keys on with them. Returns why others were refused.
 */
async function joinsStep(tx: Tx, ctx: UpsertContext): Promise<JoinPlan['refused']> {
  const { joins, refused } = await planJoinsLocked(tx, ctx.bundleId, {
    files: ctx.files,
    today: localDateTimeIn(HOLD_TODAY_ZONE, ctx.now).date,
    officesWritten: true,
  });
  if (joins.length === 0) {
    return refused;
  }
  await joinPeople(tx, joins, ctx);
  await run(
    tx,
    sql`update load_person_targets g set target_id = j.to_id from load_joins j
        where g.target_id = j.from_id`,
  );
  return refused;
}

async function personAliasesStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  // A load never deletes an alias (T-person_aliases).
  // index: bundle_rows_key; load_person_targets_pkey; person_aliases_pkey
  await run(
    tx,
    sql`with ins as (
        insert into person_aliases (person_id, alias)
        select distinct tg.target_id, s.data ->> 'alias'
        from staging.bundle_rows s
        join load_person_targets tg on tg.person_key = s.data ->> 'person_key'
        where s.bundle_id = ${b} and s.file = 'person_aliases'
        on conflict (person_id, alias) do nothing
        returning person_id, alias)
      insert into bundle_changes (bundle_id, table_name, row_key, op, before)
      select ${b}, 'person_aliases', ${rowKeyObject('person_aliases', 'ins')}, 'insert', null from ins`,
  );
}

async function givenNameAliasesStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  // index: bundle_rows_key
  const source = sql`select s.data ->> 'canonical' as canonical, s.data ->> 'alias' as alias,
      s.data ->> 'source' as source
    from staging.bundle_rows s
    where s.bundle_id = ${b} and s.file = 'given_name_aliases'`;
  await run(
    tx,
    upsertWithChanges(bound, {
      table: 'given_name_aliases',
      source,
      columns: ['canonical', 'alias', 'source'],
      // An admin pair is never touched.
      where: (incoming) =>
        sql`t.source <> 'admin' and t.source is distinct from ${id(incoming)}.source`,
    }),
  );
  await run(
    tx,
    recordDeleted(
      bound,
      'given_name_aliases',
      'g',
      sql`delete from given_name_aliases g
          where g.source in ('nicknames', 'supplement')
            and not exists (select 1 from staging.bundle_rows s
                            where s.bundle_id = ${b} and s.file = 'given_name_aliases'
                              and s.data ->> 'canonical' = g.canonical and s.data ->> 'alias' = g.alias)`,
    ),
  );
}

async function officeholdersStep(tx: Tx, bound: Bound, now: Date): Promise<void> {
  const { b, today } = bound;
  // A holder of an ended government left on its last day when the file gives no `until` (D-1111).
  // That is the day the holding ended, so no `term_ended_on` stands beside it.
  const until = sql`coalesce((s.data ->> 'until')::date, ${closingDay(
    sql`(s.data ->> 'since')::date`,
    sql`j.ended_on`,
    today,
  )})`;
  // index: bundle_rows_key; offices_source_key_key; jurisdictions_pkey; load_person_targets_pkey
  const source = sql`select s.id, ${stagedColumns('officeholders', {
    office_id: sql`o.id`,
    person_id: sql`tg.target_id`,
    until,
    term_ended_on: sql`case when ${until} is null then (s.data ->> 'term_ended_on')::date end`,
  })}
    from staging.bundle_rows s
    join offices o on o.source_key = s.data ->> 'office_key'
    join jurisdictions j on j.id = o.jurisdiction_id
    join load_person_targets tg on tg.person_key = s.data ->> 'person_key'
    where s.bundle_id = ${b} and s.file = 'officeholders'
      and not ${rowSuppressed('officeholders', sql`s.source_key`)}`;
  await run(
    tx,
    upsertWithChanges(bound, {
      table: 'officeholders',
      source,
      columns: ['id', ...loaderColumnNames('officeholders')],
    }),
  );
  // A '*'-suppressed holder reads as absent from the file, so a live one is deleted, also when its
  // ended government is in no edition any more. An ended government's other holders stay while the
  // file names no holder of the office.
  // index: officeholders_office; bundle_rows_key; suppressions_target_key; officeholders_source_key_key
  await run(
    tx,
    recordDeleted(
      bound,
      'officeholders',
      'h',
      sql`delete from officeholders h using par
          where h.office_id = par.id
            and ((not exists (select 1 from staging.bundle_rows s
                              where s.bundle_id = ${b} and s.file = 'officeholders' and s.source_key = h.source_key)
                  and (not exists (select 1 from ended where ended.id = h.office_id)
                       or exists (select 1 from named where named.office_id = h.office_id)))
                 or ${rowSuppressed('officeholders', sql`h.source_key`)})`,
      sql`par as (${officeParents(bound, 'officeholders')}
            union select x.office_id from officeholders x where x.id in (${seatsTakenDown()})),
        ended as materialized (${endedOffices(bound)}),
        named as materialized (
            select distinct o.id as office_id
            from staging.bundle_rows s
            join offices o on o.source_key = s.data ->> 'office_key'
            join ended on ended.id = o.id
            where s.bundle_id = ${b} and s.file = 'officeholders'
              and not ${rowSuppressed('officeholders', sql`s.source_key`)}),`,
    ),
  );
  // The holders of an ended government the file does not name are closed on its last day. When this
  // load moved that day or took it back, those closed on the old one follow it.
  // index: bundle_changes_bundle; offices_jurisdiction; officeholders_office; bundle_rows_key;
  // officeholders_pkey
  await run(
    tx,
    sql`with moved as materialized (
        select (c.row_key ->> 'id')::uuid as id, (c.before ->> 'ended_on')::date as was
        from bundle_changes c
        where c.bundle_id = ${b} and c.table_name = 'jurisdictions' and c.op = 'update'
          and (c.before ->> 'ended_on')::date <= ${today}),
      aimed as (
        select h.id, ${closingDay(sql`h.since`, sql`j.ended_on`, today)} as until
        from jurisdictions j
        left join moved m on m.id = j.id
        join offices o on o.jurisdiction_id = j.id
        join officeholders h on h.office_id = o.id
        where (j.ended_on <= ${today} or m.id is not null)
          and (h.until is null or h.until = m.was)
          and not exists (select 1 from staging.bundle_rows s
                          where s.bundle_id = ${b} and s.file = 'officeholders' and s.source_key = h.source_key)),
      prior as (
        select h.* from officeholders h join aimed on aimed.id = h.id
        where h.until is distinct from aimed.until),
      up as (
        update officeholders h
        set until = aimed.until,
            term_ended_on = case when aimed.until is null then h.term_ended_on end
        from prior join aimed on aimed.id = prior.id
        where h.id = prior.id
        returning h.id)
      insert into bundle_changes (bundle_id, table_name, row_key, op, before)
      select ${b}, 'officeholders', ${rowKeyObject('officeholders', 'up')}, 'update',
             ${beforeObject('officeholders', 'prior')}
      from up join prior on ${keyMatch('officeholders', 'prior', 'up')}`,
  );
  // A candidacy under a takedown goes in any load; the people and the holders went above.
  await applyTakedowns(tx, { now });
}

async function powersStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  // Only phrases are written; a power is never inserted or deleted (T-powers).
  // index: bundle_rows_key; powers_pkey
  await run(
    tx,
    sql`with s as (
        select r.data ->> 'power_id' as id, ${stagedValue('r', 'phrases', 'text[]')} as phrases
        from staging.bundle_rows r
        where r.bundle_id = ${b} and r.file = 'power_phrases'),
      prior as (select p.* from powers p join s on s.id = p.id),
      up as (
        update powers p set phrases = s.phrases
        from s
        where p.id = s.id and p.phrases is distinct from s.phrases
        returning p.id)
      insert into bundle_changes (bundle_id, table_name, row_key, op, before)
      select ${b}, 'powers', ${rowKeyObject('powers', 'up')}, 'update', ${beforeObject('powers', 'prior')}
      from up join prior on ${keyMatch('powers', 'prior', 'up')}`,
  );
  // index: bundle_changes_bundle; powers_pkey
  const [stale] = await tx.execute<{ stale: boolean }>(
    sql`select exists (select 1 from bundle_changes c where c.bundle_id = ${b} and c.table_name = 'powers')
            or exists (select 1 from powers where search is null) as stale`,
    'objects',
  );
  if (stale?.stale === true) {
    await refreshPowerSearch(tx);
  }
}

async function searchSynonymsStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  // The table is replaced by the file (T-search_synonyms): every staged term upserted, every other
  // term deleted, each change recorded so a revert can restore the table.
  // index: bundle_rows_key
  const source = sql`select s.data ->> 'term' as term, ${stagedValue('s', 'expands_to', 'text[]')} as expands_to
    from staging.bundle_rows s
    where s.bundle_id = ${b} and s.file = 'search_synonyms'`;
  await run(
    tx,
    upsertWithChanges(bound, {
      table: 'search_synonyms',
      source,
      columns: ['term', ...loaderColumnNames('search_synonyms')],
    }),
  );
  // index: search_synonyms_pkey; bundle_rows_key
  await run(
    tx,
    recordDeleted(
      bound,
      'search_synonyms',
      'y',
      sql`delete from search_synonyms y
          where not exists (select 1 from staging.bundle_rows s
                            where s.bundle_id = ${b} and s.file = 'search_synonyms'
                              and s.data ->> 'term' = y.term)`,
    ),
  );
}

async function financeReportDeadlinesStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  // B-finance_report_deadlines (D-945): upsert by id; a row the full file lacks is retired.
  // index: bundle_rows_key
  const source = sql`select s.id, ${stagedColumns('finance_report_deadlines', {})}
    from staging.bundle_rows s
    where s.bundle_id = ${b} and s.file = 'finance_report_deadlines'`;
  await run(
    tx,
    upsertWithChanges(bound, {
      table: 'finance_report_deadlines',
      source,
      columns: ['id', ...loaderColumnNames('finance_report_deadlines')],
    }),
  );
  await run(tx, retireWithChanges(bound, 'finance_report_deadlines'));
}

/**
 * B-campaign_links (D-945): each staged link attached to its person (a person key, or a `filing:`
 * key through candidacy_filings to its candidacy and person, along merged_into), upserted by id;
 * a row the full file lacks is retired. A `filing:` key not yet in candidacy_filings is skipped and
 * counted. Never writes a people column: an owner's website, donate_url and volunteer_url stay.
 * Returns the skipped rows.
 */
async function campaignLinksStep(tx: Tx, bound: Bound): Promise<number> {
  const { b } = bound;
  // index: bundle_rows_key; load_person_targets_pkey; candidacy_filings_pkey; candidacies_pkey
  const source = sql`select s.id, ${stagedColumns('campaign_links', {
    person_id: sql`tg.target_id`,
    candidacy_id: sql`c.id`,
  })}
    from staging.bundle_rows s
    join load_person_targets tg on tg.person_key = s.data ->> 'subject_key'
    left join candidacy_filings f on starts_with(s.data ->> 'subject_key', 'filing:')
                                 and f.filing_key = substr(s.data ->> 'subject_key', 8)
    left join candidacies c on c.id = f.candidacy_id
    where s.bundle_id = ${b} and s.file = 'campaign_links'`;
  await run(
    tx,
    upsertWithChanges(bound, {
      table: 'campaign_links',
      source,
      columns: ['id', ...loaderColumnNames('campaign_links')],
    }),
  );
  await run(tx, retireWithChanges(bound, 'campaign_links'));
  // index: bundle_rows_key; candidacy_filings_pkey
  const [pending] = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n from staging.bundle_rows s
        where s.bundle_id = ${b} and s.file = 'campaign_links'
          and starts_with(s.data ->> 'subject_key', 'filing:')
          and not exists (select 1 from candidacy_filings f
                          where f.filing_key = substr(s.data ->> 'subject_key', 8))`,
    'objects',
  );
  return pending?.n ?? 0;
}

/**
 * B-person_facts: each staged fact on its person, retired when the file lacks it, or when the person
 * neither holds an office nor stands for one any more (factsStandSql).
 */
async function personFactsStep(tx: Tx, bound: Bound): Promise<void> {
  const { b, today } = bound;
  // index: bundle_rows_key; load_person_targets_pkey
  const source = sql`select s.id, ${stagedColumns('person_facts', {
    person_id: sql`tg.target_id`,
  })}
    from staging.bundle_rows s
    join load_person_targets tg on tg.person_key = s.data ->> 'subject_key'
    where s.bundle_id = ${b} and s.file = 'person_facts' and ${factsStandSql(sql`tg.target_id`, today)}`;
  await run(
    tx,
    upsertWithChanges(bound, {
      table: 'person_facts',
      source,
      columns: ['id', ...loaderColumnNames('person_facts')],
    }),
  );
  await run(
    tx,
    retireWithChanges(
      bound,
      'person_facts',
      sql``,
      sql`not ${factsStandSql(sql`t.person_id`, today)}`,
    ),
  );
}

/**
 * B-office_past_terms: each staged term under its office, linked to its person when it has one that
 * stands. A term the file lacks is deleted, and so is one whose name a takedown keeps out.
 */
async function officePastTermsStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  // index: bundle_rows_key; offices_source_key_key; load_person_targets_pkey; suppressions_target_key
  const source = sql`select s.id, ${stagedColumns('office_past_terms', {
    office_id: sql`o.id`,
    person_id: sql`tg.target_id`,
  })}
    from staging.bundle_rows s
    join offices o on o.source_key = s.data ->> 'office_key'
    left join load_person_targets tg on tg.person_key = s.data ->> 'person_key'
    where s.bundle_id = ${b} and s.file = 'office_past_terms'
      and not ${pastHolderSuppressed(sql`s.source_key`)}`;
  await run(
    tx,
    upsertWithChanges(bound, {
      table: 'office_past_terms',
      source,
      columns: ['id', ...loaderColumnNames('office_past_terms')],
    }),
  );
  // index: bundle_rows_key; suppressions_target_key
  await run(
    tx,
    recordDeleted(
      bound,
      'office_past_terms',
      't',
      sql`delete from office_past_terms t
          where not exists (select 1 from staging.bundle_rows s
                            where s.bundle_id = ${b} and s.file = 'office_past_terms'
                              and s.source_key = t.source_key)
             or ${pastHolderSuppressed(sql`t.source_key`)}`,
    ),
  );
}

async function legislativeCommitteesStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  // index: bundle_rows_key; legislative_committees_source_key_key
  const source = sql`select s.id, ${stagedColumns('legislative_committees', {
    parent_committee_id: sql`coalesce(p.id, lp.id)`,
  })}
    from staging.bundle_rows s
    left join staging.bundle_rows p on p.bundle_id = ${b} and p.file = 'legislative_committees'
                                   and p.source_key = s.data ->> 'parent_key'
    left join legislative_committees lp on lp.source_key = s.data ->> 'parent_key'
    where s.bundle_id = ${b} and s.file = 'legislative_committees'`;
  await run(
    tx,
    upsertWithChanges(bound, {
      table: 'legislative_committees',
      source,
      columns: ['id', ...loaderColumnNames('legislative_committees')],
    }),
  );
  await run(tx, retireWithChanges(bound, 'legislative_committees'));
}

async function committeeMembershipsStep(tx: Tx, bound: Bound): Promise<void> {
  const { b } = bound;
  // index: bundle_rows_key; legislative_committees_source_key_key; load_person_targets_pkey
  const source = sql`select distinct on (lc.id, tg.target_id) ${stagedColumns(
    'committee_memberships',
    {
      committee_id: sql`lc.id`,
      person_id: sql`tg.target_id`,
    },
  )}
    from staging.bundle_rows s
    join legislative_committees lc on lc.source_key = s.data ->> 'committee_key'
    join load_person_targets tg on tg.person_key = s.data ->> 'person_key'
    where s.bundle_id = ${b} and s.file = 'committee_memberships'
    order by lc.id, tg.target_id, s.line`;
  await run(
    tx,
    upsertWithChanges(bound, {
      table: 'committee_memberships',
      source,
      columns: loaderColumnNames('committee_memberships'),
    }),
  );
  // index: committee_memberships_pkey
  await run(
    tx,
    recordDeleted(
      bound,
      'committee_memberships',
      'm',
      sql`delete from committee_memberships m using par
          where m.committee_id = par.id
            and not exists (select 1 from staged
                            where staged.committee_id = m.committee_id and staged.person_id = m.person_id)`,
      sql`par as (
            select s.id from staging.bundle_rows s where s.bundle_id = ${b} and s.file = 'legislative_committees'
            union select (c.row_key ->> 'id')::uuid from bundle_changes c
                  where c.bundle_id = ${b} and c.table_name = 'legislative_committees' and c.op = 'retire'
            union select lc.id from staging.bundle_rows s
                  join legislative_committees lc on lc.source_key = s.data ->> 'committee_key'
                  where s.bundle_id = ${b} and s.file = 'committee_memberships'),
        staged as (select lc.id as committee_id, tg.target_id as person_id
                   from staging.bundle_rows s
                   join legislative_committees lc on lc.source_key = s.data ->> 'committee_key'
                   join load_person_targets tg on tg.person_key = s.data ->> 'person_key'
                   where s.bundle_id = ${b} and s.file = 'committee_memberships'),`,
    ),
  );
}

/** The office columns L-office-search reads: its title and the three rows whose names it holds. */
const SEARCH_OFFICE_COLUMNS = [
  'title',
  'jurisdiction_id',
  'district_id',
  'office_type_id',
] as const;

/** Returns the offices whose words the load adds at its end. */
async function officeSearchStep(tx: Tx, bound: Bound, ctx: UpsertContext): Promise<string[]> {
  const { b } = bound;
  // A row counts only when a part the vector holds changed: a new proof date on an office or on its
  // county is no reason to build the vector again.
  // index: bundle_changes_bundle; jurisdictions_pkey; districts_pkey; offices_jurisdiction; offices_district
  const officeIds = await ids(
    tx,
    sql`select (c.row_key ->> 'id')::uuid as id from bundle_changes c
        where c.bundle_id = ${b} and c.table_name = 'offices'
          and (c.op = 'insert' or c.op = 'update' and ${changedOneOf('c', SEARCH_OFFICE_COLUMNS)})
        union
        select o.id from bundle_changes c
          join jurisdictions j on j.id = (c.row_key ->> 'id')::uuid
          join offices o on o.jurisdiction_id = j.id
        where c.bundle_id = ${b} and c.table_name = 'jurisdictions' and c.op = 'update'
          and c.before ? 'name'
        union
        select o.id from bundle_changes c
          join districts d on d.id = (c.row_key ->> 'id')::uuid
          join offices o on o.district_id = d.id
        where c.bundle_id = ${b} and c.table_name = 'districts' and c.op = 'update'
          and c.before ? 'name'
        order by 1`,
  );
  ctx.progress?.('search_started', { targets: officeIds.length });
  // L-office-search is part of this load. Bind the same clock in the vector update
  // instead of sending a second UPDATE that rewrites every matching office again.
  const written = await rewriteOfficeSearch(tx, officeIds, ctx.now);
  ctx.progress?.('search_complete', { targets: officeIds.length, written });
  return officeIds;
}

async function staleDistrictsStep(tx: Tx, bound: Bound): Promise<void> {
  const { b, now } = bound;
  // jurisdictions where a district was added or retired, or whose staged geom_hash differs
  // from the live one (geometry is written after this transaction, so the live value is the old one).
  // No user id leaves this statement. The mark of the feed rises with it, so no stored feed that names
  // a district as it was is served again.
  // index: bundle_changes_bundle; bundle_rows_key; districts_pkey; user_districts_pkey; districts_jurisdiction
  await run(
    tx,
    sql`with j as (
        select d.jurisdiction_id from bundle_changes c join districts d on d.id = (c.row_key ->> 'id')::uuid
        where c.bundle_id = ${b} and c.table_name = 'districts' and c.op in ('insert', 'retire')
        union
        select d.jurisdiction_id from staging.bundle_rows s join districts d on d.id = s.id
        where s.bundle_id = ${b} and s.file = 'districts' and d.geom_hash is distinct from s.data ->> 'geom_hash')
      update users u set districts_stale_at = ${now}, feed_revision = u.feed_revision + 1
      where exists (select 1 from user_districts ud join districts d on d.id = ud.district_id
                    where ud.user_id = u.id and d.jurisdiction_id in (select jurisdiction_id from j))`,
  );
}

/** What the upsert reports beside its bundle_changes rows. */
export type UpsertOutcome = {
  /** Staged campaign links whose `filing:` key is not yet in candidacy_filings; null without the file (D-945). */
  readonly pendingLinks: number | null;
  /** What became of the pairs of keys; null without the file. */
  readonly refusedPairs: Readonly<Record<string, number>> | null;
  /** The joins of earlier editions this one undid. */
  readonly parted: number;
  /** The offices whose text search was written: the caller adds their words last (addOfficeWords). */
  readonly searched: readonly string[];
};

/**
 * Writes the staged bundle to the live tables in PIPE-loader's order, inside the caller's
 * transaction. A table whose file is absent is left untouched. Throws on any failure,
 * so the caller's transaction rolls everything back (P8-53).
 */
export async function applyUpsert(tx: Tx, ctx: UpsertContext): Promise<UpsertOutcome> {
  const today = localDateTimeIn(HOLD_TODAY_ZONE, ctx.now).date;
  const bound: Bound = {
    b: sql`${ctx.bundleId}::uuid`,
    now: sql`${ctx.now.toISOString()}::timestamptz`,
    today: sql`${today}::date`,
    officesLeftOut: ctx.officesLeftOut,
  };
  const has = (file: FullFile): boolean => ctx.files.has(file);
  await listChangedOffices(tx, {
    bundleId: ctx.bundleId,
    today,
    officesLeftOut: ctx.officesLeftOut,
  });
  await run(
    tx,
    sql`create temp table load_person_targets (person_key text primary key, target_id uuid not null, depth int not null) on commit drop`,
  );
  await run(
    tx,
    sql`create temp table load_waiting (table_name text primary key, waiting int not null) on commit drop`,
  );
  if (has('jurisdictions')) {
    await jurisdictionsStep(tx, bound);
  }
  if (has('districts')) {
    await districtsStep(tx, bound);
  }
  if (has('district_registrations')) {
    await districtRegistrationsStep(tx, bound);
  }
  if (has('district_fallbacks')) {
    await districtFallbacksStep(tx, bound);
  }
  if (has('offices')) {
    await officesStep(tx, bound);
    ctx.progress?.('offices_complete');
  } else if (ctx.officesLeftOut) {
    await touchChangedOffices(tx, bound);
  }
  if (has('office_powers')) {
    await officePowersStep(tx, bound);
  }
  if (has('office_pay_years')) {
    await officePayYearsStep(tx, bound);
  }
  if (has('contact_points')) {
    await contactPointsStep(tx, bound, ctx);
  }
  if (has('elections')) {
    await nearElectionsStep(tx, bound, has('filing_tracks'));
    await electionsStep(tx, bound);
  }
  if (has('filing_tracks')) {
    await filingTracksStep(tx, bound);
    ctx.progress?.('filing_tracks_complete');
  }
  await headlineStep(tx, bound);
  if (has('results')) {
    const kept = await resultsStep(tx, bound, ctx.bundleId);
    if (kept > 0) {
      ctx.progress?.('results_without_seat_kept', { contests: kept });
    }
  }
  // Before any key is resolved: whoever this edition lists on their own again is on their own.
  const parted = has('people')
    ? await partPeople(tx, await contradictedJoins(tx, ctx.bundleId), ctx)
    : 0;
  if (
    has('people') ||
    has('person_aliases') ||
    has('officeholders') ||
    has('campaign_links') ||
    has('committee_memberships') ||
    has('person_facts') ||
    has('office_past_terms')
  ) {
    await personTargetsStep(tx, bound);
  }
  if (has('people')) {
    await peopleStep(tx, bound, ctx);
  }
  const refusedPairs = has('person_merges') ? await joinsStep(tx, ctx) : null;
  if (has('people')) {
    await retirePeopleStep(tx, bound);
    ctx.progress?.('people_complete');
  }
  if (has('person_aliases')) {
    await personAliasesStep(tx, bound);
  }
  if (has('given_name_aliases')) {
    await givenNameAliasesStep(tx, bound);
  }
  if (has('officeholders')) {
    await officeholdersStep(tx, bound, ctx.now);
    ctx.progress?.('officeholders_complete');
  }
  if (has('power_phrases')) {
    await powersStep(tx, bound);
  }
  if (has('search_synonyms')) {
    await searchSynonymsStep(tx, bound);
  }
  if (has('finance_report_deadlines')) {
    await financeReportDeadlinesStep(tx, bound);
  }
  if (has('person_facts')) {
    await personFactsStep(tx, bound);
  }
  if (has('office_past_terms')) {
    await officePastTermsStep(tx, bound);
    await noteLaterTerms(tx, ctx.bundleId);
  }
  const pendingLinks = has('campaign_links') ? await campaignLinksStep(tx, bound) : null;
  if (has('legislative_committees')) {
    await legislativeCommitteesStep(tx, bound);
  }
  if (has('committee_memberships')) {
    await committeeMembershipsStep(tx, bound);
  }
  // Results and phrases never feed offices.search (D-292).
  ctx.progress?.('memberships_complete');
  // Per table, the rows whose check times moved and whose stored ones stay for now (D-1119).
  const waiting = await tx.execute<{ table_name: string; waiting: number }>(
    sql`select table_name, waiting from load_waiting`,
    'objects',
  );
  ctx.progress?.(
    'check_dates_waiting',
    Object.fromEntries(waiting.map((row) => [row.table_name, row.waiting])),
  );
  const searched = await officeSearchStep(tx, bound, ctx);
  await refreshChangedPowerTops(tx, [ctx.bundleId]);
  await staleDistrictsStep(tx, bound);
  return { pendingLinks, refusedPairs, parted, searched };
}
