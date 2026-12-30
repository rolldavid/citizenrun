// Scope-bound retrieval receipts for filing observations.
//
// Binds every retrieval receipt to explicit, comparable scope obligations:
//   (authority, electionId, office, subdistrictOrPool, track, term, revision)
// rather than closing every open track of a source by latest receipt alone.
//
// Invariants enforced:
// 1. A single file satisfies multiple obligations ONLY with an explicit positive coverage manifest
//    entry (with `complete: true`) for each obligation.
// 2. A 304 `not_modified` response closes an obligation ONLY when it references a previously
//    complete stored body whose covered scope matches the obligation AND whose reader revision
//    matches both the receipt and obligation revision.
// 3. When the reader revision bumps, unchanged bytes (304) MUST trigger a reparse of the stored
//    body rather than silently closing the obligation.
import { Hex64Schema, IsoInstantSchema, SlugSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { DataBucket } from '../lib/bucket.ts';

/** Default reader revision when an adapter or caller does not specify one explicitly. */
export const DEFAULT_READER_REVISION = 'reader-v1';

const SCOPE_RECEIPTS_PREFIX = 'pipeline-state/filings/scope-receipts/';
const RunIdSchema = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);

const ShortText = (max: number) => z.string().min(1).max(max);

/** Explicit, comparable 7-tuple obligation scope for a candidate filing observation. */
export const ScopeObligationSchema = z.strictObject({
  authority: ShortText(160),
  electionId: ShortText(120),
  office: ShortText(160),
  subdistrictOrPool: ShortText(160),
  track: ShortText(80),
  term: ShortText(80),
  revision: ShortText(80),
});
export type ScopeObligation = z.infer<typeof ScopeObligationSchema>;

/** Tracked obligation tied to a source and its canonical scope key. */
export const ScopeObligationRecordSchema = z.strictObject({
  source: SlugSchema,
  obligation: ScopeObligationSchema,
  requiredReaderRevision: ShortText(80).optional(),
});
export type ScopeObligationRecord = z.infer<typeof ScopeObligationRecordSchema>;

/** Positive assertion that a retrieval covered a specific obligation scope and partition. */
export const CoverageManifestEntrySchema = z.strictObject({
  obligation: ScopeObligationSchema,
  complete: z.boolean(),
  partition: z
    .strictObject({
      page: ShortText(80).nullable().optional(),
      tab: ShortText(80).nullable().optional(),
      jurisdiction: ShortText(160).nullable().optional(),
    })
    .optional(),
  rowCount: z.int().min(0).optional(),
});
export type CoverageManifestEntry = z.infer<typeof CoverageManifestEntrySchema>;

/** Previously stored body metadata used to validate conditional 304 `not_modified` receipts. */
export const StoredBodyRecordSchema = z.strictObject({
  bodySha256: Hex64Schema,
  source: SlugSchema,
  complete: z.boolean(),
  readerRevision: ShortText(80),
  fetchedAt: IsoInstantSchema,
  coverageManifest: z.array(CoverageManifestEntrySchema),
});
export type StoredBodyRecord = z.infer<typeof StoredBodyRecordSchema>;

/** One retrieval attempt receipt bound to an explicit coverage manifest and reader revision. */
export const ScopeReceiptSchema = z.strictObject({
  receiptId: ShortText(120),
  source: SlugSchema,
  attemptedAt: IsoInstantSchema,
  outcome: z.enum(['full', 'partial', 'not_modified', 'none']),
  readerRevision: ShortText(80),
  bodySha256: Hex64Schema.nullable(),
  priorBodySha256: Hex64Schema.nullable(),
  coverageManifest: z.array(CoverageManifestEntrySchema),
  reason: ShortText(120).nullable().optional(),
});
export type ScopeReceipt = z.infer<typeof ScopeReceiptSchema>;

export type ScopeReceiptRejectionReason =
  | 'missing_coverage_manifest'
  | 'partial_manifest_entry'
  | 'outcome_not_comparable'
  | 'not_modified_missing_prior_body'
  | 'not_modified_incomplete_prior_body'
  | 'not_modified_source_mismatch'
  | 'not_modified_scope_mismatch'
  | 'reader_revision_changed_reparse_required'
  | 'receipt_revision_mismatch';

export type ClosedScopeObligation = {
  readonly key: string;
  readonly source: string;
  readonly obligation: ScopeObligation;
  readonly closedByReceiptId: string;
  readonly closedAt: string;
  readonly closureMode: 'full_manifest' | 'not_modified_verified_body';
  readonly bodySha256: string;
  readonly readerRevision: string;
};

export type OpenScopeObligation = {
  readonly key: string;
  readonly source: string;
  readonly obligation: ScopeObligation;
  readonly status: 'open' | 'reparse_required';
  readonly reason: ScopeReceiptRejectionReason | 'no_matching_receipt';
  readonly priorBodySha256: string | null;
};

export type ReparseRequest = {
  readonly key: string;
  readonly source: string;
  readonly obligation: ScopeObligation;
  readonly receiptId: string;
  readonly priorBodySha256: string;
  readonly previousReaderRevision: string;
  readonly targetReaderRevision: string;
  readonly reason: 'reader_revision_changed_reparse_required';
};

export type ScopeReconciliationResult = {
  readonly closed: readonly ClosedScopeObligation[];
  readonly open: readonly OpenScopeObligation[];
  readonly reparseRequired: readonly ReparseRequest[];
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Deterministic canonical key for one 7-tuple scope obligation. */
export function scopeObligationKey(obligation: ScopeObligation): string {
  const valid = ScopeObligationSchema.parse(obligation);
  return [
    valid.authority,
    valid.electionId,
    valid.office,
    valid.subdistrictOrPool,
    valid.track,
    valid.term,
    valid.revision,
  ].join('|');
}

function manifestHasCompleteScope(
  manifest: readonly CoverageManifestEntry[],
  targetKey: string,
): { readonly present: boolean; readonly complete: boolean } {
  let present = false;
  for (const entry of manifest) {
    if (scopeObligationKey(entry.obligation) !== targetKey) {
      continue;
    }
    present = true;
    if (entry.complete) {
      return { present: true, complete: true };
    }
  }
  return { present, complete: false };
}

/**
 * Reconciles a set of scope obligations against retrieval receipts and stored body records.
 *
 * A receipt NEVER closes an obligation simply by matching `source`. Each obligation requires an
 * explicit positive coverage manifest entry matching its exact 7-tuple scope key, and a 304
 * `not_modified` receipt additionally requires a complete stored body with matching source, scope,
 * and unchanged reader revision; a bumped reader revision schedules a reparse of the unchanged
 * bytes instead of closing the obligation.
 */
export function reconcileScopeReceipts(input: {
  readonly obligations: readonly ScopeObligationRecord[];
  readonly receipts: readonly ScopeReceipt[];
  readonly storedBodies: ReadonlyMap<string, StoredBodyRecord>;
}): ScopeReconciliationResult {
  const receiptsBySource = new Map<string, ScopeReceipt[]>();
  for (const raw of input.receipts) {
    const receipt = ScopeReceiptSchema.parse(raw);
    const list = receiptsBySource.get(receipt.source) ?? [];
    list.push(receipt);
    receiptsBySource.set(receipt.source, list);
  }
  for (const list of receiptsBySource.values()) {
    list.sort(
      (a, b) => byteOrder(b.attemptedAt, a.attemptedAt) || byteOrder(a.receiptId, b.receiptId),
    );
  }

  const closed: ClosedScopeObligation[] = [];
  const open: OpenScopeObligation[] = [];
  const reparseRequired: ReparseRequest[] = [];

  for (const rawRecord of input.obligations) {
    const record = ScopeObligationRecordSchema.parse(rawRecord);
    const key = scopeObligationKey(record.obligation);
    const targetReaderRevision = record.requiredReaderRevision ?? record.obligation.revision;
    const sourceReceipts = receiptsBySource.get(record.source) ?? [];

    if (sourceReceipts.length === 0) {
      open.push({
        key,
        source: record.source,
        obligation: record.obligation,
        status: 'open',
        reason: 'no_matching_receipt',
        priorBodySha256: null,
      });
      continue;
    }

    let closedMatch: ClosedScopeObligation | null = null;
    let reparseMatch: ReparseRequest | null = null;
    let lastReason: ScopeReceiptRejectionReason = 'missing_coverage_manifest';
    let lastPriorBodySha: string | null = null;

    for (const receipt of sourceReceipts) {
      if (receipt.outcome === 'partial' || receipt.outcome === 'none') {
        lastReason = 'outcome_not_comparable';
        continue;
      }

      if (receipt.outcome === 'full') {
        const match = manifestHasCompleteScope(receipt.coverageManifest, key);
        if (!match.present) {
          lastReason = 'missing_coverage_manifest';
          continue;
        }
        if (!match.complete) {
          lastReason = 'partial_manifest_entry';
          continue;
        }
        if (receipt.readerRevision !== targetReaderRevision) {
          lastReason = 'receipt_revision_mismatch';
          continue;
        }
        if (receipt.bodySha256 === null) {
          lastReason = 'outcome_not_comparable';
          continue;
        }
        closedMatch = {
          key,
          source: record.source,
          obligation: record.obligation,
          closedByReceiptId: receipt.receiptId,
          closedAt: receipt.attemptedAt,
          closureMode: 'full_manifest',
          bodySha256: receipt.bodySha256,
          readerRevision: receipt.readerRevision,
        };
        break;
      }

      // Conditional 304 `not_modified`: must reference a previously complete stored body with
      // the same source, same scope obligation, and identical reader revision.
      if (receipt.priorBodySha256 === null) {
        lastReason = 'not_modified_missing_prior_body';
        continue;
      }
      const priorRaw = input.storedBodies.get(receipt.priorBodySha256);
      if (priorRaw === undefined) {
        lastReason = 'not_modified_missing_prior_body';
        continue;
      }
      const priorBody = StoredBodyRecordSchema.parse(priorRaw);
      lastPriorBodySha = priorBody.bodySha256;

      if (priorBody.source !== receipt.source) {
        lastReason = 'not_modified_source_mismatch';
        continue;
      }
      if (!priorBody.complete) {
        lastReason = 'not_modified_incomplete_prior_body';
        continue;
      }

      // Check whether the stored body covered this scope (ignoring revision when checking if a
      // reader revision bump requires reparsing unchanged bytes).
      const exactScope = manifestHasCompleteScope(priorBody.coverageManifest, key);
      const sameScopeIgnoringRevision = priorBody.coverageManifest.some(
        (entry) =>
          entry.complete &&
          entry.obligation.authority === record.obligation.authority &&
          entry.obligation.electionId === record.obligation.electionId &&
          entry.obligation.office === record.obligation.office &&
          entry.obligation.subdistrictOrPool === record.obligation.subdistrictOrPool &&
          entry.obligation.track === record.obligation.track &&
          entry.obligation.term === record.obligation.term,
      );

      if (!exactScope.complete && !sameScopeIgnoringRevision) {
        lastReason = 'not_modified_scope_mismatch';
        continue;
      }

      if (
        priorBody.readerRevision !== receipt.readerRevision ||
        priorBody.readerRevision !== targetReaderRevision
      ) {
        lastReason = 'reader_revision_changed_reparse_required';
        reparseMatch = {
          key,
          source: record.source,
          obligation: record.obligation,
          receiptId: receipt.receiptId,
          priorBodySha256: priorBody.bodySha256,
          previousReaderRevision: priorBody.readerRevision,
          targetReaderRevision,
          reason: 'reader_revision_changed_reparse_required',
        };
        continue;
      }

      if (!exactScope.complete) {
        lastReason = 'not_modified_scope_mismatch';
        continue;
      }

      // If the 304 receipt itself carries a non-empty manifest, verify it does not contradict the scope.
      if (receipt.coverageManifest.length > 0) {
        const receiptScope = manifestHasCompleteScope(receipt.coverageManifest, key);
        if (!receiptScope.complete) {
          lastReason = receiptScope.present
            ? 'partial_manifest_entry'
            : 'not_modified_scope_mismatch';
          continue;
        }
      }

      closedMatch = {
        key,
        source: record.source,
        obligation: record.obligation,
        closedByReceiptId: receipt.receiptId,
        closedAt: receipt.attemptedAt,
        closureMode: 'not_modified_verified_body',
        bodySha256: priorBody.bodySha256,
        readerRevision: priorBody.readerRevision,
      };
      break;
    }

    if (closedMatch !== null) {
      closed.push(closedMatch);
    } else if (reparseMatch !== null) {
      reparseRequired.push(reparseMatch);
      open.push({
        key,
        source: record.source,
        obligation: record.obligation,
        status: 'reparse_required',
        reason: 'reader_revision_changed_reparse_required',
        priorBodySha256: reparseMatch.priorBodySha256,
      });
    } else {
      open.push({
        key,
        source: record.source,
        obligation: record.obligation,
        status: 'open',
        reason: lastReason,
        priorBodySha256: lastPriorBodySha,
      });
    }
  }

  return {
    closed: closed.sort((a, b) => byteOrder(a.key, b.key)),
    open: open.sort((a, b) => byteOrder(a.key, b.key)),
    reparseRequired: reparseRequired.sort((a, b) => byteOrder(a.key, b.key)),
  };
}

/** Per-state scope receipts persisted for one filings run. */
export const RunScopeReceiptsFileSchema = z.strictObject({
  version: z.literal(1),
  run_id: RunIdSchema,
  state: StateCodeSchema,
  updated_at: IsoInstantSchema,
  receipts: z.array(ScopeReceiptSchema),
});
export type RunScopeReceiptsFile = z.infer<typeof RunScopeReceiptsFileSchema>;

/** `pipeline-state/filings/scope-receipts/bodies/<source>.json`. */
export function storedBodyKey(source: string): string {
  return `${SCOPE_RECEIPTS_PREFIX}bodies/${SlugSchema.parse(source)}.json`;
}

/** `pipeline-state/filings/scope-receipts/runs/<runId>/<ST>.json`. */
export function runScopeReceiptsKey(runId: string, state: string): string {
  return `${SCOPE_RECEIPTS_PREFIX}runs/${RunIdSchema.parse(runId)}/${StateCodeSchema.parse(state)}.json`;
}

/** Builds a canonical 7-tuple scope obligation record for a filing source observation. */
export function buildSourceScopeObligation(input: {
  readonly state: string;
  readonly source: string;
  readonly jurisdictionKey?: string | null;
  readonly expectedPublicationDay: string;
  readonly track: string;
  readonly revision?: string;
}): ScopeObligationRecord {
  const revision = input.revision ?? DEFAULT_READER_REVISION;
  const authority =
    input.jurisdictionKey ?? (input.state === 'US' ? 'federal:US' : `state:${input.state}`);
  return ScopeObligationRecordSchema.parse({
    source: input.source,
    obligation: {
      authority,
      electionId: input.expectedPublicationDay,
      office: 'all_filed_offices',
      subdistrictOrPool: input.jurisdictionKey ?? 'statewide',
      track: input.track,
      term: 'regular',
      revision,
    },
    requiredReaderRevision: revision,
  });
}

/** Reads the last stored body record for `source`, or null when absent. */
export async function readStoredBodyRecord(
  bucket: DataBucket,
  source: string,
): Promise<StoredBodyRecord | null> {
  return bucket.readIndexFile(storedBodyKey(source), StoredBodyRecordSchema);
}

/** Persists a stored body record for conditional 304 revision and scope validation. */
export async function writeStoredBodyRecord(
  bucket: DataBucket,
  record: StoredBodyRecord,
): Promise<void> {
  await bucket.putJson(
    storedBodyKey(record.source),
    StoredBodyRecordSchema.parse(record),
    StoredBodyRecordSchema,
  );
}

/** Persists per-state scope receipts for one filings run. */
export async function writeRunScopeReceipts(
  bucket: DataBucket,
  runId: string,
  state: string,
  receipts: readonly ScopeReceipt[],
  updatedAt: string,
): Promise<void> {
  const file: RunScopeReceiptsFile = RunScopeReceiptsFileSchema.parse({
    version: 1,
    run_id: runId,
    state,
    updated_at: updatedAt,
    receipts: [...receipts].sort(
      (a, b) => byteOrder(a.source, b.source) || byteOrder(a.receiptId, b.receiptId),
    ),
  });
  await bucket.putJson(runScopeReceiptsKey(runId, state), file, RunScopeReceiptsFileSchema);
}

/** Reads every persisted scope receipt across all states for `runId`. */
export async function readRunScopeReceipts(
  bucket: DataBucket,
  runId: string,
): Promise<ScopeReceipt[]> {
  const validRunId = RunIdSchema.parse(runId);
  const prefix = `${SCOPE_RECEIPTS_PREFIX}runs/${validRunId}/`;
  const states: string[] = [];
  for await (const info of bucket.list(prefix)) {
    const match = /^([A-Z]{2})\.json$/.exec(info.key.slice(prefix.length));
    if (match?.[1] !== undefined) states.push(match[1]);
  }
  const receipts: ScopeReceipt[] = [];
  for (const state of states.sort(byteOrder)) {
    const file = await bucket.readIndexFile(
      runScopeReceiptsKey(validRunId, state),
      RunScopeReceiptsFileSchema,
    );
    if (file !== null && file.run_id === validRunId) {
      receipts.push(...file.receipts);
    }
  }
  return receipts.sort(
    (a, b) => byteOrder(a.source, b.source) || byteOrder(a.receiptId, b.receiptId),
  );
}
