// The record journey's state changes on the seeded end-to-end database (TEST-e2e-record):
//   tsx scripts/e2e-record-state.ts scope-rule <scope>
//   tsx scripts/e2e-record-state.ts directions <scope> on|off
//   tsx scripts/e2e-record-state.ts close-report <report id>
//   tsx scripts/e2e-record-state.ts sample-votes on|off   made-up votes, for a seed that holds none
//   tsx scripts/e2e-record-state.ts sample-money on|off   made-up money of a made-up person, the same
// The public API has no admin route (D-801): on the seeded stack these writes stand in for the
// owner's switch and an admin's decision, as the seed's own turn-on does (D-577 item 3). Each
// command runs in one transaction and prints one JSON line. The database is the seeded stack's,
// or the one `DATABASE_URL` names when the caller sets it; any database but citizenrun_e2e is
// refused before a connection is made. Test tooling only: no app or worker code imports it.
// Importing this file starts nothing.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDb, createPool } from '@citizenrun/db';
// Read by itself, since the entry point of the test harness needs a test runner round it.
import { insertMoneySurfaceFixture } from '../packages/db/src/testing/money-surface-fixture.ts';
import { nextSequence } from '../packages/db/src/testing/sequence.ts';
import { insertSampleVotes, SAMPLE_VOTER } from './e2e-sample-votes.ts';
import { stackDatabaseName, stackEnv } from './e2e-stack.ts';

const USAGE =
  'usage: tsx scripts/e2e-record-state.ts scope-rule <scope> | directions <scope> on|off | close-report <report id> | sample-votes on|off | sample-money on|off';
const SCOPE = /^(US|[A-Z]{2})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Env = Readonly<Record<string, string | undefined>>;

export type RecordStateCommand =
  | { kind: 'scope-rule'; scope: string }
  | { kind: 'directions'; scope: string; value: 'on' | 'off' }
  | { kind: 'close-report'; reportId: string }
  | { kind: 'sample-votes' | 'sample-money'; value: 'on' | 'off' };

/** Who has the made-up money: a name and an address that no real person has. */
const SAMPLE_MONEY_SLUG = 'fixture-moneyholder';
const SAMPLE_MONEY_AFTER = 1000;

/** The command of the arguments, or null for anything else. */
export function parseRecordStateArgs(argv: readonly string[]): RecordStateCommand | null {
  const [command, first, second] = argv;
  if (command === 'scope-rule' && argv.length === 2 && first !== undefined && SCOPE.test(first)) {
    return { kind: 'scope-rule', scope: first };
  }
  if (
    command === 'directions' &&
    argv.length === 3 &&
    first !== undefined &&
    SCOPE.test(first) &&
    (second === 'on' || second === 'off')
  ) {
    return { kind: 'directions', scope: first, value: second };
  }
  if (command === 'close-report' && argv.length === 2 && first !== undefined && UUID.test(first)) {
    return { kind: 'close-report', reportId: first };
  }
  if (
    (command === 'sample-votes' || command === 'sample-money') &&
    argv.length === 2 &&
    (first === 'on' || first === 'off')
  ) {
    return { kind: command, value: first };
  }
  return null;
}

/** The database the script writes: the caller's `DATABASE_URL` when set, else the seeded stack's. */
export function recordStateDatabaseUrl(base: Env): string {
  const given = base.DATABASE_URL;
  if (given !== undefined && given !== '') {
    return given;
  }
  const url = stackEnv({ mode: 'seeded', role: 'api', base, reviewCode: null }).DATABASE_URL;
  if (url === undefined) {
    throw new Error('the stack environment has no DATABASE_URL');
  }
  return url;
}

/** The database name a URL names, or null when it is not a URL. */
export function databaseNameOf(url: string): string | null {
  try {
    return decodeURIComponent(new URL(url).pathname.slice(1));
  } catch {
    return null;
  }
}

/** The scope rule row as printed. */
type ScopeRuleOut = { scope: string; lists: string; directions: string };

/** A failure the script reports on standard error with exit 1; never a row's contents. */
class Refusal extends Error {}

type Query = (
  text: string,
  values: readonly unknown[],
) => Promise<{ rows: readonly Record<string, unknown>[]; rowCount: number | null }>;

function scopeRuleOf(row: Record<string, unknown> | undefined): ScopeRuleOut {
  if (row === undefined) {
    throw new Refusal('no scope rule');
  }
  return {
    scope: String(row.scope),
    lists: String(row.lists),
    directions: String(row.directions),
  };
}

/** Runs one command's statements; resolves with the one value it prints. */
export async function runCommand(query: Query, command: RecordStateCommand): Promise<unknown> {
  switch (command.kind) {
    case 'scope-rule': {
      const { rows } = await query(
        'select scope, lists, directions from record_scope_rules where scope = $1',
        [command.scope],
      );
      return scopeRuleOf(rows[0]);
    }
    case 'directions': {
      // Directions turn on only where lists are on (record_scope_rules_order_check). updated_by
      // keeps its value and no admin_actions row is written, as the seed writes none.
      const { rows } = await query(
        `update record_scope_rules set directions = $2, updated_at = now()
         where scope = $1 and ($2 = 'off' or lists = 'on')
         returning scope, lists, directions`,
        [command.scope, command.value],
      );
      if (rows[0] === undefined) {
        throw new Refusal('no scope rule changed');
      }
      return scopeRuleOf(rows[0]);
    }
    case 'close-report': {
      // Upheld with no correction: no override is written and no 30-day guard is left on the
      // cited page; the report's hold is released.
      await query(
        `update record_holds set status = 'released', released_at = now(), release_reason = 'upheld'
         where report_id = $1 and status = 'active'`,
        [command.reportId],
      );
      const { rows } = await query(
        `update record_reports set status = 'upheld', decided_at = now()
         where id = $1 and status = 'open' returning id`,
        [command.reportId],
      );
      return { closed: rows.length > 0 };
    }
    case 'sample-votes': {
      await query(
        "update app_flags set enabled = $1, updated_at = now() where key = 'records_on'",
        [command.value === 'on'],
      );
      const { rows } = await query('select id, slug from people where name = $1 limit 1', [
        SAMPLE_VOTER,
      ]);
      if (rows[0] === undefined) {
        throw new Refusal('no sample votes');
      }
      return { id: String(rows[0].id), slug: String(rows[0].slug) };
    }
    case 'sample-money': {
      await query(
        "update app_flags set enabled = $1, updated_at = now() where key = 'funding_on'",
        [command.value === 'on'],
      );
      const { rows } = await query('select id, slug from people where slug = $1', [
        SAMPLE_MONEY_SLUG,
      ]);
      if (rows[0] === undefined) {
        throw new Refusal('no sample money');
      }
      return { id: String(rows[0].id), slug: String(rows[0].slug) };
    }
  }
}

/** The made-up votes, inserted once in the seeded stack's database and in no other. */
async function makeSampleVotes(pool: ReturnType<typeof createPool>, expected: string) {
  const { rows } = await pool.query<{ name: string; made: boolean }>(
    'select current_database() as name, exists (select 1 from people where name = $1) as made',
    [SAMPLE_VOTER],
  );
  if (rows[0]?.name === expected && !rows[0].made) {
    await insertSampleVotes(createDb(pool));
  }
}

/** The made-up money, inserted once in the seeded stack's database and in no other. */
async function makeSampleMoney(pool: ReturnType<typeof createPool>, expected: string) {
  const { rows } = await pool.query<{ name: string; made: boolean; reporter: string | null }>(
    `select current_database() as name, exists (select 1 from people where slug = $1) as made,
            (select id from users where handle = 'seed_user_01') as reporter`,
    [SAMPLE_MONEY_SLUG],
  );
  const [row] = rows;
  if (row?.name === expected && !row.made && row.reporter !== null) {
    const reported = { reporterId: row.reporter, note: 'Fixture record report' };
    // The made-up votes of another run of this script have the first numbers, and so their ids.
    while (nextSequence() < SAMPLE_MONEY_AFTER);
    await createDb(pool).transaction(async (tx) => {
      await insertMoneySurfaceFixture(tx, reported);
    });
  }
}

export async function main(argv: readonly string[], base: Env = process.env): Promise<number> {
  const command = parseRecordStateArgs(argv);
  if (command === null) {
    console.error(USAGE);
    return 2;
  }
  const url = recordStateDatabaseUrl(base);
  const expected = stackDatabaseName('seeded');
  if (databaseNameOf(url) !== expected) {
    console.error(`refused: not ${expected}`);
    return 1;
  }
  const pool = createPool(url, { max: 1, applicationName: 'e2e-record-state' });
  try {
    if (command.kind === 'sample-votes') {
      await makeSampleVotes(pool, expected);
    }
    if (command.kind === 'sample-money') {
      await makeSampleMoney(pool, expected);
    }
    const client = await pool.connect();
    try {
      await client.query('begin');
      const named = await client.query<{ name: string }>('select current_database() as name');
      if (named.rows[0]?.name !== expected) {
        await client.query('rollback');
        console.error(`refused: not ${expected}`);
        return 1;
      }
      const query: Query = async (text, values) => {
        const result = await client.query<Record<string, unknown>>(text, [...values]);
        return { rows: result.rows, rowCount: result.rowCount };
      };
      let out: unknown;
      try {
        out = await runCommand(query, command);
      } catch (error) {
        await client.query('rollback');
        if (error instanceof Refusal) {
          console.error(error.message);
          return 1;
        }
        throw error;
      }
      await client.query('commit');
      console.log(JSON.stringify(out));
      return 0;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exit(await main(process.argv.slice(2)));
}
