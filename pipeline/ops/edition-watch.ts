// Full-edition age watch: rings when the newest written full edition is older than 30 hours.
// Measures the publication write timestamp (`published_at`), never the worker load timestamp, so a
// slow load never triggers a false missing-edition alarm.
import { BundlePointerSchema } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';

/** Maximum age (hours) since the newest full edition was written before alerting. */
export const FULL_EDITION_MAX_AGE_HOURS = 30;

const HOUR_MS = 3_600_000;

export type FullEditionPointer = {
  readonly version: string;
  readonly published_at: string;
};

export type FullEditionAgeStatus = {
  readonly ok: boolean;
  readonly status: 'fresh' | 'stale' | 'none';
  readonly version: string | null;
  readonly publishedAt: string | null;
  readonly ageHours: number | null;
  readonly thresholdHours: number;
};

/**
 * Evaluates the age of the newest written full edition against `now` using `published_at`
 * (write time, not load time). Returns `ok: false` strictly when older than `maxAgeHours`.
 */
export function evaluateFullEditionAge(
  pointer: FullEditionPointer | null,
  now: Date,
  maxAgeHours: number = FULL_EDITION_MAX_AGE_HOURS,
): FullEditionAgeStatus {
  if (pointer === null) {
    return {
      ok: true,
      status: 'none',
      version: null,
      publishedAt: null,
      ageHours: null,
      thresholdHours: maxAgeHours,
    };
  }
  const publishedMs = Date.parse(pointer.published_at);
  if (Number.isNaN(publishedMs)) {
    return {
      ok: true,
      status: 'none',
      version: pointer.version,
      publishedAt: null,
      ageHours: null,
      thresholdHours: maxAgeHours,
    };
  }
  const ageMs = now.getTime() - publishedMs;
  const ageHours = Math.max(0, ageMs / HOUR_MS);
  const stale = ageMs > maxAgeHours * HOUR_MS;
  return {
    ok: !stale,
    status: stale ? 'stale' : 'fresh',
    version: pointer.version,
    publishedAt: pointer.published_at,
    ageHours,
    thresholdHours: maxAgeHours,
  };
}

/** Reads `bundles/index/full.json` from the bucket and evaluates full-edition write age. */
export async function checkFullEditionAge(
  bucket: DataBucket,
  now: Date,
  maxAgeHours: number = FULL_EDITION_MAX_AGE_HOURS,
): Promise<FullEditionAgeStatus> {
  const pointer = await bucket.readIndexFile(bucketKeys.pointer('full'), BundlePointerSchema);
  if (pointer === null || pointer.kind !== 'full') {
    return evaluateFullEditionAge(null, now, maxAgeHours);
  }
  return evaluateFullEditionAge(
    { version: pointer.version, published_at: pointer.published_at },
    now,
    maxAgeHours,
  );
}

/** Formats one stale full-edition alarm line for logs and operator summaries. */
export function formatFullEditionAgeAlarm(status: FullEditionAgeStatus): string {
  const version = status.version ?? 'unknown';
  const age = status.ageHours === null ? 'unknown age' : `${status.ageHours.toFixed(1)}h`;
  return `newest written full edition ${version} is ${age} old (threshold ${String(status.thresholdHours)}h)`;
}
