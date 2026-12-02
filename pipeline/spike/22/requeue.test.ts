// `spike-labels --part requeue-b`: pass B is queued again for the run's texts whose pass A gave a
// direction, whatever pass B findings they already have, and nothing else is written.
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import { LabelFindingsFileSchema } from '../../records/label-collect.ts';
import type { LabelFindingsFile } from '../../records/label-collect.ts';
import { labelContext } from '../../records/label-queue.fixtures.ts';
import { readLabelQueue, writeLabelQueue } from '../../records/label-queue.ts';
import type { LabelQueueEntry } from '../../records/label-queue.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { agreeingPair, fixturePlan, fixtureVersion, sha } from './measurements.fixtures.ts';
import { runSpikeRequeueB } from './requeue.ts';
import { writePlan } from './resolver.ts';
import { estimate } from './submit.ts';

const RUN = 'zz-requeue-run';
const NOW = new Date('2026-12-02T12:00:00.000Z');
const FIXED_CHARS = 12_000;
const FAMILY = 'climate.emission-limits';

const OTHER: LabelQueueEntry = {
  kind: 'label_a',
  text_sha256: sha(99, 'b'),
  body: 'us-senate',
  version_key: 'v:other',
  items: null,
  page_url: null,
  last_vote_on: null,
  est_input_tokens: 900,
  attempt: 1,
  enqueued_at: '2026-12-01T00:00:00.000Z',
};

async function putLa(bucket: MemoryBucket, file: LabelFindingsFile): Promise<void> {
  await bucket.putJson(
    bucketKeys.labelFindings(file.text_sha256, 'LA'),
    file,
    LabelFindingsFileSchema,
  );
}

/**
 * Four versions: one with a pass A direction and pass B findings, one with a direction and no
 * pass B, one whose only label is unclear, one whose pass A was refused; a fifth has no pass A.
 */
async function world(): Promise<MemoryBucket> {
  const bucket = createMemoryBucket();
  const versions = [1, 2, 3, 4, 5].map((n) => fixtureVersion(n));
  await bucket.putBytes(
    bucketKeys.spikeReport(RUN, 'versions.ndjson.gz'),
    encodeNdjsonGz(versions),
    'application/gzip',
  );
  await writePlan(bucket, fixturePlan({ run_id: RUN, status: 'reported' }));
  const one = agreeingPair(sha(1), FAMILY, 'reverses');
  await putLa(bucket, one.la);
  await bucket.putJson(bucketKeys.labelFindings(sha(1), 'LB'), one.lb, LabelFindingsFileSchema);
  await putLa(bucket, agreeingPair(sha(2), FAMILY, 'advances').la);
  const unclear = agreeingPair(sha(3), FAMILY, 'advances').la;
  await putLa(bucket, {
    ...unclear,
    labels: unclear.labels.map((label) => ({ ...label, yes_means: 'unclear' as const })),
  });
  const refused = agreeingPair(sha(4), FAMILY, 'advances').la;
  await putLa(bucket, { ...refused, status: 'no_label', labels: [] });
  await writeLabelQueue(bucket, [OTHER]);
  return bucket;
}

describe('spike-labels --part requeue-b', () => {
  it('queues pass B for every text whose pass A gave a direction', async () => {
    const bucket = await world();
    const ctx = labelContext(bucket, { now: NOW });
    const before = new Set(bucket.keys());
    const result = await runSpikeRequeueB(ctx, { runId: RUN, fixedChars: FIXED_CHARS });
    expect(result).toEqual({ exitCode: 0, queued: 2, alreadyQueued: 0 });

    const queue = await readLabelQueue(bucket);
    const passB = queue.filter((entry) => entry.kind === 'label_b');
    const [v1, v2] = [fixtureVersion(1), fixtureVersion(2)];
    expect(passB.map((entry) => entry.text_sha256).sort()).toEqual([sha(1), sha(2)].sort());
    expect(passB.find((entry) => entry.text_sha256 === sha(1))).toEqual({
      kind: 'label_b',
      text_sha256: sha(1),
      body: v1.body,
      version_key: v1.version_key,
      items: null,
      page_url: null,
      last_vote_on: v1.last_vote_on,
      est_input_tokens: estimate(FIXED_CHARS + (v1.parts[0]?.chars ?? 0)),
      attempt: 1,
      enqueued_at: NOW.toISOString(),
    });
    expect(passB.find((entry) => entry.text_sha256 === sha(2))?.version_key).toBe(v2.version_key);
    expect(queue).toContainEqual(OTHER);
    // Only the queue changed; the pass B findings stay until collect rewrites them.
    expect(new Set(bucket.keys())).toEqual(before);
    expect(await bucket.head(bucketKeys.labelFindings(sha(1), 'LB'))).not.toBeNull();
  });

  it('a second call adds nothing', async () => {
    const bucket = await world();
    const ctx = labelContext(bucket, { now: NOW });
    await runSpikeRequeueB(ctx, { runId: RUN, fixedChars: FIXED_CHARS });
    const once = await readLabelQueue(bucket);
    const again = await runSpikeRequeueB(ctx, { runId: RUN, fixedChars: FIXED_CHARS });
    expect(again).toEqual({ exitCode: 0, queued: 0, alreadyQueued: 2 });
    expect(await readLabelQueue(bucket)).toEqual(once);
  });

  it('needs a named run that exists', async () => {
    const bucket = await world();
    const ctx = labelContext(bucket, { now: NOW });
    expect((await runSpikeRequeueB(ctx, {})).exitCode).toBe(1);
    expect((await runSpikeRequeueB(ctx, { runId: 'zz-none' })).exitCode).toBe(1);
    expect(await readLabelQueue(bucket)).toEqual([OTHER]);
  });
});
