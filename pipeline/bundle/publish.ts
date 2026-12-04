// What every bundle writer shares: the deployed loader's revision it reads first
// (PIPE-bundle-writer step 2), the version stamp and the commit a manifest names.
import { execFileSync } from 'node:child_process';
import { BUNDLE_SCHEMA_VERSION, LoaderInfoSchema } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';

/** The commit the checkout is at, or null outside a git checkout. */
export function checkoutGitSha(): string | null {
  try {
    const out = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: repoRoot(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return /^[0-9a-f]{40}$/.test(out) ? out : null;
  } catch {
    return null;
  }
}

/** `YYYYMMDDTHHMMSSZ` of `now`, in UTC. */
export function versionStamp(now: Date): string {
  return now
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

export type LoaderState = { kind: 'ok' } | { kind: 'missing' } | { kind: 'too_old' };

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
  return info.data.schema_revision < writerRevision ? { kind: 'too_old' } : { kind: 'ok' };
}
