// Opens the private chats of the running end-to-end stack, or turns their switch off again:
//   tsx scripts/e2e-protected-chats.ts [--passkeys | --groups | --close]
// It writes to the stack's own local database and to no other. The server reads its switches again
// after half a minute.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { stackDatabaseUrl } from './e2e-stack.ts';
import { run } from './lib/exec.ts';
import { repoRoot } from './lib/repo-root.ts';

type Env = Readonly<Record<string, string | undefined>>;

/**
/**
 * The switch of private chats and the one of messages, both on or both off. Off, they stop nothing in a
 * server that has one private chat: it stays open, and takes no ordinary words between two people.
 * `hasPasskeys`: a passkey keeps the chats as well. `hasGroups`: groups are private too, and stay so from the
 * first one on.
 */
export function switchesSql(
  isOpen: boolean,
  { hasPasskeys = false, hasGroups = false }: { hasPasskeys?: boolean; hasGroups?: boolean } = {},
): string {
  const values = [
    `('protected_chats', ${String(isOpen)})`,
    `('dms_open', ${String(isOpen)})`,
    `('protected_recovery', ${String(hasPasskeys)})`,
    `('protected_groups', ${String(hasGroups)})`,
  ].join(', ');
  return `insert into app_flags (key, enabled) values ${values}
          on conflict (key) do update set enabled = excluded.enabled, updated_at = now()`;
}

/** What psql is called with; anything but one of the two words is refused. */
export function switchArgs(argv: readonly string[], base: Env): string[] {
  const [word, ...others] = argv;
  if (others.length > 0 || ![undefined, '--close', '--passkeys', '--groups'].includes(word)) {
    throw new Error('usage: tsx scripts/e2e-protected-chats.ts [--passkeys | --groups | --close]');
  }
  const sql = switchesSql(word !== '--close', {
    hasPasskeys: word === '--passkeys',
    hasGroups: word === '--groups',
  });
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
