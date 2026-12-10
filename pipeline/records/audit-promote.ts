// Promotion of labels to `audited` by batch (PIPE-records-audit "Promotion" and "Batches";
// PC12B-43). A batch holds each label eligible when its sample was drawn with the label's
// fingerprint then; a label changed since (another fingerprint) is not promoted by it.
import { createHash } from 'node:crypto';
import type { BMeasureLabel } from '@citizenrun/shared/kinds';
import { byteOrder } from './audit-draws.ts';
import type { PoolLabel } from './audit-draws.ts';

type LabelRow = BMeasureLabel;

const FINGERPRINT_CHARS = 16;

/** The first 16 hex characters of SHA-256 (UTF-8) of the label's audited fields joined by U+001F. */
export function labelFingerprint(label: LabelRow): string {
  const fields = [
    label.version_key,
    label.issue_id,
    label.family_id ?? '',
    label.country ?? '',
    label.yes_means ?? '',
    label.clean ?? '',
    label.binding === null ? '' : String(label.binding),
    label.quote,
  ];
  return createHash('sha256')
    .update(fields.join('\u001f'), 'utf8')
    .digest('hex')
    .slice(0, FINGERPRINT_CHARS);
}

export type AuditBatch = {
  runId: string;
  kind: 'golive' | 'monthly';
  promotedOn: string;
  passed: boolean;
  labels: ReadonlyMap<string, string>; // label key -> fingerprint at draw time
  errors: ReadonlySet<string>;
};

/** True when a passed batch holds the label unchanged and its verdict there is not an error. */
function promotes(batch: AuditBatch, label: LabelRow, fingerprint: string): boolean {
  return (
    batch.passed &&
    batch.labels.get(label.source_key) === fingerprint &&
    !batch.errors.has(label.source_key)
  );
}

/**
 * A label not `withdrawn` becomes `audited`, dated by the earliest passed batch that holds it with
 * an equal fingerprint and no error verdict; every other label not withdrawn is `tagged`, so a
 * label changed by a re-run drops to `tagged`. A withdrawn label is returned unchanged.
 */
export function promoteLabels(
  labels: readonly LabelRow[],
  batches: readonly AuditBatch[],
): LabelRow[] {
  return labels.map((label) => {
    if (label.status === 'withdrawn') {
      return label;
    }
    let promotedOn: string | null = null;
    if (label.method === 'two_pass') {
      const fingerprint = labelFingerprint(label);
      for (const batch of batches) {
        if (
          promotes(batch, label, fingerprint) &&
          (promotedOn === null || batch.promotedOn < promotedOn)
        ) {
          promotedOn = batch.promotedOn;
        }
      }
    }
    return promotedOn === null
      ? { ...label, status: 'tagged', audited_on: null }
      : { ...label, status: 'audited', audited_on: promotedOn };
  });
}

/**
 * The batch file's content, label key to fingerprint in key order: every label of the pool and
 * every other `two_pass` label not withdrawn with `yes_means` and `clean` set; less, for a monthly
 * draw, the labels an earlier passed batch promoted with an equal fingerprint (`promoted`).
 */
export function eligibleForBatch(
  labels: readonly LabelRow[],
  pool: readonly PoolLabel[],
  promoted: readonly AuditBatch[] = [],
): Map<string, string> {
  const inPool = new Set(pool.map((label) => label.labelKey));
  const out: [string, string][] = [];
  const seen = new Set<string>();
  for (const label of labels) {
    if (seen.has(label.source_key) || label.status === 'withdrawn') {
      continue;
    }
    const eligible =
      inPool.has(label.source_key) ||
      (label.method === 'two_pass' && label.yes_means !== null && label.clean !== null);
    if (!eligible) {
      continue;
    }
    const fingerprint = labelFingerprint(label);
    if (promoted.some((batch) => promotes(batch, label, fingerprint))) {
      continue;
    }
    seen.add(label.source_key);
    out.push([label.source_key, fingerprint]);
  }
  return new Map(out.sort((a, b) => byteOrder(a[0], b[0])));
}
