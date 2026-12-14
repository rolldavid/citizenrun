// PIPE-records-bundle step 3: the label change log. Each label is compared on its value before the
// body's stage hides its direction (`internal`); a row records the label as each bundle published
// it (`published`). No row for a promotion from `tagged` to `audited` alone, for a change no reader
// saw (equal published values), or for a new label. Every earlier row is carried forward.
import { gunzipSync } from 'node:zlib';
import { BLabelChangeSchema, MeasureLabelLabelValueSchema } from '@citizenrun/shared/kinds';
import type { BMeasureLabel } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { recordsStateKey } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import type { LabelCause } from '../disputes/records-apply.ts';
import type { LabelChangeRow } from '../disputes/records-types.ts';
import { writeRecordsState } from './io.ts';
import { byteOrder } from './bundle-assemble.ts';

type LabelRow = BMeasureLabel;

/** The `measure_label` value of a change: `{ issue_id, family, yes_means, clean, status }`. */
export type LabelValue = z.infer<typeof MeasureLabelLabelValueSchema>;

export type PublishedLabelState = {
  label_key: string;
  measure_key: string;
  version_key: string;
  rubric_version: string | null;
  internal: LabelValue;
  published: LabelValue;
};

export const PublishedLabelStateSchema: z.ZodType<PublishedLabelState> = z.strictObject({
  label_key: z.string().min(1).max(600),
  measure_key: z.string().min(1).max(600),
  version_key: z.string().min(1).max(600),
  rubric_version: z
    .string()
    .regex(/^\d{4}\.\d+$/)
    .nullable(),
  internal: MeasureLabelLabelValueSchema,
  published: MeasureLabelLabelValueSchema,
});

export const LABELS_PUBLISHED_KEY = recordsStateKey('labels-published.ndjson.gz');

/** A label's value in the change log's shape. */
export function labelValue(label: LabelRow): LabelValue {
  return {
    issue_id: label.issue_id,
    family: label.family_id,
    yes_means: label.yes_means,
    clean: label.clean,
    status: label.status,
  };
}

/** The state of every published label: its value before visibility and as published. */
export function publishedLabelStates(
  internal: readonly LabelRow[],
  published: readonly LabelRow[],
): Map<string, PublishedLabelState> {
  const shown = new Map(published.map((label) => [label.source_key, label]));
  const out = new Map<string, PublishedLabelState>();
  for (const label of [...internal].sort((a, b) => byteOrder(a.source_key, b.source_key))) {
    const visible = shown.get(label.source_key) ?? label;
    out.set(label.source_key, {
      label_key: label.source_key,
      measure_key: label.measure_key,
      version_key: label.version_key,
      rubric_version: label.rubric_version,
      internal: labelValue(label),
      published: labelValue(visible),
    });
  }
  return out;
}

function sameValue(a: LabelValue, b: LabelValue): boolean {
  return (
    a.issue_id === b.issue_id &&
    a.family === b.family &&
    a.yes_means === b.yes_means &&
    a.clean === b.clean &&
    a.status === b.status
  );
}

/** True when the only difference is a promotion from `tagged` to `audited`. */
function promotionOnly(a: LabelValue, b: LabelValue): boolean {
  return (
    a.status === 'tagged' && b.status === 'audited' && sameValue({ ...a, status: 'audited' }, b)
  );
}

/**
 * The rows of this bundle's change log: every carried row unchanged, then one row per label of
 * `previous` whose internal value changed or which is gone, unless the change is a promotion alone
 * or the published values are equal. The reason is the first that applies: the cause the dispute
 * loop recorded; `rubric_edit` when the rubric version changed; `new_text_version` when the label
 * is gone and its measure has a label of the same issue and family on another version;
 * `owner_review` after an audit batch (a demotion, or a label of `audited` with an `error` verdict);
 * otherwise `source_correction`.
 */
export function labelChanges(
  previous: ReadonlyMap<string, PublishedLabelState>,
  next: ReadonlyMap<string, PublishedLabelState>,
  causes: ReadonlyMap<string, LabelCause>,
  carried: readonly LabelChangeRow[],
  today: string,
  audited: ReadonlySet<string> = new Set(),
): LabelChangeRow[] {
  const counter = new Map<string, number>();
  const prefix = (measureKey: string) => `measure_label|${measureKey}|${today}|`;
  for (const row of carried) {
    const at = row.source_key.lastIndexOf('|');
    const head = row.source_key.slice(0, at + 1);
    const n = Number(row.source_key.slice(at + 1));
    if (Number.isInteger(n) && n > (counter.get(head) ?? 0)) {
      counter.set(head, n);
    }
  }
  const hasSibling = (state: PublishedLabelState) =>
    [...next.values()].some(
      (other) =>
        other.measure_key === state.measure_key &&
        other.version_key !== state.version_key &&
        other.internal.issue_id === state.internal.issue_id &&
        other.internal.family === state.internal.family,
    );
  const rows: LabelChangeRow[] = [];
  for (const key of [...previous.keys()].sort(byteOrder)) {
    const before = previous.get(key);
    if (before === undefined) {
      continue;
    }
    const after = next.get(key);
    if (after !== undefined) {
      if (sameValue(before.internal, after.internal)) continue;
      if (promotionOnly(before.internal, after.internal)) continue;
      if (sameValue(before.published, after.published)) continue;
    }
    const cause = causes.get(key);
    let reason: LabelChangeRow['reason'] = 'source_correction';
    let reportId: string | null = null;
    if (cause !== undefined) {
      reason = cause.reason;
      reportId = cause.reportId;
    } else if (after !== undefined && after.rubric_version !== before.rubric_version) {
      reason = 'rubric_edit';
    } else if (after === undefined && hasSibling(before)) {
      reason = 'new_text_version';
    } else if (
      (after !== undefined &&
        before.internal.status === 'audited' &&
        after.internal.status === 'tagged') ||
      audited.has(key)
    ) {
      reason = 'owner_review';
    }
    const head = prefix(before.measure_key);
    const n = (counter.get(head) ?? 0) + 1;
    counter.set(head, n);
    rows.push(
      BLabelChangeSchema.parse({
        source_key: `${head}${String(n)}`,
        subject_type: 'measure_label',
        subject_key: before.measure_key,
        measure_key: before.measure_key,
        entity_key: null,
        issue_id: before.internal.issue_id,
        old_value: before.published,
        new_value: after?.published ?? null,
        reason,
        report_id: reportId,
        changed_on: today,
      }),
    );
  }
  return [...carried, ...rows].sort((a, b) => byteOrder(a.source_key, b.source_key));
}

/** `pipeline-state/records/labels-published.ndjson.gz`; empty before the first publish. */
export async function readLabelsPublished(
  ctx: RunContext,
): Promise<Map<string, PublishedLabelState>> {
  const bytes = await ctx.bucket.getBytes(LABELS_PUBLISHED_KEY);
  const out = new Map<string, PublishedLabelState>();
  if (bytes === null) {
    return out;
  }
  for (const line of gunzipSync(bytes).toString('utf8').split('\n')) {
    if (line === '') continue;
    const state = PublishedLabelStateSchema.parse(JSON.parse(line) as unknown);
    out.set(state.label_key, state);
  }
  return out;
}

/** Writes the state of every label of the bundle just published, in label-key order. */
export async function writeLabelsPublished(
  ctx: RunContext,
  state: ReadonlyMap<string, PublishedLabelState>,
): Promise<void> {
  const rows = [...state.values()].sort((a, b) => byteOrder(a.label_key, b.label_key));
  await writeRecordsState(ctx, LABELS_PUBLISHED_KEY, rows, PublishedLabelStateSchema);
}
