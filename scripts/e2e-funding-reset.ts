// The funding journey's cleanup on the seeded end-to-end database (TEST-e2e-funding):
//   tsx scripts/e2e-funding-reset.ts --report <id> [--report <id> ...]
// Deletes the record reports a run of the journey sent, and their holds, in one transaction. It
// refuses any database but citizenrun_e2e, and any report that does not exist or was not sent by
// one of the journey's four users. It touches no other row and no other table, and prints only
// counts. The public journey has no route to undo its own reports (D-801).
// Importing this file starts nothing.
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SEED_USER_IDS } from '../packages/db/src/seed/ids.ts';
import { repoRoot } from './lib/repo-root.ts';
import { stackDatabaseName, stackDatabaseUrl } from './e2e-stack.ts';

const USAGE = 'usage: tsx scripts/e2e-funding-reset.ts --report <id> [--report <id> ...]';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** The only variables of the calling shell psql receives. */
const PASSED_THROUGH = ['PATH', 'HOME', 'TMPDIR', 'TZ', 'LANG'] as const;

/** The journey's four users, one per Playwright project: the only reporters it may clean up after. */
export const JOURNEY_REPORTERS: readonly string[] = [
  SEED_USER_IDS['25'],
  SEED_USER_IDS['26'],
  SEED_USER_IDS['27'],
  SEED_USER_IDS['28'],
];

/** The lines psql prints for each outcome; nothing else of the database is printed. */
const MARK = {
  database: 'refused-database',
  report: 'refused-report',
  done: 'deleted',
} as const;

type Env = Readonly<Record<string, string | undefined>>;

/** The report ids of the arguments, or null for anything but `--report <uuid>` pairs. */
export function parseResetArgs(argv: readonly string[]): string[] | null {
  const ids: string[] = [];
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (flag !== '--report' || value === undefined || !UUID.test(value)) {
      return null;
    }
    ids.push(value);
  }
  return ids.length === 0 ? null : [...new Set(ids)];
}

/** A Postgres array literal of uuids already checked against UUID. */
function uuidArray(ids: readonly string[]): string {
  return `{${ids.join(',')}}`;
}

/**
 * The psql script: in one transaction, it checks the database's name, locks the named reports,
 * and deletes their holds and then the reports only when every one exists and was sent by one of
 * the journey's users; otherwise it rolls back. `ids`, `reporters`, `n` and `dbname` are psql
 * variables, quoted by psql itself.
 */
export function resetScript(): string {
  return [
    'begin;',
    `select current_database() = :'dbname' as right_db \\gset`,
    '\\if :right_db',
    `  select count(*) as locked from (select 1 from record_reports where id = any(:'ids'::uuid[]) for update) l \\gset`,
    `  select count(*) = :n as allowed from record_reports where id = any(:'ids'::uuid[]) and reporter_id = any(:'reporters'::uuid[]) \\gset`,
    '  \\if :allowed',
    `    with gone as (delete from record_holds where report_id = any(:'ids'::uuid[]) returning 1) select count(*) as holds from gone \\gset`,
    `    with gone as (delete from record_reports where id = any(:'ids'::uuid[]) returning 1) select count(*) as reports from gone \\gset`,
    '    commit;',
    `    \\echo ${MARK.done} :holds :reports`,
    '  \\else',
    '    rollback;',
    `    \\echo ${MARK.report}`,
    '  \\endif',
    '\\else',
    '  rollback;',
    `  \\echo ${MARK.database}`,
    '\\endif',
    '',
  ].join('\n');
}

/** Runs psql with `script` on its standard input; resolves with its exit code and output. */
function psqlWithInput(
  args: readonly string[],
  script: string,
  options: { cwd: string; env: Readonly<Record<string, string>> },
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn('psql', args, {
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      cwd: options.cwd,
      env: options.env,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      resolvePromise({
        code: code ?? 1,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      });
    });
    child.stdin.end(script);
  });
}

function passedThrough(base: Env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of PASSED_THROUGH) {
    const value = base[name];
    if (value !== undefined) {
      env[name] = value;
    }
  }
  return env;
}

export async function main(argv: readonly string[], base: Env = process.env): Promise<number> {
  const ids = parseResetArgs(argv);
  if (ids === null) {
    console.error(USAGE);
    return 2;
  }
  const expected = stackDatabaseName('seeded');
  const url = stackDatabaseUrl('seeded', base);
  if (decodeURIComponent(new URL(url).pathname.slice(1)) !== expected) {
    console.error('refused: database');
    return 1;
  }
  const result = await psqlWithInput(
    [
      url,
      '-X',
      '-q',
      '-A',
      '-t',
      '-v',
      'ON_ERROR_STOP=1',
      '-v',
      `dbname=${expected}`,
      '-v',
      `ids=${uuidArray(ids)}`,
      '-v',
      `reporters=${uuidArray(JOURNEY_REPORTERS)}`,
      '-v',
      `n=${String(ids.length)}`,
      '-f',
      '-',
    ],
    resetScript(),
    { cwd: repoRoot(), env: passedThrough(base) },
  );
  if (result.code !== 0) {
    // psql's own message names a statement, never a row's contents.
    console.error(`psql failed: ${result.stderr.trim()}`);
    return 1;
  }
  const out = result.stdout.trim().split('\n').at(-1) ?? '';
  if (out === MARK.database) {
    console.error('refused: database');
    return 1;
  }
  if (out === MARK.report) {
    console.error('refused: report');
    return 1;
  }
  const done = /^deleted (\d+) (\d+)$/.exec(out);
  if (done === null) {
    console.error('psql gave no count');
    return 1;
  }
  console.log(`record_holds deleted: ${done[1] ?? ''}`);
  console.log(`record_reports deleted: ${done[2] ?? ''}`);
  return 0;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exit(await main(process.argv.slice(2)));
}
