// `pipeline-state/browser/host-modes.json` (PIPE-host-registry, D-1005): each host's collection
// mode and its consecutive challenges in CI. The file has no lock: each update reads, changes and
// writes it, and a strike lost to a concurrent write is counted again on the host's next challenge.
import type { Logger } from '@citizenrun/shared';
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../bucket.ts';
import type { DataBucket } from '../bucket.ts';
import {
  HostRegistrySchema,
  PLAIN_GET_REENABLED_BEFORE,
  PLAIN_GET_REENABLED_HOSTS,
} from './hosts.ts';
import type { HostRegistryFile } from './hosts.ts';
import { nextHostMode } from './modes.ts';
import type { HostModeEntry, HostModes } from './modes.ts';

/**
 * Why a stored entry has strikes: a challenge page or a reload loop (D-1005). An entry written
 * before strikes needed one carries no basis and is not read.
 */
export const STRIKE_BASIS = 'challenge_page';

export const HostModeEntrySchema = z.strictObject({
  mode: z.enum(['browser', 'browser-local']),
  consecutive_challenges: z.int().min(0).max(1_000_000),
  last_result: z.enum(['ok', 'challenge', 'error']),
  last_checked_at: IsoInstantSchema,
  since: IsoInstantSchema,
  next_probe_at: IsoInstantSchema.optional(),
  strike_basis: z.literal(STRIKE_BASIS),
});

const HostNameSchema = z.string().regex(/^[a-z0-9.-]{1,253}$/);

/** The whole file, by lower-case host name. */
export const HostModesFileSchema = z.record(HostNameSchema, HostModeEntrySchema);

/** The file as any version wrote it: each entry kept only when it parses with the basis. */
const LooseHostModesFileSchema = z.record(z.string(), z.unknown());

function entryOf(stored: z.infer<typeof HostModeEntrySchema>): HostModeEntry {
  return {
    mode: stored.mode,
    consecutive_challenges: stored.consecutive_challenges,
    last_result: stored.last_result,
    last_checked_at: stored.last_checked_at,
    since: stored.since,
    ...(stored.next_probe_at === undefined ? {} : { next_probe_at: stored.next_probe_at }),
  };
}

function storedOf(entry: HostModeEntry): z.infer<typeof HostModeEntrySchema> {
  return { ...entry, strike_basis: STRIKE_BASIS };
}

/**
 * The recorded host modes: the entries whose strikes came from challenge pages. An entry without
 * a basis (written before D-1005's strike rule) reads as no entry; none when the file is absent or
 * is not an object.
 */
export async function readHostModes(bucket: DataBucket): Promise<HostModes> {
  const raw = await bucket.readIndexFile(bucketKeys.browserHostModes(), LooseHostModesFileSchema);
  const out: Record<string, HostModeEntry> = {};
  for (const [host, value] of Object.entries(raw ?? {})) {
    const name = HostNameSchema.safeParse(host);
    const parsed = HostModeEntrySchema.safeParse(value);
    if (name.success && parsed.success) {
      out[name.data] = entryOf(parsed.data);
    }
  }
  return out;
}

async function writeHostModes(bucket: DataBucket, modes: HostModes): Promise<void> {
  const stored: Record<string, z.infer<typeof HostModeEntrySchema>> = {};
  for (const [host, entry] of Object.entries(modes)) {
    stored[host] = storedOf(entry);
  }
  await bucket.putJson(bucketKeys.browserHostModes(), stored, HostModesFileSchema);
}

export type HostStateRepair = {
  /** host-modes.json entries before and after, and the entries reset to `http`. */
  readonly modesBefore: number;
  readonly modesAfter: number;
  readonly modesReset: number;
  /** pipeline-state/hosts.json `blocked_from_ci` marks before and after, and those lifted. */
  readonly blockedBefore: number;
  readonly blockedAfter: number;
  readonly blockedLifted: number;
};

/**
 * The one repair after D-1005's strike rule (a strike is a challenge page, never a plain status).
 * It runs when host-modes.json holds an entry without a strike basis, which only a writer from
 * before the rule leaves: those entries are dropped, so their hosts are `http` again unless a
 * register row sets their mode, and every `blocked_from_ci` mark a plain status set
 * (`first_request_403`, `repeated_429`) is lifted, so each host is asked again under the rule. A
 * mark set by a challenge page stays. Null, with nothing written, when every entry has its basis.
 */
export async function repairHostState(
  bucket: DataBucket,
  log: Logger,
): Promise<HostStateRepair | null> {
  const raw =
    (await bucket.readIndexFile(bucketKeys.browserHostModes(), LooseHostModesFileSchema)) ?? {};
  const kept = await readHostModes(bucket);
  const modesBefore = Object.keys(raw).length;
  const modesAfter = Object.keys(kept).length;
  if (modesAfter === modesBefore) {
    return null;
  }
  await writeHostModes(bucket, kept);

  const hosts: HostRegistryFile =
    (await bucket.readIndexFile(bucketKeys.hosts(), HostRegistrySchema)) ?? {};
  const blockedBefore = Object.values(hosts).filter((e) => e.status === 'blocked_from_ci').length;
  const remaining: HostRegistryFile = {};
  let blockedLifted = 0;
  for (const [host, entry] of Object.entries(hosts)) {
    if (
      entry.status === 'blocked_from_ci' &&
      (entry.reason === 'first_request_403' || entry.reason === 'repeated_429')
    ) {
      blockedLifted += 1;
      continue;
    }
    remaining[host] = entry;
  }
  if (blockedLifted > 0) {
    await bucket.putJson(bucketKeys.hosts(), remaining, HostRegistrySchema);
  }
  const result: HostStateRepair = {
    modesBefore,
    modesAfter,
    modesReset: modesBefore - modesAfter,
    blockedBefore,
    blockedAfter: blockedBefore - blockedLifted,
    blockedLifted,
  };
  log.info('host_state.repaired', result);
  return result;
}

/**
 * Removes stale `browser` / `browser-local` marks recorded before `beforeIso` on hosts verified to
 * answer plain GET requests (`PLAIN_GET_REENABLED_HOSTS`). Returns the lifted hosts in byte order.
 */
export async function liftReenabledHostModes(
  bucket: DataBucket,
  log: Logger,
  beforeIso: string = PLAIN_GET_REENABLED_BEFORE,
): Promise<readonly string[]> {
  const reenabled = new Set(PLAIN_GET_REENABLED_HOSTS);
  const cutoffMs = Date.parse(beforeIso);
  const current = await readHostModes(bucket);
  const lifted = Object.entries(current)
    .filter(
      ([host, entry]) => reenabled.has(host.toLowerCase()) && Date.parse(entry.since) < cutoffMs,
    )
    .map(([host]) => host)
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  if (lifted.length === 0) {
    return [];
  }
  const removed = new Set(lifted);
  const remaining: Record<string, HostModeEntry> = Object.fromEntries(
    Object.entries(current).filter(([host]) => !removed.has(host)),
  );
  await writeHostModes(bucket, remaining);
  log.info('host_modes.lifted', { reason: 'plain_get_reenabled', hosts: lifted.join(',') });
  return lifted;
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
  options?: { readonly via?: 'http' | 'browser' },
): Promise<HostModes> {
  const name = host.toLowerCase();
  const current = await readHostModes(bucket);
  const previous: HostModeEntry | null = Object.hasOwn(current, name)
    ? (current[name] ?? null)
    : null;
  const next = nextHostMode(previous, result, nowIso, options);
  if (next === null) {
    if (previous === null) {
      return current;
    }
    const updated: Record<string, HostModeEntry> = Object.fromEntries(
      Object.entries(current).filter(([key]) => key !== name),
    );
    await writeHostModes(bucket, updated);
    return updated;
  }
  const updated: Record<string, HostModeEntry> = { ...current, [name]: next };
  await writeHostModes(bucket, updated);
  return updated;
}
