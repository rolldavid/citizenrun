// The stability run of PIPE-records-reports (D-725): a fixed sample of labelled measure versions,
// chosen once and kept, and a report that says when a change of the label block or the model makes
// a re-run due. No re-run is queued: the labels queue and the findings path serve stored labels
// only, so the report says `status: 'not_run'`.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { RECORDS_PREFIXES } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { byteOrder } from './audit-draws.ts';
import { drawRandom } from './audit-random.ts';

export const STABILITY_N = 300;
export const STABILITY_SEED = 'stability-v1';

const STABILITY_KEY = `${RECORDS_PREFIXES.state}stability-sample.json`;

const StabilitySampleSchema = z.strictObject({
  sample: z.array(z.string().min(1).max(600)).max(STABILITY_N),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
});

export type StabilityReport = {
  sample_size: number;
  fingerprint: string;
  last_run_fingerprint: string | null;
  due: boolean;
  status: 'not_run';
};

/** Version keys, uniform without replacement: STABILITY_N of the distinct keys or all of them, sorted. */
export function stabilitySample(labelledVersions: readonly string[], seed: string): string[] {
  const items = [...new Set(labelledVersions)].sort(byteOrder);
  if (items.length > STABILITY_N) {
    const rand = drawRandom(seed);
    for (let i = 0; i < STABILITY_N; i += 1) {
      const j = i + Math.min(items.length - i - 1, Math.floor(rand() * (items.length - i)));
      const here = items[i];
      const there = items[j];
      if (here === undefined || there === undefined) {
        throw new RangeError('shuffle index out of range');
      }
      items[i] = there;
      items[j] = here;
    }
    items.length = STABILITY_N;
  }
  return items.sort(byteOrder);
}

/** SHA-256 (hex) of the label block's digest and the model id, joined by U+001F. */
export function stabilityFingerprint(i: { rubricBlockSha256: string; model: string }): string {
  return createHash('sha256')
    .update([i.rubricBlockSha256, i.model].join('\u001f'), 'utf8')
    .digest('hex');
}

/** Due when a run's fingerprint is stored and the current one differs from it; never run here. */
export function stabilityReport(i: {
  sample: readonly string[];
  fingerprint: string;
  lastRunFingerprint: string | null;
}): StabilityReport {
  return {
    sample_size: i.sample.length,
    fingerprint: i.fingerprint,
    last_run_fingerprint: i.lastRunFingerprint,
    due: i.lastRunFingerprint !== null && i.lastRunFingerprint !== i.fingerprint,
    status: 'not_run',
  };
}

/** `pipeline-state/records/stability-sample.json`, or null before it is first written. */
export async function readStabilitySample(
  ctx: RunContext,
): Promise<{ sample: string[]; fingerprint: string } | null> {
  return ctx.bucket.getJson(STABILITY_KEY, StabilitySampleSchema);
}

export async function writeStabilitySample(
  ctx: RunContext,
  v: { sample: string[]; fingerprint: string },
): Promise<void> {
  await ctx.bucket.putJson(STABILITY_KEY, v, StabilitySampleSchema);
}
