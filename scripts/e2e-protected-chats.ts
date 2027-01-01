// Opens the private chats of the running end-to-end stack, or turns their switch off again:
//   tsx scripts/e2e-protected-chats.ts [--close]
// It writes to the stack's own local database and to no other.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { stackDatabaseUrl } from './e2e-stack.ts';
import { run } from './lib/exec.ts';
import { repoRoot } from './lib/repo-root.ts';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The switch of private chats and the one of messages, both on or both off. Off, they stop nothing in a
 * server that has one private chat: it stays open, and takes no ordinary words between two people.
 */
export function switchesSql(isOpen: boolean): string {
  const values = [`('protected_chats', ${String(isOpen)})`, `('dms_open', ${String(isOpen)})`].join(
    ', ',
  );
  return `insert into app_flags (key, enabled) values ${values}
          on conflict (key) do update set enabled = excluded.enabled, updated_at = now()`;
}

/** What psql is called with; anything but `--close` is refused. */
export function switchArgs(argv: readonly string[], base: Env): string[] {
  if (argv.some((arg) => arg !== '--close')) {
    throw new Error('usage: tsx scripts/e2e-protected-chats.ts [--close]');
  }
  const sql = switchesSql(!argv.includes('--close'));
  return [stackDatabaseUrl('seeded', base), '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-c', sql];
}

async function main(): Promise<number> {
  const { PATH = '', HOME = '' } = process.env;
  const { code } = await run('psql', switchArgs(process.argv.slice(2), process.env), {
    cwd: repoRoot(),
    env: { PATH, HOME },
    inherit: true,
  });
  return code;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
