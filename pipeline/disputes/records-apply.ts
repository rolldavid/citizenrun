// PIPE-dispute-loop step 5 for the record targets: every active correction is applied to the
// build's rows, so a bundle never undoes one. Repository entries first, then the bucket overrides
// no repository entry carries yet, then the fixes read from a structured official record, then the
// quotes proved gone. A value read from a free-text page is never applied.
import {
  measureLabelKey,
  overrideValueFromStored,
  parseFamilyKey,
} from '@citizenrun/shared/record';
import { recordOverrideResolution } from './records-resolutions.ts';
import { byKey } from './records-types.ts';
import type {
  FamilyRow,
  LabelChangeRow,
  LabelOverrideEntry,
  LabelRow,
  MemberVoteRow,
  OverrideExportRow,
  QuoteRow,
  RecordCorrectionFiles,
  RollCallRow,
} from './records-types.ts';

type OverrideValue = ReturnType<typeof overrideValueFromStored>;

export type VoteFix = { memberVoteKey: string; option: MemberVoteRow['option']; reportId: string };
export type LabelCause = { reason: LabelChangeRow['reason']; reportId: string | null };
export type AppliedCorrections = {
  labels: LabelRow[];
  memberVotes: MemberVoteRow[];
  quotes: QuoteRow[];
  touchedBodies: Set<string>;
  removedQuotes: Set<string>;
  /** By label key; a re-keyed label's cause is kept under its old key and its new key. */
  labelCauses: Map<string, LabelCause>;
};

type Rows = {
  labels: readonly LabelRow[];
  memberVotes: readonly MemberVoteRow[];
  quotes: readonly QuoteRow[];
  rollCalls: readonly RollCallRow[];
  families: ReadonlyMap<string, FamilyRow>;
};

/**
 * A label with `clean` written only where the label's shape admits it
 * (`measure_labels_method_shape_check`, `measure_labels_mixed_check`).
 */
function withClean(label: LabelRow, clean: 'clean' | 'mixed' | null | undefined): LabelRow {
  if (clean === undefined || label.method !== 'two_pass') return label;
  if (clean === null || (clean === 'mixed' && label.clean_quote === null)) return label;
  return { ...label, clean };
}

/** A label with its status, `audited_on` following it (`measure_labels_audited_check`). */
function withStatus(label: LabelRow, status: LabelRow['status'], on: string): LabelRow {
  if (status === 'audited') {
    return label.method === 'two_pass'
      ? { ...label, status, audited_on: label.audited_on ?? on }
      : label;
  }
  return { ...label, status, audited_on: null };
}

function sameLabel(a: LabelRow, b: LabelRow): boolean {
  return (
    a.source_key === b.source_key &&
    a.yes_means === b.yes_means &&
    a.clean === b.clean &&
    a.status === b.status &&
    a.family_id === b.family_id &&
    a.country === b.country &&
    a.audited_on === b.audited_on
  );
}

class Working {
  readonly labels = new Map<string, LabelRow>();
  readonly votes = new Map<string, MemberVoteRow>();
  readonly quotes = new Map<string, QuoteRow>();
  readonly touchedBodies = new Set<string>();
  readonly removedQuotes = new Set<string>();
  readonly labelCauses = new Map<string, LabelCause>();
  readonly changedMeasures = new Set<string>();
  readonly changedRollCalls = new Set<string>();

  constructor(rows: Rows) {
    for (const label of rows.labels) this.labels.set(label.source_key, label);
    for (const vote of rows.memberVotes) this.votes.set(vote.source_key, vote);
    for (const quote of rows.quotes) this.quotes.set(quote.source_key, quote);
  }

  /** Replaces `before` with `after` (which may carry a new key) and records the cause when it changed. */
  replaceLabel(before: LabelRow, after: LabelRow, cause: LabelCause): void {
    if (sameLabel(before, after)) return;
    this.labels.delete(before.source_key);
    this.labels.set(after.source_key, after);
    this.labelCauses.set(before.source_key, cause);
    this.labelCauses.set(after.source_key, cause);
    this.changedMeasures.add(before.measure_key);
  }

  setVote(key: string, option: MemberVoteRow['option']): void {
    const vote = this.votes.get(key);
    if (vote === undefined || vote.option === option) return;
    this.votes.set(key, { ...vote, option });
    this.changedRollCalls.add(vote.roll_call_key);
  }

  removeVote(key: string): void {
    const vote = this.votes.get(key);
    if (vote === undefined) return;
    this.votes.delete(key);
    this.changedRollCalls.add(vote.roll_call_key);
  }

  removeQuote(key: string): void {
    if (this.quotes.delete(key)) this.removedQuotes.add(key);
  }

  labelsOfMeasure(measureKey: string): LabelRow[] {
    return [...this.labels.values()].filter((l) => l.measure_key === measureKey).sort(byKey);
  }
}

function applyLabelEntry(w: Working, entry: LabelOverrideEntry): void {
  const label = w.labels.get(entry.label);
  if (label === undefined) return;
  const cause: LabelCause = { reason: entry.reason, reportId: entry.report_id };
  if (entry.action === 'withdraw') {
    w.replaceLabel(label, withStatus(label, 'withdrawn', entry.decided_on), cause);
    return;
  }
  const fields = entry.fields ?? {};
  let next = label;
  if (
    fields.yes_means !== undefined &&
    (fields.yes_means === null || label.method === 'two_pass')
  ) {
    next = { ...next, yes_means: fields.yes_means };
  }
  next = withClean(next, fields.clean);
  if (fields.status !== undefined) next = withStatus(next, fields.status, entry.decided_on);
  w.replaceLabel(label, next, cause);
}

/** A bucket `measure_label` `set`, as PIPE-dispute-loop defines it. */
function applyLabelSet(
  w: Working,
  measureKey: string,
  value: Extract<OverrideValue, { targetType: 'measure_label'; action: 'set' }>,
  families: ReadonlyMap<string, FamilyRow>,
  cause: LabelCause,
): void {
  for (const label of w.labelsOfMeasure(measureKey)) {
    if (label.status === 'withdrawn') continue;
    if (value.familyId === null) {
      // No direction; a two-pass label keeps its family.
      w.replaceLabel(label, withClean({ ...label, yes_means: null }, value.clean), cause);
      continue;
    }
    const issueId = parseFamilyKey(value.familyId)?.issueId;
    if (label.issue_id !== issueId || label.method !== 'two_pass') continue;
    const directed = withClean({ ...label, yes_means: value.yesMeans }, value.clean);
    if (label.family_id === value.familyId) {
      w.replaceLabel(label, directed, cause);
      continue;
    }
    const newKey = measureLabelKey({
      versionKey: label.version_key,
      issueId: label.issue_id,
      familyId: value.familyId,
    });
    if (w.labels.has(newKey)) {
      // The version already has a label in that family: the overridden label is withdrawn.
      w.replaceLabel(label, withStatus(label, 'withdrawn', label.checked_at.slice(0, 10)), cause);
      continue;
    }
    w.replaceLabel(
      label,
      {
        ...directed,
        source_key: newKey,
        family_id: value.familyId,
        country: families.get(value.familyId)?.country ?? null,
      },
      cause,
    );
  }
}

function applyBucketOverride(
  w: Working,
  override: OverrideExportRow,
  families: ReadonlyMap<string, FamilyRow>,
): void {
  let value: OverrideValue;
  try {
    value = overrideValueFromStored(override.value);
  } catch {
    return;
  }
  const cause: LabelCause =
    override.report_id === null
      ? { reason: 'source_correction', reportId: null }
      : { reason: 'dispute_upheld', reportId: override.report_id };
  const target = override.target_key;
  if (value.targetType === 'measure_label') {
    if (value.action === 'withdraw') {
      const on = override.created_at.slice(0, 10);
      for (const label of w.labelsOfMeasure(target)) {
        w.replaceLabel(label, withStatus(label, 'withdrawn', on), cause);
      }
    } else {
      applyLabelSet(w, target, value, families, cause);
    }
  } else if (value.targetType === 'member_vote') {
    if (value.action === 'set') {
      w.setVote(target, value.option);
    } else {
      w.removeVote(target);
    }
  } else if (value.targetType === 'person_quote') {
    w.removeQuote(target);
  }
}

/**
 * Applies, in order: every label-overrides.yaml entry; every corrections.yaml entry; every active
 * record override the repository does not carry yet (its resolution is `bucket`); every vote fix;
 * every quote proved gone. Rows come back sorted by key.
 */
export function applyRecordCorrections(
  rows: Rows,
  overrides: readonly OverrideExportRow[],
  files: RecordCorrectionFiles,
  fixes: readonly VoteFix[],
  goneQuotes: ReadonlySet<string>,
): AppliedCorrections {
  const w = new Working(rows);
  for (const entry of files.labelOverrides) {
    applyLabelEntry(w, entry);
  }
  for (const entry of files.corrections) {
    if (entry.target === 'member_vote' && entry.action === 'set' && entry.option !== null) {
      w.setVote(entry.key, entry.option);
    } else if (entry.target === 'member_vote' && entry.action === 'withdraw') {
      w.removeVote(entry.key);
    } else if (entry.target === 'person_quote' && entry.action === 'withdraw') {
      w.removeQuote(entry.key);
    }
  }
  for (const override of overrides) {
    // One a repository entry carries was applied above and is not applied twice.
    if (recordOverrideResolution(override, files)?.source === 'bucket') {
      applyBucketOverride(w, override, rows.families);
    }
  }
  for (const fix of fixes) {
    w.setVote(fix.memberVoteKey, fix.option);
  }
  for (const key of goneQuotes) {
    w.removeQuote(key);
  }
  for (const rollCall of rows.rollCalls) {
    if (
      w.changedRollCalls.has(rollCall.source_key) ||
      w.changedMeasures.has(rollCall.measure_key)
    ) {
      w.touchedBodies.add(rollCall.body_key);
    }
  }
  return {
    labels: [...w.labels.values()].sort(byKey),
    memberVotes: [...w.votes.values()].sort(byKey),
    quotes: [...w.quotes.values()].sort(byKey),
    touchedBodies: w.touchedBodies,
    removedQuotes: w.removedQuotes,
    labelCauses: w.labelCauses,
  };
}
