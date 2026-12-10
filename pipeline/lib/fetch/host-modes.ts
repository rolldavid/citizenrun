// `pipeline-state/browser/host-modes.json` (PIPE-host-registry, D-1005): each host's collection
// mode and its consecutive challenges in CI. The file has no lock: each update reads, changes and
// writes it, and a strike lost to a concurrent write is counted again on the host's next challenge.
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../bucket.ts';
import type { DataBucket } from '../bucket.ts';
import { nextHostMode } from './modes.ts';
import type { HostModeEntry, HostModes } from './modes.ts';

export const HostModeEntrySchema = z.strictObject({
  mode: z.enum(['browser', 'browser-local']),
  consecutive_challenges: z.int().min(0).max(1_000_000),
  last_result: z.enum(['ok', 'challenge', 'error']),
  last_checked_at: IsoInstantSchema,
  since: IsoInstantSchema,
});

/** The whole file, by lower-case host name. */
export const HostModesFileSchema = z.record(
  z.string().regex(/^[a-z0-9.-]{1,253}$/),
  HostModeEntrySchema,
);

/** The recorded host modes; none when the file is absent or fails its schema. */
export async function readHostModes(bucket: DataBucket): Promise<HostModes> {
  return (await bucket.readIndexFile(bucketKeys.browserHostModes(), HostModesFileSchema)) ?? {};
}

/**
 * Records one result in CI for `host` (PIPE-host-registry): a challenge adds a strike, an `ok`
 * resets the count, an error changes neither. Returns the file as written, or as read when nothing
 * changed (a host with no entry and no challenge is not recorded).
 */
export async function recordHostResult(
  bucket: DataBucket,
  host: string,
  result: 'ok' | 'challenge' | 'error',
  nowIso: string,
): Promise<HostModes> {
  const name = host.toLowerCase();
  const current = await readHostModes(bucket);
  const previous: HostModeEntry | null = Object.hasOwn(current, name)
    ? (current[name] ?? null)
    : null;
  const next = nextHostMode(previous, result, nowIso);
  if (next === null) {
    return current;
  }
  const updated: Record<string, HostModeEntry> = { ...current, [name]: next };
  await bucket.putJson(bucketKeys.browserHostModes(), updated, HostModesFileSchema);
  return updated;
}
