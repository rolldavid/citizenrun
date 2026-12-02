// `spike-labels --part reread`: the stored pass B answers of the run's ended batches go through
// collect again, and nothing else in the bucket changes.
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { writeBatchResults, writeManifest, writeOpenMarker } from '../../extract/batch-files.ts';
import type { BatchResultLine } from '../../extract/batch-files.ts';
import type { LabelManifest, LabelManifestItem } from '../../extract/manifest.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import { LabelFindingsFileSchema } from '../../records/label-collect.ts';
import type { LabelFindingsFile } from '../../records/label-collect.ts';
import { labelContext } from '../../records/label-queue.fixtures.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { fixturePlan, fixtureVersion, sha } from './measurements.fixtures.ts';
import { runSpikeReread } from './reread.ts';
import { writePlan } from './resolver.ts';

const RUN = 'zz-reread-run';
const NOW = new Date('2026-12-02T12:00:00.000Z');
const OPERATIVE =
  'Congress hereby directs the President to remove United States Armed Forces from hostilities against Iran.';
const TEXT = `SEC. 1. FINDINGS.\nCongress finds the following.\nSEC. 2. REMOVAL.\n${OPERATIVE}\n`;
const USAGE = {
  inputTokens: 100,
  outputTokens: 50,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
};
const VOCABULARY = {
  issues: ['foreign-wars', 'defund-israel'],
  families: ['foreign-wars.remove-forces-iran', 'defund-israel.military-aid-israel'],
  countries: ['IR', 'IL'],
  rubric_versions: {
    'foreign-wars.remove-forces-iran': '2026.1',
    'defund-israel.military-aid-israel': '2026.1',
  },
};

function item(text: string, kind: 'label_a' | 'label_b', attempt: 1 | 2 = 1): LabelManifestItem {
  const entry = {
    kind,
    text_sha256: text,
    body: 'us-house',
    version_key: `v:${text.slice(0, 7)}`,
    items: null,
    page_url: null,
    last_vote_on: null,
    est_input_tokens: 1000,
    attempt,
    enqueued_at: '2026-12-01T12:00:00.000Z',
  };
  return {
    custom_id: `L${text.slice(0, 40)}${kind === 'label_a' ? 'A' : 'B'}`,
    kind,
    text_sha256: text,
    version_key: entry.version_key,
    body: 'us-house',
    items: null,
    attempt,
    basis: 'whole',
    entry,
    reserved_micro_usd: 1000,
  };
}

function manifest(batchId: string, createdAt: string, items: LabelManifestItem[]): LabelManifest {
  return {
    run_id: `${RUN}-labels`,
    created_at: createdAt,
    purpose: 'labels',
    model: 'claude-haiku-5-5',
    prompt_versions: { label: 'label-v1', screen: 'screen-v1' },
    cache: false,
    vocabulary: VOCABULARY,
    batch_id: batchId,
    items,
  };
}

function answer(
  customId: string,
  blocks: { text: string; citedTexts: string[] }[],
): BatchResultLine {
  return { customId, type: 'succeeded', outcome: { kind: 'end_turn', blocks, usage: USAGE } };
}

async function snapshot(bucket: MemoryBucket): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const key of bucket.keys()) {
    const bytes = await bucket.getBytes(key);
    out.set(key, Buffer.from(bytes ?? new Uint8Array()).toString('base64'));
  }
  return out;
}

async function lb(bucket: MemoryBucket, text: string): Promise<LabelFindingsFile | null> {
  return bucket.getJson(bucketKeys.labelFindings(text, 'LB'), LabelFindingsFileSchema);
}

/** A run of two texts, a third text outside it, and the pass B batches the spike left behind. */
async function world(): Promise<MemoryBucket> {
  const bucket = createMemoryBucket();
  const [one, two, outside] = [sha(1), sha(2), sha(3)];
  const versions = [1, 2].map((n) => fixtureVersion(n));
  await bucket.putBytes(
    bucketKeys.spikeReport(RUN, 'versions.ndjson.gz'),
    encodeNdjsonGz(versions),
    'application/gzip',
  );
  await writePlan(bucket, fixturePlan({ run_id: RUN, status: 'reported' }));
  for (const text of [one, two, outside]) {
    await bucket.putBytes(bucketKeys.textCache(text), gzipSync(TEXT), 'application/gzip');
  }
  // What the defective parser stored for text one: an ok file with no line.
  const stale: LabelFindingsFile = {
    text_sha256: one,
    pass: 'LB',
    version_key: `v:${one.slice(0, 7)}`,
    body: 'us-house',
    basis: 'whole',
    batch_id: 'msgbatch_first',
    custom_id: `L${one.slice(0, 40)}B`,
    model: 'claude-haiku-5-5',
    prompt_version: 'label-v1',
    rubric_versions: VOCABULARY.rubric_versions,
    status: 'ok',
    attempt: 1,
    collected_at: '2026-12-01T13:00:00.000Z',
    labels: [],
    unrelated: null,
    binding: null,
    lines: [],
    items: [],
    dropped: {},
    usage: { input_tokens: 100, output_tokens: 50, cache_read_tokens: 0, cache_write_tokens: 0 },
  };
  await bucket.putJson(bucketKeys.labelFindings(one, 'LB'), stale, LabelFindingsFileSchema);

  // The first pass B batch: text one answered in a markdown row, text two cut off, a pass A item
  // and a text outside the run.
  const first = manifest('msgbatch_first', '2026-12-01T12:00:00.000Z', [
    item(one, 'label_b'),
    item(two, 'label_b'),
    item(one, 'label_a'),
    item(outside, 'label_b'),
  ]);
  await writeManifest(bucket, bucketKeys.aiBatchManifest('msgbatch_first'), first);
  await writeBatchResults(bucket, 'msgbatch_first', [
    answer(`L${one.slice(0, 40)}B`, [
      {
        text: '**foreign-wars** | **remove-forces-iran** | IR | **advances** | **clean**\n\n',
        citedTexts: [],
      },
      { text: 'The measure directs removal: ', citedTexts: [] },
      { text: OPERATIVE, citedTexts: [OPERATIVE] },
    ]),
    {
      customId: `L${two.slice(0, 40)}B`,
      type: 'succeeded',
      outcome: { kind: 'max_tokens', usage: USAGE },
    },
    {
      customId: `L${one.slice(0, 40)}A`,
      type: 'succeeded',
      outcome: { kind: 'refusal', usage: USAGE },
    },
    answer(`L${outside.slice(0, 40)}B`, [
      {
        text: 'foreign-wars, foreign-wars.remove-forces-iran, IR, advances, clean: ',
        citedTexts: [],
      },
      { text: OPERATIVE, citedTexts: [OPERATIVE] },
    ]),
  ]);

  // The retry of text two, collected later: its only line names its family by a display name.
  const retry = manifest('msgbatch_retry', '2026-12-01T14:00:00.000Z', [item(two, 'label_b', 2)]);
  await writeManifest(bucket, bucketKeys.aiBatchManifest('msgbatch_retry'), retry);
  await writeBatchResults(bucket, 'msgbatch_retry', [
    answer(`L${two.slice(0, 40)}B`, [
      {
        text: '**foreign-wars | Forces abroad: Iran | IR | advances | clean**\n\n',
        citedTexts: [],
      },
      { text: OPERATIVE, citedTexts: [OPERATIVE] },
    ]),
  ]);

  // A batch still open is left to ai-collect.
  const open = manifest('msgbatch_open', '2026-12-01T16:00:00.000Z', [item(one, 'label_b')]);
  await writeManifest(bucket, bucketKeys.aiBatchManifest('msgbatch_open'), open);
  await writeOpenMarker(bucket, {
    batch_id: 'msgbatch_open',
    created_at: '2026-12-01T16:00:00.000Z',
    purpose: 'labels',
    items: 1,
  });
  await writeBatchResults(bucket, 'msgbatch_open', [
    answer(`L${one.slice(0, 40)}B`, [
      {
        text: 'foreign-wars, foreign-wars.remove-forces-iran, IR, reverses, mixed: ',
        citedTexts: [],
      },
      { text: OPERATIVE, citedTexts: [OPERATIVE] },
    ]),
  ]);
  return bucket;
}

describe('spike-labels --part reread', () => {
  it('rewrites the run’s pass B findings from the stored answers and nothing else', async () => {
    const bucket = await world();
    const before = await snapshot(bucket);
    const result = await runSpikeReread(labelContext(bucket, { now: NOW }), { runId: RUN });
    expect(result).toEqual({ exitCode: 0, items: 2, lines: 1, noCitation: 0, rejected: 1 });

    expect(await lb(bucket, sha(1))).toMatchObject({
      status: 'ok',
      batch_id: 'msgbatch_first',
      prompt_version: 'label-v1',
      collected_at: NOW.toISOString(),
      lines: [
        {
          issue: 'foreign-wars',
          family: 'foreign-wars.remove-forces-iran',
          country: 'IR',
          direction: 'advances',
          clean: 'clean',
          quote: OPERATIVE,
        },
      ],
      dropped: {},
    });
    expect(await lb(bucket, sha(2))).toMatchObject({
      status: 'ok',
      batch_id: 'msgbatch_retry',
      attempt: 2,
      lines: [],
      dropped: { line_family: 1 },
    });

    const after = await snapshot(bucket);
    const changed = [...after.keys()].filter((key) => before.get(key) !== after.get(key));
    expect(changed.sort()).toEqual(
      [bucketKeys.labelFindings(sha(1), 'LB'), bucketKeys.labelFindings(sha(2), 'LB')].sort(),
    );
  });

  it('a second reread writes the same findings', async () => {
    const bucket = await world();
    const ctx = labelContext(bucket, { now: NOW });
    await runSpikeReread(ctx, { runId: RUN });
    const once = await snapshot(bucket);
    await runSpikeReread(ctx, { runId: RUN });
    expect(await snapshot(bucket)).toEqual(once);
  });

  it('without a plan it exits 1 and writes nothing', async () => {
    const bucket = createMemoryBucket();
    const result = await runSpikeReread(labelContext(bucket, { now: NOW }), { runId: 'zz-none' });
    expect(result.exitCode).toBe(1);
    expect(bucket.keys()).toEqual([]);
  });
});
