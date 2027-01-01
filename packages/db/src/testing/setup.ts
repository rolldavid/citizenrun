import { sql } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';
import { KEEP_TABLES } from './keep-tables.ts';
import { captureLogs } from './logs.ts';
import { clearScanRegistrations, scanForLeaks } from './scan.ts';
import { resetDistrictOrdinal, resetSequence } from './sequence.ts';
import { closeStorage } from './storage.ts';
import {
  KEPT_ROWS_SCHEMA,
  closeWorker,
  createTestBoss,
  ensureWorkerDatabase,
  getTestDb,
} from './worker.ts';
import type { Db } from '../client.ts';
import { writeRestoreMark } from '../restore-mark.ts';

// The per-file setup of the database harness (TEST-harness-db).

let resetBoss: PgBoss | null = null;

/** The migration's `state_rules` rows, read once per file: every column as JSON, and the codes. */
type KeptStateRules = { rows: string; states: readonly string[] };

let keptStateRules: KeptStateRules | null = null;

async function readKeptStateRules(db: Db): Promise<KeptStateRules> {
  const kept = sql.identifier(KEPT_ROWS_SCHEMA);
  const [found] = await db.execute<{ rows: string; states: string[] }>(
    sql`select coalesce(jsonb_agg(k order by k.state), '[]'::jsonb)::text as rows,
               coalesce(array_agg(k.state::text order by k.state), '{}') as states
        from ${kept}.state_rules k`,
    'objects',
  );
  if (found === undefined || found.states.length === 0) {
    throw new Error('The clone holds no kept state_rules rows.');
  }
  return { rows: found.rows, states: found.states };
}

// Puts `state_rules` back to the migration's rows, every column, deletes every other row (a
// truncate of `users` cascades into it through `updated_by`), then adds the fixture state `ZZ`
// with the column defaults (TEST-harness-db). No rule value is written here.
async function restoreStateRules(db: Db): Promise<void> {
  keptStateRules ??= await readKeptStateRules(db);
  const { rows, states } = keptStateRules;
  await db.execute(
    sql`insert into state_rules
          (state, signup, age_method, candidate_tools, updated_by, updated_at, created_at)
        select state, signup, age_method, candidate_tools, updated_by, updated_at, created_at
        from jsonb_populate_recordset(null::state_rules, ${rows}::jsonb)
        on conflict (state) do update set
          signup = excluded.signup,
          age_method = excluded.age_method,
          candidate_tools = excluded.candidate_tools,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at,
          created_at = excluded.created_at`,
  );
  await db.execute(
    sql`delete from state_rules where state::text <> all(${sql.param(states)}::text[])`,
  );
  await db.execute(sql`insert into state_rules (state) values ('ZZ')`);
}

/** The migration's `app_flags` rows, read once per file: every column as JSON, and the keys. */
type KeptAppFlags = { rows: string; keys: readonly string[] };

let keptAppFlags: KeptAppFlags | null = null;

async function readKeptAppFlags(db: Db): Promise<KeptAppFlags> {
  const kept = sql.identifier(KEPT_ROWS_SCHEMA);
  const [found] = await db.execute<{ rows: string; keys: string[] }>(
    sql`select coalesce(jsonb_agg(k order by k.key), '[]'::jsonb)::text as rows,
               coalesce(array_agg(k.key order by k.key), '{}') as keys
        from ${kept}.app_flags k`,
    'objects',
  );
  if (found === undefined || found.keys.length === 0) {
    throw new Error('The clone holds no kept app_flags rows.');
  }
  return { rows: found.rows, keys: found.keys };
}

// Puts every `app_flags` row back to the migration's row, every column, and deletes any row whose
// key the migration did not insert (a truncate of `users` cascades into it through `updated_by`),
// so tests and the seed that turn a switch leave nothing behind (TEST-harness-db). No flag value
// is written here.
async function restoreAppFlags(db: Db): Promise<void> {
  keptAppFlags ??= await readKeptAppFlags(db);
  const { rows, keys } = keptAppFlags;
  await db.execute(
    sql`insert into app_flags (key, enabled, message, updated_by, updated_at, created_at)
        select key, enabled, message, updated_by, updated_at, created_at
        from jsonb_populate_recordset(null::app_flags, ${rows}::jsonb)
        on conflict (key) do update set
          enabled = excluded.enabled,
          message = excluded.message,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at,
          created_at = excluded.created_at`,
  );
  await db.execute(sql`delete from app_flags where key <> all(${sql.param(keys)}::text[])`);
}

/** The migration's `record_scope_rules` rows, read once per file: every column as JSON, and the scopes. */
type KeptScopeRules = { rows: string; scopes: readonly string[] };

let keptScopeRules: KeptScopeRules | null = null;

async function readKeptScopeRules(db: Db): Promise<KeptScopeRules> {
  const kept = sql.identifier(KEPT_ROWS_SCHEMA);
  const [found] = await db.execute<{ rows: string; scopes: string[] }>(
    sql`select coalesce(jsonb_agg(k order by k.scope), '[]'::jsonb)::text as rows,
               coalesce(array_agg(k.scope order by k.scope), '{}') as scopes
        from ${kept}.record_scope_rules k`,
    'objects',
  );
  if (found === undefined || found.scopes.length === 0) {
    throw new Error('The clone holds no kept record_scope_rules rows.');
  }
  return { rows: found.rows, scopes: found.scopes };
}

// Puts every `record_scope_rules` row back to the migration's row, every column, and deletes any
// row whose scope the migration did not insert (a truncate of `users` cascades into it through
// `updated_by`), so tests and the seed that turn a scope leave nothing behind (TEST-harness-db).
// No rule value is written here.
async function restoreScopeRules(db: Db): Promise<void> {
  keptScopeRules ??= await readKeptScopeRules(db);
  const { rows, scopes } = keptScopeRules;
  await db.execute(
    sql`insert into record_scope_rules (scope, lists, directions, updated_by, updated_at, created_at)
        select scope, lists, directions, updated_by, updated_at, created_at
        from jsonb_populate_recordset(null::record_scope_rules, ${rows}::jsonb)
        on conflict (scope) do update set
          lists = excluded.lists,
          directions = excluded.directions,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at,
          created_at = excluded.created_at`,
  );
  await db.execute(
    sql`delete from record_scope_rules where scope <> all(${sql.param(scopes)}::text[])`,
  );
}

/**
 * Empties this worker's database before a test: truncates, restarting its identity, every
 * application table of schema `public` not in KEEP_TABLES that holds a row or whose identity has
 * advanced (extension tables such as PostGIS's `spatial_ref_sys` are not application tables),
 * deletes every pg-boss job, restarts the factory sequence and the district ordinal of the
 * fixture geometry, clears the log capture, forgets the registered scan values and sources, and
 * restores `app_flags` to the migration's rows, `state_rules` to the migration's rows plus the
 * fixture state `ZZ`, and `record_scope_rules` to the migration's rows. The worker counts as having
 * compared the mark of the database, so that the switches of private chats say what their rows hold.
 */
export async function resetDb(): Promise<void> {
  const db = getTestDb();
  const tables = await db.execute<{ name: string; sequenceUsed: boolean }>(
    sql`select c.relname as name,
               exists (
                 select 1 from pg_depend d
                 join pg_class s on s.oid = d.objid
                 where d.classid = 'pg_class'::regclass and d.refobjid = c.oid
                   and d.deptype in ('a', 'i')
                   and case when s.relkind = 'S' then pg_sequence_last_value(s.oid) end is not null
               ) as "sequenceUsed"
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public'
          and c.relkind in ('r', 'p')
          and not c.relispartition
          and not exists (
            select 1 from pg_depend d
            where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e'
          )
        order by c.relname`,
    'objects',
  );
  const keep = new Set(KEEP_TABLES);
  const candidates = tables.filter((table) => !keep.has(table.name));
  // A truncate gives every table, index and sequence it names a new file, which the next
  // checkpoint must sync, and every DROP DATABASE waits for an immediate checkpoint. Only a table
  // that holds a row or whose identity has advanced is truncated; the rest are already as a
  // truncate would leave them.
  const unknown = candidates.filter((table) => !table.sequenceUsed);
  const holding =
    unknown.length === 0
      ? []
      : await db.execute<{ name: string }>(
          sql.join(
            unknown.map(
              (table) =>
                sql`select ${table.name}::text as name where exists (select 1 from ${sql.identifier('public')}.${sql.identifier(table.name)})`,
            ),
            sql` union all `,
          ),
          'objects',
        );
  const holdingNames = new Set(holding.map((row) => row.name));
  const truncated = candidates
    .filter((table) => table.sequenceUsed || holdingNames.has(table.name))
    .map((table) => table.name);
  if (truncated.length > 0) {
    const list = sql.join(
      truncated.map((name) => sql`${sql.identifier('public')}.${sql.identifier(name)}`),
      sql`, `,
    );
    await db.execute(sql`truncate ${list} restart identity cascade`);
  }
  resetBoss ??= await createTestBoss();
  // The privacy scan of the previous test has already read these rows (TEST-harness-db).
  await resetBoss.deleteAllJobs();
  resetSequence();
  resetDistrictOrdinal();
  captureLogs().clear();
  clearScanRegistrations();
  await restoreAppFlags(db);
  await restoreStateRules(db);
  await restoreScopeRules(db);
  await db.execute(sql`delete from restore_mark`);
  await writeRestoreMark(db, 0);
}

beforeAll(async () => {
  await ensureWorkerDatabase();
});

beforeEach(async () => {
  await resetDb();
});

afterEach(async () => {
  await scanForLeaks(getTestDb());
});

afterAll(async () => {
  resetBoss = null;
  closeStorage();
  await closeWorker();
});
