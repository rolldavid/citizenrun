import { PEOPLE_PHOTO_COLUMNS, SUPPRESSION_PAIRS } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { recomputeHeadlineDeadlines } from '../sql/headline-deadline.ts';
import { refreshOfficeSearch } from '../sql/office-search.ts';
import { refreshChangedPowerTops } from '../sql/search.ts';
import { ID_CHUNK, chunk } from './chunk.ts';
import {
  KEY_COLUMNS,
  RETIRING_TABLES,
  isAfterUpsertColumn,
  isLoaderTable,
  isRevertTable,
  loaderColumnNames,
  nameLiteral,
  revertColumnNames,
  rowKeyMatch,
} from './columns.ts';
import type { LoaderTable, RevertTable } from './columns.ts';
import { retireRefusedContactPoints } from './contact-points.ts';
import { BundleUndoLostError } from './errors.ts';
import { seatsOverridden } from './holds.ts';
import { returnSeatsOf, undoJoinsOf } from './join-people.ts';
import { refreshPowerSearch } from './power-search.ts';
import { readEverythingNext } from './read-everything.ts';
import { columnSuppressed } from './suppressions.ts';
import { applyTakedowns } from './takedown.ts';
import { officesKept, peopleKept } from './upsert.ts';

// revertBundle of PIPE-loader-hold-revert and J-bundle.revert: one transaction that
// undoes a load from its bundle_changes, newest first. Geometry and district_fallbacks are not
// reverted (T-bundle_changes). The load's two writes after the upsert (offices.completeness and the
// field reports it fixed) are `update` rows like any other: their `before` holds only those keys.

const PAGE_ROWS = 1000; // bundle_changes read per page

type Op = 'insert' | 'update' | 'retire' | 'delete';
type Change = { id: string; table_name: string; op: Op; row_key: string };
type Run<T extends RevertTable = RevertTable> = { table: T; op: Op; ids: string[] };

const id = (name: string): SQL => sql`${sql.identifier(name)}`;

function changeIds(run: Run): SQL {
  return sql`${sql.param(run.ids)}::bigint[]`;
}

/** The condition under which the live row's `overrides` keeps a column (the loader's own rule); null: never. */
function overrideKeeps(table: RevertTable, name: string): SQL | null {
  if (isAfterUpsertColumn(table, name)) {
    return null; // never named in overrides: the loader alone writes it
  }
  if (table === 'offices') {
    return officesKept(name);
  }
  if (table === 'people') {
    return peopleKept(name);
  }
  return null;
}

/**
 * Restores the columns `before` holds, and no others (`retire`: retired_at only). A column the
 * row's `overrides` now names keeps its live value, so an admin's or an owner's edit made after the
 * load survives the revert (T-bundle_changes).
 */
function undoUpdate(run: Run, now: SQL): SQL {
  const names = run.op === 'retire' ? ['retired_at'] : revertColumnNames(run.table);
  const items = names.map((name) => {
    const keeps = overrideKeeps(run.table, name);
    const restore =
      keeps === null
        ? sql`c.before ? ${nameLiteral(name)}`
        : sql`c.before ? ${nameLiteral(name)} and not (${keeps})`;
    // A person a revert had retired had no candidacy: one that names them now was kept (insertKept).
    // index: candidacies_person_election_key
    const stays =
      run.table === 'people' && name === 'retired_at'
        ? sql` and not (r.retired_at is not distinct from t.reverted_at and r.retired_at is not null
                        and exists (select 1 from candidacies k where k.person_id = t.id))`
        : sql``;
    const value = sql`case when ${restore}${stays} then r.${id(name)} else t.${id(name)} end`;
    // A number of seats an admin stated is known, whatever the load before said (D-1111).
    return run.table === 'offices' && name === 'seats_known'
      ? sql`${id(name)} = (${seatsOverridden('t')} or ${value})`
      : sql`${id(name)} = ${value}`;
  });
  if (run.table === 'offices') {
    items.push(sql`updated_at = greatest(t.updated_at, ${now})`);
  }
  // index: bundle_changes_pkey; <table>_pkey
  return sql`update ${id(run.table)} t set ${sql.join(items, sql`, `)}
    from bundle_changes c
    cross join lateral jsonb_populate_record(null::${id(run.table)}, c.before) r
    where c.id = any(${changeIds(run)}) and ${rowKeyMatch(run.table, 't', 'c')}`;
}

/**
 * A candidacy the match inserted that a revert keeps (PC04-19, D-493): a declaration links it, or
 * its person has a pending or an approved claim (a claim holds no candidacy id, T-claims).
 */
function candidacyKept(alias: string): SQL {
  const t = sql.identifier(alias);
  // index: declarations_candidacy; claims_person
  return sql`(exists (select 1 from declarations d where d.candidacy_id = ${t}.id)
    or exists (select 1 from claims cl where cl.person_id = ${t}.person_id
               and cl.status in ('pending', 'approved')))`;
}

/** The condition under which an inserted row is not undone; null: always undone. */
function insertKept(table: LoaderTable): SQL | null {
  if (table === 'candidacies') {
    return candidacyKept('t');
  }
  if (table === 'people') {
    // A person stays live while a candidacy still names it: one the revert kept, or one a load
    // not reverted made (PIPE-loader-hold-revert).
    // index: candidacies_person_election_key
    return sql`exists (select 1 from candidacies k where k.person_id = t.id)`;
  }
  if (table === 'unmatched_filings') {
    // An admin's decision is never undone by a revert.
    return sql`t.resolved_at is not null`;
  }
  return null;
}

/** An inserted row: retired on the five retiring tables (A4), deleted on the others, unless kept. */
function undoInsert(run: Run<LoaderTable>, now: SQL): SQL {
  const kept = insertKept(run.table);
  const unlessKept = kept === null ? sql`` : sql` and not ${kept}`;
  if (RETIRING_TABLES.includes(run.table)) {
    // The mark by which a filing that names the person again brings them back (livePersonFor). Someone
    // already retired by a merge or a takedown keeps that and gets no mark.
    const people = run.table === 'people';
    const alsoSet =
      run.table === 'offices'
        ? sql`, updated_at = greatest(t.updated_at, ${now})`
        : people
          ? sql`, reverted_at = ${now}`
          : sql``;
    const stillLive = people ? sql` and t.retired_at is null` : sql``;
    return sql`update ${id(run.table)} t set retired_at = ${now}${alsoSet}
      from bundle_changes c
      where c.id = any(${changeIds(run)}) and ${rowKeyMatch(run.table, 't', 'c')}${stillLive}${unlessKept}`;
  }
  return sql`delete from ${id(run.table)} t using bundle_changes c
    where c.id = any(${changeIds(run)}) and ${rowKeyMatch(run.table, 't', 'c')}${unlessKept}`;
}

/** The candidacies of an insert run that the revert keeps. */
async function countKeptCandidacies(tx: Tx, run: Run): Promise<number> {
  if (run.table !== 'candidacies' || run.op !== 'insert') {
    return 0;
  }
  const [row] = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n from candidacies t join bundle_changes c
          on ${rowKeyMatch('candidacies', 't', 'c')}
        where c.id = any(${changeIds(run)}) and ${candidacyKept('t')}`,
    'objects',
  );
  return row?.n ?? 0;
}

/** A deleted row is inserted again from `before || row_key`. */
function undoDelete(run: Run<LoaderTable>): SQL {
  const keys = KEY_COLUMNS[run.table];
  const names = [...keys, ...loaderColumnNames(run.table).filter((name) => !keys.includes(name))];
  const columns = sql.join(
    names.map((name) => id(name)),
    sql`, `,
  );
  const values = sql.join(
    names.map((name) => sql`r.${id(name)}`),
    sql`, `,
  );
  return sql`insert into ${id(run.table)} (${columns})
    select ${values}
    from bundle_changes c
    cross join lateral jsonb_populate_record(null::${id(run.table)}, c.before || c.row_key) r
    where c.id = any(${changeIds(run)})
    on conflict do nothing`;
}

/** Records the elections and offices a run touches, read before it is undone. */
async function noteTouched(tx: Tx, run: Run): Promise<void> {
  const ids = changeIds(run);
  if (run.table === 'elections') {
    await tx.execute(
      sql`insert into revert_elections (id)
          select (c.row_key ->> 'id')::uuid from bundle_changes c where c.id = any(${ids})
          on conflict do nothing`,
    );
    // The office a moved election leaves; the one it goes back to is found from the election.
    // index: bundle_changes_pkey; elections_pkey
    await tx.execute(
      sql`insert into revert_offices (id)
          select e.office_id from bundle_changes c join elections e on e.id = (c.row_key ->> 'id')::uuid
          where c.id = any(${ids}) and c.before ? 'office_id'
          on conflict do nothing`,
    );
  } else if (run.table === 'filing_tracks') {
    // The election a track had before (from `before`) and has now (the live row).
    await tx.execute(
      sql`insert into revert_elections (id)
          select (c.before ->> 'election_id')::uuid from bundle_changes c
          where c.id = any(${ids}) and c.before ->> 'election_id' is not null
          union
          select t.election_id from bundle_changes c join filing_tracks t on t.id = (c.row_key ->> 'id')::uuid
          where c.id = any(${ids})
          on conflict do nothing`,
    );
  } else if (run.table === 'offices') {
    await tx.execute(
      sql`insert into revert_offices (id)
          select (c.row_key ->> 'id')::uuid from bundle_changes c where c.id = any(${ids})
          on conflict do nothing`,
    );
  } else if (run.table === 'jurisdictions' || run.table === 'districts') {
    // Their names feed the offices' search vectors (L-office-search).
    const column = run.table === 'jurisdictions' ? id('jurisdiction_id') : id('district_id');
    // index: offices_jurisdiction; offices_district
    await tx.execute(
      sql`insert into revert_offices (id)
          select o.id from bundle_changes c join offices o on o.${column} = (c.row_key ->> 'id')::uuid
          where c.id = any(${ids})
          on conflict do nothing`,
    );
  }
}

/** Undoes one run; returns the candidacy inserts it kept. */
async function undo(tx: Tx, run: Run, now: SQL): Promise<number> {
  await noteTouched(tx, run);
  if (run.op === 'update' || run.op === 'retire') {
    await tx.execute(undoUpdate(run, now));
    return 0;
  }
  const { table } = run;
  if (!isLoaderTable(table)) {
    // A load only ever updates field_reports (PIPE-loader-field-reports).
    throw new Error('A bundle change inserts or deletes a row the loader only updates.');
  }
  if (run.op === 'insert') {
    const kept = await countKeptCandidacies(tx, run);
    await tx.execute(undoInsert({ ...run, table }, now));
    return kept;
  }
  await tx.execute(undoDelete({ ...run, table }));
  return 0;
}

/**
 * Consecutive changes of one (table, op), in the order given. A run never holds two changes of one
 * row (an office's upsert row and its completeness row), because one update statement applies at
 * most one joined change to a row. A table a revert may not restore is refused.
 */
function runsOf(changes: readonly Change[]): Run[] {
  const runs: (Run & { keys: Set<string> })[] = [];
  for (const change of changes) {
    if (!isRevertTable(change.table_name)) {
      throw new Error('A bundle change names a table the loader does not write.');
    }
    const last = runs.at(-1);
    if (
      last !== undefined &&
      last.table === change.table_name &&
      last.op === change.op &&
      !last.keys.has(change.row_key)
    ) {
      last.ids.push(change.id);
      last.keys.add(change.row_key);
    } else {
      runs.push({
        table: change.table_name,
        op: change.op,
        ids: [change.id],
        keys: new Set([change.row_key]),
      });
    }
  }
  return runs.map(({ table, op, ids }) => ({ table, op, ids }));
}

/**
 * After the walk: writes null to every suppressed column of the rows the bundles' changes name, and
 * takes down every row a '*' suppression names, so a revert never brings back a removed photo,
 * address or row (PIPE-loader-suppressions).
 */
async function keepSuppressedDown(tx: Tx, bundles: SQL, now: Date): Promise<void> {
  // index: bundle_changes_bundle
  const restored = (table: 'people' | 'offices' | 'contact_points'): SQL =>
    sql`select (c.row_key ->> 'id')::uuid from bundle_changes c
        where c.bundle_id = any(${bundles}) and c.table_name = ${table}`;
  for (const table of ['people', 'offices'] as const) {
    for (const field of SUPPRESSION_PAIRS[table] as readonly string[]) {
      if (field === '*') {
        continue;
      }
      const columns: readonly string[] =
        table === 'people' && field === 'photo_key' ? PEOPLE_PHOTO_COLUMNS : [field];
      // index: <table>_pkey; suppressions_target_key
      await tx.execute(
        sql`update ${id(table)} t set ${sql.join(
          columns.map((name) => sql`${id(name)} = null`),
          sql`, `,
        )}
            where t.id in (${restored(table)})
              and (${sql.join(
                columns.map((name) => sql`t.${id(name)} is not null`),
                sql` or `,
              )})
              and ${columnSuppressed(table, sql`t.source_key`, field)}`,
      );
    }
  }
  await applyTakedowns(tx, { now });
  await retireRefusedContactPoints(tx, restored('contact_points'), now);
}

async function readIds(tx: Tx, table: 'revert_elections' | 'revert_offices'): Promise<string[]> {
  const rows = await tx.execute<{ id: string }>(
    sql`select id from ${id(table)} order by id`,
    'objects',
  );
  return rows.map((row) => row.id);
}

/** What a revert kept: the candidacy inserts its keep rule left live (J-bundle.revert's `keptCandidacies`). */
export type RevertOutcome = { readonly keptCandidacies: number };

/**
 * Restores a bundle's load, and the filing match recorded under it, from its bundle_changes in one
 * transaction, newest first, so children are undone before parents; then recomputes the headline
 * deadline and the search vector of what it touched, and marks the bundle `reverted`, with no
 * `loaded_at`. A bundle already `reverted` is left as it is. One whose undo records were deleted is
 * refused with BundleUndoLostError before anything is undone.
 */
export async function revertBundle(db: Db, bundleId: string, now: Date): Promise<RevertOutcome> {
  return revertTogether(db, [bundleId], now);
}

/**
 * revertBundle of several bundles in one transaction, their changes undone newest first whichever
 * bundle made them, for bundles that took turns writing the same rows (`undoGroups`).
 */
export async function revertTogether(
  db: Db,
  bundleIds: readonly string[],
  now: Date,
): Promise<RevertOutcome> {
  const at = sql`${now.toISOString()}::timestamptz`;
  return db.transaction(async (tx) => {
    const found = await tx.execute<{ id: string; status: string; lost: boolean }>(
      sql`select id, status, changes_purged_at is not null as lost from data_bundles
          where id = any(${sql.param([...bundleIds])}::uuid[]) order by id for update`,
      'objects',
    );
    if (found.length !== new Set(bundleIds).size) {
      throw new Error('No such bundle.');
    }
    const live = found.filter((bundle) => bundle.status !== 'reverted');
    if (live.length === 0) {
      return { keptCandidacies: 0 };
    }
    if (live.some((bundle) => bundle.lost)) {
      throw new BundleUndoLostError();
    }
    const bundles = sql`${sql.param(live.map((bundle) => bundle.id))}::uuid[]`;
    await tx.execute(sql`create temp table revert_elections (id uuid primary key) on commit drop`);
    await tx.execute(sql`create temp table revert_offices (id uuid primary key) on commit drop`);
    await undoJoinsOf(tx, bundles, now);
    let below: string | null = null;
    let phrasesRestored = false;
    let keptCandidacies = 0;
    for (;;) {
      const before: SQL = below === null ? sql`` : sql`and c.id < ${below}::bigint`;
      // index: bundle_changes_bundle
      const page: Change[] = await tx.execute<Change>(
        sql`select c.id::text as id, c.table_name, c.op, c.row_key::text as row_key from bundle_changes c
            where c.bundle_id = any(${bundles}) ${before}
            order by c.id desc
            limit ${PAGE_ROWS}`,
        'objects',
      );
      if (page.length === 0) {
        break;
      }
      for (const run of runsOf(page)) {
        keptCandidacies += await undo(tx, run, at);
        phrasesRestored ||= run.table === 'powers';
      }
      below = page.at(-1)?.id ?? null;
    }
    await returnSeatsOf(tx, bundles);
    await keepSuppressedDown(tx, bundles, now);
    for (const piece of chunk(await readIds(tx, 'revert_elections'), ID_CHUNK)) {
      await recomputeHeadlineDeadlines(tx, piece);
      // The calendars of these offices take their sequence from the write time (L-ics).
      // index: elections_pkey; offices_pkey
      await tx.execute(
        sql`update offices o set updated_at = greatest(o.updated_at, ${at})
            from elections e where e.id = any(${sql.param(piece)}::uuid[]) and o.id = e.office_id`,
      );
    }
    const officeIds = await readIds(tx, 'revert_offices');
    await refreshOfficeSearch(tx, officeIds);
    await refreshChangedPowerTops(
      tx,
      live.map((bundle) => bundle.id),
    );
    for (const piece of chunk(officeIds, ID_CHUNK)) {
      await tx.execute(
        sql`update offices set updated_at = greatest(updated_at, ${at}) where id = any(${sql.param(piece)}::uuid[])`,
      );
    }
    if (phrasesRestored) {
      // powers.search is never left built from the reverted phrases.
      await refreshPowerSearch(tx);
    }
    // Their rows are no longer in place, also for the notices of a load that comes after (D-1115).
    await tx.execute(
      sql`update data_bundles set status = 'reverted', loaded_at = null where id = any(${bundles})`,
    );
    await readEverythingNext(tx);
    return { keptCandidacies };
  });
}
