import {
  BUNDLE_LOAD_STATUS_KEY,
  BundleLoadStatusSchema,
  SHRINK_MIN_PERCENT,
  SHRINK_TABLES,
} from '@citizenrun/shared';
import type { BundleLoadStatus } from '@citizenrun/shared';
import { BucketJsonError } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';

// Only leaf tables whose absence leaves live rows untouched and breaks no downstream reader.
// Never withhold forms (required by form feedback) or any parent table
// (jurisdictions, districts, offices, elections, people).
export const WITHHOLDABLE = ['results'] as const;
export type WithholdableFile = (typeof WITHHOLDABLE)[number];

export function isWithholdable(name: string): name is WithholdableFile {
  return (WITHHOLDABLE as readonly string[]).includes(name);
}

/** Parses a comma-separated `--withhold` list strictly against WITHHOLDABLE; null on any invalid or duplicate name. */
export function parseWithholdFlag(value: string): readonly WithholdableFile[] | null {
  const parts = value.split(',');
  if (parts.length === 0) return null;
  const seen = new Set<WithholdableFile>();
  const out: WithholdableFile[] = [];
  for (const part of parts) {
    if (!isWithholdable(part) || seen.has(part)) return null;
    seen.add(part);
    out.push(part);
  }
  return Object.freeze(out);
}

// The worker polls every five minutes. A few missed polls are possible. Older metadata
// must not label a new edition as live. Compare against the current wall clock read
// after fetching the receipt, never a timestamp captured at process start.
const MAX_AGE_MS = 60 * 60_000;
const MAX_FUTURE_MS = 60_000;

export type LoadStatusReason = 'missing' | 'invalid' | 'stale' | 'future';
export type LoadStatusResult =
  | { readonly status: 'ok'; readonly report: BundleLoadStatus }
  | { readonly status: 'stale'; readonly report: BundleLoadStatus | null }
  | { readonly status: 'missing' | 'invalid' | 'future'; readonly report: null };

export async function currentLoads(
  bucket: DataBucket,
  clock: () => Date = () => new Date(),
): Promise<LoadStatusResult> {
  try {
    const receipt = await bucket.getJson(BUNDLE_LOAD_STATUS_KEY, BundleLoadStatusSchema);
    if (receipt === null) return { status: 'missing', report: null };
    const checked = Date.parse(receipt.checked_at);
    const age = clock().getTime() - checked;
    if (!Number.isFinite(checked) || !Number.isFinite(age)) {
      return { status: 'invalid', report: null };
    }
    if (age < -MAX_FUTURE_MS) return { status: 'future', report: null };
    if (receipt.loads.some((r) => r.active && !(Date.parse(r.active.loaded_at) <= checked))) {
      return { status: 'invalid', report: null };
    }
    if (age > MAX_AGE_MS) return { status: 'stale', report: receipt };
    return { status: 'ok', report: receipt };
  } catch (error) {
    if (error instanceof BucketJsonError) {
      return { status: 'invalid', report: null };
    }
    // The advisory is independent of the schema revision check and of all loader gates.
    return { status: 'missing', report: null };
  }
}

type ActiveRows = NonNullable<BundleLoadStatus['loads'][number]['active']>['rows'];
export function shrinkWarnings(
  accepted: ActiveRows,
  files: readonly { name: string; rows: number }[],
) {
  const totals = new Map<string, number>();
  for (const f of files) totals.set(f.name, (totals.get(f.name) ?? 0) + f.rows);
  return SHRINK_TABLES.flatMap((table) => {
    const rows = totals.get(table);
    const before = accepted[table];
    // Missing files leave the table untouched. Explicitly empty files do not.
    if (rows === undefined || before === undefined || rows * 100 >= before * SHRINK_MIN_PERCENT)
      return [];
    return [
      { table, before, rows, shortfall: Math.ceil((before * SHRINK_MIN_PERCENT) / 100) - rows },
    ];
  });
}

/** Manifest counts can differ from the actual database. Only the loader checks live rows. */
export function adviseOnShrink(
  ctx: RunContext,
  loads: LoadStatusResult | null,
  files: readonly { name: string; rows: number }[],
): void {
  if (loads === null || loads.status !== 'ok') {
    ctx.log.warn('bundle.accepted_counts_unavailable', { reason: loads?.status ?? 'missing' });
    return;
  }
  const active = loads.report.loads.find((row) => row.kind === 'full')?.active;
  if (!active || Object.keys(active.rows).length === 0) {
    ctx.log.warn('bundle.accepted_counts_unavailable', { reason: 'missing' });
    return;
  }
  for (const difference of shrinkWarnings(active.rows, files)) {
    ctx.log.warn('bundle.shrink_risk', { version: active.version, ...difference });
  }
}
