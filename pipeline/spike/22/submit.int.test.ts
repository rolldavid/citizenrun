// `spike-labels --part submit` against the test bucket with FakeAi; `ctx.now` is moved by the test.
import { beforeEach, describe, expect, it } from 'vitest';
import { storeText } from '../../crawlers/text-store.ts';
import { aiCommands } from '../../extract/commands.ts';
import { readManifest } from '../../extract/batch-files.ts';
import { parseArgs } from '../../lib/args.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import type { RunContext } from '../../lib/runner.ts';
import { customIdForLabel, enqueueLabels, readLabelQueue } from '../../records/label-queue.ts';
import type { LabelQueueEntry } from '../../records/label-queue.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { FakeAi } from '../../testing/fakes/ai.ts';
import { getTestBucket, resetStorage } from '../../testing/setup.ts';
import { NO_FETCHER } from '../../lib/runner.ts';
import { fixturePlan, fixtureVersion } from './measurements.fixtures.ts';
import { readPlan, screenRequests, spikeLabelSource, writePlan } from './resolver.ts';
import type { VersionRow } from './resolver.ts';
import { runSpikeSubmit } from './submit.ts';

const START = new Date('2026-11-30T12:00:00.000Z');
const HOUR = 3_600_000;
const RUN = 'zz-submit-run';

function context(
  bucket: DataBucket,
  now: Date,
  key: string | null = 'fixture-key',
  log = captureLogger().log,
): RunContext {
  const base = fixtureContext({
    bucket,
    fetcher: NO_FETCHER,
    now,
    runId: `zz-call-${String(now.getTime())}`,
    log,
  });
  return {
    ...base,
    env: { ...base.env, ANTHROPIC_API_KEY: key, AI_BUDGET_USD: 42, AI_LABELS_BUDGET_USD: 5 },
  };
}

/** 120 Congress and 30 Washington versions, each text stored; every fifth Washington one is a keyword hit. */
async function world(bucket: DataBucket) {
  const versions: VersionRow[] = [];
  for (let n = 1; n <= 150; n += 1) {
    const group = n <= 120 ? 'congress' : 'washington';
    const text = `SEC. 1. Fixture text ${String(n)} of a made-up measure.`;
    const sha = await storeText(bucket, text);
    versions.push(
      fixtureVersion(n, {
        group,
        body: group === 'congress' ? 'us-house' : 'wa-house',
        parts: [{ text_sha256: sha, heading: null, quote_source: 'text', chars: text.length }],
        keyword_issues: group === 'washington' ? (n % 5 === 0 ? ['climate'] : []) : null,
      }),
    );
  }
  await bucket.putBytes(
    bucketKeys.spikeReport(RUN, 'versions.ndjson.gz'),
    encodeNdjsonGz(versions),
    'application/gzip',
  );
  const keys = versions.map((v) => v.version_key);
  const plan = fixturePlan({
    run_id: RUN,
    halves: { one: keys.filter((_, i) => i % 2 === 0), two: keys.filter((_, i) => i % 2 === 1) },
  });
  await writePlan(bucket, plan);
  const ai = new FakeAi({ now: () => START });
  const shas = versions.map((v) => v.parts[0]?.text_sha256 ?? '');
  for (const sha of shas) {
    ai.script(customIdForLabel({ kind: 'label_a', text_sha256: sha }), {
      kind: 'json',
      value: { labels: [], has_unrelated_provisions: { value: false, quote: null }, binding: true },
    });
    ai.script(customIdForLabel({ kind: 'label_b', text_sha256: sha }), {
      kind: 'lines',
      lines: [],
    });
  }
  const screens = await screenRequests(bucket, versions);
  for (const s of screens) {
    ai.script(customIdForLabel({ kind: 'issue_screen', text_sha256: s.textSha256 }), {
      kind: 'json',
      value: { items: [] },
    });
  }
  return { versions, plan, ai, screens };
}

type Params = { system: { cache_control?: unknown }[] };

function batchItems(ai: FakeAi, batchId: string) {
  const ids = new Set(ai.batches.find((b) => b.batchId === batchId)?.customIds ?? []);
  return ai.requests.filter((r) => r.via === 'batch' && ids.has(r.key));
}

function passBEntries(versions: readonly VersionRow[], keys: readonly string[]): LabelQueueEntry[] {
  return versions
    .filter((v) => keys.includes(v.version_key))
    .map((v) => ({
      kind: 'label_b',
      text_sha256: v.parts[0]?.text_sha256 ?? '',
      body: v.body,
      version_key: v.version_key,
      items: null,
      page_url: null,
      last_vote_on: v.last_vote_on,
      est_input_tokens: 5000,
      attempt: 1,
      enqueued_at: START.toISOString(),
    }));
}

beforeEach(async () => {
  await resetStorage();
});

async function keys(bucket: DataBucket): Promise<string[]> {
  const out: string[] = [];
  for await (const object of bucket.list('')) out.push(`${object.key} ${String(object.size)}`);
  return out.sort();
}

describe('spike-labels --part submit', () => {
  it('without the key it logs ai.skipped and writes nothing', async () => {
    const { bucket } = await getTestBucket('data');
    await world(bucket);
    const before = await keys(bucket);
    const { log, lines } = captureLogger();
    const code = await runSpikeSubmit(context(bucket, START, null, log), { aiFor: () => null });
    expect(code).toBe(0);
    expect(lines.map((l) => l.parsed).filter((l) => l['event'] === 'ai.skipped')).toEqual([
      expect.objectContaining({
        event: 'ai.skipped',
        reason: 'no_key',
        command: 'spike-labels --part submit',
      }),
    ]);
    expect(await keys(bucket)).toEqual(before);
  });

  it('the first call counts tokens 101 times, screens and submits half one with the cache on', async () => {
    const { bucket } = await getTestBucket('data');
    const { ai, plan, screens } = await world(bucket);
    expect(await runSpikeSubmit(context(bucket, START), { aiFor: () => ai })).toBe(0);
    expect(ai.requests.filter((r) => r.via === 'count')).toHaveLength(101);
    expect(ai.batches).toHaveLength(1);
    const items = batchItems(ai, ai.batches[0]?.batchId ?? '');
    const labels = items.filter((r) => r.key.startsWith('L'));
    expect(labels).toHaveLength(plan.halves.one.length);
    for (const r of labels) expect((r.params as Params).system[0]?.cache_control).toBeDefined();
    expect(items.filter((r) => r.key.startsWith('S'))).toHaveLength(screens.length);
    const after = await readPlan(bucket, RUN);
    expect(after?.counts_made_at).toBe(START.toISOString());
    expect(after?.half_one_submitted_at).toBe(START.toISOString());
    expect(after?.screen_submitted_at).toBe(START.toISOString());
    expect(after?.half_two_submitted_at).toBeNull();
    expect(await bucket.head(bucketKeys.spikeReport(RUN, 'token-counts.json'))).not.toBeNull();
  });

  it("a second call before 24 hours submits only half one's pass B", async () => {
    const { bucket } = await getTestBucket('data');
    const { ai, plan, versions } = await world(bucket);
    await runSpikeSubmit(context(bucket, START), { aiFor: () => ai });
    // Collect queued pass B for three texts of half one.
    await enqueueLabels(bucket, passBEntries(versions, plan.halves.one.slice(0, 3)));
    const later = new Date(START.getTime() + 2 * HOUR);
    expect(await runSpikeSubmit(context(bucket, later), { aiFor: () => ai })).toBe(0);
    expect(ai.batches).toHaveLength(2);
    const items = batchItems(ai, ai.batches[1]?.batchId ?? '');
    expect(items.map((r) => r.key.at(-1))).toEqual(['B', 'B', 'B']);
    // Pass B of half one keeps half one's cache.
    for (const r of items) expect((r.params as Params).system[0]?.cache_control).toBeDefined();
    expect((await readPlan(bucket, RUN))?.half_two_submitted_at).toBeNull();
    // Nothing due: no further batch.
    await runSpikeSubmit(context(bucket, new Date(START.getTime() + 3 * HOUR)), {
      aiFor: () => ai,
    });
    expect(ai.batches).toHaveLength(2);
  });

  it('after 24 hours half two is submitted with the cache off', async () => {
    const { bucket } = await getTestBucket('data');
    const { ai, plan } = await world(bucket);
    await runSpikeSubmit(context(bucket, START), { aiFor: () => ai });
    const day = new Date(START.getTime() + 24 * HOUR);
    expect(await runSpikeSubmit(context(bucket, day), { aiFor: () => ai })).toBe(0);
    expect(ai.batches).toHaveLength(2);
    const items = batchItems(ai, ai.batches[1]?.batchId ?? '');
    expect(items).toHaveLength(plan.halves.two.length);
    for (const r of items) expect((r.params as Params).system[0]?.cache_control).toBeUndefined();
    expect((await readPlan(bucket, RUN))?.half_two_submitted_at).toBe(day.toISOString());
    const manifest = await readManifest(
      bucket,
      bucketKeys.aiBatchManifest(ai.batches[1]?.batchId ?? ''),
    );
    expect(manifest?.purpose === 'labels' && manifest.cache).toBe(false);
  });

  it('screen requests hold at most 25 items and no keyword hit', async () => {
    const { bucket } = await getTestBucket('data');
    const { ai, versions } = await world(bucket);
    await runSpikeSubmit(context(bucket, START), { aiFor: () => ai });
    const manifest = await readManifest(
      bucket,
      bucketKeys.aiBatchManifest(ai.batches[0]?.batchId ?? ''),
    );
    if (manifest?.purpose !== 'labels') throw new Error('no label manifest');
    const screened = manifest.items.filter((i) => i.kind === 'issue_screen');
    expect(screened.length).toBeGreaterThan(0);
    const hits = new Set(
      versions.filter((v) => (v.keyword_issues ?? []).length > 0).map((v) => v.measure_key),
    );
    const listed = screened.flatMap((i) => i.items ?? []);
    for (const item of screened) expect((item.items ?? []).length).toBeLessThanOrEqual(25);
    expect(listed.some((key) => hits.has(key))).toBe(false);
    expect(listed).toHaveLength(
      versions.filter((v) => v.group === 'washington').length - hits.size,
    );
  });

  it('a reported run submits only the pass B entries queued again, under the current prompt', async () => {
    const { bucket } = await getTestBucket('data');
    const { ai, plan, versions } = await world(bucket);
    await runSpikeSubmit(context(bucket, START), { aiFor: () => ai });
    const day = new Date(START.getTime() + 24 * HOUR);
    await runSpikeSubmit(context(bucket, day), { aiFor: () => ai });
    const reported = await readPlan(bucket, RUN);
    if (reported === null) throw new Error('no plan');
    await writePlan(bucket, { ...reported, status: 'reported' });
    const later = new Date(START.getTime() + 48 * HOUR);
    // With nothing queued again, a reported run has nothing to submit.
    expect(await runSpikeSubmit(context(bucket, later), { aiFor: () => ai, runId: RUN })).toBe(1);
    expect(ai.batches).toHaveLength(2);
    await enqueueLabels(bucket, [
      ...passBEntries(versions, plan.halves.one.slice(0, 2)),
      ...passBEntries(versions, plan.halves.two.slice(0, 1)),
    ]);
    expect(await runSpikeSubmit(context(bucket, later), { aiFor: () => ai, runId: RUN })).toBe(0);
    expect(ai.batches).toHaveLength(4);
    const items = [2, 3].flatMap((i) => batchItems(ai, ai.batches[i]?.batchId ?? ''));
    expect(items.map((r) => r.key.at(-1))).toEqual(['B', 'B', 'B']);
    const manifest = await readManifest(
      bucket,
      bucketKeys.aiBatchManifest(ai.batches[2]?.batchId ?? ''),
    );
    expect(manifest?.prompt_versions).toEqual({ label: 'label-v2', screen: 'screen-v1' });
    const after = await readPlan(bucket, RUN);
    expect(after).toEqual({ ...reported, status: 'reported' });
  });

  it('a held entry is not submitted by ai-submit --kind label', async () => {
    const { bucket } = await getTestBucket('data');
    const { ai, versions, plan } = await world(bucket);
    // The run's own entries sit in the queue; the daily label submit leaves them alone.
    await enqueueLabels(bucket, passBEntries(versions, plan.halves.one.slice(0, 4)));
    const [submit] = aiCommands({ aiFor: () => ai, labels: spikeLabelSource });
    const code = await submit?.run(
      context(bucket, START),
      parseArgs(['ai-submit', '--kind', 'label']),
      null,
    );
    expect(code).toBe(0);
    expect(ai.batches).toHaveLength(0);
    expect(await readLabelQueue(bucket)).toHaveLength(4);
  });
});
