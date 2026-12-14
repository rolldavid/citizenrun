import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  BatchResultLineSchema,
  ManifestSchema,
  OpenMarkerSchema,
  listOpenMarkers,
  readBatchResults,
  readManifest,
  writeBatchResults,
  writeManifest,
  writeOpenMarker,
} from './batch-files.ts';
import type { BatchResultLine, Manifest } from './batch-files.ts';
import { LabelManifestSchema } from './manifest.ts';
import { fixtureEntry, fixtureSha } from './queue.fixtures.ts';

const ENTRY = fixtureEntry({ text_sha256: fixtureSha('batch') });
const CUSTOM_ID = `${ENTRY.text_sha256.slice(0, 40)}A`;
const MANIFEST: Manifest = {
  run_id: 'run-1',
  created_at: '2026-11-20T15:00:00.000Z',
  purpose: 'extract',
  model: 'claude-haiku-5-5',
  prompt_versions: { A: 'extract-v1', B: 'second-pass-v1' },
  batch_id: null,
  items: [
    {
      custom_id: CUSTOM_ID,
      text_sha256: ENTRY.text_sha256,
      pass: 'A',
      refs: ENTRY.refs,
      fields: ENTRY.fields,
      entry: ENTRY,
      reserved_micro_usd: 900,
    },
  ],
};
const USAGE = {
  inputTokens: 5000,
  outputTokens: 300,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 1200,
  cacheReadTokens: 0,
};

function id(seed: string, pass: 'A' | 'B' = 'A'): string {
  return `${fixtureSha(seed).slice(0, 40)}${pass}`;
}

const LINES: BatchResultLine[] = [
  {
    customId: id('end'),
    type: 'succeeded',
    outcome: {
      kind: 'end_turn',
      blocks: [{ text: '{"findings":[]}', citedTexts: ['five seats'] }],
      usage: USAGE,
    },
  },
  { customId: id('refusal'), type: 'succeeded', outcome: { kind: 'refusal', usage: USAGE } },
  { customId: id('max'), type: 'succeeded', outcome: { kind: 'max_tokens', usage: USAGE } },
  {
    customId: id('other', 'B'),
    type: 'succeeded',
    outcome: { kind: 'other_stop', stopReason: 'pause_turn', usage: USAGE },
  },
  { customId: id('errored'), type: 'errored', errorType: 'api_error' },
  { customId: id('canceled'), type: 'canceled' },
  { customId: id('expired'), type: 'expired' },
];

describe('batch files', () => {
  it('the manifest round-trips with and without a batch id', async () => {
    const bucket = createMemoryBucket();
    const pending = bucketKeys.aiBatchPendingManifest('run-1', 1);
    await writeManifest(bucket, pending, MANIFEST);
    expect(await readManifest(bucket, pending)).toEqual(MANIFEST);
    const copy = { ...MANIFEST, batch_id: 'msgbatch_01ab' };
    await writeManifest(bucket, bucketKeys.aiBatchManifest('msgbatch_01ab'), copy);
    expect(await readManifest(bucket, bucketKeys.aiBatchManifest('msgbatch_01ab'))).toEqual(copy);
    expect(await readManifest(bucket, bucketKeys.aiBatchManifest('msgbatch_none'))).toBeNull();
  });

  it('a manifest with another prompt version, no item or a bad run id is refused', () => {
    expect(ManifestSchema.safeParse(MANIFEST).success).toBe(true);
    expect(
      ManifestSchema.safeParse({
        ...MANIFEST,
        prompt_versions: { A: 'extract-v2', B: 'second-pass-v1' },
      }).success,
    ).toBe(false);
    expect(ManifestSchema.safeParse({ ...MANIFEST, items: [] }).success).toBe(false);
    expect(ManifestSchema.safeParse({ ...MANIFEST, run_id: 'run/1' }).success).toBe(false);
  });

  it('a label manifest of the current or an earlier label version is read, another is refused', () => {
    const versions = LabelManifestSchema.shape.prompt_versions;
    expect(versions.safeParse({ label: 'label-v2', screen: 'screen-v1' }).success).toBe(true);
    expect(versions.safeParse({ label: 'label-v1', screen: 'screen-v1' }).success).toBe(true);
    expect(versions.safeParse({ label: 'label-v3', screen: 'screen-v1' }).success).toBe(false);
  });

  it('results lines round-trip for each of the four result types and each outcome kind', async () => {
    const bucket = createMemoryBucket();
    await writeBatchResults(bucket, 'msgbatch_01ab', LINES);
    expect(bucket.keys()).toEqual(['ai-batches/msgbatch_01ab/results.jsonl.gz']);
    expect(await readBatchResults(bucket, 'msgbatch_01ab')).toEqual(LINES);
  });

  it('results lines carry the custom id of every label kind (PC12B-53)', () => {
    const hex = 'c'.repeat(40);
    for (const customId of [`L${hex}A`, `L${hex}B`, `S${hex}`, `W${hex}`, `T${hex}`]) {
      expect(
        BatchResultLineSchema.safeParse({ customId, type: 'canceled' }).success,
        customId,
      ).toBe(true);
    }
    for (const customId of [`X${hex}`, `T${hex}A`, `W${hex.slice(1)}`]) {
      expect(
        BatchResultLineSchema.safeParse({ customId, type: 'canceled' }).success,
        customId,
      ).toBe(false);
    }
  });

  it('a results line with a provider message field is refused', async () => {
    const withMessage = {
      customId: id('errored'),
      type: 'errored',
      errorType: 'api_error',
      message: 'fixture provider text',
    };
    expect(BatchResultLineSchema.safeParse(withMessage).success).toBe(false);
    const outcomeExtra = {
      customId: id('end'),
      type: 'succeeded',
      outcome: { kind: 'refusal', usage: USAGE, content: 'fixture page' },
    };
    expect(BatchResultLineSchema.safeParse(outcomeExtra).success).toBe(false);
    const bucket = createMemoryBucket();
    await expect(
      writeBatchResults(bucket, 'msgbatch_01ab', [withMessage as unknown as BatchResultLine]),
    ).rejects.toThrow();
    expect(bucket.keys()).toEqual([]);
  });

  it('open markers are listed in key order', async () => {
    const bucket = createMemoryBucket();
    for (const batchId of ['msgbatch_02', 'msgbatch_01', 'msgbatch_10']) {
      await writeOpenMarker(bucket, {
        batch_id: batchId,
        created_at: '2026-11-20T15:00:00.000Z',
        purpose: 'extract',
        items: 3,
      });
    }
    expect(await listOpenMarkers(bucket)).toEqual(['msgbatch_01', 'msgbatch_02', 'msgbatch_10']);
    const stored = await bucket.getJson(bucketKeys.aiBatchOpen('msgbatch_01'), OpenMarkerSchema);
    expect(stored).toEqual({
      batch_id: 'msgbatch_01',
      created_at: '2026-11-20T15:00:00.000Z',
      purpose: 'extract',
      items: 3,
    });
  });

  it('an absent results object reads as null', async () => {
    expect(await readBatchResults(createMemoryBucket(), 'msgbatch_01ab')).toBeNull();
  });
});
