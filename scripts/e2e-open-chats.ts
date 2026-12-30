// Opens the chats of the running end-to-end stack, or closes them again, with the tool that opens
// them on staging:
//   tsx scripts/e2e-open-chats.ts [--close]
// The seed keeps discussions and groups closed, as they are where nobody has opened them, and the
// journeys that need them open call this. It reaches the stack's own local database and no other.
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stackEnv } from './e2e-stack.ts';
import { run } from './lib/exec.ts';
import { repoRoot } from './lib/repo-root.ts';

type Env = Readonly<Record<string, string | undefined>>;

const TOOL = 'apps/worker/dist/open-chats.js';

/**
 * The stack's worker environment under the name the tool runs for. The added values are made up: the
 * tool reads the database alone and calls nothing outside.
 */
export function openChatsEnv(base: Env): Record<string, string> {
  return {
    ...stackEnv({ mode: 'seeded', role: 'worker', base, reviewCode: null }),
    APP_ENV: 'staging',
    RAILWAY_ENVIRONMENT_NAME: 'staging',
    PUBLIC_URL: 'https://staging.example.test',
    ADMIN_URL: 'https://admin.example.test',
    AI_BUDGET_USD: '1',
    ANTHROPIC_API_KEY: 'sk-ant-fixture-not-a-key',
    EMAIL_FROM: 'notices@example.test',
    EXPO_ACCESS_TOKEN: 'fixture'.repeat(6),
    RESEND_API_KEY: `re_${'fixture'.repeat(6)}`,
  };
}

/** The tool's arguments; anything but `--close` is refused. */
export function openChatsArgs(argv: readonly string[]): string[] {
  if (argv.some((arg) => arg !== '--close')) {
    throw new Error('usage: tsx scripts/e2e-open-chats.ts [--close]');
  }
  return ['--environment', 'staging', ...argv];
}

async function main(): Promise<number> {
  const root = repoRoot();
  const args = openChatsArgs(process.argv.slice(2));
  const { code } = await run(process.execPath, [join(root, TOOL), ...args], {
    cwd: root,
    env: openChatsEnv(process.env),
    inherit: true,
  });
  return code;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
