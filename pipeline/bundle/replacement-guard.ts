// Partial-replacement file guard and writer/loader schema revision parity checks.
// An unready, partial, or failed replacement file is always omitted from the manifest
// rather than emitted empty so prior accepted rows remain intact on load.
import {
  BUNDLE_SCHEMA_REVISION,
  FILE_FIRST_REVISION,
  LOADER_SCHEMA_REVISION,
  NO_DATE_REVISION,
  PEOPLE_OVER_TIME_REVISION,
} from '@citizenrun/shared';
import type { BundleFileName } from '@citizenrun/shared';
import type { ManifestCheck } from './checks.ts';

/**
 * Bundle files whose presence replaces an optional or incremental table on load.
 * Omitting one leaves prior accepted rows untouched; sending an empty file for a failed
 * or unready job would wipe prior accepted facts.
 */
export const REPLACEMENT_FILES = [
  'results',
  'filings',
  'field_report_resolutions',
  'parties',
  'elector_contests',
  'district_registrations',
  'finance_report_deadlines',
  'campaign_links',
  'legislative_committees',
  'committee_memberships',
  'office_pay_years',
  'contact_points',
  'person_facts',
  'office_past_terms',
  'person_merges',
] as const;

export type ReplacementFileName = (typeof REPLACEMENT_FILES)[number];

/** Files that must never be emitted with zero rows even when marked ready. */
export const NEVER_EMPTY_REPLACEMENT_FILES: ReadonlySet<ReplacementFileName> = new Set([
  'contact_points',
  'person_facts',
  'office_past_terms',
  'person_merges',
]);

export type ReplacementReadiness = 'ready' | 'unready' | 'failed' | 'partial_input';

export type ReplacementOmissionReason =
  | 'below_writer_revision'
  | 'above_loader_revision'
  | 'withheld'
  | 'job_failed'
  | 'unready'
  | 'partial_input'
  | 'empty_without_confirmation';

export type ReplacementFileCandidate = {
  readonly name: ReplacementFileName;
  readonly writerRevision: number;
  readonly loaderRevision?: number;
  readonly readiness: ReplacementReadiness;
  readonly rowsCount: number;
  /** States whose input for this replacement file failed or was missing. */
  readonly incompleteStates?: readonly string[];
  /** Explicit confirmation that zero rows came from a complete, verified read. */
  readonly allowConfirmedEmpty?: boolean;
  /** Explicit operator/policy withhold. */
  readonly withheld?: boolean;
};

export type ReplacementGuardDecision =
  | {
      readonly emit: true;
      readonly name: ReplacementFileName;
      readonly reason: 'ready';
      readonly rowsCount: number;
      readonly check: null;
    }
  | {
      readonly emit: false;
      readonly name: ReplacementFileName;
      readonly reason: ReplacementOmissionReason;
      readonly rowsCount: number;
      readonly check: ManifestCheck | null;
    };

function omissionCheck(
  name: ReplacementFileName,
  reason: ReplacementOmissionReason,
  incompleteStates: readonly string[],
): ManifestCheck {
  const statesDetail =
    incompleteStates.length > 0 ? ` states=${[...incompleteStates].sort().join(',')}` : '';
  return {
    name: `replacement_omitted:${name}`,
    passed: true,
    detail: `reason=${reason}${statesDetail}`.slice(0, 2000),
  };
}

/**
 * Decides whether a replacement file may be emitted into the bundle manifest.
 * Unready, partial, failed, revision-ineligible, or unconfirmed-empty files are omitted
 * rather than emitted empty so previously loaded facts are preserved.
 */
export function evaluateReplacementFile(
  candidate: ReplacementFileCandidate,
): ReplacementGuardDecision {
  const loaderRevision = candidate.loaderRevision ?? LOADER_SCHEMA_REVISION;
  const firstRevision = FILE_FIRST_REVISION[candidate.name];
  const incompleteStates = candidate.incompleteStates ?? [];

  if (firstRevision > candidate.writerRevision) {
    return {
      emit: false,
      name: candidate.name,
      reason: 'below_writer_revision',
      rowsCount: candidate.rowsCount,
      check: null,
    };
  }
  if (firstRevision > loaderRevision) {
    return {
      emit: false,
      name: candidate.name,
      reason: 'above_loader_revision',
      rowsCount: candidate.rowsCount,
      check: omissionCheck(candidate.name, 'above_loader_revision', incompleteStates),
    };
  }
  if (candidate.withheld) {
    return {
      emit: false,
      name: candidate.name,
      reason: 'withheld',
      rowsCount: candidate.rowsCount,
      check: null,
    };
  }
  if (candidate.readiness === 'failed') {
    return {
      emit: false,
      name: candidate.name,
      reason: 'job_failed',
      rowsCount: candidate.rowsCount,
      check: omissionCheck(candidate.name, 'job_failed', incompleteStates),
    };
  }
  if (candidate.readiness === 'unready') {
    return {
      emit: false,
      name: candidate.name,
      reason: 'unready',
      rowsCount: candidate.rowsCount,
      check: omissionCheck(candidate.name, 'unready', incompleteStates),
    };
  }
  if (candidate.readiness === 'partial_input' || incompleteStates.length > 0) {
    return {
      emit: false,
      name: candidate.name,
      reason: 'partial_input',
      rowsCount: candidate.rowsCount,
      check: omissionCheck(candidate.name, 'partial_input', incompleteStates),
    };
  }
  const allowEmpty =
    candidate.allowConfirmedEmpty === true && !NEVER_EMPTY_REPLACEMENT_FILES.has(candidate.name);
  if (candidate.rowsCount === 0 && !allowEmpty) {
    return {
      emit: false,
      name: candidate.name,
      reason: 'empty_without_confirmation',
      rowsCount: 0,
      check: omissionCheck(candidate.name, 'empty_without_confirmation', incompleteStates),
    };
  }
  return {
    emit: true,
    name: candidate.name,
    reason: 'ready',
    rowsCount: candidate.rowsCount,
    check: null,
  };
}

export type ReplacementBatchResult = {
  readonly decisions: readonly ReplacementGuardDecision[];
  readonly emitted: readonly ReplacementFileName[];
  readonly omitted: readonly {
    readonly name: ReplacementFileName;
    readonly reason: ReplacementOmissionReason;
  }[];
  readonly checks: readonly ManifestCheck[];
};

/** Evaluates a batch of candidate replacement files, separating emitted from omitted files. */
export function guardReplacementFiles(
  candidates: readonly ReplacementFileCandidate[],
): ReplacementBatchResult {
  const decisions = candidates.map(evaluateReplacementFile);
  const emitted: ReplacementFileName[] = [];
  const omitted: {
    readonly name: ReplacementFileName;
    readonly reason: ReplacementOmissionReason;
  }[] = [];
  const checks: ManifestCheck[] = [];

  for (const decision of decisions) {
    if (decision.emit) {
      emitted.push(decision.name);
    } else {
      omitted.push({ name: decision.name, reason: decision.reason });
      if (decision.check !== null) checks.push(decision.check);
    }
  }
  return { decisions, emitted, omitted, checks };
}

export type RevisionParityViolationCode =
  | 'writer_exceeds_loader'
  | 'file_exceeds_writer_revision'
  | 'file_exceeds_loader_revision'
  | 'no_date_below_writer_revision'
  | 'no_date_below_loader_revision'
  | 'failed_replacement_emitted';

export type RevisionParityViolation = {
  readonly code: RevisionParityViolationCode;
  readonly file: BundleFileName | null;
  readonly requiredRevision: number | null;
  readonly actualRevision: number;
  readonly message: string;
};

export type WriterRevisionParityInput = {
  readonly writerRevision?: number;
  readonly loaderRevision?: number;
  readonly emittedFiles: readonly { readonly name: BundleFileName; readonly rows: number }[];
  readonly hasOfficeNoDate?: boolean;
  readonly omittedOrFailedReplacements?: readonly ReplacementFileName[];
};

export type WriterRevisionParityReport = {
  readonly compatible: boolean;
  readonly writerRevision: number;
  readonly loaderRevision: number;
  readonly defaultWriterRevision: number;
  readonly revisionGap: number;
  readonly capabilities: {
    readonly peopleOverTimeFiles: boolean;
    readonly officeNoDate: boolean;
  };
  readonly violations: readonly RevisionParityViolation[];
};

/**
 * Verifies bundle writer manifest revision compatibility against shared schema revision bounds:
 * - Writer revision never exceeds the loader revision ceiling.
 * - Every emitted file is valid at both writerRevision and loaderRevision.
 * - Office `no_date` fields are only emitted when both writer and loader support NO_DATE_REVISION.
 * - No failed or unready replacement file appears in `emittedFiles`.
 */
export function checkWriterRevisionParity(
  input: WriterRevisionParityInput,
): WriterRevisionParityReport {
  const writerRevision = input.writerRevision ?? BUNDLE_SCHEMA_REVISION;
  const loaderRevision = input.loaderRevision ?? LOADER_SCHEMA_REVISION;
  const violations: RevisionParityViolation[] = [];

  if (writerRevision > loaderRevision) {
    violations.push({
      code: 'writer_exceeds_loader',
      file: null,
      requiredRevision: loaderRevision,
      actualRevision: writerRevision,
      message: `Writer revision ${String(writerRevision)} exceeds loader ceiling ${String(loaderRevision)}.`,
    });
  }

  const forbidden = new Set<BundleFileName>(input.omittedOrFailedReplacements ?? []);
  for (const file of input.emittedFiles) {
    const firstRev = FILE_FIRST_REVISION[file.name];
    if (firstRev > writerRevision) {
      violations.push({
        code: 'file_exceeds_writer_revision',
        file: file.name,
        requiredRevision: firstRev,
        actualRevision: writerRevision,
        message: `File ${file.name} requires revision ${String(firstRev)}, above writer revision ${String(writerRevision)}.`,
      });
    }
    if (firstRev > loaderRevision) {
      violations.push({
        code: 'file_exceeds_loader_revision',
        file: file.name,
        requiredRevision: firstRev,
        actualRevision: loaderRevision,
        message: `File ${file.name} requires revision ${String(firstRev)}, above loader ceiling ${String(loaderRevision)}.`,
      });
    }
    if (forbidden.has(file.name)) {
      violations.push({
        code: 'failed_replacement_emitted',
        file: file.name,
        requiredRevision: null,
        actualRevision: writerRevision,
        message: `Unready or failed replacement file ${file.name} must be omitted from the manifest.`,
      });
    }
  }

  if (input.hasOfficeNoDate) {
    if (writerRevision < NO_DATE_REVISION) {
      violations.push({
        code: 'no_date_below_writer_revision',
        file: 'offices',
        requiredRevision: NO_DATE_REVISION,
        actualRevision: writerRevision,
        message: `Office no_date requires writer revision ${String(NO_DATE_REVISION)}, got ${String(writerRevision)}.`,
      });
    }
    if (loaderRevision < NO_DATE_REVISION) {
      violations.push({
        code: 'no_date_below_loader_revision',
        file: 'offices',
        requiredRevision: NO_DATE_REVISION,
        actualRevision: loaderRevision,
        message: `Office no_date requires loader revision ${String(NO_DATE_REVISION)}, got ${String(loaderRevision)}.`,
      });
    }
  }

  return {
    compatible: violations.length === 0,
    writerRevision,
    loaderRevision,
    defaultWriterRevision: BUNDLE_SCHEMA_REVISION,
    revisionGap: Math.max(0, loaderRevision - writerRevision),
    capabilities: {
      peopleOverTimeFiles:
        writerRevision >= PEOPLE_OVER_TIME_REVISION && loaderRevision >= PEOPLE_OVER_TIME_REVISION,
      officeNoDate: writerRevision >= NO_DATE_REVISION && loaderRevision >= NO_DATE_REVISION,
    },
    violations,
  };
}
