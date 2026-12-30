// Immutable nightly cutoff manifest: freezes stage input digests, per-state completeness,
// reuse age, previous valid revision, and reason independently of the active stage set.
// Enforces mixed-generation schema/district-map compatibility and preserves older evidence dates
// on reused fields when a fresh state mixes new and carried-over evidence.
import { createHash } from 'node:crypto';
import {
  BUNDLE_SCHEMA_VERSION,
  Hex64Schema,
  IsoDateSchema,
  IsoInstantSchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { StageId, StageMeta } from '../lib/runner.ts';

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

export const StageDigestSchema = z.strictObject({
  run_id: z.string().min(1).max(80),
  finished_at: IsoInstantSchema,
  sha256: Hex64Schema,
});
export type StageDigest = z.infer<typeof StageDigestSchema>;

export const StateCompletenessSchema = z.enum(['complete', 'reused', 'partial', 'missing']);
export type StateCompleteness = z.infer<typeof StateCompletenessSchema>;

export const StateCutoffEntrySchema = z.strictObject({
  state: StateCodeSchema,
  completeness: StateCompletenessSchema,
  stage_digests: z.record(z.string().min(1).max(40), StageDigestSchema),
  reuse_age_days: z.int().min(0),
  previous_valid_revision: z.string().min(1).max(60).nullable(),
  reason: z.string().min(1).max(200),
  district_map_digest: Hex64Schema.nullable(),
});
export type StateCutoffEntry = z.infer<typeof StateCutoffEntrySchema>;

export const UpdateScopeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('full') }),
  z.strictObject({
    kind: z.literal('scoped'),
    states: z.array(StateCodeSchema).min(1),
    families: z.array(z.string().min(1).max(40)).min(1),
    parent_edition: z.string().min(1).max(60),
    cutoff_manifest_digest: Hex64Schema,
  }),
]);
export type UpdateScope = z.infer<typeof UpdateScopeSchema>;

export const CutoffManifestSchema = z.strictObject({
  version: z.literal(1),
  edition_version: z.string().min(1).max(60),
  day: IsoDateSchema,
  cutoff_at: IsoInstantSchema,
  schema_version: z.int().min(1),
  schema_revision: z.int().min(0),
  geometry_version: z.string().min(1).max(60).nullable(),
  district_map_vintage: z.string().min(1).max(40).nullable(),
  scope: UpdateScopeSchema,
  expected_states: z.array(StateCodeSchema),
  missing_states: z.array(StateCodeSchema),
  reused_states: z.array(StateCodeSchema),
  states: z.record(StateCodeSchema, StateCutoffEntrySchema),
  manifest_digest: Hex64Schema,
});
export type CutoffManifest = z.infer<typeof CutoffManifestSchema>;

/** Deterministic SHA-256 digest of a stage's `_meta.json` outputs. */
export function digestStageMeta(meta: StageMeta): StageDigest {
  const hash = createHash('sha256');
  hash.update(`${meta.stage}|${meta.state}|${meta.run_id}|${meta.finished_at}\n`);
  const files = [...meta.files].sort((a, b) => byteOrder(a.name, b.name));
  for (const file of files) {
    hash.update(`${file.name}:${file.sha256}:${String(file.rows)}\n`);
  }
  return {
    run_id: meta.run_id,
    finished_at: meta.finished_at,
    sha256: hash.digest('hex'),
  };
}

/** Deterministic SHA-256 digest of a state's district/geometry output in stage 1. */
export function digestDistrictMap(baseMeta: StageMeta | null): string | null {
  if (baseMeta === null) return null;
  const relevant = baseMeta.files
    .filter(
      (f) => f.name === 'districts' || f.name === 'geometry' || f.name === 'district_fallbacks',
    )
    .sort((a, b) => byteOrder(a.name, b.name));
  if (relevant.length === 0) return null;
  const hash = createHash('sha256');
  for (const file of relevant) {
    hash.update(`${file.name}:${file.sha256}:${String(file.rows)}\n`);
  }
  return hash.digest('hex');
}

export type StateCutoffInput = {
  readonly state: string;
  readonly stageMetas: Partial<Record<StageId, StageMeta | null>>;
  readonly completeness: StateCompleteness;
  readonly reuseAgeDays: number;
  readonly previousValidRevision: string | null;
  readonly reason: string;
};

/**
 * Freezes an immutable cutoff manifest for an edition.
 * `expectedStates` is evaluated independently of `presentStates`: any expected state absent from
 * `presentStates` is recorded as `completeness: 'missing'` and listed in `missing_states`.
 */
export function freezeCutoffManifest(input: {
  readonly editionVersion: string;
  readonly day: string;
  readonly cutoffAt: Date;
  readonly schemaVersion?: number;
  readonly schemaRevision: number;
  readonly geometryVersion: string | null;
  readonly districtMapVintage: string | null;
  readonly scope: UpdateScope;
  readonly expectedStates: readonly string[];
  readonly stateInputs: readonly StateCutoffInput[];
  readonly previousValidRevision: string | null;
}): CutoffManifest {
  const byState = new Map(input.stateInputs.map((item) => [item.state, item]));
  const expected = [...new Set(input.expectedStates)].sort(byteOrder);
  const allCodes = [...new Set([...expected, ...byState.keys()])].sort(byteOrder);

  const states: Record<string, StateCutoffEntry> = {};
  const missingStates: string[] = [];
  const reusedStates: string[] = [];

  for (const state of allCodes) {
    const entry = byState.get(state);
    if (entry === undefined) {
      missingStates.push(state);
      states[state] = {
        state,
        completeness: 'missing',
        stage_digests: {},
        reuse_age_days: 0,
        previous_valid_revision: input.previousValidRevision,
        reason: 'missing_from_active_stages',
        district_map_digest: null,
      };
      continue;
    }
    const stageDigests: Record<string, StageDigest> = {};
    for (const [stageId, meta] of Object.entries(entry.stageMetas).sort(([a], [b]) =>
      byteOrder(a, b),
    )) {
      if (meta) {
        stageDigests[stageId] = digestStageMeta(meta);
      }
    }
    const districtMapDigest = digestDistrictMap(entry.stageMetas['s01-base'] ?? null);
    if (entry.completeness === 'missing') {
      missingStates.push(state);
    } else if (entry.completeness === 'reused') {
      reusedStates.push(state);
    }
    states[state] = {
      state,
      completeness: entry.completeness,
      stage_digests: stageDigests,
      reuse_age_days: entry.reuseAgeDays,
      previous_valid_revision: entry.previousValidRevision,
      reason: entry.reason,
      district_map_digest: districtMapDigest,
    };
  }

  const body = {
    version: 1 as const,
    edition_version: input.editionVersion,
    day: input.day,
    cutoff_at: input.cutoffAt.toISOString(),
    schema_version: input.schemaVersion ?? BUNDLE_SCHEMA_VERSION,
    schema_revision: input.schemaRevision,
    geometry_version: input.geometryVersion,
    district_map_vintage: input.districtMapVintage,
    scope: input.scope,
    expected_states: expected,
    missing_states: missingStates.sort(byteOrder),
    reused_states: reusedStates.sort(byteOrder),
    states,
  };
  const manifestDigest = createHash('sha256').update(JSON.stringify(body), 'utf8').digest('hex');

  return CutoffManifestSchema.parse({
    ...body,
    manifest_digest: manifestDigest,
  });
}

export type GenerationCompatibilityResult =
  | { readonly compatible: true }
  | { readonly compatible: false; readonly reasons: readonly string[] };

/**
 * Refuses mixing two generations with incompatible schema versions, lower incompatible schema
 * revisions for required structural changes, or mismatched district-map vintages / per-state
 * district-map digests.
 */
export function checkGenerationCompatibility(input: {
  readonly target: {
    readonly schemaVersion: number;
    readonly schemaRevision: number;
    readonly districtMapVintage: string | null;
    readonly districtMapDigests?: ReadonlyMap<string, string | null>;
  };
  readonly reused: {
    readonly schemaVersion: number;
    readonly schemaRevision: number;
    readonly districtMapVintage: string | null;
    readonly districtMapDigests?: ReadonlyMap<string, string | null>;
  };
  readonly reusedStates: readonly string[];
  readonly minCompatibleRevision?: number;
}): GenerationCompatibilityResult {
  const reasons: string[] = [];
  if (input.target.schemaVersion !== input.reused.schemaVersion) {
    reasons.push(
      `schema_version_mismatch:${String(input.target.schemaVersion)}!=${String(input.reused.schemaVersion)}`,
    );
  }
  const minRev = input.minCompatibleRevision ?? input.reused.schemaRevision;
  if (input.reused.schemaRevision < minRev) {
    reasons.push(
      `schema_revision_too_old:${String(input.reused.schemaRevision)}<${String(minRev)}`,
    );
  }
  if (
    input.target.districtMapVintage !== null &&
    input.reused.districtMapVintage !== null &&
    input.target.districtMapVintage !== input.reused.districtMapVintage
  ) {
    reasons.push(
      `district_map_vintage_mismatch:${input.target.districtMapVintage}!=${input.reused.districtMapVintage}`,
    );
  }
  if (input.target.districtMapDigests && input.reused.districtMapDigests) {
    for (const state of [...input.reusedStates].sort(byteOrder)) {
      const a = input.target.districtMapDigests.get(state) ?? null;
      const b = input.reused.districtMapDigests.get(state) ?? null;
      if (a !== null && b !== null && a !== b) {
        reasons.push(`district_map_digest_mismatch:${state}`);
      }
    }
  }
  return reasons.length === 0 ? { compatible: true } : { compatible: false, reasons };
}

export type FieldProofLike = {
  readonly source_url?: string | null;
  readonly retrieved_on?: string | null;
  readonly checked_at?: string | null;
  readonly verified_at?: string | null;
  readonly confidence?: string | null;
};

/**
 * Ensures a fresh state row never erases older evidence dates on fields whose value was reused
 * unchanged from a previous edition. Only fields whose value genuinely changed take the new
 * evidence dates; reused fields preserve the older `retrieved_on` / `checked_at` / `verified_at`.
 */
export function preserveReusedEvidenceDates<
  T extends Record<string, unknown> & {
    readonly field_meta?: Readonly<Record<string, FieldProofLike>>;
  },
>(freshRow: T, previousRow: T | null, fields: readonly string[]): T {
  if (
    previousRow === null ||
    freshRow.field_meta === undefined ||
    previousRow.field_meta === undefined
  ) {
    return freshRow;
  }
  let changed = false;
  const nextMeta: Record<string, FieldProofLike> = { ...freshRow.field_meta };
  for (const field of fields) {
    const freshVal = freshRow[field];
    const prevVal = previousRow[field];
    const freshProof = freshRow.field_meta[field];
    const prevProof = previousRow.field_meta[field];
    if (freshProof === undefined || prevProof === undefined) continue;
    const sameValue = JSON.stringify(freshVal) === JSON.stringify(prevVal);
    if (!sameValue) continue;
    // Keep the earlier evidence dates when the value itself was carried over unchanged.
    const merged: FieldProofLike = {
      ...freshProof,
      ...(prevProof.retrieved_on !== undefined &&
      (freshProof.retrieved_on === undefined ||
        (prevProof.retrieved_on !== null &&
          (freshProof.retrieved_on === null || prevProof.retrieved_on < freshProof.retrieved_on)))
        ? { retrieved_on: prevProof.retrieved_on }
        : {}),
      ...(prevProof.checked_at !== undefined &&
      (freshProof.checked_at === undefined ||
        (prevProof.checked_at !== null &&
          (freshProof.checked_at === null || prevProof.checked_at < freshProof.checked_at)))
        ? { checked_at: prevProof.checked_at }
        : {}),
      ...(prevProof.verified_at !== undefined &&
      (freshProof.verified_at === undefined ||
        (prevProof.verified_at !== null &&
          (freshProof.verified_at === null || prevProof.verified_at < freshProof.verified_at)))
        ? { verified_at: prevProof.verified_at }
        : {}),
    };
    if (JSON.stringify(merged) !== JSON.stringify(freshProof)) {
      nextMeta[field] = merged;
      changed = true;
    }
  }
  return changed ? { ...freshRow, field_meta: nextMeta } : freshRow;
}

export async function writeCutoffManifest(
  bucket: DataBucket,
  manifest: CutoffManifest,
): Promise<void> {
  await bucket.putJson(
    bucketKeys.bundleCutoffManifest(manifest.edition_version),
    manifest,
    CutoffManifestSchema,
  );
  await bucket.putJson(bucketKeys.bundleCutoffLatest(), manifest, CutoffManifestSchema);
}

export async function readCutoffManifest(
  bucket: DataBucket,
  editionVersion?: string,
): Promise<CutoffManifest | null> {
  const key =
    editionVersion === undefined
      ? bucketKeys.bundleCutoffLatest()
      : bucketKeys.bundleCutoffManifest(editionVersion);
  try {
    return await bucket.getJson(key, CutoffManifestSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) return null;
    throw error;
  }
}
