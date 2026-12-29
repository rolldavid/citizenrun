// Deterministic nightly reader repair diagnosis and proposal validator.
// Enforces the 21 repair safety rules: transient retries first, retain last good rows, never
// repair refusals/challenges/logins, verify the right page, prefer same-host URL updates and
// layout straightening over code edits, cap attempts at two per reader and total nightly spend,
// never touch tests or deliberate holds or unproven stop dates, require structural verification
// and fixture replay before proposing a pull request, and keep automatic application switched off
// by default until ten human-reviewed repairs pass.
import { IsoDateSchema } from '@citizenrun/shared';
import { z } from 'zod';
import {
  MIN_STRAIGHTEN_HOLDER_OVERLAP,
  verifyDirectoryRead,
} from '../../sources/state-local-rosters/fingerprint.ts';
import type {
  FingerprintDiff,
  ReadVerificationInput,
  ReadVerificationResult,
} from '../../sources/state-local-rosters/fingerprint.ts';

export const DEFAULT_MAX_REPAIR_TRIES = 2;
export const DEFAULT_NIGHTLY_BUDGET_USD = 5.0;
export const HUMAN_REVIEW_UNLOCK_COUNT = 10;

export const RepairLaneConfigSchema = z.strictObject({
  /** Auto-apply stays false until ten human-reviewed repairs have been approved. */
  autoApply: z.boolean().default(false),
  maxTriesPerReader: z.int().min(1).max(DEFAULT_MAX_REPAIR_TRIES).default(DEFAULT_MAX_REPAIR_TRIES),
  nightlyBudgetUsd: z.number().nonnegative().default(DEFAULT_NIGHTLY_BUDGET_USD),
  humanReviewedRepairs: z.int().nonnegative().default(0),
});

export type RepairLaneConfig = z.infer<typeof RepairLaneConfigSchema>;

export const DEFAULT_REPAIR_LANE_CONFIG: RepairLaneConfig = RepairLaneConfigSchema.parse({});

export type FailureKind =
  | 'format'
  | 'not_found'
  | 'fetch_error'
  | 'empty_ok'
  | 'refused'
  | 'terms_refused'
  | 'challenge'
  | 'login_required'
  | 'barred_host'
  | 'empty_202'
  | 'held';

/** Failures that must never be repaired automatically and instead route to another publisher. */
export const NON_REPAIRABLE_FAILURES: ReadonlySet<FailureKind> = new Set([
  'refused',
  'terms_refused',
  'challenge',
  'login_required',
  'barred_host',
  'empty_202',
]);

export type RepairCaseInput = {
  readonly directory: string;
  readonly state: string;
  readonly parserFile: string;
  readonly failureKind: FailureKind;
  readonly sourceUrl: string;
  /** Final URL after redirect or link discovery on the referring index page, if moved. */
  readonly redirectedUrl?: string | null;
  /** Number of consecutive runs this reader has failed (1 = first failure). */
  readonly consecutiveFailures: number;
  /** Prior repair attempts already spent on this reader in the current incident. */
  readonly triesUsed: number;
  /** Estimated USD cost of one model-assisted patch attempt. */
  readonly estimatedPatchCostUsd: number;
  /** True when the fetched page failed right-page host/token verification. */
  readonly wrongPageDetected?: boolean;
  /** Comparison against the last good fingerprint, when available. */
  readonly fingerprintDiff?: FingerprintDiff | null;
  /** Explicit hold reason when `failureKind === 'held'` (never left silent). */
  readonly holdReason?: string | null;
  /** Number of rows from the last good run to retain while broken. */
  readonly lastGoodRowCount: number;
};

export type RepairAction =
  | 'retry_next_run'
  | 'route_to_new_publisher'
  | 'report_hold'
  | 'escalate_wrong_page'
  | 'update_same_host_url'
  | 'escalate_new_host'
  | 'straighten_layout'
  | 'propose_parser_patch'
  | 'escalate_try_limit'
  | 'defer_budget_cap';

export type RepairDiagnosis = {
  readonly directory: string;
  readonly state: string;
  readonly parserFile: string;
  readonly action: RepairAction;
  readonly reason: string;
  /** Last good rows must stay published with their age while a reader is broken. */
  readonly retainLastGoodRows: boolean;
  readonly lastGoodRowCount: number;
  /** True only if an operator explicitly enabled auto-apply after enough reviewed repairs. */
  readonly autoApplyPermitted: boolean;
  readonly requiresHumanReview: boolean;
  readonly estimatedCostUsd: number;
  readonly reportedHold: string | null;
};

function hostOf(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./u, '');
  } catch {
    return null;
  }
}

/**
 * Classifies one broken reader under rules 1-8 and 19-21 without mutating repository files.
 * Returns the exact next step and whether last-good rows must be retained.
 */
export function diagnoseReaderFailure(
  input: RepairCaseInput,
  config: RepairLaneConfig = DEFAULT_REPAIR_LANE_CONFIG,
  spentBudgetUsd = 0,
): RepairDiagnosis {
  const autoApplyPermitted =
    config.autoApply && config.humanReviewedRepairs >= HUMAN_REVIEW_UNLOCK_COUNT;
  const retainLastGoodRows = input.lastGoodRowCount > 0;

  const base = {
    directory: input.directory,
    state: input.state,
    parserFile: input.parserFile,
    retainLastGoodRows,
    lastGoodRowCount: input.lastGoodRowCount,
    autoApplyPermitted,
    reportedHold: input.holdReason ?? null,
  };

  // Rule 21: report every hold explicitly so no reader goes silent unnoticed.
  if (input.failureKind === 'held') {
    return {
      ...base,
      action: 'report_hold',
      reason: input.holdReason ?? 'Reader held by guard or checksum rule; human review required',
      requiresHumanReview: true,
      estimatedCostUsd: 0,
      reportedHold: input.holdReason ?? 'unspecified_hold',
    };
  }

  // Rule 3: never repair refusals, challenges, logins, empty 202s, terms refusals, or barred hosts.
  if (NON_REPAIRABLE_FAILURES.has(input.failureKind)) {
    return {
      ...base,
      action: 'route_to_new_publisher',
      reason: `Non-repairable access outcome (${input.failureKind}); queue for alternate publisher`,
      requiresHumanReview: true,
      estimatedCostUsd: 0,
    };
  }

  // Rule 1: retry transient failures once on the next run before modifying anything.
  if (
    input.consecutiveFailures < 2 &&
    (input.failureKind === 'fetch_error' ||
      input.failureKind === 'not_found' ||
      input.failureKind === 'empty_ok')
  ) {
    return {
      ...base,
      action: 'retry_next_run',
      reason: 'First transient failure; retry on the next scheduled run while retaining prior rows',
      requiresHumanReview: false,
      estimatedCostUsd: 0,
    };
  }

  // Rule 4: verify the fetched document actually belongs to this reader before attempting a mend.
  if (input.wrongPageDetected === true) {
    return {
      ...base,
      action: 'escalate_wrong_page',
      reason: 'Fetched page failed right-page host and title markers; refusing to repair',
      requiresHumanReview: true,
      estimatedCostUsd: 0,
    };
  }

  // Rule 5: address moved — allow same-host redirect/link update; escalate cross-host moves.
  if (
    input.redirectedUrl !== undefined &&
    input.redirectedUrl !== null &&
    input.redirectedUrl !== input.sourceUrl
  ) {
    const oldHost = hostOf(input.sourceUrl);
    const newHost = hostOf(input.redirectedUrl);
    if (oldHost !== null && newHost !== null && oldHost === newHost) {
      return {
        ...base,
        action: 'update_same_host_url',
        reason: `Document moved on same host (${oldHost}); propose URL update`,
        requiresHumanReview: !autoApplyPermitted,
        estimatedCostUsd: 0,
      };
    }
    return {
      ...base,
      action: 'escalate_new_host',
      reason: `Document redirected to a different host (${newHost ?? 'invalid'}); requires human approval`,
      requiresHumanReview: true,
      estimatedCostUsd: 0,
    };
  }

  // Rule 6: straighten layout before asking a model for code, only when >=50% of old holders remain.
  if (
    input.fingerprintDiff !== undefined &&
    input.fingerprintDiff !== null &&
    input.fingerprintDiff.canStraighten &&
    input.fingerprintDiff.holderOverlapRatio >= MIN_STRAIGHTEN_HOLDER_OVERLAP
  ) {
    return {
      ...base,
      action: 'straighten_layout',
      reason: `Layout changed with ${(input.fingerprintDiff.holderOverlapRatio * 100).toFixed(0)}% holder overlap; restore prior layout before editing code`,
      requiresHumanReview: !autoApplyPermitted,
      estimatedCostUsd: 0,
    };
  }

  // Rule 8: stop after two tries.
  if (input.triesUsed >= config.maxTriesPerReader) {
    return {
      ...base,
      action: 'escalate_try_limit',
      reason: `Reached maximum repair tries (${String(config.maxTriesPerReader)}); escalate to a person`,
      requiresHumanReview: true,
      estimatedCostUsd: 0,
    };
  }

  // Rule 20: enforce nightly spending cap.
  if (spentBudgetUsd + input.estimatedPatchCostUsd > config.nightlyBudgetUsd) {
    return {
      ...base,
      action: 'defer_budget_cap',
      reason: `Estimated cost ($${input.estimatedPatchCostUsd.toFixed(4)}) would exceed nightly budget ($${config.nightlyBudgetUsd.toFixed(2)})`,
      requiresHumanReview: false,
      estimatedCostUsd: 0,
    };
  }

  // Rule 7: propose a scoped patch targeting only the reader's single parser file.
  return {
    ...base,
    action: 'propose_parser_patch',
    reason: `Propose scoped parser patch for ${input.parserFile} (try ${String(input.triesUsed + 1)} of ${String(config.maxTriesPerReader)}) via pull request`,
    requiresHumanReview: true,
    estimatedCostUsd: input.estimatedPatchCostUsd,
  };
}

// ---------------------------------------------------------------------------------------------
// Candidate repair proposal validator (rules 9-19).

export type RepairProposal = {
  readonly directory: string;
  readonly targetParserFile: string;
  readonly modifiedFiles: readonly string[];
  readonly touchesStopDateOrYear: boolean;
  /** True only when the new source page explicitly prints the updated year/term. */
  readonly editionPrintsNewYear: boolean;
  /** True when the diff weakens a checksum, whole-file guard, or deliberate hold. */
  readonly loosensDeliberateHold: boolean;
  readonly readerTestsPassed: boolean;
  readonly fixtureReplayPassed: boolean;
  readonly rowsBefore: number;
  readonly rowsAfter: number;
  readonly previousHoldersTotal: number;
  readonly previousHoldersKept: number;
  /** True only when every dropped prior row itself failed a seat-capacity or office-word check. */
  readonly droppedRowsFailedSeatCheck: boolean;
  readonly verificationInput: ReadVerificationInput;
  readonly tokensUsed: number;
  readonly costUsd: number;
  readonly triesUsed: number;
};

export type RepairProposalVerdict = {
  readonly accepted: boolean;
  readonly publishViaPullRequest: boolean;
  readonly rollbackRetained: boolean;
  readonly rejections: readonly string[];
  readonly verification: ReadVerificationResult;
  readonly summary: {
    readonly directory: string;
    readonly rowsBefore: number;
    readonly rowsAfter: number;
    readonly tokensUsed: number;
    readonly costUsd: number;
    readonly triesUsed: number;
  };
};

function isTestOrFixtureFile(filePath: string): boolean {
  return /(?:^|\/)(?:__fixtures__|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/iu.test(filePath);
}

/**
 * Validates a candidate parser patch against rules 9-19. Every rule must pass before a pull
 * request may be opened; any violation rejects the proposal with explicit reasons.
 */
export function validateRepairProposal(
  proposal: RepairProposal,
  config: RepairLaneConfig = DEFAULT_REPAIR_LANE_CONFIG,
): RepairProposalVerdict {
  const rejections: string[] = [];

  // Rule 11: never edit a test or fixture file to make a repair pass.
  const editedTests = proposal.modifiedFiles.filter(isTestOrFixtureFile);
  if (editedTests.length > 0) {
    rejections.push(`prohibited_test_edit: ${editedTests.join(', ')}`);
  }

  // Rule 7: scope must stay limited to the single target parser file.
  const outOfScope = proposal.modifiedFiles.filter(
    (file) => file !== proposal.targetParserFile && !isTestOrFixtureFile(file),
  );
  if (outOfScope.length > 0) {
    rejections.push(`out_of_scope_files: ${outOfScope.join(', ')}`);
  }

  // Rule 8: enforce try cap.
  if (proposal.triesUsed > config.maxTriesPerReader) {
    rejections.push(`exceeded_try_limit: ${String(proposal.triesUsed)}`);
  }

  // Rule 9: never move a year, term, or stop date unless the page prints the new one.
  if (proposal.touchesStopDateOrYear && !proposal.editionPrintsNewYear) {
    rejections.push('unproven_date_or_stop_change');
  }

  // Rule 10: never loosen a deliberate hold demanded by existing code or tests.
  if (proposal.loosensDeliberateHold) {
    rejections.push('loosened_deliberate_hold');
  }

  // Rule 12: reader's own tests must remain green.
  if (!proposal.readerTestsPassed) {
    rejections.push('reader_tests_failed');
  }

  // Rule 18: mended reader must still read the last good copy / fixture.
  if (!proposal.fixtureReplayPassed) {
    rejections.push('fixture_replay_failed');
  }

  // Rule 13: prior holders must still come out unless every dropped row violated a seat check.
  if (
    proposal.previousHoldersKept < proposal.previousHoldersTotal &&
    !proposal.droppedRowsFailedSeatCheck
  ) {
    rejections.push(
      `lost_previous_holders: kept ${String(proposal.previousHoldersKept)} of ${String(proposal.previousHoldersTotal)}`,
    );
  }

  // Rules 4, 14, 15, 16, 17: right page, seat limits, office words, place headings, zero contact.
  const verification = verifyDirectoryRead(proposal.verificationInput);
  for (const issue of verification.issues) {
    rejections.push(`verification_${issue.code}: ${issue.message}`);
  }

  const accepted = rejections.length === 0;
  return {
    accepted,
    publishViaPullRequest: accepted,
    rollbackRetained: true,
    rejections,
    verification,
    summary: {
      directory: proposal.directory,
      rowsBefore: proposal.rowsBefore,
      rowsAfter: proposal.rowsAfter,
      tokensUsed: proposal.tokensUsed,
      costUsd: proposal.costUsd,
      triesUsed: proposal.triesUsed,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Nightly batch planning & cost ledger (rules 19-21).

export type NightlyRepairPlan = {
  readonly day: string;
  readonly autoApplyEnabled: boolean;
  readonly nightlyBudgetUsd: number;
  readonly plannedSpendUsd: number;
  readonly counts: Readonly<Record<RepairAction, number>>;
  readonly reportedHolds: readonly { readonly directory: string; readonly reason: string }[];
  readonly diagnoses: readonly RepairDiagnosis[];
};

/** Evaluates a batch of broken readers for one nightly run under the budget and safety caps. */
export function planNightlyRepairs(
  cases: readonly RepairCaseInput[],
  day: string,
  config: RepairLaneConfig = DEFAULT_REPAIR_LANE_CONFIG,
): NightlyRepairPlan {
  IsoDateSchema.parse(day);
  const parsedConfig = RepairLaneConfigSchema.parse(config);
  const counts: Record<RepairAction, number> = {
    retry_next_run: 0,
    route_to_new_publisher: 0,
    report_hold: 0,
    escalate_wrong_page: 0,
    update_same_host_url: 0,
    escalate_new_host: 0,
    straighten_layout: 0,
    propose_parser_patch: 0,
    escalate_try_limit: 0,
    defer_budget_cap: 0,
  };

  let plannedSpendUsd = 0;
  const diagnoses: RepairDiagnosis[] = [];
  const reportedHolds: { directory: string; reason: string }[] = [];

  for (const item of cases) {
    const diagnosis = diagnoseReaderFailure(item, parsedConfig, plannedSpendUsd);
    plannedSpendUsd += diagnosis.estimatedCostUsd;
    counts[diagnosis.action] += 1;
    if (diagnosis.reportedHold !== null) {
      reportedHolds.push({ directory: diagnosis.directory, reason: diagnosis.reportedHold });
    }
    diagnoses.push(diagnosis);
  }

  return {
    day,
    autoApplyEnabled:
      parsedConfig.autoApply && parsedConfig.humanReviewedRepairs >= HUMAN_REVIEW_UNLOCK_COUNT,
    nightlyBudgetUsd: parsedConfig.nightlyBudgetUsd,
    plannedSpendUsd: Number(plannedSpendUsd.toFixed(6)),
    counts,
    reportedHolds,
    diagnoses,
  };
}

// ---------------------------------------------------------------------------------------------
// Dry-run proposal ledger for human review (old vs new names side by side; never auto-applied).

/** Bucket key storing the nightly dry-run repair drill proposals for human review. */
export const REPAIR_DRILL_REPORT_KEY = 'reports/collection/repair-drill.json';

export const SideBySideNameRowSchema = z.strictObject({
  officeKey: z.string().min(1),
  oldName: z.string().nullable(),
  newName: z.string().nullable(),
  status: z.enum(['kept', 'changed', 'added', 'removed']),
});
export type SideBySideNameRow = z.infer<typeof SideBySideNameRowSchema>;

export const SideBySideNameComparisonSchema = z.strictObject({
  previousCount: z.int().nonnegative(),
  proposedCount: z.int().nonnegative(),
  keptCount: z.int().nonnegative(),
  changedCount: z.int().nonnegative(),
  addedCount: z.int().nonnegative(),
  removedCount: z.int().nonnegative(),
  rows: z.array(SideBySideNameRowSchema),
});
export type SideBySideNameComparison = z.infer<typeof SideBySideNameComparisonSchema>;

export const RepairDrillProposalSchema = z.strictObject({
  state: z.string().regex(/^[A-Z]{2}$/u),
  directory: z.string().min(1),
  parserFile: z.string().min(1),
  failureKind: z.enum([
    'format',
    'not_found',
    'fetch_error',
    'empty_ok',
    'refused',
    'terms_refused',
    'challenge',
    'login_required',
    'barred_host',
    'empty_202',
    'held',
  ]),
  action: z.enum([
    'retry_next_run',
    'route_to_new_publisher',
    'report_hold',
    'escalate_wrong_page',
    'update_same_host_url',
    'escalate_new_host',
    'straighten_layout',
    'propose_parser_patch',
    'escalate_try_limit',
    'defer_budget_cap',
  ]),
  reason: z.string().min(1),
  requiresHumanReview: z.literal(true),
  autoApplied: z.literal(false),
  retainLastGoodRows: z.boolean(),
  lastGoodRowCount: z.int().nonnegative(),
  comparisonStatus: z.enum(['proposal_ready', 'pending_dry_run_read']),
  comparison: SideBySideNameComparisonSchema.nullable(),
});
export type RepairDrillProposal = z.infer<typeof RepairDrillProposalSchema>;

export const RepairDrillReportSchema = z.strictObject({
  version: z.string().min(1),
  day: IsoDateSchema,
  dryRun: z.literal(true),
  autoApply: z.literal(false),
  totalBrokenReaders: z.int().nonnegative(),
  statesAffected: z.int().nonnegative(),
  plannedSpendUsd: z.number().nonnegative(),
  counts: z.record(z.string(), z.int().nonnegative()),
  proposals: z.array(RepairDrillProposalSchema),
});
export type RepairDrillReport = z.infer<typeof RepairDrillReportSchema>;

export type NamedSeatSample = {
  readonly officeKey: string;
  readonly name: string;
};

/** Builds a deterministic old-vs-new side-by-side name diff for human review of a repair drill. */
export function buildSideBySideNameComparison(
  oldSamples: readonly NamedSeatSample[],
  newSamples: readonly NamedSeatSample[],
): SideBySideNameComparison {
  const oldByOffice = new Map<string, string[]>();
  for (const entry of oldSamples) {
    const list = oldByOffice.get(entry.officeKey) ?? [];
    list.push(entry.name.trim());
    oldByOffice.set(entry.officeKey, list);
  }
  const newByOffice = new Map<string, string[]>();
  for (const entry of newSamples) {
    const list = newByOffice.get(entry.officeKey) ?? [];
    list.push(entry.name.trim());
    newByOffice.set(entry.officeKey, list);
  }

  const allKeys = [...new Set([...oldByOffice.keys(), ...newByOffice.keys()])].sort((a, b) =>
    a.localeCompare(b),
  );
  const rows: SideBySideNameRow[] = [];
  let keptCount = 0;
  let changedCount = 0;
  let addedCount = 0;
  let removedCount = 0;

  for (const officeKey of allKeys) {
    const oldList = [...(oldByOffice.get(officeKey) ?? [])].sort((a, b) => a.localeCompare(b));
    const newList = [...(newByOffice.get(officeKey) ?? [])].sort((a, b) => a.localeCompare(b));
    const newRemaining = [...newList];
    const oldUnmatched: string[] = [];

    for (const oldName of oldList) {
      const idx = newRemaining.findIndex((n) => n.toLowerCase() === oldName.toLowerCase());
      if (idx !== -1) {
        const matched = newRemaining.splice(idx, 1)[0] ?? oldName;
        rows.push({ officeKey, oldName, newName: matched, status: 'kept' });
        keptCount += 1;
      } else {
        oldUnmatched.push(oldName);
      }
    }
    const pairCount = Math.min(oldUnmatched.length, newRemaining.length);
    for (let i = 0; i < pairCount; i += 1) {
      rows.push({
        officeKey,
        oldName: oldUnmatched[i] ?? null,
        newName: newRemaining[i] ?? null,
        status: 'changed',
      });
      changedCount += 1;
    }
    for (let i = pairCount; i < oldUnmatched.length; i += 1) {
      rows.push({
        officeKey,
        oldName: oldUnmatched[i] ?? null,
        newName: null,
        status: 'removed',
      });
      removedCount += 1;
    }
    for (let i = pairCount; i < newRemaining.length; i += 1) {
      rows.push({
        officeKey,
        oldName: null,
        newName: newRemaining[i] ?? null,
        status: 'added',
      });
      addedCount += 1;
    }
  }

  return SideBySideNameComparisonSchema.parse({
    previousCount: oldSamples.length,
    proposedCount: newSamples.length,
    keptCount,
    changedCount,
    addedCount,
    removedCount,
    rows,
  });
}

export type BrokenReaderDrillInput = {
  readonly state: string;
  readonly source: string;
  readonly reason: string;
  readonly parserFile?: string;
  readonly sourceUrl?: string;
  readonly consecutiveFailures?: number;
  readonly triesUsed?: number;
  readonly estimatedPatchCostUsd?: number;
  readonly lastGoodRowCount?: number;
  readonly oldSamples?: readonly NamedSeatSample[];
  readonly newSamples?: readonly NamedSeatSample[];
};

function mapBrokenReasonToFailureKind(reason: string): FailureKind {
  switch (reason) {
    case 'format':
    case 'not_found':
    case 'fetch_error':
    case 'empty_ok':
    case 'refused':
    case 'terms_refused':
    case 'challenge':
    case 'login_required':
    case 'barred_host':
    case 'empty_202':
    case 'held':
      return reason;
    default:
      return 'format';
  }
}

/**
 * Runs the repair drill in strict dry-run mode (`autoApply: false`, `requiresHumanReview: true`)
 * over every broken reader and produces one structured review proposal per reader, with
 * side-by-side old-vs-new name comparisons whenever candidate dry-run reads are provided.
 */
export function buildRepairDrillReport(input: {
  readonly version: string;
  readonly day: string;
  readonly brokenReaders: readonly BrokenReaderDrillInput[];
  readonly config?: Partial<Omit<RepairLaneConfig, 'autoApply'>>;
}): RepairDrillReport {
  IsoDateSchema.parse(input.day);
  const dryConfig: RepairLaneConfig = RepairLaneConfigSchema.parse({
    ...input.config,
    autoApply: false,
  });

  const sorted = [...input.brokenReaders].sort(
    (a, b) => a.state.localeCompare(b.state) || a.source.localeCompare(b.source),
  );
  const cases: RepairCaseInput[] = sorted.map((entry) => ({
    directory: entry.source,
    state: entry.state,
    parserFile:
      entry.parserFile ?? `pipeline/sources/state-local-rosters/${entry.state.toLowerCase()}.ts`,
    failureKind: mapBrokenReasonToFailureKind(entry.reason),
    sourceUrl:
      entry.sourceUrl ?? `https://example.invalid/${entry.state.toLowerCase()}/${entry.source}`,
    consecutiveFailures: entry.consecutiveFailures ?? 2,
    triesUsed: entry.triesUsed ?? 0,
    estimatedPatchCostUsd: entry.estimatedPatchCostUsd ?? 0.05,
    lastGoodRowCount: entry.lastGoodRowCount ?? entry.oldSamples?.length ?? 0,
  }));

  const plan = planNightlyRepairs(cases, input.day, dryConfig);
  const proposals: RepairDrillProposal[] = sorted.map((entry, idx) => {
    const diagnosis = plan.diagnoses[idx];
    if (diagnosis === undefined) {
      throw new Error('Missing diagnosis for broken reader');
    }
    const hasComparison = entry.oldSamples !== undefined || entry.newSamples !== undefined;
    const comparison = hasComparison
      ? buildSideBySideNameComparison(entry.oldSamples ?? [], entry.newSamples ?? [])
      : null;
    return {
      state: entry.state,
      directory: entry.source,
      parserFile: diagnosis.parserFile,
      failureKind: cases[idx]?.failureKind ?? 'format',
      action: diagnosis.action,
      reason: diagnosis.reason,
      requiresHumanReview: true,
      autoApplied: false,
      retainLastGoodRows: diagnosis.retainLastGoodRows,
      lastGoodRowCount: diagnosis.lastGoodRowCount,
      comparisonStatus: comparison === null ? 'pending_dry_run_read' : 'proposal_ready',
      comparison,
    };
  });

  const statesAffected = new Set(proposals.map((p) => p.state)).size;
  return RepairDrillReportSchema.parse({
    version: input.version,
    day: input.day,
    dryRun: true,
    autoApply: false,
    totalBrokenReaders: proposals.length,
    statesAffected,
    plannedSpendUsd: plan.plannedSpendUsd,
    counts: plan.counts,
    proposals,
  });
}

/** Formats the dry-run repair drill as Markdown lines with one row per broken reader. */
export function repairDrillLines(report: RepairDrillReport): string[] {
  if (report.totalBrokenReaders === 0) return [];
  const lines = [
    '',
    '#### Nightly reader repair drill (dry run, human review required)',
    '',
    `Evaluated ${String(report.totalBrokenReaders)} broken readers across ${String(report.statesAffected)} states in dry-run mode (auto-apply disabled; planned budget: $${report.plannedSpendUsd.toFixed(2)}).`,
    '',
    '| State | Directory | Failure | Proposed action | Old vs new names | Review |',
    '|---|---|---|---|---|---|',
  ];
  for (const proposal of report.proposals) {
    const diffSummary =
      proposal.comparison === null
        ? 'pending dry-run read'
        : `${String(proposal.comparison.previousCount)} -> ${String(proposal.comparison.proposedCount)} (kept=${String(proposal.comparison.keptCount)}, changed=${String(proposal.comparison.changedCount)}, added=${String(proposal.comparison.addedCount)}, removed=${String(proposal.comparison.removedCount)})`;
    lines.push(
      `| ${proposal.state} | ${proposal.directory} | ${proposal.failureKind} | ${proposal.action} | ${diffSummary} | human review |`,
    );
  }
  return lines;
}
