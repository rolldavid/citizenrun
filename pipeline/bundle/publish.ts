// What every bundle writer shares: the deployed loader's revision it reads first
// (PIPE-bundle-writer step 2), the version stamp and the commit a manifest names.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BUNDLE_SCHEMA_VERSION, LoaderInfoSchema } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';

const SHA = /^[0-9a-f]{40}$/;

function readGitHeadSha(root: string): string | null {
  try {
    let gitDir = join(root, '.git');
    try {
      const pointer = readFileSync(gitDir, 'utf8').trim();
      if (pointer.startsWith('gitdir:')) {
        gitDir = resolve(root, pointer.slice('gitdir:'.length).trim());
      }
    } catch {
      // .git is a directory, not a worktree pointer file.
    }
    const head = readFileSync(join(gitDir, 'HEAD'), 'utf8').trim();
    if (SHA.test(head)) return head;
    if (!head.startsWith('ref:')) return null;
    const ref = head.slice('ref:'.length).trim();
    let commonDir = gitDir;
    try {
      const common = readFileSync(join(gitDir, 'commondir'), 'utf8').trim();
      if (common.length > 0) commonDir = resolve(gitDir, common);
    } catch {
      // Not a linked worktree; refs live directly under gitDir.
    }
    for (const dir of [gitDir, commonDir]) {
      try {
        const sha = readFileSync(join(dir, ref), 'utf8').trim();
        if (SHA.test(sha)) return sha;
      } catch {
        // Fall through to commonDir / packed-refs.
      }
    }
    const packed = readFileSync(join(commonDir, 'packed-refs'), 'utf8');
    for (const line of packed.split('\n')) {
      const parts = line.trim().split(' ');
      if (parts[1] === ref && parts[0] !== undefined && SHA.test(parts[0])) {
        return parts[0];
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** The commit the checkout is at, reading .git/HEAD directly when git is unavailable in a container. */
export function checkoutGitSha(root: string = repoRoot()): string | null {
  try {
    const out = execFileSync('git', ['-c', `safe.directory=${root}`, 'rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (SHA.test(out)) return out;
  } catch {
    // Fall through to reading .git/HEAD directly inside containers without git.
  }
  return readGitHeadSha(root);
}

/** `YYYYMMDDTHHMMSSZ` of `now`, in UTC. */
export function versionStamp(now: Date): string {
  return now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

export type LoaderState =
  { kind: 'ok'; updatedAt: string } | { kind: 'missing' } | { kind: 'too_old' };

/**
 * `bundles/index/loader.json` against a writer of `writerRevision`: `missing` when absent or
 * failing its schema (logged as `index_file.invalid` with the key only), `too_old` when its
 * schema version differs or its revision is lower, else `ok`.
 */
export async function readLoader(ctx: RunContext, writerRevision: number): Promise<LoaderState> {
  const key = bucketKeys.loaderInfo();
  const bytes = await ctx.bucket.getBytes(key);
  if (bytes === null) return { kind: 'missing' };
  let raw: unknown = null;
  try {
    raw = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    raw = null;
  }
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
    const version = (raw as { schema_version?: unknown }).schema_version;
    if (typeof version === 'number' && version !== BUNDLE_SCHEMA_VERSION) {
      return { kind: 'too_old' };
    }
  }
  // An index file that fails its schema reads as absent (PIPE-bucket-layout).
  const info = LoaderInfoSchema.safeParse(raw);
  if (!info.success) {
    ctx.log.warn('index_file.invalid', { objectKey: key });
    return { kind: 'missing' };
  }
  return info.data.schema_revision < writerRevision
    ? { kind: 'too_old' }
    : { kind: 'ok', updatedAt: info.data.updated_at };
}
