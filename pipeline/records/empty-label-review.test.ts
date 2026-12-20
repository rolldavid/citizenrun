import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { AI_MODEL, LABEL_PROMPT_VERSION, SCREEN_PROMPT_VERSION } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { writeBatchResults, writeManifest } from '../extract/batch-files.ts';
import type { BatchResultLine } from '../extract/batch-files.ts';
import type { LabelManifest, LabelManifestItem } from '../extract/manifest.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { StageMetaSchema } from '../lib/runner.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { RecallPoolRow } from './audit-draws.ts';
import { auditRunPrefix, recallCsv, writeAuditRun } from './audit-worksheets.ts';
import {
  buildContext,
  cacheTexts,
  fixtureInputs,
  putFindings,
  writeIngest,
} from './build-testing.ts';
import { RECALL_POOL_FILE, RECORDS_STAGE } from './bundle-rows.ts';
import { recordingBucket } from './bundle-testing.ts';
import { emptyLabelReview } from './empty-label-review.ts';
import type { LabelFindingsFile } from './label-collect.ts';
import { writeLabelQueue } from './label-queue.ts';
import { labelVocabulary, rubricFamilies } from './rubric.ts';
import {
  NOW,
  TEXT_WA_A,
  TEXT_WA_B,
  TEXT_WA_C,
  WA_BILLS,
  passA,
  stateVersionKey,
  washingtonIngest,
} from './__fixtures__/build/zz-world.ts';

const id = 'fixture-batch';
const body = 'wa-house';

async function writePool(bucket: DataBucket, rows: RecallPoolRow[]) {
  const bytes = encodeNdjsonGz(rows);
  await bucket.putBytes(
    bucketKeys.stageOut(RECORDS_STAGE, 'WA', RECALL_POOL_FILE + '.ndjson.gz'),
    bytes,
    'application/gzip',
  );
  await bucket.putJson(
    bucketKeys.stageMeta(RECORDS_STAGE, 'WA'),
    {
      stage: RECORDS_STAGE,
      state: 'WA',
      run_id: 'fixture',
      started_at: '2026-12-08T00:00:00.000Z',
      finished_at: '2026-12-08T00:01:00.000Z',
      git_sha: null,
      files: [
        {
          name: RECALL_POOL_FILE,
          rows: rows.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        },
      ],
      checks: [],
      datasets: {},
    },
    StageMetaSchema,
  );
}

function answer(f: LabelFindingsFile, labels: unknown[] = []): BatchResultLine {
  const text = JSON.stringify({
    labels,
    has_unrelated_provisions: { value: false, quote: null },
    binding: true,
  });
  return {
    customId: f.custom_id,
    type: 'succeeded',
    outcome: {
      kind: 'end_turn',
      blocks: [{ text, citedTexts: [] }],
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheWrite5mTokens: 0,
        cacheWrite1hTokens: 0,
        cacheReadTokens: 0,
      },
    },
  };
}

function item(f: LabelFindingsFile): LabelManifestItem {
  const entry = {
    kind: 'label_a',
    text_sha256: f.text_sha256,
    version_key: f.version_key,
    body,
    items: null,
    attempt: f.attempt,
  } as const;
  return {
    ...entry,
    custom_id: f.custom_id,
    basis: f.basis,
    reserved_micro_usd: 0,
    entry: {
      ...entry,
      page_url: null,
      last_vote_on: null,
      est_input_tokens: 100,
      enqueued_at: NOW,
    },
  };
}

async function setup() {
  const inputs = await fixtureInputs();
  const bucket = createMemoryBucket();
  const data = washingtonIngest();
  await writeIngest(bucket, 'WA', data);
  await cacheTexts(bucket, [TEXT_WA_A, TEXT_WA_B, TEXT_WA_C]);
  function finding(text: string, measure: string): LabelFindingsFile {
    return {
      ...passA({
        text,
        body,
        versionKey: stateVersionKey(measure, text),
        rubric: inputs.rubric,
        label: null,
      }),
      model: AI_MODEL,
      prompt_version: LABEL_PROMPT_VERSION,
      status: 'ok',
    };
  }
  const a = finding(TEXT_WA_A, WA_BILLS.a),
    b = finding(TEXT_WA_B, WA_BILLS.b),
    c = finding(TEXT_WA_C, WA_BILLS.c);
  const findings = [a, b, c];
  for (const f of findings) await putFindings(bucket, f);
  const v = labelVocabulary(rubricFamilies(inputs.rubric, inputs.issueIds));
  const manifest: LabelManifest = {
    purpose: 'labels',
    run_id: 'fixture',
    created_at: NOW,
    batch_id: id,
    model: AI_MODEL,
    cache: false,
    prompt_versions: { label: LABEL_PROMPT_VERSION, screen: SCREEN_PROMPT_VERSION },
    vocabulary: {
      issues: [...v.issues],
      families: [...v.families],
      countries: [...v.countries],
      rubric_versions: { ...v.rubricVersions },
    },
    items: findings.map(item),
  };
  await writeManifest(bucket, bucketKeys.aiBatchManifest(id), manifest);
  await writeBatchResults(
    bucket,
    id,
    findings.map((f) => answer(f)),
  );
  const pool: RecallPoolRow[] = data.measures.map((m, i) => ({
    body_key: body,
    measure_key: m.source_key,
    identifier: m.identifier,
    title: m.title,
    source_url: m.source_url ?? '',
    reason: 'no_label',
    version_key: findings[i]?.version_key ?? null,
  }));
  await writePool(bucket, pool);
  const recorded = recordingBucket({ ...bucket, dryRun: true });
  const plan = () => emptyLabelReview({ bucket: recorded.bucket }, 'WA', inputs);
  return { bucket, inputs, plan, written: recorded.written, a, b, c, pool, manifest };
}

describe('empty label review', () => {
  it('keeps controls out of the returned references, regardless of order, another chamber or a smaller pool', async () => {
    const { bucket, plan, written, pool, b } = await setup();
    const first = await plan();
    expect(first?.summary).toMatchObject({
      measures: 3,
      eligible: 3,
      controls: 1,
      selected: 2,
      exclusions: {},
    });
    expect(first?.review.map((r) => r.measure_key).sort()).toEqual([WA_BILLS.a, WA_BILLS.c]);
    expect(JSON.stringify(first)).not.toContain(b.text_sha256);
    expect(JSON.stringify(first)).not.toContain(TEXT_WA_A);
    await writePool(bucket, [...pool].reverse());
    expect(await plan()).toEqual(first);
    const secondChamber = pool.map((row) => ({ ...row, body_key: 'wa-senate' }));
    await writePool(bucket, [...secondChamber, ...pool]);
    const both = await plan();
    expect(both?.summary).toMatchObject({ pool_rows: 6, measures: 3, controls: 1, selected: 2 });
    expect(both?.review.map((r) => r.bodies)).toEqual([
      ['wa-house', 'wa-senate'],
      ['wa-house', 'wa-senate'],
    ]);
    await writePool(bucket, secondChamber.slice(1));
    expect((await plan())?.review.map((r) => r.measure_key)).toEqual([WA_BILLS.c]);
    expect(written).toEqual([]);
  });
  it('holds out every prior draw across both chambers even before decisions exist and refuses partial draws', async () => {
    const { bucket, plan, pool } = await setup();
    const run_id = '12345678-1234-4123-8123-123456789abc';
    const prefix = auditRunPrefix('wa-senate', run_id);
    const csv = recallCsv(pool.slice(0, 1));
    await bucket.putBytes(prefix + 'recall.csv', csv, 'text/csv');
    expect(await plan()).toBeNull();
    await writeAuditRun(
      buildContext(bucket),
      prefix,
      { 'recall.csv': csv },
      {
        run_id,
        body: 'wa-senate',
        draw: 'recall',
        drawn_on: '2026-12-09',
        rubric_version: '2026.1',
        recall_by: 'agent',
        seed: 'fixture',
        sizes: { recall: 1 },
        continuation_seed: null,
      },
    );
    const result = await plan();
    expect(result?.summary).toMatchObject({
      controls: 1,
      selected: 1,
      exclusions: { held_out: 1 },
    });
    expect(result?.review.map((r) => r.measure_key)).toEqual([WA_BILLS.c]);
  });
  it('does not treat a legacy vocabulary rejection, missing result or duplicate result as empty', async () => {
    const { bucket, plan, a, b } = await setup();
    await writeBatchResults(bucket, id, [
      answer(a, [
        {
          issue: 'unknown',
          family: 'unknown.other',
          country: null,
          yes_means: 'unclear',
          quote: 'fixture',
        },
      ]),
      answer(b),
      answer(b),
    ]);
    expect((await plan())?.summary).toMatchObject({
      eligible: 0,
      exclusions: { nonempty_answer: 1, unverified_item: 2 },
    });
  });
  it('requires manifest identity, original text bytes and matching rubric versions', async () => {
    const { bucket, plan, a, b, c, manifest } = await setup();
    await writeManifest(bucket, bucketKeys.aiBatchManifest(id), {
      ...manifest,
      items: [{ ...item(a), version_key: b.version_key }, item(b), item(c)],
    });
    await bucket.delete([bucketKeys.textCache(b.text_sha256)]);
    await putFindings(bucket, { ...c, rubric_versions: {} });
    expect((await plan())?.summary).toMatchObject({
      eligible: 0,
      exclusions: { unverified_item: 1, unverified_text: 1, stale_method: 1 },
    });
  });
  it('excludes pending work, previous pass B and rejected grounding', async () => {
    const { bucket, plan, a, b, c } = await setup();
    await writeLabelQueue(bucket, [item(a).entry]);
    await putFindings(bucket, { ...b, pass: 'LB' });
    await putFindings(bucket, { ...c, dropped: { not_grounded: 1 } });
    expect((await plan())?.summary).toMatchObject({
      eligible: 0,
      exclusions: { pending: 1, pass_b_present: 1, dropped: 1 },
    });
  });
  it('separates refusal, wrong version and screened-out measures', async () => {
    const { bucket, plan, a, pool } = await setup();
    await putFindings(bucket, { ...a, status: 'no_label' });
    await writePool(
      bucket,
      pool.map((r, i) =>
        i === 1
          ? { ...r, reason: 'screened_out' }
          : i === 2
            ? { ...r, version_key: a.version_key }
            : r,
      ),
    );
    expect((await plan())?.summary).toMatchObject({
      eligible: 0,
      exclusions: { refusal: 1, screened_out: 1, unverified_version: 1 },
    });
  });
  it('holds pending submissions and aliases of the same text even across versions', async () => {
    const { bucket, manifest, a, b, plan } = await setup();
    await writeManifest(bucket, bucketKeys.aiBatchPendingManifest('fixture', 1), {
      ...manifest,
      batch_id: null,
      items: [item(a)],
    });
    const data = washingtonIngest();
    data.versions = data.versions.map((v) =>
      v.measure_key === WA_BILLS.c ? { ...v, text_sha256: b.text_sha256 } : v,
    );
    await writeIngest(bucket, 'WA', data);
    expect((await plan())?.summary).toMatchObject({
      eligible: 0,
      exclusions: { pending: 1, shared_text: 2 },
    });
  });

  it('will not reinterpret a recall row under changed ingest metadata', async () => {
    const { bucket, pool, plan } = await setup();
    await writePool(
      bucket,
      pool.map((r) => ({ ...r, title: 'stale heading' })),
    );
    expect((await plan())?.summary).toMatchObject({
      eligible: 0,
      exclusions: { unverified_measure: 3 },
    });
  });

  it('rejects a cached text with the wrong digest, stale provenance and a missing archive', async () => {
    const { bucket, plan, a, b } = await setup();
    await bucket.putBytes(
      bucketKeys.textCache(a.text_sha256),
      gzipSync(TEXT_WA_C),
      'application/gzip',
    );
    await putFindings(bucket, { ...b, version_key: a.version_key });
    await bucket.delete([bucketKeys.aiBatchResults(id)]);
    expect((await plan())?.summary).toMatchObject({
      eligible: 0,
      exclusions: { unverified_text: 1, mismatched_finding: 1, unverified_batch: 1 },
    });
  });

  it('rejects writable buckets and refuses to plan without a current stage', async () => {
    const { bucket, inputs, plan } = await setup();
    await expect(emptyLabelReview({ bucket }, 'WA', inputs)).rejects.toThrow('dry run');
    await bucket.delete([bucketKeys.stageMeta(RECORDS_STAGE, 'WA')]);
    expect(await plan()).toBeNull();
  });
});
