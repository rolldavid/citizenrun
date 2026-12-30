// Post-cutoff late-arrival comparison, dependent scope computation, superseded arrival tracking,
// and monotonic edition guard ensuring an older full edition never overwrites a later narrowly
// scoped update.
import { Hex64Schema, IsoDateSchema, IsoInstantSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { StageId, StageMeta } from '../lib/runner.ts';
import { digestStageMeta } from './cutoff-manifest.ts';
import type { CutoffManifest, StageDigest } from './cutoff-manifest.ts';

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

export type DependentFamily = 'offices' | 'contests' | 'fields' | 'maps' | 'stats';

export type StageArrival = {
  readonly state: string;
  readonly stage: StageId;
  readonly digest: StageDigest;
  readonly observedAt: string;
  readonly triggerDropped?: boolean;
};

/** Maps an upstream stage that arrived after cutoff to the downstream stages and families to re-run. */
const STAGE_DEPENDENTS: Readonly<
  Partial<
    Record<
      StageId,
      {
        readonly stages: readonly StageId[];
        readonly families: readonly DependentFamily[];
        readonly urgent: boolean;
      }
    >
  >
> = {
  's01-base': {
    stages: ['s03-templates', 's04-expand', 's05-deadlines', 's10-derive'],
    families: ['offices', 'contests', 'fields', 'maps', 'stats'],
    urgent: false,
  },
  's02-known': {
    stages: ['s04-expand', 's05-deadlines', 's10-derive'],
    families: ['offices', 'contests', 'fields', 'stats'],
    urgent: true,
  },
  's02-coops': {
    stages: ['s04-expand', 's05-deadlines', 's10-derive'],
    families: ['offices', 'fields', 'maps', 'stats'],
    urgent: false,
  },
  's03-templates': {
    stages: ['s04-expand', 's05-deadlines', 's10-derive'],
    families: ['offices', 'contests', 'fields'],
    urgent: true,
  },
  's04-expand': {
    stages: ['s05-deadlines', 's10-derive'],
    families: ['offices', 'contests', 'fields', 'stats'],
    urgent: true,
  },
  's05-deadlines': {
    stages: ['s10-derive'],
    families: ['contests', 'fields'],
    urgent: true,
  },
  's06-crawl': {
    stages: ['s10-derive'],
    families: ['offices', 'contests', 'fields'],
    urgent: true,
  },
  's07-results': {
    stages: ['s10-derive'],
    families: ['contests', 'stats'],
    urgent: true,
  },
  's09-people': {
    stages: ['s10-derive'],
    families: ['offices', 'fields'],
    urgent: false,
  },
  's12-forms': {
    stages: [],
    families: ['fields'],
    urgent: false,
  },
};

export const SupersededArrivalSchema = z.strictObject({
  state: StateCodeSchema,
  stage: z.string().min(1).max(40),
  run_id: z.string().min(1).max(80),
  sha256: Hex64Schema,
  finished_at: IsoInstantSchema,
  reason: z.enum([
    'already_in_cutoff',
    'older_than_cutoff',
    'superseded_by_newer_arrival',
    'already_in_scoped_update',
  ]),
  superseded_by_sha256: Hex64Schema.nullable(),
});
export type SupersededArrival = z.infer<typeof SupersededArrivalSchema>;

export const DependentScopePlanSchema = z.strictObject({
  state: StateCodeSchema,
  arrived_stages: z.array(z.string().min(1).max(40)).min(1),
  rerun_stages: z.array(z.string().min(1).max(40)),
  affected_families: z.array(z.enum(['offices', 'contests', 'fields', 'maps', 'stats'])).min(1),
  delivery_path: z.enum(['scoped_update', 'next_full_rebuild']),
  expected_lag_minutes: z.int().min(0),
  digests: z.record(z.string().min(1).max(40), Hex64Schema),
  trigger_recovered: z.boolean(),
});
export type DependentScopePlan = z.infer<typeof DependentScopePlanSchema>;

export const LateArrivalReportSchema = z.strictObject({
  version: z.literal(1),
  day: IsoDateSchema,
  compared_at: IsoInstantSchema,
  cutoff_edition: z.string().min(1).max(60),
  cutoff_at: IsoInstantSchema,
  cutoff_manifest_digest: Hex64Schema,
  scopes: z.array(DependentScopePlanSchema),
  superseded: z.array(SupersededArrivalSchema),
});
export type LateArrivalReport = z.infer<typeof LateArrivalReportSchema>;

/**
 * Compares post-cutoff stage arrivals (including arrivals discovered from bucket state after a
 * dropped trigger) against the frozen cutoff manifest. Computes only the dependent scopes that
 * must be re-run and records every superseded arrival.
 */
export function reconcileLateArrivals(input: {
  readonly cutoff: CutoffManifest;
  readonly arrivals: readonly StageArrival[];
  readonly now: Date;
  readonly alreadyIncorporatedDigests?: ReadonlyMap<string, string>;
  readonly nextFullRebuildAt?: Date;
}): LateArrivalReport {
  const cutoffMs = Date.parse(input.cutoff.cutoff_at);
  const superseded: SupersededArrival[] = [];

  // Keep only the newest arrival per (state, stage); record earlier duplicates as superseded.
  const latestByKey = new Map<string, StageArrival>();
  const sorted = [...input.arrivals].sort(
    (a, b) =>
      byteOrder(a.state, b.state) ||
      byteOrder(a.stage, b.stage) ||
      Date.parse(a.digest.finished_at) - Date.parse(b.digest.finished_at) ||
      byteOrder(a.digest.sha256, b.digest.sha256),
  );

  for (const arrival of sorted) {
    const key = `${arrival.state}|${arrival.stage}`;
    const prev = latestByKey.get(key);
    if (prev !== undefined) {
      superseded.push({
        state: prev.state,
        stage: prev.stage,
        run_id: prev.digest.run_id,
        sha256: prev.digest.sha256,
        finished_at: prev.digest.finished_at,
        reason: 'superseded_by_newer_arrival',
        superseded_by_sha256: arrival.digest.sha256,
      });
    }
    latestByKey.set(key, arrival);
  }

  const byState = new Map<
    string,
    {
      arrivedStages: Set<string>;
      rerunStages: Set<string>;
      families: Set<DependentFamily>;
      urgent: boolean;
      digests: Record<string, string>;
      triggerRecovered: boolean;
    }
  >();

  for (const arrival of latestByKey.values()) {
    const cutoffEntry = input.cutoff.states[arrival.state];
    const cutoffDigest = cutoffEntry?.stage_digests[arrival.stage] ?? null;

    if (cutoffDigest !== null && cutoffDigest.sha256 === arrival.digest.sha256) {
      superseded.push({
        state: arrival.state,
        stage: arrival.stage,
        run_id: arrival.digest.run_id,
        sha256: arrival.digest.sha256,
        finished_at: arrival.digest.finished_at,
        reason: 'already_in_cutoff',
        superseded_by_sha256: cutoffDigest.sha256,
      });
      continue;
    }
    if (
      cutoffDigest !== null &&
      Date.parse(arrival.digest.finished_at) <= Date.parse(cutoffDigest.finished_at)
    ) {
      superseded.push({
        state: arrival.state,
        stage: arrival.stage,
        run_id: arrival.digest.run_id,
        sha256: arrival.digest.sha256,
        finished_at: arrival.digest.finished_at,
        reason: 'older_than_cutoff',
        superseded_by_sha256: cutoffDigest.sha256,
      });
      continue;
    }
    const incorporated = input.alreadyIncorporatedDigests?.get(`${arrival.state}|${arrival.stage}`);
    if (incorporated !== undefined && incorporated === arrival.digest.sha256) {
      superseded.push({
        state: arrival.state,
        stage: arrival.stage,
        run_id: arrival.digest.run_id,
        sha256: arrival.digest.sha256,
        finished_at: arrival.digest.finished_at,
        reason: 'already_in_scoped_update',
        superseded_by_sha256: incorporated,
      });
      continue;
    }

    // State was missing/reused at cutoff OR finished after cutoff with a newer digest.
    const arrivedAfterCutoff = Date.parse(arrival.digest.finished_at) > cutoffMs;
    const stateIncompleteAtCutoff =
      cutoffEntry === undefined ||
      cutoffEntry.completeness === 'missing' ||
      cutoffEntry.completeness === 'reused';
    if (!arrivedAfterCutoff && !stateIncompleteAtCutoff && cutoffDigest !== null) {
      superseded.push({
        state: arrival.state,
        stage: arrival.stage,
        run_id: arrival.digest.run_id,
        sha256: arrival.digest.sha256,
        finished_at: arrival.digest.finished_at,
        reason: 'older_than_cutoff',
        superseded_by_sha256: cutoffDigest.sha256,
      });
      continue;
    }

    const dep = STAGE_DEPENDENTS[arrival.stage] ?? {
      stages: ['s10-derive'],
      families: ['fields'],
      urgent: false,
    };
    const statePlan = byState.get(arrival.state) ?? {
      arrivedStages: new Set<string>(),
      rerunStages: new Set<string>(),
      families: new Set<DependentFamily>(),
      urgent: false,
      digests: {},
      triggerRecovered: false,
    };
    statePlan.arrivedStages.add(arrival.stage);
    for (const s of dep.stages) statePlan.rerunStages.add(s);
    for (const f of dep.families) statePlan.families.add(f);
    if (dep.urgent || stateIncompleteAtCutoff) statePlan.urgent = true;
    statePlan.digests[arrival.stage] = arrival.digest.sha256;
    if (arrival.triggerDropped === true) statePlan.triggerRecovered = true;
    byState.set(arrival.state, statePlan);
  }

  const nextRebuildLag =
    input.nextFullRebuildAt === undefined
      ? 60
      : Math.max(0, Math.round((input.nextFullRebuildAt.getTime() - input.now.getTime()) / 60_000));

  const scopes: DependentScopePlan[] = [...byState.entries()]
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([state, item]) => ({
      state,
      arrived_stages: [...item.arrivedStages].sort(byteOrder),
      rerun_stages: [...item.rerunStages].sort(byteOrder),
      affected_families: [...item.families].sort(byteOrder),
      delivery_path: item.urgent ? 'scoped_update' : 'next_full_rebuild',
      expected_lag_minutes: item.urgent ? 15 : nextRebuildLag,
      digests: Object.fromEntries(Object.entries(item.digests).sort(([a], [b]) => byteOrder(a, b))),
      trigger_recovered: item.triggerRecovered,
    }));

  return LateArrivalReportSchema.parse({
    version: 1,
    day: input.cutoff.day,
    compared_at: input.now.toISOString(),
    cutoff_edition: input.cutoff.edition_version,
    cutoff_at: input.cutoff.cutoff_at,
    cutoff_manifest_digest: input.cutoff.manifest_digest,
    scopes,
    superseded: superseded.sort(
      (a, b) =>
        byteOrder(a.state, b.state) ||
        byteOrder(a.stage, b.stage) ||
        byteOrder(a.finished_at, b.finished_at),
    ),
  });
}

/** Converts live stage metadata into a `StageArrival` for comparison against a cutoff manifest. */
export function arrivalFromStageMeta(
  meta: StageMeta,
  observedAt: Date,
  triggerDropped = false,
): StageArrival {
  return {
    state: meta.state,
    stage: meta.stage,
    digest: digestStageMeta(meta),
    observedAt: observedAt.toISOString(),
    triggerDropped,
  };
}

// ---------------------------------------------------------------------------------------------
// Monotonic edition guard: an older full edition NEVER undoes a later narrowly scoped update.

export const ActiveFullRecordSchema = z.strictObject({
  version: z.string().min(1).max(60),
  cutoff_at: IsoInstantSchema,
  published_at: IsoInstantSchema,
  cutoff_manifest_digest: Hex64Schema.nullable(),
});

export const ScopedUpdateRecordSchema = z.strictObject({
  version: z.string().min(1).max(60),
  states: z.array(StateCodeSchema).min(1),
  families: z.array(z.string().min(1).max(40)).min(1),
  parent_edition: z.string().min(1).max(60),
  published_at: IsoInstantSchema,
  /** `state|stage` -> sha256 digests incorporated by this narrow update. */
  stage_digests: z.record(z.string().min(1).max(60), Hex64Schema),
  superseded_by_full: z.string().min(1).max(60).nullable(),
});
export type ScopedUpdateRecord = z.infer<typeof ScopedUpdateRecordSchema>;

export const EditionGuardStateSchema = z.strictObject({
  version: z.literal(1),
  updated_at: IsoInstantSchema,
  active_full: ActiveFullRecordSchema.nullable(),
  scoped_updates: z.array(ScopedUpdateRecordSchema),
});
export type EditionGuardState = z.infer<typeof EditionGuardStateSchema>;

export type EditionCandidate =
  | {
      readonly kind: 'full';
      readonly version: string;
      readonly cutoffAt: string;
      readonly publishedAt: string;
      readonly cutoffManifestDigest: string | null;
      /** `state|stage` -> sha256 digests included in this full edition. */
      readonly includedDigests: ReadonlyMap<string, string>;
    }
  | {
      readonly kind: 'scoped';
      readonly version: string;
      readonly states: readonly string[];
      readonly families: readonly string[];
      readonly parentEdition: string;
      readonly publishedAt: string;
      readonly stageDigests: ReadonlyMap<string, string>;
    };

export type GuardDecision =
  | {
      readonly allowed: true;
      readonly nextState: EditionGuardState;
      readonly supersededScopedVersions: readonly string[];
    }
  | {
      readonly allowed: false;
      readonly reason:
        | 'older_full_than_active_full'
        | 'older_full_would_undo_scoped_update'
        | 'scoped_update_stale_parent';
      readonly conflictingVersions: readonly string[];
    };

export function emptyEditionGuardState(now: Date): EditionGuardState {
  return {
    version: 1,
    updated_at: now.toISOString(),
    active_full: null,
    scoped_updates: [],
  };
}

/**
 * Evaluates whether promoting `candidate` preserves monotonicity.
 * - A full edition whose `cutoffAt` is earlier than the active full edition is refused.
 * - A full edition that does NOT include every stage digest of an active (un-superseded) later
 *   narrowly scoped update — or whose `cutoffAt` predates that scoped update without carrying its
 *   digests — is REFUSED so an older full edition NEVER undoes a later narrowly scoped update.
 * - A full edition that incorporates every digest of an active scoped update promotes cleanly and
 *   marks that scoped update superseded.
 */
export function evaluateEditionPromotion(
  current: EditionGuardState,
  candidate: EditionCandidate,
  now: Date,
): GuardDecision {
  if (candidate.kind === 'full') {
    if (
      current.active_full !== null &&
      Date.parse(candidate.cutoffAt) < Date.parse(current.active_full.cutoff_at)
    ) {
      return {
        allowed: false,
        reason: 'older_full_than_active_full',
        conflictingVersions: [current.active_full.version],
      };
    }

    const activeScoped = current.scoped_updates.filter((u) => u.superseded_by_full === null);
    const conflicting: string[] = [];
    const superseding: string[] = [];

    for (const scoped of activeScoped) {
      const digestEntries = Object.entries(scoped.stage_digests);
      const carriesAllDigests =
        digestEntries.length > 0 &&
        digestEntries.every(([key, sha]) => candidate.includedDigests.get(key) === sha);
      const newerCutoff = Date.parse(candidate.cutoffAt) >= Date.parse(scoped.published_at);

      if (carriesAllDigests) {
        superseding.push(scoped.version);
      } else if (!newerCutoff || digestEntries.length > 0) {
        conflicting.push(scoped.version);
      }
    }

    if (conflicting.length > 0) {
      return {
        allowed: false,
        reason: 'older_full_would_undo_scoped_update',
        conflictingVersions: conflicting.sort(byteOrder),
      };
    }

    const supersedingSet = new Set(superseding);
    const nextScoped = current.scoped_updates.map((u) =>
      supersedingSet.has(u.version) ? { ...u, superseded_by_full: candidate.version } : u,
    );
    return {
      allowed: true,
      supersededScopedVersions: superseding.sort(byteOrder),
      nextState: EditionGuardStateSchema.parse({
        version: 1,
        updated_at: now.toISOString(),
        active_full: {
          version: candidate.version,
          cutoff_at: candidate.cutoffAt,
          published_at: candidate.publishedAt,
          cutoff_manifest_digest: candidate.cutoffManifestDigest,
        },
        scoped_updates: nextScoped,
      }),
    };
  }

  // candidate.kind === 'scoped'
  if (
    current.active_full !== null &&
    Date.parse(candidate.publishedAt) < Date.parse(current.active_full.cutoff_at)
  ) {
    return {
      allowed: false,
      reason: 'scoped_update_stale_parent',
      conflictingVersions: [current.active_full.version],
    };
  }

  const nextRecord: ScopedUpdateRecord = {
    version: candidate.version,
    states: [...new Set(candidate.states)].sort(byteOrder),
    families: [...new Set(candidate.families)].sort(byteOrder),
    parent_edition: candidate.parentEdition,
    published_at: candidate.publishedAt,
    stage_digests: Object.fromEntries(
      [...candidate.stageDigests.entries()].sort(([a], [b]) => byteOrder(a, b)),
    ),
    superseded_by_full: null,
  };
  const filtered = current.scoped_updates.filter((u) => u.version !== candidate.version);
  return {
    allowed: true,
    supersededScopedVersions: [],
    nextState: EditionGuardStateSchema.parse({
      version: 1,
      updated_at: now.toISOString(),
      active_full: current.active_full,
      scoped_updates: [...filtered, nextRecord],
    }),
  };
}

export async function readEditionGuardState(bucket: DataBucket): Promise<EditionGuardState | null> {
  try {
    return await bucket.getJson(bucketKeys.bundleEditionGuard(), EditionGuardStateSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) return null;
    throw error;
  }
}

export async function writeEditionGuardState(
  bucket: DataBucket,
  state: EditionGuardState,
): Promise<void> {
  await bucket.putJson(bucketKeys.bundleEditionGuard(), state, EditionGuardStateSchema);
}

export async function writeLateArrivalReport(
  bucket: DataBucket,
  report: LateArrivalReport,
): Promise<void> {
  await bucket.putJson(bucketKeys.bundleLateArrivals(report.day), report, LateArrivalReportSchema);
}

export async function readLateArrivalReport(
  bucket: DataBucket,
  day: string,
): Promise<LateArrivalReport | null> {
  try {
    return await bucket.getJson(bucketKeys.bundleLateArrivals(day), LateArrivalReportSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) return null;
    throw error;
  }
}
