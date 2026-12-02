// `spike-labels --part requeue-b --run <run id>`: queues pass B again for every text of the run
// whose pass A findings gave a direction (collect step 5's condition), so a changed pass B prompt
// is measured on the same texts. It only queues: `--part submit --run <run id>` then submits the
// entries under the current prompt version, through the labels queue's reservation and caps, and
// `ai-collect` rewrites each `LB.json`. The run's existing pass B findings are asked again on
// purpose, so the queue's skip of texts that already have findings (`enqueueLabels`) is not used.
// Needs neither the key nor the fetcher.
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { LabelFindingsFileSchema } from '../../records/label-collect.ts';
import { labelQueueKey, readLabelQueue, writeLabelQueue } from '../../records/label-queue.ts';
import type { LabelQueueEntry } from '../../records/label-queue.ts';
import { loadSpikeRubric, readPlan, readVersions } from './resolver.ts';
import { estimate } from './submit.ts';

export type RequeueResult = {
  readonly exitCode: 0 | 1;
  /** Pass B entries added to the queue. */
  readonly queued: number;
  /** Texts whose pass B entry was already in the queue. */
  readonly alreadyQueued: number;
};

export async function runSpikeRequeueB(
  ctx: RunContext,
  deps: { readonly runId?: string; readonly fixedChars?: number },
): Promise<RequeueResult> {
  const plan = deps.runId === undefined ? null : await readPlan(ctx.bucket, deps.runId);
  if (plan === null) {
    // The run is named: re-asking pass B is never done for a run picked by default.
    ctx.log.error('spike_labels.no_plan', { runId: deps.runId ?? null });
    return { exitCode: 1, queued: 0, alreadyQueued: 0 };
  }
  const fixedChars = deps.fixedChars ?? (await loadSpikeRubric()).fixedBlock.length;
  const versions = await readVersions(ctx.bucket, plan.run_id);
  const queue = new Map(
    (await readLabelQueue(ctx.bucket)).map((entry) => [labelQueueKey(entry), entry]),
  );
  const now = ctx.now.toISOString();
  let queued = 0;
  let alreadyQueued = 0;
  for (const version of versions) {
    for (const part of version.parts) {
      const la = await ctx.bucket.getJson(
        bucketKeys.labelFindings(part.text_sha256, 'LA'),
        LabelFindingsFileSchema,
      );
      const directed =
        la?.status === 'ok' &&
        la.labels.some((label) => label.yes_means === 'advances' || label.yes_means === 'reverses');
      if (!directed) continue;
      const entry: LabelQueueEntry = {
        kind: 'label_b',
        text_sha256: part.text_sha256,
        body: version.body,
        version_key: version.version_key,
        items: null,
        page_url: null,
        last_vote_on: version.last_vote_on,
        est_input_tokens: estimate(fixedChars + part.chars),
        attempt: 1,
        enqueued_at: now,
      };
      const key = labelQueueKey(entry);
      if (queue.has(key)) {
        alreadyQueued += 1;
        continue;
      }
      queue.set(key, entry);
      queued += 1;
    }
  }
  if (queued > 0) await writeLabelQueue(ctx.bucket, [...queue.values()]);
  ctx.log.info('spike_labels.requeue_b', { runId: plan.run_id, queued, alreadyQueued });
  return { exitCode: 0, queued, alreadyQueued };
}
