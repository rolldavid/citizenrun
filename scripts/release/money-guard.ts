// The release guard of CTL-113 (INV-83; D-577), run before every `eas submit` and every
// production `eas update`:
//   pnpm release:money-guard submit --review-notes <path>
//   pnpm release:money-guard update --runtime <version>
// It reads the commit's tree (HEAD), never the working directory. Once the tree holds
// `apps/mobile/src/features/funding/`, a submission needs review notes with the money section and a
// production update needs `release/money-binary.json` to name its runtime. Prints one line with the
// mode and the reason; exits 0 when it allows, 1 when it refuses, 2 on a usage error.
import { readFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { run } from '../lib/exec.ts';

export type GuardMode =
  { mode: 'submit'; reviewNotesPath: string } | { mode: 'update'; runtime: string };
export type GuardFacts = {
  treeHasFunding: boolean;
  reviewNotes: string | null;
  approvedRuntimeVersion: string | null;
};
export type GuardVerdict = {
  allowed: boolean;
  reason:
    | 'no_money_screens'
    | 'notes_have_money_section'
    | 'notes_lack_money_section'
    | 'notes_missing'
    | 'runtime_approved'
    | 'runtime_not_approved'
    | 'release_file_invalid';
};

/** The folder whose presence in the commit's tree means the binary carries money screens. */
export const FUNDING_FOLDER = 'apps/mobile/src/features/funding';
/** The release file: the store-approved runtime version, or null before approval. */
export const RELEASE_FILE = 'release/money-binary.json';

const USAGE =
  'usage: pnpm release:money-guard submit --review-notes <path> | update --runtime <version>';

/** The release file's strict shape. */
export const MoneyBinarySchema = z.strictObject({
  approvedRuntimeVersion: z.string().min(1).nullable(),
});

const MONEY_HEADING = '## Funding';

/**
 * Pure: a line exactly `## Funding` followed by at least one non-empty line before the next `## `
 * heading or the end of the file.
 */
export function hasMoneySection(markdown: string): boolean {
  const lines = markdown.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i] !== MONEY_HEADING) {
      continue;
    }
    for (let j = i + 1; j < lines.length; j += 1) {
      const line = lines[j] ?? '';
      if (line.startsWith('## ')) {
        break;
      }
      if (line.trim() !== '') {
        return true;
      }
    }
  }
  return false;
}

/** Pure: the verdict for one mode on the facts read from the commit. */
export function decide(mode: GuardMode, facts: GuardFacts): GuardVerdict {
  if (!facts.treeHasFunding) {
    return { allowed: true, reason: 'no_money_screens' };
  }
  if (mode.mode === 'submit') {
    if (facts.reviewNotes === null) {
      return { allowed: false, reason: 'notes_missing' };
    }
    return hasMoneySection(facts.reviewNotes)
      ? { allowed: true, reason: 'notes_have_money_section' }
      : { allowed: false, reason: 'notes_lack_money_section' };
  }
  return facts.approvedRuntimeVersion !== null && facts.approvedRuntimeVersion === mode.runtime
    ? { allowed: true, reason: 'runtime_approved' }
    : { allowed: false, reason: 'runtime_not_approved' };
}

/** The mode of a command line, or null for a usage error. */
export function parseMode(argv: readonly string[]): GuardMode | null {
  const [mode, flag, value, ...rest] = argv;
  if (rest.length > 0 || value === undefined || value === '' || value.startsWith('--')) {
    return null;
  }
  if (mode === 'submit' && flag === '--review-notes') {
    return { mode: 'submit', reviewNotesPath: value };
  }
  if (mode === 'update' && flag === '--runtime') {
    return { mode: 'update', runtime: value };
  }
  return null;
}

/** Thrown when git cannot read the commit's tree. */
export class GuardGitError extends Error {
  override readonly name = 'GuardGitError';
}

/** The environment for git, without variables that would point it at another repository. */
const GIT_LOCATION = new Set(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']);

function gitEnv(): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !GIT_LOCATION.has(name)),
  );
}

async function treeHasFunding(cwd: string): Promise<boolean> {
  const result = await run('git', ['ls-tree', '-d', '--name-only', 'HEAD', '--', FUNDING_FOLDER], {
    cwd,
    env: gitEnv(),
  });
  if (result.code !== 0) {
    throw new GuardGitError('git could not read the commit tree');
  }
  return result.stdout.split('\n').some((line) => line.trim() === FUNDING_FOLDER);
}

/** The release file as the commit holds it; undefined when it is absent or invalid. */
async function approvedRuntime(cwd: string): Promise<string | null | undefined> {
  const result = await run('git', ['show', `HEAD:${RELEASE_FILE}`], { cwd, env: gitEnv() });
  if (result.code !== 0) {
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(result.stdout);
  } catch {
    return undefined;
  }
  const parsed = MoneyBinarySchema.safeParse(value);
  return parsed.success ? parsed.data.approvedRuntimeVersion : undefined;
}

async function readNotes(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

/** Runs the guard in the repository at `cwd`; returns the exit code. */
export async function main(argv: readonly string[], cwd: string): Promise<number> {
  const mode = parseMode(argv);
  if (mode === null) {
    console.error(USAGE);
    return 2;
  }
  const hasFunding = await treeHasFunding(cwd);
  let verdict: GuardVerdict;
  if (!hasFunding) {
    verdict = decide(mode, {
      treeHasFunding: false,
      reviewNotes: null,
      approvedRuntimeVersion: null,
    });
  } else if (mode.mode === 'submit') {
    // A submission never reads the release file.
    const path = isAbsolute(mode.reviewNotesPath)
      ? mode.reviewNotesPath
      : resolve(cwd, mode.reviewNotesPath);
    verdict = decide(mode, {
      treeHasFunding: true,
      reviewNotes: await readNotes(path),
      approvedRuntimeVersion: null,
    });
  } else {
    const approved = await approvedRuntime(cwd);
    verdict =
      approved === undefined
        ? { allowed: false, reason: 'release_file_invalid' }
        : decide(mode, {
            treeHasFunding: true,
            reviewNotes: null,
            approvedRuntimeVersion: approved,
          });
  }
  console.log(
    `money-guard ${mode.mode}: ${verdict.allowed ? 'allowed' : 'refused'} ${verdict.reason}`,
  );
  return verdict.allowed ? 0 : 1;
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2), process.cwd());
  } catch (error) {
    console.error(`money-guard: ${error instanceof Error ? error.message : 'failed'}`);
    process.exitCode = 1;
  }
}
