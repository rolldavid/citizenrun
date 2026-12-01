import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import {
  beforeObject,
  columnType,
  loaderColumnNames,
  rowKeyObject,
  stagedValue,
} from './columns.ts';

// The forms step of PIPE-loader (T-forms "Load behaviour"): upsert by id, delete the forms the file
// no longer has, one bundle_changes row per insert, update and delete. Run inside the upsert
// transaction, after the other tables; the PDFs were copied to `media` by the asset step before it.

const id = (name: string): SQL => sql`${sql.identifier(name)}`;

function list(items: readonly SQL[]): SQL {
  return sql.join([...items], sql`, `);
}

/** Upserts the staged forms and deletes live forms the file no longer has; writes bundle_changes. Full bundles with a forms file only. */
export async function applyForms(
  tx: Tx,
  bundleId: string,
): Promise<{ rows: number; inserted: number; updated: number; deleted: number }> {
  const b = sql`${bundleId}::uuid`;
  const columns = loaderColumnNames('forms');
  const values: Readonly<Record<string, SQL>> = {
    jurisdiction_id: sql`j.id`,
    object_key: sql`'civic/forms/' || (s.data ->> 'sha256') || '.pdf'`,
  };
  const select = list(
    columns.map(
      (name) =>
        sql`${values[name] ?? stagedValue('s', name, columnType('forms', name))} as ${id(name)}`,
    ),
  );
  const all = list(columns.map(id));
  const set = list(columns.map((name) => sql`${id(name)} = excluded.${id(name)}`));
  const live = list(columns.map((name) => sql`f.${id(name)}`));
  const incoming = list(columns.map((name) => sql`excluded.${id(name)}`));
  // index: bundle_rows_key; jurisdictions_source_key_key; forms_pkey
  const [upserted] = await tx.execute<{ inserted: number; updated: number }>(
    sql`with src as (
          select s.id, ${select}
          from staging.bundle_rows s
          left join jurisdictions j on j.source_key = s.data ->> 'jurisdiction_key'
          where s.bundle_id = ${b} and s.file = 'forms'),
        prior as (select f.* from forms f join src on src.id = f.id),
        up as (
          insert into forms as f (id, ${all})
          select id, ${all} from src
          on conflict (id) do update set ${set}
          where (${live}) is distinct from (${incoming})
          returning f.id, (f.xmax = 0) as inserted),
        changed as (
          insert into bundle_changes (bundle_id, table_name, row_key, op, before)
          select ${b}, 'forms', ${rowKeyObject('forms', 'up')},
                 case when up.inserted then 'insert' else 'update' end,
                 case when up.inserted then null else ${beforeObject('forms', 'prior')} end
          from up left join prior on prior.id = up.id
          returning op)
        select (count(*) filter (where op = 'insert'))::int as inserted,
               (count(*) filter (where op = 'update'))::int as updated
        from changed`,
    'objects',
  );
  // index: forms_pkey; bundle_rows_key
  const [deleted] = await tx.execute<{ deleted: number }>(
    sql`with gone as (
          delete from forms f
          where not exists (select 1 from staging.bundle_rows s
                            where s.bundle_id = ${b} and s.file = 'forms' and s.source_key = f.source_key)
          returning f.*),
        changed as (
          insert into bundle_changes (bundle_id, table_name, row_key, op, before)
          select ${b}, 'forms', ${rowKeyObject('forms', 'gone')}, 'delete', ${beforeObject('forms', 'gone')}
          from gone
          returning op)
        select count(*)::int as deleted from changed`,
    'objects',
  );
  // index: bundle_rows_key
  const [staged] = await tx.execute<{ rows: number }>(
    sql`select count(*)::int as rows from staging.bundle_rows where bundle_id = ${b} and file = 'forms'`,
    'objects',
  );
  return {
    rows: staged?.rows ?? 0,
    inserted: upserted?.inserted ?? 0,
    updated: upserted?.updated ?? 0,
    deleted: deleted?.deleted ?? 0,
  };
}
