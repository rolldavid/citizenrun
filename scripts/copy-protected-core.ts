import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROTECTED_CORE_FILES, PROTECTED_CORE_URL_BASE } from '@citizenrun/shared';
import { repoRoot } from './lib/repo-root.ts';

const SUMS = 'SHA256SUMS';
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** What is wrong with the files in `dir`: each against its checksum, and the list against the folder's name. */
export function protectedCoreProblems(dir: string, urlBase: string): string[] {
  if (!existsSync(join(dir, SUMS))) {
    return [`${SUMS} is missing`];
  }
  const list = readFileSync(join(dir, SUMS));
  const problems: string[] = [];
  const version = sha256(list).slice(0, 16);
  if (!urlBase.endsWith(`/${version}`)) {
    problems.push(`the files belong into the folder ${version}, not into ${urlBase}`);
  }
  const sums = new Map(
    list
      .toString('utf8')
      .trim()
      .split('\n')
      .map((line) => line.split(/\s+/))
      .map(([sum = '', name = '']) => [name, sum]),
  );
  for (const name of PROTECTED_CORE_FILES) {
    const path = join(dir, name);
    if (!existsSync(path)) {
      problems.push(`${name} is missing`);
    } else if (sha256(readFileSync(path)) !== sums.get(name)) {
      problems.push(`${name} is not the file of the checksum`);
    }
  }
  return problems;
}

/**
 * Copies the files that encrypt private messages into the web app's public folder, under the name that
 * changes with them. Copies nothing when one of them is not the file it should be.
 */
export function copyProtectedCore(sourceDir: string, publicDir: string): string[] {
  const problems = protectedCoreProblems(sourceDir, PROTECTED_CORE_URL_BASE);
  if (problems.length === 0) {
    const targetDir = join(publicDir, PROTECTED_CORE_URL_BASE);
    mkdirSync(targetDir, { recursive: true });
    for (const name of PROTECTED_CORE_FILES) {
      copyFileSync(join(sourceDir, name), join(targetDir, name));
    }
  }
  return problems;
}

export function main(): number {
  const root = repoRoot();
  const source = join(root, 'vendor/protected-core-web');
  const problems = copyProtectedCore(source, join(root, 'apps/mobile/public'));
  for (const problem of problems) {
    console.error(`vendor/protected-core-web: ${problem}`);
  }
  return problems.length === 0 ? 0 : 1;
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
