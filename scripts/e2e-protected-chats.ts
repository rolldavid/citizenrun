// Turns the private chats of the running end-to-end stack into encrypted ones, or closes them again:
//   tsx scripts/e2e-protected-chats.ts [--passkeys | --close]
// It writes to the stack's own local database and to no other. The server reads its switches again
// after half a minute.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { stackDatabaseUrl } from './e2e-stack.ts';
import { run } from './lib/exec.ts';
import { repoRoot } from './lib/repo-root.ts';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The switches as they are to stand; `hasPasskeys`: a passkey keeps the chats as well. Closed, private chats are paused: a server that has had them
 * open once takes no ordinary words between two people any more.
 */
export function switchesSql(isOpen: boolean, hasPasskeys = false): string {
  const values = [
    `('protected_chats', ${String(isOpen)})`,
    `('dms_open', true)`,
    `('protected_recovery', ${String(hasPasskeys)})`,
  ].join(', ');
  return `insert into app_flags (key, enabled) values ${values}
          on conflict (key) do update set enabled = excluded.enabled, updated_at = now()`;
}

/** What psql is called with; anything but one of the two words is refused. */
export function switchArgs(argv: readonly string[], base: Env): string[] {
  const [word, ...others] = argv;
  if (others.length > 0 || ![undefined, '--close', '--passkeys'].includes(word)) {
    throw new Error('usage: tsx scripts/e2e-protected-chats.ts [--passkeys | --close]');
  }
  const sql = switchesSql(word !== '--close', word === '--passkeys');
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
