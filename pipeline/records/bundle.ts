// PIPE-records-bundle: the newest complete `s13-records` and `s13-own-words` outputs of every scope,
// with every scope's newest complete `s13-records-documents` output, become one published,
// complete `records` bundle. In order: the deployed loader's revision, the
// inputs, the nothing-new rule, the merge, the dispute loop and every active correction with the
// touched claims recomputed, the stage dates, directions only for `directed` bodies (INV-79), the
// asymmetry numbers, the change log, the reports and review queues, the gates, the byte-stable
// files (a local body's measures in its `legistar:<client>` part), ATTRIBUTION.md with the local
// bodies' datasets and credits, the manifest, the pointer and, with an artifact folder, the
// promotion artifact; `last-bundle.json` last. The pipeline never writes a database and never places or releases a
// hold (INV-82). Logs carry counts, scope codes and body keys only.
import { rm } from 'node:fs/promises';
import {
  BExecutiveActionLabelSchema,
  BExecutiveActionSchema,
  BUNDLE_SCHEMA_REVISION,
  looksPersonal,
} from '@citizenrun/shared';
import type { BExecutiveActionLabel } from '@citizenrun/shared';
import {
  KIND_MANIFEST_MAX_BYTES,
  KindManifestSchema,
  KindPointerSchema,
  RECORDS_FILES_R29,
  RECORDS_ROW_SCHEMAS,
} from '@citizenrun/shared/kinds';
import type {
  BIssueFamily,
  BMeasureLabel,
  BPersonDocument,
  KindManifest,
  RecordsLoadFileName,
} from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { AttributionSourceMissing } from '../bundle/attribution.ts';
import type { SourcesFile } from '../bundle/attribution.ts';
import { BundleRowInvalid, gzipFixed, sha256Hex, manifestOverLimit } from '../bundle/files.ts';
import { currentLoads } from '../bundle/load-status.ts';
import { checkoutGitSha, readLoader, versionStamp } from '../bundle/publish.ts';
import { recordResolutions, runRecordsDisputeLoop } from '../disputes/records.ts';
import type { RecordsDisputeOutcome } from '../disputes/records.ts';
import { applyRecordCorrections } from '../disputes/records-apply.ts';
import type { RecordsCheckContext } from '../disputes/records-check.ts';
import { hostOf } from '../disputes/records-types.ts';
import { bucketKeys, recordsReportKey } from '../lib/bucket.ts';
import { loadExecutiveActionIssuesSync } from '../lib/data-files.ts';
import type { ExecutiveActionIssuesFile } from '../lib/data-files.ts';
import { dataDir } from '../lib/paths.ts';
import { appendAll } from '../lib/arrays.ts';
import { loadSocrataVoteSets } from '../lib/data-files-minutes.ts';
import { StageOutputMismatchError, StageOutputMissingError } from '../lib/runner.ts';
import type { RunContext, StageResult } from '../lib/runner.ts';
import { fairnessSigned } from './claims.ts';
import {
  FullBundleInvalidError,
  FullBundleMissingError,
  readPeopleFacts,
} from './own-words-people.ts';
import type { PeopleFacts } from './own-words-people.ts';
import { asymmetryNumbers, disputeRate } from './reports.ts';
import { issueFamilyRows } from './rubric.ts';
import { writeRecordsArtifact } from './bundle-artifact.ts';
import {
  copyDocumentQueues,
  documentPublishers,
  documentsGate,
  documentsPersonalData,
  encodeDocumentTexts,
  encodePersonDocuments,
  mergeDocuments,
  readDocumentsOutputs,
} from './bundle-documents.ts';
import type { DocumentsOutput, EncodedText } from './bundle-documents.ts';
import {
  adjustMembers,
  byteOrder,
  mergeScopes,
  omitUnknownPeopleRows,
  recomputeClaims,
  relinkQuotes,
  stageDates,
} from './bundle-assemble.ts';
import type { FinalRows, MergedRows } from './bundle-assemble.ts';
import {
  checkRecordsGates,
  perBodyChecks,
  personalDataCheck,
  rubricPhrasesCheck,
  schemaValidCheck,
} from './bundle-gates.ts';
import type { GateResult } from './bundle-gates.ts';
import {
  LastRecordsBundleSchema,
  PreviousBundleInvalid,
  inputFingerprint,
  lastBundleKey,
  loadRecordsBundleInputs,
  readOwnWordsQuotes,
  readPreviousBundle,
  recordScopes,
  recordsPointerKey,
  sameInputs,
} from './bundle-inputs.ts';
import type { PreviousBundle, RecordsBundleInputs } from './bundle-inputs.ts';
import {
  labelChanges,
  publishedLabelStates,
  readLabelsPublished,
  writeLabelsPublished,
} from './bundle-labels.ts';
import {
  MINUTES_BODY_PREFIX,
  ODW_BODY_PREFIX,
  copyReviewQueues,
  localDatasets,
  minutesBodyKeys,
  odwBodyKeys,
} from './bundle-local.ts';
import {
  SCOPE_REPORT_FILES,
  copyCommitteeQueues,
  mergeService,
  readScopeOutput,
  recordsQueue,
  serviceGate,
} from './bundle-rows.ts';
import type {
  DatasetsBlock,
  ScopeExecutive,
  ScopeReportMember,
  ServiceRows,
  ServiceScope,
} from './bundle-rows.ts';
import { committeesScopes, copiedServiceScope, copyCommittees } from './build-service.ts';
import { COMMITTEES_STAGE } from './committees.ts';
import { EXECUTIVE_SCOPES, draftFromRow } from './executive.ts';
import { ExecutiveDraftError, loadHolderIndex, rowFromDraft } from './executive-holders.ts';
import { ruleLabels } from './executive-labels.ts';
import type { HolderIndex } from './executive-holders.ts';
import { EXECUTIVE_STAGE, latestExecutiveOutput } from './executive-io.ts';
import { resolveActiveReferences, retryReferences } from './bundle-references.ts';
import { applyVisibility, officialVotes, recalledBodies } from './bundle-visibility.ts';
import {
  POSITION_SUMMARIES_FILE,
  encodePositionSummaries,
  positionSummariesFingerprint,
  positionSummaryCandidates,
  resolvableSummaries,
} from './summary-bundle.ts';
import { loadMeasureSource } from './summary-measure.ts';
import type { MeasureSource } from './summary-measure.ts';
import {
  encodeRecordsFiles,
  filePath,
  localMeasureParts,
  mergeDatasets,
  readSourcesFile,
  recordsManifest,
  renderRecordsAttribution,
  rowParts,
  unionDatasets,
} from './bundle-write.ts';
import type { EncodedFile } from './bundle-write.ts';

export { LastRecordsBundleSchema, recordsPointerKey } from './bundle-inputs.ts';
export type { RecordsBundleInputs } from './bundle-inputs.ts';

export type RecordsBundleOptions = {
  /** The workflow's `--exports-dir`: a folder laid out as `record-reports/` and `record-overrides/`; null reads the home only. */
  readonly exportsDir: string | null;
  /** The folder `--artifact-dir` names; null writes no promotion artifact. */
  readonly artifactDir: string | null;
  /** The repository files; `data/` when absent. */
  readonly inputs?: RecordsBundleInputs;
  /** data/sources.yaml; read from `data/` when absent. */
  readonly sources?: SourcesFile;
  /** The position summaries' pairs (PIPE-ai-summary); read only when a findings file exists. */
  readonly summarySource?: (ctx: RunContext) => Promise<MeasureSource>;
  /** Wall clock for checking worker load status freshness; default `() => new Date()`. */
  readonly clock?: () => Date;
};

export type RecordsBundleOutcome = { result: StageResult; published: string | null };

const MANIFEST_FILE = 'manifest.json';
const ATTRIBUTION_FILE = 'ATTRIBUTION.md';
const ONE_SECOND_MS = 1000;

/** Maximum share (in percent) of referenced persons or person-referencing records that may be unknown before refusing the records bundle. */
export const UNKNOWN_PERSON_MAX_PERCENT = 2;

/** Maximum share (in percent) of quotes or person documents that may be held back for personal-data patterns before refusing the records bundle. */
export const PERSONAL_DATA_HOLD_MAX_PERCENT = 2;

/** Maximum absolute number of quotes/person-documents that may be held back for personal-data patterns before refusing the records bundle. */
export const PERSONAL_DATA_HOLD_MAX_ROWS = 50;

/** Fallback motion label used when a scraped local council motion carries a parcel address or contact. */
export const REDACTED_LOCAL_MOTION_TEXT = 'Local council motion (details omitted)';

export type PersonalDataFilterResult =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'held_back';
      readonly rows: FinalRows;
      readonly documents: readonly BPersonDocument[];
      readonly heldQuotes: number;
      readonly totalQuotes: number;
      readonly heldDocuments: number;
      readonly totalDocuments: number;
      readonly redactedRollCalls: number;
      readonly totalRollCalls: number;
      readonly strippedClaimEvidence: number;
      readonly keys: readonly string[];
      readonly byFile: Record<string, number>;
    }
  | {
      readonly kind: 'over_threshold';
      readonly heldQuotes: number;
      readonly totalQuotes: number;
      readonly heldDocuments: number;
      readonly totalDocuments: number;
      readonly redactedRollCalls: number;
      readonly totalRollCalls: number;
      readonly byFile: Record<string, number>;
    };

/**
 * Scans scraped `person_quotes`, `person_documents`, and `legistar:` local-minutes `roll_calls`
 * (never `record_bodies` or federal/state legislative `roll_calls`) with `looksPersonal`. When
 * only an isolated bounded set of rows matches (`<= 2%` per table and `<= 50` rows total), holds
 * back affected quotes/documents (relinking quote history and stripping quote evidence references
 * in `position_claims` so Gate 01 remains intact) and redacts matched `legistar:` local motion
 * labels to `REDACTED_LOCAL_MOTION_TEXT`, while the authoritative `personalDataCheck` still
 * guarantees zero personal data enters a published records bundle.
 */
export function filterPersonalDataRows(input: {
  readonly rows: FinalRows;
  readonly documents: readonly BPersonDocument[];
}): PersonalDataFilterResult {
  const heldQuoteKeys = new Set<string>();
  const heldDocumentKeys = new Set<string>();
  const redactedRollCallKeys = new Set<string>();
  const keys: string[] = [];

  for (const quote of input.rows.person_quotes) {
    if (looksPersonal(quote.quote)) {
      heldQuoteKeys.add(quote.source_key);
      keys.push(`person_quotes ${quote.source_key} quote`);
    }
  }
  for (const doc of input.documents) {
    const titleHit = looksPersonal(doc.title);
    const quoteHit = doc.quote !== null && looksPersonal(doc.quote);
    if (titleHit || quoteHit) {
      heldDocumentKeys.add(doc.source_key);
      if (titleHit) keys.push(`person_documents ${doc.source_key} title`);
      if (quoteHit) keys.push(`person_documents ${doc.source_key} quote`);
    }
  }
  for (const rollCall of input.rows.roll_calls) {
    if (rollCall.source_key.startsWith('legistar:') && looksPersonal(rollCall.motion_text)) {
      redactedRollCallKeys.add(rollCall.source_key);
      keys.push(`roll_calls ${rollCall.source_key} motion_text`);
    }
  }

  const heldQuotes = heldQuoteKeys.size;
  const heldDocuments = heldDocumentKeys.size;
  const redactedRollCalls = redactedRollCallKeys.size;
  if (heldQuotes === 0 && heldDocuments === 0 && redactedRollCalls === 0) {
    return { kind: 'none' };
  }

  const totalQuotes = input.rows.person_quotes.length;
  const totalDocuments = input.documents.length;
  const totalRollCalls = input.rows.roll_calls.length;
  const byFile: Record<string, number> = {};
  if (heldQuotes > 0) byFile['person_quotes'] = heldQuotes;
  if (heldDocuments > 0) byFile['person_documents'] = heldDocuments;
  if (redactedRollCalls > 0) byFile['roll_calls'] = redactedRollCalls;

  const totalHeld = heldQuotes + heldDocuments + redactedRollCalls;
  const quotesWithinLimit =
    heldQuotes === 0 ||
    (heldQuotes <= PERSONAL_DATA_HOLD_MAX_ROWS &&
      heldQuotes * 100 <= totalQuotes * PERSONAL_DATA_HOLD_MAX_PERCENT);
  const documentsWithinLimit =
    heldDocuments === 0 ||
    (heldDocuments <= PERSONAL_DATA_HOLD_MAX_ROWS &&
      heldDocuments * 100 <= totalDocuments * PERSONAL_DATA_HOLD_MAX_PERCENT);
  const rollCallsWithinLimit =
    redactedRollCalls === 0 ||
    (redactedRollCalls <= PERSONAL_DATA_HOLD_MAX_ROWS &&
      redactedRollCalls * 100 <= totalRollCalls * PERSONAL_DATA_HOLD_MAX_PERCENT);
  if (
    !quotesWithinLimit ||
    !documentsWithinLimit ||
    !rollCallsWithinLimit ||
    totalHeld > PERSONAL_DATA_HOLD_MAX_ROWS
  ) {
    return {
      kind: 'over_threshold',
      heldQuotes,
      totalQuotes,
      heldDocuments,
      totalDocuments,
      redactedRollCalls,
      totalRollCalls,
      byFile,
    };
  }

  const personQuotes =
    heldQuoteKeys.size === 0
      ? input.rows.person_quotes
      : relinkQuotes(
          input.rows.person_quotes,
          input.rows.person_quotes.filter((quote) => !heldQuoteKeys.has(quote.source_key)),
          heldQuoteKeys,
        );

  let strippedClaimEvidence = 0;
  const positionClaims =
    heldQuoteKeys.size === 0
      ? input.rows.position_claims
      : input.rows.position_claims.flatMap((claim) => {
          if (
            !claim.evidence.some((entry) => entry.type === 'quote' && heldQuoteKeys.has(entry.key))
          ) {
            return [claim];
          }
          const nextEvidence = claim.evidence.filter(
            (entry) => !(entry.type === 'quote' && heldQuoteKeys.has(entry.key)),
          );
          strippedClaimEvidence += claim.evidence.length - nextEvidence.length;
          return nextEvidence.length === 0 ? [] : [{ ...claim, evidence: nextEvidence }];
        });

  const rollCalls =
    redactedRollCallKeys.size === 0
      ? input.rows.roll_calls
      : input.rows.roll_calls.map((rollCall) =>
          redactedRollCallKeys.has(rollCall.source_key)
            ? { ...rollCall, motion_text: REDACTED_LOCAL_MOTION_TEXT }
            : rollCall,
        );

  const documents =
    heldDocumentKeys.size === 0
      ? input.documents
      : input.documents.filter((doc) => !heldDocumentKeys.has(doc.source_key));

  return {
    kind: 'held_back',
    rows: {
      ...input.rows,
      person_quotes: personQuotes,
      position_claims: positionClaims,
      roll_calls: rollCalls,
    },
    documents,
    heldQuotes,
    totalQuotes,
    heldDocuments,
    totalDocuments,
    redactedRollCalls,
    totalRollCalls,
    strippedClaimEvidence,
    keys,
    byFile,
  };
}

/**
 * Formats safe, content-free gate details for `records.bundle_refused` logs. By contract,
 * `bundle-gates.ts` details hold only counts and up to 20 failing key/field identifiers (never
 * row content or PII). For `records_gate_13`, keep only the count prefix because committee seat
 * keys include person identifiers already summarized by `records.service_gate_failed`.
 */
function safeRefusalGateDetails(failed: readonly GateResult[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const check of failed) {
    out[check.name] =
      check.name === 'records_gate_13'
        ? (check.detail.split(':')[0] ?? check.detail)
        : check.detail;
  }
  return out;
}

export type UnknownPeopleFilterResult =
  | { readonly kind: 'none' }
  | {
      readonly kind: 'held_back';
      readonly rows: FinalRows;
      readonly documents: readonly BPersonDocument[];
      readonly service: ServiceRows;
      readonly executiveParts: readonly ExecutivePart[];
      readonly unknownPeople: number;
      readonly referencedPeople: number;
      readonly heldBackRows: number;
      readonly totalPersonRows: number;
      readonly byFile: Record<string, number>;
    }
  | {
      readonly kind: 'over_threshold';
      readonly unknownPeople: number;
      readonly referencedPeople: number;
      readonly unknownRows: number;
      readonly totalPersonRows: number;
      readonly byFile: Record<string, number>;
    };

function referencedPersonKey(row: unknown): string | null {
  const key = (row as { person_key?: unknown } | null | undefined)?.person_key;
  if (typeof key !== 'string' || key === '' || key.startsWith('filing:')) return null;
  return key;
}

/**
 * Checks every person-referencing table against `knownPeople`. When at most
 * `UNKNOWN_PERSON_MAX_PERCENT` (2%) of referenced persons AND at most 2% of person-referencing
 * records are unknown, sets aside only those rows (plus dependent executive action labels) and
 * reports counts so the rest of the records bundle can publish. Above 2%, returns `over_threshold`
 * so the records bundle is refused.
 */
export function filterUnknownPeople(input: {
  readonly rows: FinalRows;
  readonly documents: readonly BPersonDocument[];
  readonly service: ServiceRows;
  readonly executiveParts: readonly ExecutivePart[];
  readonly knownPeople: ReadonlySet<string>;
  readonly omittedUnknown?: {
    readonly member_votes?: readonly unknown[];
    readonly record_body_members?: readonly unknown[];
  };
}): UnknownPeopleFilterResult {
  const referencedPeople = new Set<string>();
  const unknownPeople = new Set<string>();
  const byFile: Record<string, number> = {};
  let totalPersonRows = 0;
  let unknownRows = 0;

  const inspect = (file: string, list: readonly unknown[]): void => {
    for (const row of list) {
      const personKey = referencedPersonKey(row);
      if (personKey === null) continue;
      totalPersonRows += 1;
      referencedPeople.add(personKey);
      if (!input.knownPeople.has(personKey)) {
        unknownPeople.add(personKey);
        unknownRows += 1;
        byFile[file] = (byFile[file] ?? 0) + 1;
      }
    }
  };

  inspect('measure_sponsors', input.rows.measure_sponsors);
  inspect('member_votes', input.rows.member_votes);
  inspect('record_body_members', input.rows.record_body_members);
  if (input.omittedUnknown?.member_votes !== undefined) {
    inspect('member_votes', input.omittedUnknown.member_votes);
  }
  if (input.omittedUnknown?.record_body_members !== undefined) {
    inspect('record_body_members', input.omittedUnknown.record_body_members);
  }
  inspect('position_claims', input.rows.position_claims);
  inspect('person_quotes', input.rows.person_quotes);
  inspect('person_documents', input.documents);
  inspect(
    'committee_seats',
    input.service.committee_seats.map((entry) => entry.row),
  );
  inspect('member_attendance', input.service.member_attendance);
  for (const part of input.executiveParts) {
    inspect('executive_actions', part.rows);
  }

  if (unknownPeople.size === 0) {
    return { kind: 'none' };
  }

  const peopleWithinLimit =
    unknownPeople.size * 100 <= referencedPeople.size * UNKNOWN_PERSON_MAX_PERCENT;
  const rowsWithinLimit = unknownRows * 100 <= totalPersonRows * UNKNOWN_PERSON_MAX_PERCENT;
  if (!peopleWithinLimit || !rowsWithinLimit) {
    return {
      kind: 'over_threshold',
      unknownPeople: unknownPeople.size,
      referencedPeople: referencedPeople.size,
      unknownRows,
      totalPersonRows,
      byFile,
    };
  }

  const keep = (row: unknown): boolean => {
    const key = referencedPersonKey(row);
    return key === null || !unknownPeople.has(key);
  };

  const rows: FinalRows = {
    ...input.rows,
    measure_sponsors: input.rows.measure_sponsors.filter(keep),
    member_votes: input.rows.member_votes.filter(keep),
    record_body_members: input.rows.record_body_members.filter(keep),
    position_claims: input.rows.position_claims.filter(keep),
    person_quotes: input.rows.person_quotes.filter(keep),
  };
  const documents = input.documents.filter(keep);
  const service: ServiceRows = {
    ...input.service,
    committee_seats: input.service.committee_seats.filter((entry) => keep(entry.row)),
    member_attendance: input.service.member_attendance.filter(keep),
  };

  let cascadedLabels = 0;
  const executiveParts = input.executiveParts.map((part) => {
    const droppedActions = new Set<string>();
    const keptRows = part.rows.filter((row) => {
      if (keep(row)) return true;
      if (typeof row.key === 'string') droppedActions.add(row.key);
      return false;
    });
    if (droppedActions.size === 0) return part;
    const keptLabels = part.labels.filter((label) => !droppedActions.has(label.action_key));
    cascadedLabels += part.labels.length - keptLabels.length;
    return { ...part, rows: keptRows, labels: keptLabels };
  });
  if (cascadedLabels > 0) {
    byFile[EXECUTIVE_LABELS_FILE] = (byFile[EXECUTIVE_LABELS_FILE] ?? 0) + cascadedLabels;
  }

  return {
    kind: 'held_back',
    rows,
    documents,
    service,
    executiveParts,
    unknownPeople: unknownPeople.size,
    referencedPeople: referencedPeople.size,
    heldBackRows: unknownRows + cascadedLabels,
    totalPersonRows,
    byFile,
  };
}

/** Strict row-schema check for auxiliary tables encoded outside `RECORDS_FILES_R7` before publish. */
function auxiliarySchemaValidCheck(
  service: ServiceRows,
  positionSummaries: readonly unknown[],
): GateResult {
  const failures: string[] = [];
  let checked = 0;
  for (const entry of service.record_committees) {
    checked += 1;
    if (!RECORDS_ROW_SCHEMAS.record_committees.safeParse(entry.row).success) {
      const key = (entry.row as { source_key?: unknown } | null)?.source_key;
      failures.push(`record_committees ${typeof key === 'string' ? key : '(no key)'}`);
    }
  }
  for (const row of positionSummaries) {
    checked += 1;
    if (!RECORDS_ROW_SCHEMAS.position_summaries.safeParse(row).success) {
      const key = (row as { source_key?: unknown } | null)?.source_key;
      failures.push(`position_summaries ${typeof key === 'string' ? key : '(no key)'}`);
    }
  }
  const unique = [...new Set(failures)];
  const detail =
    unique.length === 0
      ? `checked ${String(checked)}; failed 0`
      : `checked ${String(checked)}; failed ${String(unique.length)}: ${unique.slice(0, GATE_SHOWN_KEYS).join(', ')}`;
  return {
    name: 'schema_valid_auxiliary',
    passed: unique.length === 0,
    detail: detail.length <= GATE_DETAIL_MAX ? detail : `${detail.slice(0, GATE_DETAIL_MAX - 1)}…`,
  };
}

type Check = { name: string; passed: boolean; detail: string };

/** The command's exit code: 1 when any check failed (nothing published, or the artifact failed), else 0. */
export function recordsBundleExitCode(outcome: RecordsBundleOutcome): 0 | 1 {
  return outcome.result.checks.some((check) => !check.passed) ? 1 : 0;
}

function outcome(
  checks: readonly Check[],
  published: string | null,
  extra: Partial<Pick<StageResult, 'files' | 'datasets'>> = {},
): RecordsBundleOutcome {
  return {
    result: { files: extra.files ?? [], checks, datasets: extra.datasets ?? {} },
    published,
  };
}

function refused(
  ctx: RunContext,
  reason: string,
  detail = 'nothing written',
): RecordsBundleOutcome {
  ctx.log.warn('records.bundle_refused', { reason });
  return outcome([{ name: reason, passed: false, detail }], null);
}

/** The first `<stamp>-records` version from `now` whose manifest is not yet in the bucket. */
async function freeVersion(ctx: RunContext): Promise<string> {
  for (let at = ctx.now.getTime(); ; at += ONE_SECOND_MS) {
    const version = `${versionStamp(new Date(at))}-records`;
    if ((await ctx.bucket.head(bucketKeys.bundleFile(version, MANIFEST_FILE))) === null) {
      return version;
    }
  }
}

type ScopeOutput = NonNullable<Awaited<ReturnType<typeof readScopeOutput>>> & { scope: string };

function loadOrder(name: RecordsLoadFileName): number {
  return RECORDS_FILES_R29.indexOf(name);
}

/** The committee and attendance rows of every scope, and what the committees outputs add to the inputs. */
type ServiceInputs = {
  scopes: ServiceScope[];
  /** `s13-records-committees/<scope>/<file>` SHA-256s of the committees outputs read directly. */
  fingerprint: Record<string, string>;
  /** The datasets of the committees outputs read directly. */
  datasets: DatasetsBlock[];
};

/**
 * Each scope's committees and attendance (PIPE-records-committees, PIPE-records-attendance): a
 * records scope's from its `s13-records` output, or its committees from its newest complete
 * committees output when that output carries none or its only committee failures are orphan seats.
 * Every other scope with a complete committees output contributes committees without attendance.
 * A scope with neither leaves its committee part out, so the loader keeps its rows.
 */
async function readServiceInputs(
  ctx: RunContext,
  outputs: readonly ScopeOutput[],
  known: ReadonlySet<string>,
): Promise<ServiceInputs> {
  const out: ServiceInputs = { scopes: [], fingerprint: {}, datasets: [] };
  const direct = async (scope: string, newerThan?: string): Promise<ServiceScope | null> => {
    const copy = await copyCommittees(ctx, scope, newerThan);
    if (copy === null) return null;
    const replacement = await copiedServiceScope(scope, copy);
    if (newerThan !== undefined && replacement.service.committee_seats.length === 0) return null;
    for (const [name, sha] of Object.entries(copy.fileSha)) {
      out.fingerprint[`${COMMITTEES_STAGE}/${scope}/${name}`] = sha;
    }
    out.datasets.push(copy.datasets);
    return replacement;
  };
  for (const output of outputs) {
    const own: ServiceScope = {
      scope: output.scope,
      service: output.service,
      queue: recordsQueue(ctx, output.scope, output.meta),
    };
    let newerThan: string | undefined;
    if (output.service.committees_listed) {
      // The full edition can change between a scope build and publication. Only a missing
      // person warrants a fresh committee snapshot. Never filter rows or replace attendance.
      let missing = 0;
      let otherFailures = 0;
      const committees = mergeService([own]);
      serviceGate(
        { ...committees, member_attendance: [] },
        {
          knownPerson: (key) => known.has(key),
          bodies: new Set(),
          members: new Set(),
          onFailure: (_scope, reason) => {
            if (reason === 'person_missing') missing++;
            else otherFailures++;
          },
        },
      );
      if (missing === 0 || otherFailures > 0) {
        out.scopes.push(own);
        continue;
      }
      newerThan = output.meta.finished_at;
      ctx.log.warn('records.committees_stale', { scope: output.scope, missing });
    }
    const read = await direct(output.scope, newerThan);
    if (read !== null && newerThan !== undefined) {
      ctx.log.info('records.committees_refreshed', {
        scope: output.scope,
        seats: read.service.committee_seats.length,
      });
    }
    out.scopes.push(
      read === null
        ? own
        : {
            ...read,
            service: {
              ...read.service,
              member_attendance: output.service.member_attendance,
              attendance_listed: output.service.attendance_listed,
            },
          },
    );
  }
  const records = new Set(outputs.map((output) => output.scope));
  const skipped: string[] = [];
  for (const scope of await committeesScopes(ctx)) {
    if (records.has(scope)) continue;
    const read = await direct(scope);
    if (read === null) {
      skipped.push(scope);
    } else {
      out.scopes.push(read);
    }
  }
  if (skipped.length > 0) {
    ctx.log.warn('records.committees_output_incomplete', { scopes: skipped });
  }
  return out;
}

/** JSON of a report, as the owner reads it. */
function reportBytes(value: unknown): Uint8Array {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

/**
 * Each scope output's reports, copied under the version, and the review queues under `queues/`,
 * before the gates decide.
 */
async function copyScopeReports(
  ctx: RunContext,
  version: string,
  outputs: readonly ScopeOutput[],
): Promise<number> {
  let written = await copyReviewQueues(
    ctx,
    version,
    outputs.map((output) => output.reports),
  );
  for (const output of outputs) {
    for (const [member, file] of Object.entries(SCOPE_REPORT_FILES) as [
      ScopeReportMember,
      string,
    ][]) {
      await ctx.bucket.putBytes(
        recordsReportKey(version, `${output.scope}/${file}`),
        reportBytes(output.reports[member]),
        'application/json',
      );
      written += 1;
    }
  }
  return written;
}

/**
 * One scope's executive actions in the bundle: its part of `executive_actions`, its part of
 * `executive_action_labels` and its queues.
 */
type ExecutivePart = Omit<ScopeExecutive, 'labels'> & {
  readonly scope: string;
  readonly labels: readonly BExecutiveActionLabel[];
};

/** The bundle file of the executive actions (DL-S17), one part per scope. */
const EXECUTIVE_FILE = 'executive_actions';
/** The bundle file of the executive action labels, one part per scope with its actions. */
const EXECUTIVE_LABELS_FILE = 'executive_action_labels';
const GATE_12 = 'records_gate_12';
const GATE_14 = 'records_gate_14';
const GATE_DETAIL_MAX = 2000;
const GATE_SHOWN_KEYS = 20;

function byteOrderOf(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/**
 * The executive parts: each records scope's actions as `records-build` copied them, then each other
 * executive scope's newest complete `s13-records-executive` output, read directly (a state with no
 * records body has no `s13-records` output to carry it), in scope order. The direct reads' files
 * join the inputs fingerprint. Each part's labels are the ones `records-build` assembled; a part
 * read directly, or copied before the labels were written, takes the `rule` labels of the rule file
 * (its only labels: an executive order is labelled only in a records scope), whose content joins
 * the fingerprint too.
 */
async function loadExecutiveParts(
  ctx: RunContext,
  outputs: readonly ScopeOutput[],
  ruleFile: ExecutiveActionIssuesFile | null = loadExecutiveActionIssuesSync(dataDir()),
): Promise<{ parts: ExecutivePart[]; fingerprint: Record<string, string> }> {
  const parts: ExecutivePart[] = [];
  const fingerprint: Record<string, string> = {
    'data/executive_action_issues': sha256Hex(Buffer.from(JSON.stringify(ruleFile), 'utf8')),
  };
  const records = new Set(outputs.map((output) => output.scope));
  for (const output of outputs) {
    if (output.executive === null) continue;
    const { labels, ...executive } = output.executive;
    parts.push({
      scope: output.scope,
      ...executive,
      labels: labels ?? ruleLabels(executive.rows, ruleFile),
    });
  }
  for (const scope of EXECUTIVE_SCOPES) {
    if (records.has(scope)) continue;
    let latest;
    try {
      latest = await latestExecutiveOutput(ctx, scope);
    } catch (error) {
      if (!(
        error instanceof StageOutputMismatchError || error instanceof StageOutputMissingError
      )) {
        throw error;
      }
      ctx.log.warn('records.executive_output_unreadable', { scope });
      continue;
    }
    if (latest === null) continue;
    parts.push({
      scope,
      rows: latest.rows,
      holderConflicts: { scope, entries: [...latest.queues.holderConflicts] },
      agenciesUnmatched: { scope, entries: [...latest.queues.agenciesUnmatched] },
      report: latest.report,
      labels: ruleLabels(latest.rows, ruleFile),
    });
    for (const file of latest.meta.files) {
      fingerprint[`${EXECUTIVE_STAGE}/${scope}/${file.name}`] = file.sha256;
    }
  }
  parts.sort((a, b) => byteOrderOf(a.scope, b.scope));
  return { parts, fingerprint };
}

/**
 * One executive part as the bundle file: every row parsed with B-executive_actions, sorted by
 * `key` in byte order, one row a line with the schema's field order, gzipped with a fixed header.
 */
function encodeExecutivePart(rows: readonly ExecutivePart['rows'][number][]): {
  bytes: Uint8Array;
  sha256: string;
  rows: number;
} {
  const parsed = rows.map((row) => {
    const result = BExecutiveActionSchema.safeParse(row);
    if (!result.success) throw new BundleRowInvalid(EXECUTIVE_FILE, row.key);
    return result.data;
  });
  parsed.sort((a, b) => byteOrderOf(a.key, b.key));
  const bytes = gzipFixed(parsed.map((row) => `${JSON.stringify(row)}\n`).join(''));
  return { bytes, sha256: sha256Hex(bytes), rows: parsed.length };
}

/**
 * One executive part's labels as the bundle file: every row parsed with B-executive_action_labels,
 * sorted by `source_key` in byte order, gzipped with a fixed header.
 */
function encodeExecutiveLabelsPart(rows: readonly BExecutiveActionLabel[]): {
  bytes: Uint8Array;
  sha256: string;
  rows: number;
} {
  const parsed = rows.map((row) => {
    const result = BExecutiveActionLabelSchema.safeParse(row);
    if (!result.success) throw new BundleRowInvalid(EXECUTIVE_LABELS_FILE, row.source_key);
    return result.data;
  });
  parsed.sort((a, b) => byteOrderOf(a.source_key, b.source_key));
  const bytes = gzipFixed(parsed.map((row) => `${JSON.stringify(row)}\n`).join(''));
  return { bytes, sha256: sha256Hex(bytes), rows: parsed.length };
}

/** Each executive part's report and two queues, copied under `queues/` before the gates decide. */
async function copyExecutiveQueues(
  ctx: RunContext,
  version: string,
  parts: readonly ExecutivePart[],
): Promise<number> {
  let written = 0;
  for (const part of parts) {
    const files: [string, unknown][] = [
      [`queues/executive-holder-conflicts-${part.scope}.json`, part.holderConflicts],
      [`queues/executive-agencies-unmatched-${part.scope}.json`, part.agenciesUnmatched],
      [`queues/executive-report-${part.scope}.json`, part.report],
    ];
    for (const [path, value] of files) {
      await ctx.bucket.putBytes(
        recordsReportKey(version, path),
        reportBytes(value),
        'application/json',
      );
      written += 1;
    }
  }
  return written;
}

/**
 * records_gate_12, its pipeline side: every executive row parses with B-executive_actions and
 * carries its part's scope, its office key is an office of the newest full bundle, and a set
 * person is a person of it with an officeholder row for the office whose `since` is on or before
 * the action date and whose `until` is null or on or after it. `index` null (no readable full
 * bundle) fails every row.
 */
export function executiveGate(
  parts: readonly ExecutivePart[],
  index: HolderIndex | null,
): GateResult {
  const failures: string[] = [];
  let checked = 0;
  for (const part of parts) {
    for (const row of part.rows) {
      checked += 1;
      if (!BExecutiveActionSchema.safeParse(row).success || row.scope !== part.scope) {
        failures.push(`${row.key}: fields`);
        continue;
      }
      if (index === null) {
        failures.push(`${row.key}: no full bundle`);
        continue;
      }
      if (!index.offices.has(row.office_key)) {
        failures.push(`${row.key}: office`);
        continue;
      }
      if (row.person_key === null) continue;
      if (!index.people.has(row.person_key)) {
        failures.push(`${row.key}: person`);
        continue;
      }
      const covered = (index.terms.get(row.office_key) ?? []).some(
        (term) =>
          term.personKey === row.person_key &&
          term.since !== null &&
          term.since <= row.action_date &&
          (term.until === null || term.until >= row.action_date),
      );
      if (!covered) failures.push(`${row.key}: term`);
    }
  }
  const unique = [...new Set(failures)];
  const detail =
    unique.length === 0
      ? `checked ${String(checked)}; failed 0`
      : `checked ${String(checked)}; failed ${String(unique.length)}: ${unique.slice(0, GATE_SHOWN_KEYS).join(', ')}`;
  return {
    name: GATE_12,
    passed: unique.length === 0,
    detail: detail.length <= GATE_DETAIL_MAX ? detail : `${detail.slice(0, GATE_DETAIL_MAX - 1)}…`,
  };
}

/**
 * records_gate_14, its pipeline side: every executive action label parses with
 * B-executive_action_labels (its shape check, a family of its own issue, a rule label on a 287(g)
 * agreement and a pass label on an executive order), its action is an action of its own part, and
 * its family, when set, is a family of the bundle with the label's issue. No direction exists to
 * check: the file has none (R2).
 */
export function executiveLabelsGate(
  parts: readonly Pick<ExecutivePart, 'scope' | 'rows' | 'labels'>[],
  families: readonly Pick<BIssueFamily, 'source_key' | 'issue_id'>[],
): GateResult {
  const issueOf = new Map(families.map((family) => [family.source_key, family.issue_id]));
  const failures: string[] = [];
  let checked = 0;
  for (const part of parts) {
    const actions = new Set(part.rows.map((row) => row.key));
    for (const label of part.labels) {
      checked += 1;
      if (!BExecutiveActionLabelSchema.safeParse(label).success) {
        failures.push(`${label.source_key}: fields`);
      } else if (!actions.has(label.action_key)) {
        failures.push(`${label.source_key}: action`);
      } else if (label.family_id !== null && issueOf.get(label.family_id) !== label.issue_id) {
        failures.push(`${label.source_key}: family`);
      }
    }
  }
  const unique = [...new Set(failures)];
  const detail =
    unique.length === 0
      ? `checked ${String(checked)}; failed 0`
      : `checked ${String(checked)}; failed ${String(unique.length)}: ${unique.slice(0, GATE_SHOWN_KEYS).join(', ')}`;
  return {
    name: GATE_14,
    passed: unique.length === 0,
    detail: detail.length <= GATE_DETAIL_MAX ? detail : `${detail.slice(0, GATE_DETAIL_MAX - 1)}…`,
  };
}

function executiveRowMismatchReason(
  row: ExecutivePart['rows'][number],
  index: HolderIndex,
): 'office' | 'person' | 'term' | null {
  if (!index.offices.has(row.office_key)) return 'office';
  if (row.person_key === null) return null;
  if (!index.people.has(row.person_key)) return 'person';
  const covered = (index.terms.get(row.office_key) ?? []).some(
    (term) =>
      term.personKey === row.person_key &&
      term.since !== null &&
      term.since <= row.action_date &&
      (term.until === null || term.until >= row.action_date),
  );
  return covered ? null : 'term';
}

export type ReconciledExecutiveParts = {
  readonly parts: readonly ExecutivePart[];
  readonly rematchedRows: number;
  readonly heldBackKeys: readonly string[];
  readonly byReason: Readonly<Record<string, number>>;
};

/**
 * When the newest full edition is newer than kept executive rows, re-matches any row that no longer
 * fits the full edition against `index` and holds back any row that still fails to match an office,
 * person, or covering term (along with its action labels) instead of refusing the entire bundle.
 */
export function reconcileExecutiveParts(
  parts: readonly ExecutivePart[],
  index: HolderIndex,
): ReconciledExecutiveParts {
  const fullPublishedAt = index.publishedAt;
  if (fullPublishedAt === undefined) {
    return { parts, rematchedRows: 0, heldBackKeys: [], byReason: {} };
  }
  let rematchedRows = 0;
  const heldBackKeys: string[] = [];
  const byReason: Record<string, number> = {};
  const reconciled: ExecutivePart[] = [];

  for (const part of parts) {
    const conflicts = new Map(
      part.holderConflicts.entries.map((entry) => [entry.key, entry] as const),
    );
    const nextRows: ExecutivePart['rows'][number][] = [];
    const droppedKeys = new Set<string>();

    for (const row of part.rows) {
      if (!BExecutiveActionSchema.safeParse(row).success || row.scope !== part.scope) {
        nextRows.push(row);
        continue;
      }
      const mismatch = executiveRowMismatchReason(row, index);
      if (mismatch === null || fullPublishedAt <= row.checked_at) {
        nextRows.push(row);
        continue;
      }
      // The full edition is newer than this kept row and it no longer fits: try re-matching first.
      if (index.offices.has(row.office_key)) {
        const draft = draftFromRow(row, index, conflicts);
        if (draft !== null) {
          try {
            const rebuilt = rowFromDraft(index, draft, row.checked_at).row;
            const rebuiltMismatch = executiveRowMismatchReason(rebuilt, index);
            const keptHolderOrUnset = row.person_key === null || rebuilt.person_key !== null;
            if (rebuiltMismatch === null && keptHolderOrUnset) {
              nextRows.push(rebuilt);
              rematchedRows += 1;
              continue;
            }
          } catch (error) {
            if (!(error instanceof ExecutiveDraftError)) throw error;
          }
        }
      }
      droppedKeys.add(row.key);
      heldBackKeys.push(row.key);
      byReason[mismatch] = (byReason[mismatch] ?? 0) + 1;
    }

    if (droppedKeys.size === 0) {
      reconciled.push({ ...part, rows: nextRows });
    } else {
      reconciled.push({
        ...part,
        rows: nextRows,
        labels: part.labels.filter((label) => !droppedKeys.has(label.action_key)),
      });
    }
  }

  return { parts: reconciled, rematchedRows, heldBackKeys, byReason };
}

/** The holder index for gate 12, read only when there are executive rows; null when it cannot be read. */
async function executiveGateIndex(
  ctx: RunContext,
  parts: readonly ExecutivePart[],
): Promise<HolderIndex | null> {
  if (!parts.some((part) => part.rows.length > 0)) return null;
  try {
    return await loadHolderIndex(ctx);
  } catch (error) {
    if (error instanceof FullBundleMissingError || error instanceof FullBundleInvalidError) {
      return null;
    }
    throw error;
  }
}

/** The dispute checks by target type and source check, with the results and override sources. */
function disputeCounts(
  loop: RecordsDisputeOutcome,
  resolutions: ReturnType<typeof recordResolutions>,
): Record<string, unknown> {
  const byTarget: Record<string, Record<string, number>> = {};
  const resultOf = new Map(
    resolutions.reportResolutions.map((row) => [row.report_id, row.result] as const),
  );
  for (const report of loop.reports) {
    const check = loop.checks.get(report.report_id);
    if (check === undefined) continue;
    const counts = (byTarget[report.target_type] ??= {});
    counts[check.sourceCheck] = (counts[check.sourceCheck] ?? 0) + 1;
    const result = resultOf.get(report.report_id);
    if (result !== undefined) counts[`result_${result}`] = (counts[`result_${result}`] ?? 0) + 1;
  }
  const overrides: Record<string, number> = {};
  for (const row of resolutions.overrideResolutions) {
    overrides[row.source] = (overrides[row.source] ?? 0) + 1;
  }
  return { by_target: byTarget, overrides, loop: loop.counts };
}

/** The label keys with an `error` verdict in any owner run or monthly entry of the audits files. */
function auditErrorLabels(inputs: RecordsBundleInputs): Set<string> {
  const out = new Set<string>();
  for (const file of inputs.audits.values()) {
    for (const run of file.runs) {
      if (run.recall_by !== 'owner') continue;
      for (const label of run.labels) if (label.verdict === 'error') out.add(label.label);
      for (const monthly of run.monthly) {
        for (const label of monthly.labels) if (label.verdict === 'error') out.add(label.label);
      }
    }
  }
  return out;
}

/**
 * The labels a dispute was upheld on: those a `label-overrides.yaml` entry with reason
 * `dispute_upheld` names, and every label of a measure an active override with a report names.
 */
function upheldLabels(
  inputs: RecordsBundleInputs,
  loop: RecordsDisputeOutcome,
  labels: readonly BMeasureLabel[],
): Set<string> {
  const out = new Set(
    inputs.labelOverrides
      .filter((entry) => entry.reason === 'dispute_upheld')
      .map((entry) => entry.label),
  );
  const measures = new Set(
    loop.overrides
      .filter((row) => row.target_type === 'measure_label' && row.report_id !== null)
      .map((row) => row.target_key),
  );
  for (const label of labels) {
    if (measures.has(label.measure_key)) out.add(label.source_key);
  }
  return out;
}

/** The dispute loop's view of the merged rows (PIPE-dispute-loop steps 2 and 3). */
function checkContext(
  merged: MergedRows,
  people: PeopleFacts,
  previous: PreviousBundle | null,
): RecordsCheckContext {
  const rollCallsByMeasure = new Map<string, MergedRows['roll_calls']>();
  for (const rollCall of merged.roll_calls) {
    const list = rollCallsByMeasure.get(rollCall.measure_key) ?? [];
    list.push(rollCall);
    rollCallsByMeasure.set(rollCall.measure_key, list);
  }
  const quoteHosts = new Map<string, Set<string>>();
  for (const quote of merged.person_quotes) {
    const host = hostOf(quote.source_url);
    if (host === null) continue;
    const hosts = quoteHosts.get(quote.person_key) ?? new Set<string>();
    hosts.add(host);
    quoteHosts.set(quote.person_key, hosts);
  }
  const votes = previous === null ? merged.member_votes : previous.rows.member_votes;
  return {
    bodies: new Map(merged.record_bodies.map((body) => [body.source_key, body])),
    rollCalls: new Map(merged.roll_calls.map((rollCall) => [rollCall.source_key, rollCall])),
    measures: new Map(merged.measures.map((measure) => [measure.source_key, measure])),
    rollCallsByMeasure,
    quotes: new Map(merged.person_quotes.map((quote) => [quote.source_key, quote])),
    publishedVotes: new Map(votes.map((vote) => [vote.source_key, vote])),
    personSiteHosts: (personKey) => {
      const hosts = new Set(quoteHosts.get(personKey) ?? []);
      const site = hostOf(people.websiteOf(personKey));
      if (site !== null) hosts.add(site);
      return [...hosts].sort(byteOrder);
    },
    lastNameOf: (personKey) => people.lastNameOf(personKey),
  };
}

type Loaded = {
  inputs: RecordsBundleInputs;
  scopes: string[];
  bodies: string[];
  outputs: ScopeOutput[];
  service: ServiceInputs;
  quotes: { scope: string; rows: FinalRows['person_quotes']; sha256: string }[];
  documents: DocumentsOutput[];
  people: PeopleFacts;
  previous: PreviousBundle | null;
};

/** Step 1: every input, or the refusal that names what is missing. */
async function loadInputs(
  ctx: RunContext,
  opts: RecordsBundleOptions,
): Promise<Loaded | RecordsBundleOutcome> {
  const inputsStart = Date.now();
  const inputs = opts.inputs ?? (await loadRecordsBundleInputs());
  const scopes = recordScopes(inputs.bodies);
  ctx.log.info('records.bundle_read_group', {
    group: 'config_inputs',
    scopes: scopes.length,
    bodies: inputs.bodies.length,
    elapsedMs: Date.now() - inputsStart,
  });
  if (scopes.length === 0) {
    return refused(ctx, 'bodies_missing');
  }
  const bodies = [...inputs.bodies].sort((a, b) => a.sort - b.sort).map((body) => body.key);
  const outputs: ScopeOutput[] = [];
  const scopeOutputsStart = Date.now();
  for (let i = 0; i < scopes.length; i += 1) {
    const scope = scopes[i];
    if (scope === undefined) continue;
    const scopeStart = Date.now();
    const output = await readScopeOutput(ctx, scope);
    if (output === null) {
      return refused(ctx, `scope_output_missing:${scope}`);
    }
    outputs.push({ ...output, scope });
    ctx.log.info('records.bundle_read_group', {
      group: 'scope_output',
      scope,
      index: i + 1,
      total: scopes.length,
      elapsedMs: Date.now() - scopeStart,
    });
  }
  ctx.log.info('records.bundle_read_group', {
    group: 'scope_outputs',
    scopes: outputs.length,
    elapsedMs: Date.now() - scopeOutputsStart,
  });
  // The minutes and dynamic Open Data Works bodies are in no `bodies.yaml`: each scope output's rows name them.
  appendAll(bodies, minutesBodyKeys(outputs.map((output) => output.rows.record_bodies)));
  appendAll(bodies, odwBodyKeys(outputs.map((output) => output.rows.record_bodies)));
  const quotes: Loaded['quotes'] = [];
  const missing: string[] = [];
  const ownWordsStart = Date.now();
  for (const scope of scopes) {
    const found = await readOwnWordsQuotes(ctx, scope);
    if (found === null) {
      missing.push(scope);
    } else {
      quotes.push({ scope, rows: found.rows, sha256: found.sha256 });
    }
  }
  ctx.log.info('records.bundle_read_group', {
    group: 'own_words',
    scopes: quotes.length,
    missing: missing.length,
    rows: quotes.reduce((sum, entry) => sum + entry.rows.length, 0),
    elapsedMs: Date.now() - ownWordsStart,
  });
  if (missing.length > 0) {
    ctx.log.info('records.own_words_missing', { scopes: missing });
  }
  const documentsStart = Date.now();
  const documents = await readDocumentsOutputs(ctx);
  ctx.log.info('records.bundle_read_group', {
    group: 'documents',
    scopes: documents.length,
    elapsedMs: Date.now() - documentsStart,
  });
  let people: PeopleFacts;
  let previous: PreviousBundle | null;
  try {
    const peopleStart = Date.now();
    people = await readPeopleFacts(ctx);
    ctx.log.info('records.bundle_read_group', {
      group: 'people_facts',
      people: people.known.size,
      elapsedMs: Date.now() - peopleStart,
    });
    const previousStart = Date.now();
    previous = await readPreviousBundle(ctx);
    ctx.log.info('records.bundle_read_group', {
      group: 'previous_bundle',
      present: previous !== null,
      elapsedMs: Date.now() - previousStart,
    });
  } catch (error) {
    if (error instanceof FullBundleMissingError) return refused(ctx, 'full_bundle_missing');
    if (error instanceof FullBundleInvalidError) return refused(ctx, 'full_bundle_invalid');
    if (error instanceof PreviousBundleInvalid) return refused(ctx, 'previous_bundle_invalid');
    throw error;
  }
  const serviceStart = Date.now();
  const service = await readServiceInputs(ctx, outputs, people.known);
  ctx.log.info('records.bundle_read_group', {
    group: 'service_inputs',
    scopes: service.scopes.length,
    elapsedMs: Date.now() - serviceStart,
  });
  return { inputs, scopes, bodies, outputs, service, quotes, documents, people, previous };
}

type Assembled = {
  rows: FinalRows;
  families: Map<string, BIssueFamily>;
  labelState: ReturnType<typeof publishedLabelStates>;
  omittedUnknown: {
    readonly member_votes: readonly unknown[];
    readonly record_body_members: readonly unknown[];
  };
  reports: Record<string, unknown>;
};

/** Steps 2 and 3: corrections, recompute, stage dates, visibility, asymmetry and the change log. */
async function assemble(
  ctx: RunContext,
  loaded: Loaded,
  merged: MergedRows,
  exportsDir: string | null,
): Promise<Assembled> {
  const { inputs, previous } = loaded;
  const familyRows = issueFamilyRows(inputs.rubric);
  const families = new Map(familyRows.map((family) => [family.source_key, family]));
  const loop = await runRecordsDisputeLoop(
    ctx,
    checkContext(merged, loaded.people, previous),
    exportsDir,
  );
  const files = { labelOverrides: inputs.labelOverrides, corrections: inputs.corrections };
  const applied = applyRecordCorrections(
    {
      labels: merged.measure_labels,
      memberVotes: merged.member_votes,
      quotes: merged.person_quotes,
      rollCalls: merged.roll_calls,
      families,
    },
    loop.overrides,
    files,
    loop.voteFixes,
    loop.goneQuotes,
  );
  const adjustedMembers = adjustMembers(
    merged.record_body_members,
    merged.roll_calls,
    merged.member_votes,
    applied.memberVotes,
    applied.touchedBodies,
  );
  const verifiedPeople = omitUnknownPeopleRows(
    {
      rollCalls: merged.roll_calls,
      memberVotes: applied.memberVotes,
      members: adjustedMembers,
    },
    loaded.people.known,
  );
  if (verifiedPeople.membersOmitted > 0 || verifiedPeople.votesOmitted > 0) {
    ctx.log.warn('records.missing_people_omitted', {
      membersOmitted: verifiedPeople.membersOmitted,
      votesOmitted: verifiedPeople.votesOmitted,
      byBody: verifiedPeople.byBody,
      membersByBody: verifiedPeople.membersByBody,
      votesByBody: verifiedPeople.votesByBody,
    });
  }
  const members = verifiedPeople.members;
  const memberVotes = verifiedPeople.memberVotes;
  const claims = recomputeClaims({
    bodies: merged.record_bodies,
    claims: merged.position_claims,
    rows: {
      families: familyRows,
      versions: merged.measure_versions,
      labels: applied.labels,
      rollCalls: merged.roll_calls,
      memberVotes,
      members,
      measures: merged.measures,
      sponsors: merged.measure_sponsors,
    },
    touched: applied.touchedBodies,
    fairnessSigned: fairnessSigned(familyRows, inputs.fairness),
  });
  const quotes = relinkQuotes(merged.person_quotes, applied.quotes, applied.removedQuotes);
  const resolutions = recordResolutions(loop, applied, files);

  const auditErrors = auditErrorLabels(inputs);
  const upheld = upheldLabels(inputs, loop, applied.labels);
  const asymmetry: Record<string, unknown> = {};
  const bodies = stageDates(
    merged.record_bodies,
    previous?.rows.record_bodies ?? [],
    ctx.today,
  ).map((body) => {
    const numbers =
      body.stage === 'off'
        ? null
        : asymmetryNumbers({
            body,
            labels: applied.labels,
            rollCalls: merged.roll_calls,
            auditErrors,
            upheld,
            asOf: ctx.today,
          });
    asymmetry[body.source_key] = numbers;
    return { ...body, asymmetry: numbers };
  });
  const visible = applyVisibility(
    {
      record_bodies: bodies,
      measures: merged.measures,
      measure_labels: applied.labels,
      roll_calls: merged.roll_calls,
      position_claims: claims,
    },
    recalledBodies(inputs.audits),
  );
  const labelState = publishedLabelStates(applied.labels, visible.measure_labels);
  const changes = labelChanges(
    await readLabelsPublished(ctx),
    labelState,
    applied.labelCauses,
    previous?.rows.label_changes ?? [],
    ctx.today,
    auditErrors,
  );
  const upheldByIssue = new Map<string, number>();
  for (const label of applied.labels) {
    if (upheld.has(label.source_key)) {
      upheldByIssue.set(label.issue_id, (upheldByIssue.get(label.issue_id) ?? 0) + 1);
    }
  }
  return {
    rows: {
      record_bodies: visible.record_bodies,
      issue_families: familyRows,
      measures: merged.measures,
      measure_versions: merged.measure_versions,
      measure_labels: visible.measure_labels,
      measure_sponsors: merged.measure_sponsors,
      roll_calls: merged.roll_calls,
      member_votes: memberVotes,
      record_body_members: members,
      position_claims: visible.position_claims,
      person_quotes: quotes,
      label_changes: changes,
      override_resolutions: resolutions.overrideResolutions,
      record_report_resolutions: resolutions.reportResolutions,
    },
    families,
    labelState,
    omittedUnknown: {
      member_votes: applied.memberVotes.filter((vote) => !loaded.people.known.has(vote.person_key)),
      record_body_members: adjustedMembers.filter(
        (member) => !loaded.people.known.has(member.person_key),
      ),
    },
    reports: {
      'dispute-rate.json': disputeRate({ labels: applied.labels, upheldByIssue }),
      'asymmetry.json': { as_of: ctx.today, bodies: asymmetry },
      'disputes.json': disputeCounts(loop, resolutions),
    },
  };
}

/** Writes the files, the document texts, ATTRIBUTION.md, the manifest and then the pointer. */
async function publish(
  ctx: RunContext,
  version: string,
  encoded: readonly EncodedFile[],
  texts: readonly EncodedText[],
  manifest: KindManifest,
  attribution: string,
): Promise<void> {
  for (const file of encoded) {
    await ctx.bucket.putBytes(
      bucketKeys.bundleFile(version, file.path),
      file.bytes,
      'application/gzip',
    );
  }
  for (const text of texts) {
    await ctx.bucket.putBytes(
      bucketKeys.bundleFile(version, text.entry.path),
      text.bytes,
      'text/plain; charset=utf-8',
    );
  }
  await ctx.bucket.putBytes(
    bucketKeys.bundleFile(version, ATTRIBUTION_FILE),
    Buffer.from(attribution, 'utf8'),
    'text/markdown; charset=utf-8',
  );
  await ctx.bucket.putJson(
    bucketKeys.bundleFile(version, MANIFEST_FILE),
    manifest,
    KindManifestSchema,
  );
  await ctx.bucket.putJson(
    recordsPointerKey(),
    {
      kind: 'records',
      version,
      manifest: bucketKeys.bundleFile(version, MANIFEST_FILE),
      published_at: ctx.now.toISOString(),
    },
    KindPointerSchema,
  );
}

/**
 * PIPE-records-bundle. Returns the checks it ran (a failed one names why nothing was published, or
 * that the promotion artifact failed after the bundle was published) and the published version.
 */
export async function runRecordsBundle(
  ctx: RunContext,
  opts: RecordsBundleOptions,
): Promise<RecordsBundleOutcome> {
  // 1. The deployed loader's revision (PIPE-bundle-writer step 2).
  const loader = await readLoader(ctx, BUNDLE_SCHEMA_REVISION);
  if (loader.kind === 'missing') return refused(ctx, 'loader_missing');
  if (loader.kind === 'too_old') return refused(ctx, 'loader_too_old');

  // 2. Inputs.
  const loaded = await loadInputs(ctx, opts);
  if ('result' in loaded) return loaded;

  // 3. Nothing new: the last good bundle stays.
  const executiveStart = Date.now();
  const executive = await loadExecutiveParts(ctx, loaded.outputs);
  ctx.log.info('records.bundle_read_group', {
    group: 'executive_parts',
    scopes: executive.parts.length,
    rows: executive.parts.reduce((sum, part) => sum + part.rows.length, 0),
    elapsedMs: Date.now() - executiveStart,
  });
  // PIPE-ai-summary: the current pairs' summaries are an input of their own.
  const summariesStart = Date.now();
  const summaries = await positionSummaryCandidates(ctx, opts.summarySource ?? loadMeasureSource);
  ctx.log.info('records.bundle_read_group', {
    group: 'position_summaries',
    rows: summaries.rows.length,
    elapsedMs: Date.now() - summariesStart,
  });
  const fingerprintStart = Date.now();
  const fingerprint = Object.fromEntries(
    Object.entries({
      ...(await inputFingerprint(ctx, {
        scopes: loaded.outputs,
        ownWords: loaded.quotes,
        documents: loaded.documents,
        inputs: loaded.inputs,
        exportsDir: opts.exportsDir,
        fullVersion: loaded.people.fullVersion,
      })),
      ...loaded.service.fingerprint,
      ...executive.fingerprint,
      ...(summaries.rows.length === 0
        ? {}
        : { [POSITION_SUMMARIES_FILE]: positionSummariesFingerprint(summaries.rows) }),
    }).sort(([a], [b]) => byteOrder(a, b)),
  );
  ctx.log.info('records.bundle_read_group', {
    group: 'input_fingerprint',
    entries: Object.keys(fingerprint).length,
    elapsedMs: Date.now() - fingerprintStart,
  });
  const last = await ctx.bucket.readIndexFile(lastBundleKey(), LastRecordsBundleSchema);
  const clock = opts.clock ?? (() => new Date());
  const loadStatus = await currentLoads(ctx.bucket, clock);
  if (loadStatus.status !== 'ok') {
    ctx.log.warn('records.load_status_unavailable', { reason: loadStatus.status });
  }
  const loads = loadStatus.status === 'ok' ? loadStatus.report : null;
  const activeFull = loads?.loads.find((r) => r.kind === 'full')?.active?.version;
  const effectiveFingerprint =
    last !== null &&
    'active_full' in last.inputs &&
    activeFull !== undefined &&
    activeFull !== loaded.people.fullVersion
      ? { ...fingerprint, active_full: sha256Hex(Buffer.from(activeFull, 'utf8')) }
      : fingerprint;
  if (
    sameInputs(last, effectiveFingerprint) &&
    !retryReferences(loads, loaded.people.fullVersion, last, clock())
  ) {
    ctx.log.info('records.bundle_skipped', { reason: 'nothing_new' });
    return outcome([{ name: 'bundle_skipped', passed: true, detail: 'nothing_new' }], null);
  }
  const gitSha = checkoutGitSha();
  if (gitSha === null) return refused(ctx, 'git_sha_missing');

  // 4. One row set.
  const merged = mergeScopes(loaded.outputs, loaded.quotes);
  if (merged.duplicate !== null) return refused(ctx, 'duplicate_key', merged.duplicate);
  const documents = mergeDocuments(loaded.documents);
  if (documents.duplicate !== null) return refused(ctx, 'duplicate_key', documents.duplicate);
  const sources = opts.sources ?? readSourcesFile();
  const version = await freeVersion(ctx);

  // The rubric's phrases are scanned before its families become rows.
  const phrases = rubricPhrasesCheck(
    [...loaded.inputs.rubric.values()].flatMap((file) => file.families),
  );
  if (!phrases.passed) {
    const copied = await copyScopeReports(ctx, version, loaded.outputs);
    ctx.log.info('records.reports_copied', { version, files: copied });
    const gateDetails = safeRefusalGateDetails([phrases]);
    ctx.log.warn('records.bundle_refused', {
      reason: 'gates',
      gates: [phrases.name],
      details: gateDetails,
      gateDetails,
    });
    return outcome([phrases], null);
  }

  // 5 to 10: disputes, corrections, recompute, stage dates, visibility, asymmetry, change log.
  const official = officialVotes(merged.rows);
  if (official.left.length > 0) {
    ctx.log.warn('records.unofficial_votes_left_out', { rollCalls: official.left.length });
  }
  const assembled = await assemble(ctx, loaded, official.rows, opts.exportsDir);
  const rawService = mergeService(loaded.service.scopes);
  const unknownPeopleFilter = filterUnknownPeople({
    rows: assembled.rows,
    documents: documents.rows,
    service: rawService,
    executiveParts: executive.parts,
    knownPeople: loaded.people.known,
    omittedUnknown: assembled.omittedUnknown,
  });
  const peopleFilteredRows =
    unknownPeopleFilter.kind === 'held_back' ? unknownPeopleFilter.rows : assembled.rows;
  const peopleFilteredDocuments =
    unknownPeopleFilter.kind === 'held_back' ? unknownPeopleFilter.documents : documents.rows;
  const service =
    unknownPeopleFilter.kind === 'held_back' ? unknownPeopleFilter.service : rawService;
  const rawExecutiveParts =
    unknownPeopleFilter.kind === 'held_back' ? unknownPeopleFilter.executiveParts : executive.parts;
  const execIndex =
    rawExecutiveParts.length === 0 ? null : await executiveGateIndex(ctx, rawExecutiveParts);
  const executiveReconciled =
    execIndex === null
      ? { parts: rawExecutiveParts, rematchedRows: 0, heldBackKeys: [], byReason: {} }
      : reconcileExecutiveParts(rawExecutiveParts, execIndex);
  const executiveParts = executiveReconciled.parts;
  if (executiveReconciled.rematchedRows > 0 || executiveReconciled.heldBackKeys.length > 0) {
    ctx.log.warn('records.executive_rows_held_back', {
      fullVersion: execIndex?.fullVersion ?? null,
      rematchedRows: executiveReconciled.rematchedRows,
      heldBackRows: executiveReconciled.heldBackKeys.length,
      keys: executiveReconciled.heldBackKeys.slice(0, GATE_SHOWN_KEYS),
      byReason: executiveReconciled.byReason,
    });
  }
  const personalDataFilter = filterPersonalDataRows({
    rows: peopleFilteredRows,
    documents: peopleFilteredDocuments,
  });
  const rows =
    personalDataFilter.kind === 'held_back' ? personalDataFilter.rows : peopleFilteredRows;
  const documentRows =
    personalDataFilter.kind === 'held_back'
      ? personalDataFilter.documents
      : peopleFilteredDocuments;
  if (personalDataFilter.kind === 'held_back') {
    ctx.log.warn('records.personal_data_rows_held_back', {
      heldQuotes: personalDataFilter.heldQuotes,
      totalQuotes: personalDataFilter.totalQuotes,
      heldDocuments: personalDataFilter.heldDocuments,
      totalDocuments: personalDataFilter.totalDocuments,
      redactedRollCalls: personalDataFilter.redactedRollCalls,
      totalRollCalls: personalDataFilter.totalRollCalls,
      strippedClaimEvidence: personalDataFilter.strippedClaimEvidence,
      byFile: personalDataFilter.byFile,
      keys: personalDataFilter.keys.slice(0, GATE_SHOWN_KEYS),
    });
  }
  const publishers = documentPublishers(documentRows, sources);

  // 12. The reports, before the gates decide, so a refused bundle still leaves them.
  let copied = await copyScopeReports(ctx, version, loaded.outputs);
  copied += await copyDocumentQueues(ctx, version, loaded.documents);
  copied += await copyCommitteeQueues(ctx, version, loaded.service.scopes);
  copied += await copyExecutiveQueues(ctx, version, executive.parts);
  for (const [path, value] of Object.entries(assembled.reports)) {
    await ctx.bucket.putBytes(
      recordsReportKey(version, path),
      reportBytes(value),
      'application/json',
    );
    copied += 1;
  }
  ctx.log.info('records.reports_copied', { version, files: copied });

  // 11. The gates; the rows parse with their schemas first.
  const localParts = [
    ...localMeasureParts(loaded.inputs.bodies),
    ...loaded.bodies.filter(
      (key) => key.startsWith(MINUTES_BODY_PREFIX) || key.startsWith(ODW_BODY_PREFIX),
    ),
  ];
  const parts = rowParts(rows, merged.measureOrigin, new Set(localParts));
  const shipped = resolvableSummaries(summaries.rows, {
    ...rows,
    executive_actions: executiveParts.flatMap((part) => part.rows),
    executive_action_labels: executiveParts.flatMap((part) => part.labels),
  });
  const preliminary: GateResult[] = [
    schemaValidCheck(rows),
    auxiliarySchemaValidCheck(service, shipped.rows),
  ];
  if (unknownPeopleFilter.kind === 'over_threshold') {
    preliminary.push({
      name: 'unknown_people',
      passed: false,
      detail:
        `unknown people=${String(unknownPeopleFilter.unknownPeople)} of ${String(unknownPeopleFilter.referencedPeople)}; ` +
        `rows=${String(unknownPeopleFilter.unknownRows)} of ${String(unknownPeopleFilter.totalPersonRows)}; ` +
        `exceeds ${String(UNKNOWN_PERSON_MAX_PERCENT)}% limit`,
    });
  }
  if (parts.unknown.length > 0) {
    preliminary.push({
      name: 'parts',
      passed: false,
      detail:
        `failed ${String(parts.unknown.length)}: ${parts.unknown.slice(0, 20).join(', ')}`.slice(
          0,
          2000,
        ),
    });
  }
  const serviceFailures = new Map<string, number>();
  const documentFailures = new Map<string, number>();
  const checks: GateResult[] = [
    ...checkRecordsGates(rows, { families: assembled.families, previous: loaded.previous }),
    ...perBodyChecks(
      loaded.bodies,
      loaded.outputs.flatMap((output) => output.meta.checks),
      new Set(rows.roll_calls.map((rollCall) => rollCall.body_key)),
    ),
    documentsGate(documentRows, {
      publishers: publishers.block,
      texts: documents.texts,
      knownPerson: (key) => loaded.people.known.has(key),
      onFailure: (reason) => {
        documentFailures.set(reason, (documentFailures.get(reason) ?? 0) + 1);
      },
    }),
    serviceGate(service, {
      onFailure: (scope, reason) => {
        const code = `${scope}.${reason}`;
        serviceFailures.set(code, (serviceFailures.get(code) ?? 0) + 1);
      },
      knownPerson: (key) => loaded.people.known.has(key),
      bodies: new Set(loaded.bodies),
      members: new Set(rows.record_body_members.map((m) => `${m.body_key}|${m.person_key}`)),
    }),
    phrases,
    personalDataCheck(rows, documentsPersonalData(documentRows)),
    // Gates 12 and 14 run when the bundle carries an executive part, as the database's do.
    ...(executiveParts.length === 0
      ? []
      : [
          executiveGate(executiveParts, execIndex),
          executiveLabelsGate(executiveParts, rows.issue_families),
        ]),
    ...(executiveReconciled.heldBackKeys.length > 0 || executiveReconciled.rematchedRows > 0
      ? [
          {
            name: 'executive_rows_reconciled',
            passed: true,
            detail:
              `rematched=${String(executiveReconciled.rematchedRows)} ` +
              `held_back=${String(executiveReconciled.heldBackKeys.length)}` +
              (executiveReconciled.heldBackKeys.length > 0
                ? `: ${executiveReconciled.heldBackKeys.slice(0, GATE_SHOWN_KEYS).join(', ')}`
                : ''),
          },
        ]
      : []),
    ...(unknownPeopleFilter.kind === 'held_back'
      ? [
          {
            name: 'unknown_people_held_back',
            passed: true,
            detail:
              `held_back rows=${String(unknownPeopleFilter.heldBackRows)} of ${String(unknownPeopleFilter.totalPersonRows)}; ` +
              `people=${String(unknownPeopleFilter.unknownPeople)} of ${String(unknownPeopleFilter.referencedPeople)}; ` +
              Object.entries(unknownPeopleFilter.byFile)
                .sort(([a], [b]) => byteOrder(a, b))
                .map(([file, count]) => `${file}=${String(count)}`)
                .join(' '),
          },
        ]
      : []),
    ...(personalDataFilter.kind === 'held_back'
      ? [
          {
            name: 'personal_data_rows_held_back',
            passed: true,
            detail: (
              `held_back quotes=${String(personalDataFilter.heldQuotes)} of ${String(personalDataFilter.totalQuotes)}; ` +
              `documents=${String(personalDataFilter.heldDocuments)} of ${String(personalDataFilter.totalDocuments)}: ` +
              personalDataFilter.keys.slice(0, GATE_SHOWN_KEYS).join(', ')
            ).slice(0, GATE_DETAIL_MAX),
          },
        ]
      : []),
  ];
  if (unknownPeopleFilter.kind === 'held_back') {
    ctx.log.warn('records.unknown_people_held_back', {
      unknownPeople: unknownPeopleFilter.unknownPeople,
      referencedPeople: unknownPeopleFilter.referencedPeople,
      heldBackRows: unknownPeopleFilter.heldBackRows,
      totalPersonRows: unknownPeopleFilter.totalPersonRows,
      byFile: unknownPeopleFilter.byFile,
    });
  }
  if (documentFailures.size > 0) {
    ctx.log.warn('records.documents_gate_failed', { counts: Object.fromEntries(documentFailures) });
  }
  if (serviceFailures.size > 0) {
    ctx.log.warn('records.service_gate_failed', { counts: Object.fromEntries(serviceFailures) });
  }
  if (publishers.missing.length > 0) {
    preliminary.push({
      name: 'document_publishers',
      passed: false,
      detail: `no hosts in data/sources.yaml: ${publishers.missing.slice(0, 20).join(', ')}`,
    });
  }
  const failed = [...preliminary, ...checks].filter((check) => !check.passed);
  if (failed.length > 0) {
    const gateDetails = safeRefusalGateDetails(failed);
    ctx.log.warn('records.bundle_refused', {
      reason: 'gates',
      gates: failed.map((check) => check.name),
      details: gateDetails,
      gateDetails,
    });
    return outcome([...preliminary.filter((check) => !check.passed), ...checks], null);
  }

  // 13 to 15: the files, ATTRIBUTION.md, the manifest, then the pointer.
  let encoded: EncodedFile[];
  let executiveFiles: (Omit<EncodedFile, 'name'> & {
    name: typeof EXECUTIVE_FILE | typeof EXECUTIVE_LABELS_FILE;
  })[];
  let texts: EncodedText[];
  let manifest: KindManifest;
  let attribution: string;
  try {
    encoded = encodeRecordsFiles(rows, {
      scopes: loaded.scopes,
      bodies: loaded.bodies,
      partOf: parts.partOf,
      localParts,
      service,
    });
    const local = await localDatasets(
      ctx,
      loaded.inputs.bodies,
      rows,
      sources,
      loaded.inputs.socrataVoteSets === undefined
        ? loadSocrataVoteSets(dataDir())
        : loaded.inputs.socrataVoteSets,
    );
    encoded.push({
      name: 'person_documents',
      part: '',
      path: filePath('person_documents', ''),
      ...encodePersonDocuments(documentRows),
    });
    // PIPE-ai-summary step 8: every bundle carries the file, so a summary gone is removed.
    ctx.log.info('records.position_summaries', {
      rows: shipped.rows.length,
      unresolved: shipped.unresolved,
      stale: summaries.stale,
    });
    encoded.push({
      name: POSITION_SUMMARIES_FILE,
      part: '',
      path: filePath(POSITION_SUMMARIES_FILE, ''),
      ...encodePositionSummaries(shipped.rows),
    });
    // The manifest lists the files in the load order (stable: parts keep their order).
    encoded.sort((a, b) => loadOrder(a.name) - loadOrder(b.name));
    // The executive actions and their labels, one part each per scope, after the files
    // bundle-write lays out.
    executiveFiles = executiveParts.flatMap((part) => [
      {
        name: EXECUTIVE_FILE,
        part: part.scope,
        path: filePath(EXECUTIVE_FILE, part.scope),
        ...encodeExecutivePart(part.rows),
      },
      {
        name: EXECUTIVE_LABELS_FILE,
        part: part.scope,
        path: filePath(EXECUTIVE_LABELS_FILE, part.scope),
        ...encodeExecutiveLabelsPart(part.labels),
      },
    ]);
    texts = encodeDocumentTexts(documentRows, documents.texts);
    const publishLoadStatus = await currentLoads(ctx.bucket, clock);
    if (publishLoadStatus.status !== 'ok') {
      ctx.log.warn('records.load_status_unavailable', { reason: publishLoadStatus.status });
    }
    const resolution = await resolveActiveReferences(
      ctx.bucket,
      publishLoadStatus.status === 'ok' ? publishLoadStatus.report : null,
      loaded.people.fullVersion,
      [...encoded, ...executiveFiles],
    );
    ctx.log.info('records.active_references', {
      exit: resolution.exit,
      filesChecked: resolution.filesChecked,
    });
    if (resolution.kind === 'refused') {
      ctx.log.warn('records.full_dependency', { detail: resolution.detail });
      return refused(ctx, 'active_full_references', resolution.detail);
    }
    let heldBackActiveFull: string | null = null;
    if (resolution.kind === 'held_back') {
      heldBackActiveFull = resolution.active;
      const encodedCount = encoded.length;
      encoded = resolution.files.slice(0, encodedCount) as EncodedFile[];
      executiveFiles = resolution.files.slice(encodedCount) as typeof executiveFiles;
      ctx.log.warn('records.references_held_back', {
        active: resolution.active,
        published: resolution.published,
        missingPeople: resolution.missingPeople,
        heldBackRows: resolution.heldBackRows,
        totalRows: resolution.totalRows,
        byFile: resolution.byFile,
      });
    }
    const written = recordsManifest({
      version,
      createdAt: ctx.now.toISOString(),
      gitSha,
      scopes: loaded.scopes,
      bodies: loaded.bodies,
      families: rows.issue_families,
      files: encoded,
      datasets: mergeDatasets(
        unionDatasets([
          ...loaded.outputs.map((output) => output.meta),
          ...loaded.documents.map((output) => output.meta),
          ...loaded.service.datasets.map((datasets) => ({ datasets })),
        ]),
        local.datasets,
      ),
      checks,
      documents: { publishers: publishers.block, texts: texts.map((text) => text.entry) },
    });
    manifest = KindManifestSchema.parse({
      ...written,
      // The executive parts take their place in the load order too.
      files: [
        ...written.files,
        ...executiveFiles.map((file) => ({
          name: file.name,
          part: file.part,
          path: file.path,
          sha256: file.sha256,
          bytes: file.bytes.byteLength,
          rows: file.rows,
        })),
      ].sort(
        (a, b) =>
          loadOrder(a.name as RecordsLoadFileName) - loadOrder(b.name as RecordsLoadFileName),
      ),
    });
    const tooLarge = manifestOverLimit(manifest);
    if (tooLarge !== null) {
      ctx.log.error('records.manifest_too_large', {
        bytes: tooLarge.bytes,
        limit: KIND_MANIFEST_MAX_BYTES,
      });
      return refused(ctx, 'manifest_too_large', tooLarge.detail);
    }
    attribution = renderRecordsAttribution(manifest, sources, local.credits);
    for (const file of executiveFiles) {
      await ctx.bucket.putBytes(
        bucketKeys.bundleFile(version, file.path),
        file.bytes,
        'application/gzip',
      );
    }
    await publish(ctx, version, encoded, texts, manifest, attribution);
    await writeLabelsPublished(ctx, assembled.labelState);
    ctx.log.info('records.bundle_published', {
      version,
      files: encoded.length + executiveFiles.length,
      rows: [...encoded, ...executiveFiles].reduce((sum, file) => sum + file.rows, 0),
    });
    const result = {
      files: [...encoded, ...executiveFiles].map((file) => ({
        name: file.part === '' ? file.name : `${file.name}:${file.part}`,
        rows: file.rows,
        sha256: file.sha256,
      })),
      datasets: manifest.datasets,
    };

    // 16. The promotion artifact of the bundle just published.
    if (opts.artifactDir !== null) {
      try {
        await writeRecordsArtifact(ctx, { dir: opts.artifactDir, version, manifest });
      } catch (error) {
        ctx.log.error('records.artifact_failed', {
          version,
          error: error instanceof Error ? error.name : 'unknown',
        });
        await rm(opts.artifactDir, { recursive: true, force: true });
        // last-bundle.json is left as it was, so the next run publishes again with a new artifact.
        return outcome(
          [...checks, { name: 'promotion_artifact', passed: false, detail: 'not written' }],
          version,
          result,
        );
      }
    }

    // Last: the inputs this bundle was built from, for the next run's nothing-new rule.
    const savedInputs =
      heldBackActiveFull === null
        ? fingerprint
        : { ...fingerprint, active_full: sha256Hex(Buffer.from(heldBackActiveFull, 'utf8')) };
    await ctx.bucket.putJson(
      lastBundleKey(),
      { version, inputs: savedInputs, published_at: ctx.now.toISOString() },
      LastRecordsBundleSchema,
    );
    return outcome(checks, version, result);
  } catch (error) {
    if (
      error instanceof BundleRowInvalid ||
      error instanceof AttributionSourceMissing ||
      error instanceof z.ZodError
    ) {
      return refused(ctx, 'bundle_invalid', error.name);
    }
    throw error;
  }
}
