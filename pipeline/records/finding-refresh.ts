// A classification can finish days after the chamber's last roll call. Rebuild that
// scope from stored data without requesting another Open States download.
import { RECORDS_PREFIXES, versionMapKey } from '../lib/bucket.ts';
import type { ObjectInfo } from '../lib/bucket.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { openstatesBodies } from './openstates.ts';
import { VersionMapRowSchema } from './rows.ts';

type Ties = ReadonlyMap<string, ReadonlyMap<string, number>>;

/** A text can belong to both chambers or multiple states. Compare each build separately. */
export async function scopesWithFindings(
  ties: Ties,
  objects: AsyncIterable<ObjectInfo>,
  now: Date,
): Promise<Set<string>> {
  const out = new Set<string>();
  if (ties.size === 0) return out;
  for await (const item of objects) {
    const match = /^labels\/findings\/([0-9a-f]{64})\/(?:LA|LB|S)\.json$/u.exec(item.key);
    const digest = match?.[1];
    if (!digest) continue;
    const scopes = ties.get(digest);
    if (!scopes) continue;
    const at = item.lastModified.getTime();
    for (const [state, built] of scopes) {
      // Object stores can truncate times to seconds. Replaying the boundary once
      // is preferable to missing a finding written during the previous build.
      if (at >= Math.floor(built / 1000) * 1000 && at <= now.getTime()) out.add(state);
    }
  }
  return out;
}

export async function findingRebuilds(
  ctx: RunContext,
  bodies: readonly RecordsBodyEntry[],
  scheduled: readonly string[],
): Promise<string[]> {
  const ties = new Map<string, Map<string, number>>();
  const groups = openstatesBodies(bodies);
  let unreadable = 0;
  for (const [state, chambers] of groups) {
    if (scheduled.includes(state)) continue;
    try {
      const stage = await readStageMeta(ctx.bucket, 's13-records', state);
      if (!stage || stage.stage !== 's13-records' || stage.state !== state) continue;
      const built = Date.parse(stage.started_at);
      const hashes = new Set<string>();
      for (const chamber of chambers) {
        const stream = await ctx.bucket.getStream(versionMapKey(chamber.key));
        if (!stream) continue;
        for await (const row of readNdjsonGz(stream.body, VersionMapRowSchema)) {
          if (row.version_key && row.text_sha256) hashes.add(row.text_sha256);
        }
      }
      // A broken map must not enqueue a partial comparison for this state.
      for (const sha of hashes) {
        const scopes = ties.get(sha) ?? new Map<string, number>();
        scopes.set(state, built);
        ties.set(sha, scopes);
      }
    } catch {
      unreadable++;
    }
  }
  if (unreadable) ctx.log.warn('records.unreadable_version_maps', { states: unreadable });
  try {
    const stale = await scopesWithFindings(
      ties,
      ctx.bucket.list(RECORDS_PREFIXES.findings),
      ctx.now,
    );
    return [...groups.keys()].filter((state) => stale.has(state));
  } catch {
    // Leave the normal daily collection plan intact and retry this scan tomorrow.
    ctx.log.warn('records.findings_unavailable', { states: groups.size });
    return [];
  }
}
