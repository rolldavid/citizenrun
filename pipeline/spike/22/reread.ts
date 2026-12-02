// `spike-labels --part reread [--run <run id>]`: reads the stored pass B answers of a label run
// again with the current parser, so a parser fix reaches the run without a new request. For every
// ended label batch of the run's texts, oldest first, each `label_b` item's stored result in
// `ai-batches/<batch id>/results.jsonl.gz` goes through collect's own path (`collectLabelItem`),
// which rewrites `labels/findings/<text sha>/LB.json` from the answer and the text that was sent.
// Nothing is requested, reserved, settled or queued: the batches were settled and their retries
// queued when they were first collected. Runs without the key and without the fetcher.
import { listOpenMarkers, readBatchResults } from '../../extract/batch-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { collectLabelItem } from '../../records/label-collect.ts';
import { labelManifests } from './report.ts';
import { listPlans, readPlan, readVersions } from './resolver.ts';

export type RereadResult = {
  readonly exitCode: 0 | 1;
  /** Pass B findings files written. */
  readonly items: number;
  /** Label lines kept in them: read, and with a cited text that grounds. */
  readonly lines: number;
  /** Label lines read but dropped because no cited text grounds. */
  readonly noCitation: number;
  /** Lines in the form of a label whose values were not read. */
  readonly rejected: number;
};

export async function runSpikeReread(
  ctx: RunContext,
  deps: { readonly runId?: string },
): Promise<RereadResult> {
  const plan =
    deps.runId === undefined
      ? ((await listPlans(ctx.bucket))[0] ?? null)
      : await readPlan(ctx.bucket, deps.runId);
  if (plan === null) {
    ctx.log.error('spike_labels.no_plan', { runId: deps.runId ?? null });
    return { exitCode: 1, items: 0, lines: 0, noCitation: 0, rejected: 0 };
  }
  const versions = await readVersions(ctx.bucket, plan.run_id);
  const texts = new Set(versions.flatMap((version) => version.parts.map((p) => p.text_sha256)));
  const open = new Set(await listOpenMarkers(ctx.bucket));
  const manifests = (await labelManifests(ctx, texts))
    .filter((m) => m.batch_id !== null && !open.has(m.batch_id))
    .sort((a, b) =>
      a.created_at === b.created_at
        ? (a.batch_id ?? '').localeCompare(b.batch_id ?? '')
        : a.created_at.localeCompare(b.created_at),
    );

  let batches = 0;
  let items = 0;
  let lines = 0;
  let noCitation = 0;
  let rejected = 0;
  let noResults = 0;
  for (const manifest of manifests) {
    const batchId = manifest.batch_id;
    const passB = manifest.items.filter(
      (item) => item.kind === 'label_b' && texts.has(item.text_sha256),
    );
    if (batchId === null || passB.length === 0) continue;
    const results = await readBatchResults(ctx.bucket, batchId);
    if (results === null) {
      noResults += 1;
      ctx.log.warn('spike_labels.reread_no_results', { batchId });
      continue;
    }
    batches += 1;
    const byCustomId = new Map(results.map((result) => [result.customId, result]));
    for (const item of passB) {
      const result = byCustomId.get(item.custom_id);
      if (result === undefined) continue;
      // The requeue and the settlement it returns are dropped: both happened at the first collect.
      const { findings } = await collectLabelItem(ctx, manifest, item, result);
      if (findings === null) continue;
      items += 1;
      lines += findings.lines.length;
      for (const [key, n] of Object.entries(findings.dropped)) {
        if (key.startsWith('line_')) rejected += n;
        if (key === 'no_citation') noCitation += n;
      }
    }
  }
  ctx.log.info('spike_labels.reread', {
    runId: plan.run_id,
    batches,
    items,
    lines,
    noCitation,
    rejected,
    noResults,
  });
  return { exitCode: 0, items, lines, noCitation, rejected };
}
