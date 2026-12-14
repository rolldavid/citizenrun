// The kind dispatch of `ai-submit --kind label` (PIPE-ai-label): the own-words and tag requests
// from queue entries, the family versions in the manifest, the rubric gate (D-784) after the
// no_key skip, and the records label source over ingest outputs, against FakeAi and an in-memory
// bucket.
import { SCREEN_ISSUE_LINES, tagDocument, tagOnlyFixedBlock } from '@citizenrun/ai';
import type { AiRequest } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { storeText } from '../crawlers/text-store.ts';
import { parseArgs } from '../lib/args.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadIssues } from '../lib/data-files.ts';
import { runStage } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import { writeRecordsRows } from '../records/io.ts';
import type { RecordsIngestStage } from '../records/io.ts';
import {
  FIXTURE_LOCAL_BODY,
  FIXTURE_MATTER,
  FIXTURE_RUBRIC,
  FIXTURE_VOCABULARY,
  FixtureLabels,
  fixtureMeasure,
  fixtureRubricFile,
  labelContext,
  labelEntry,
  submitDeps,
} from '../records/label-queue.fixtures.ts';
import {
  customIdForLabel,
  readLabelQueue,
  recordsLabelSource,
  runLabelSubmit,
  writeLabelQueue,
} from '../records/label-queue.ts';
import type { LabelQueueEntry } from '../records/label-queue.ts';
import { RecordsMeasureRowSchema, RecordsVersionRowSchema } from '../records/rows.ts';
import type { RecordsMeasureRow } from '../records/rows.ts';
import type { RubricGateInputs } from '../records/rubric.ts';
import type { VersionRow } from '../records/types.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { aiCommands } from './commands.ts';
import { readLedgerObjects } from './ledger.ts';
import { LabelManifestSchema } from './manifest.ts';
import { FIXTURE_NOW } from './queue.fixtures.ts';

const PAGE_TEXT = [
  'Fixture campaign page.',
  'I will vote to limit how much rent can rise each year.',
].join('\n');
const PAGE_URL = 'https://fixture.example.test/on-the-issues';
const SCREEN_ITEMS = [
  {
    n: 1,
    body: 'wa-house',
    identifier: 'HB 1001',
    title: 'Fixture bill',
    subjects: ['Fixture subject'],
    excerpt: 'Fixture excerpt.',
  },
];

function fakeAi(): FakeAi {
  return new FakeAi({ now: () => FIXTURE_NOW });
}

function userText(request: AiRequest): string {
  return request.content.map((block) => ('text' in block ? block.text : '')).join('');
}

/** The rubric gate's inputs: the two fixture issues, with a family for those in `withFamily`. */
function rubricOf(withFamily: readonly string[]): () => Promise<RubricGateInputs> {
  return () =>
    Promise.resolve({
      issueIds: FIXTURE_VOCABULARY.issues,
      files: new Map(
        withFamily.map((issue) => [issue, fixtureRubricFile(issue, ['fixture-family'])]),
      ),
    });
}

/** A label_a, an issue_screen and an own_words entry, their texts stored, the last two scripted. */
async function mixedQueue(bucket: DataBucket, labels: FixtureLabels, ai: FakeAi) {
  const sha = await labels.addMeasure(bucket, fixtureMeasure());
  const screen = labels.addScreen(SCREEN_ITEMS);
  const page = await labels.addPage(bucket, PAGE_TEXT);
  const entries = [
    labelEntry('label_a', sha, { enqueued_at: '2026-11-18T09:00:00.000Z' }),
    labelEntry('issue_screen', screen, { items: ['wa-house:hb-1001'] }),
    labelEntry('own_words', page),
  ];
  await writeLabelQueue(bucket, entries);
  ai.script(customIdForLabel(entries[1] as LabelQueueEntry), {
    kind: 'json',
    value: { items: [] },
  });
  ai.scriptOwnWords(page, { kind: 'quotes', quotes: [] });
  return { sha, screen, page, entries };
}

describe('ai-submit --kind label dispatch', () => {
  it('own_words request from the queue', async () => {
    const bucket = createMemoryBucket();
    const page = await storeText(bucket, PAGE_TEXT);
    const entry = labelEntry('own_words', page, {
      page_url: PAGE_URL,
      enqueued_at: '2026-11-19T23:30:00.000Z',
    });
    await writeLabelQueue(bucket, [entry]);
    const ai = fakeAi();
    ai.scriptOwnWords(page, { kind: 'quotes', quotes: [] });
    const ctx = labelContext(bucket);
    const source = await recordsLabelSource(ctx);
    const report = await runLabelSubmit(ctx, {
      ...submitDeps(new FixtureLabels(), ai),
      resolve: source.resolve,
      vocabulary: source.vocabulary,
    });
    expect(report.batches).toHaveLength(1);
    const [request] = ai.requests;
    expect(request?.kind).toBe('own_words');
    expect(request?.key).toBe(`W${page.slice(0, 40)}`);
    expect(userText(request?.request as AiRequest)).toBe(
      `<page url="${PAGE_URL}" retrieved="2026-11-19">${PAGE_TEXT}</page>`,
    );
    const issues = [...(await loadIssues())].sort((a, b) => a.sort - b.sort);
    expect(request?.request.system.split('\n').slice(-issues.length)).toEqual(
      issues.map((issue) => `${issue.id}: ${issue.name}`),
    );
    const manifest = await bucket.getJson(
      bucketKeys.aiBatchManifest(report.batches[0] ?? ''),
      LabelManifestSchema,
    );
    expect(manifest?.items.map((item) => [item.kind, item.custom_id])).toEqual([
      ['own_words', `W${page.slice(0, 40)}`],
    ]);
    expect(manifest?.items[0]).not.toHaveProperty('family_versions');
  });

  it('family versions in the manifest', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const ai = fakeAi();
    const { sha } = await mixedQueue(bucket, labels, ai);
    ai.script(`L${sha.slice(0, 40)}A`, {
      kind: 'json',
      value: { labels: [], has_unrelated_provisions: { value: false, quote: null }, binding: true },
    });
    const report = await runLabelSubmit(labelContext(bucket), submitDeps(labels, ai));
    const manifest = await bucket.getJson(
      bucketKeys.aiBatchManifest(report.batches[0] ?? ''),
      LabelManifestSchema,
    );
    const byKind = new Map(manifest?.items.map((item) => [item.kind, item]));
    expect(byKind.get('label_a')?.family_versions).toEqual(FIXTURE_VOCABULARY.rubricVersions);
    expect(byKind.get('issue_screen')).not.toHaveProperty('family_versions');
    expect(byKind.get('own_words')).not.toHaveProperty('family_versions');
  });

  it('rubric gate', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const ai = fakeAi();
    const { sha, entries } = await mixedQueue(bucket, labels, ai);
    const { log, lines } = captureLogger();
    const report = await runLabelSubmit(
      labelContext(bucket, { log }),
      submitDeps(labels, ai, { rubric: rubricOf(['defund-israel']) }),
    );
    expect(report.exitCode).toBe(0);
    // No label_a request reaches the fake (it is not scripted, so one would throw).
    expect(ai.requests.map((r) => r.kind)).toEqual(['issue_screen', 'own_words']);
    const queue = await readLabelQueue(bucket);
    expect(queue).toEqual([entries[0]]);
    const reserved = (await readLedgerObjects(bucket, '2026-11'))
      .flatMap((object) => object.entries)
      .filter((e) => e.kind === 'reserve')
      .map((e) => e.custom_id);
    expect(reserved).not.toContain(`L${sha.slice(0, 40)}A`);
    expect(reserved).toHaveLength(2);
    const skipped = lines.filter((line) => line.parsed.event === 'ai.skipped');
    expect(skipped.map((line) => line.parsed)).toEqual([
      expect.objectContaining({ reason: 'rubric_incomplete', missing: 1, held: 1 }),
    ]);
  });

  it('rubric gate holds a label_b entry the same way', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const sha = await labels.addMeasure(bucket, fixtureMeasure());
    const retry = labelEntry('label_b', sha, {
      attempt: 2,
      enqueued_at: '2026-11-17T08:00:00.000Z',
    });
    await writeLabelQueue(bucket, [retry]);
    const ai = fakeAi();
    const { log, lines } = captureLogger();
    const report = await runLabelSubmit(
      labelContext(bucket, { log }),
      submitDeps(labels, ai, { rubric: rubricOf([]) }),
    );
    expect(report).toMatchObject({ reserved: 0, batches: [], exitCode: 0 });
    expect(ai.batches).toEqual([]);
    expect(await readLabelQueue(bucket)).toEqual([retry]);
    expect(lines.find((line) => line.parsed.event === 'ai.skipped')?.parsed).toMatchObject({
      reason: 'rubric_incomplete',
      missing: 2,
      held: 1,
    });
  });

  it('with a family for every issue all three are sent', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const ai = fakeAi();
    const { sha } = await mixedQueue(bucket, labels, ai);
    ai.script(`L${sha.slice(0, 40)}A`, {
      kind: 'json',
      value: { labels: [], has_unrelated_provisions: { value: false, quote: null }, binding: true },
    });
    const { log, lines } = captureLogger();
    await runLabelSubmit(
      labelContext(bucket, { log }),
      submitDeps(labels, ai, { rubric: () => Promise.resolve(FIXTURE_RUBRIC) }),
    );
    expect(ai.requests.map((r) => r.kind)).toEqual(['label_a', 'issue_screen', 'own_words']);
    expect(lines.some((line) => line.parsed.reason === 'rubric_incomplete')).toBe(false);
    expect(await readLabelQueue(bucket)).toEqual([]);
  });

  it('no key before the gate', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const ai = fakeAi();
    await mixedQueue(bucket, labels, ai);
    const before = bucket.keys();
    const { log, lines } = captureLogger();
    const ctx = labelContext(bucket, { log });
    lines.length = 0;
    const [submit] = aiCommands({
      aiFor: () => ai,
      labels: () =>
        Promise.resolve({
          resolve: labels.resolve,
          vocabulary: FIXTURE_VOCABULARY,
          held: new Set(),
        }),
    });
    const exit = await submit?.run(
      { ...ctx, env: { ...ctx.env, ANTHROPIC_API_KEY: null } },
      parseArgs(['ai-submit', '--kind', 'label']),
      null,
    );
    expect(exit).toBe(0);
    // The committed rubric is not whole, yet only the no_key line is logged.
    expect(lines.map((line) => line.parsed)).toEqual([
      expect.objectContaining({ event: 'ai.skipped', reason: 'no_key' }),
    ]);
    expect(ai.requests).toEqual([]);
    expect(bucket.keys()).toEqual(before);
  });

  it('records entries resolve', async () => {
    const bucket = createMemoryBucket();
    const ctx = labelContext(bucket);
    const usText = 'SEC. 1. No funds may be used for fixture assistance.';
    const waText = 'AN ACT Relating to fixture rent limits.';
    const usSha = await storeText(bucket, usText);
    const waSha = await storeText(bucket, waText);
    const waCode = `t${waSha.slice(0, 12)}`;
    const usMeasure = measureRow('congress:118:hr:9001', 'US', 'us-house', 'H.R. 9001');
    const waMeasure = measureRow(
      'openstates:ocd-bill/00000000-0000-4000-8000-000000000001',
      'WA',
      'wa-house',
      'HB 1001',
    );
    await ingest(
      ctx,
      's13-records-congress',
      'US',
      [usMeasure],
      [versionRow(usMeasure.source_key, 'eh', 'whole', usSha, usText.length)],
    );
    await ingest(
      ctx,
      's13-records-openstates',
      'WA',
      [waMeasure],
      [versionRow(waMeasure.source_key, waCode, 'abstract', waSha, waText.length)],
    );
    const block = 'Fixture screen block text.';
    const blockSha = await storeText(bucket, block);
    const page = await storeText(bucket, PAGE_TEXT);
    const source = await recordsLabelSource(ctx);
    const labelA = await source.resolve(
      labelEntry('label_a', usSha, { body: 'us-house', version_key: `${usMeasure.source_key}@eh` }),
      false,
    );
    const labelB = await source.resolve(
      labelEntry('label_b', waSha, {
        body: 'wa-house',
        version_key: `${waMeasure.source_key}@${waCode}`,
        attempt: 2,
      }),
      false,
    );
    const screen = await source.resolve(
      labelEntry('issue_screen', blockSha, { body: 'wa-house', items: ['k1', 'k2'] }),
      false,
    );
    const words = await source.resolve(
      labelEntry('own_words', page, { page_url: PAGE_URL }),
      false,
    );
    const missing = await source.resolve(labelEntry('own_words', 'f'.repeat(64)), false);

    expect(labelA?.basis).toBe('whole');
    expect(labelA?.request.maxTokens).toBe(2500);
    expect(userText(labelA?.request as AiRequest)).toContain('version="eh" basis="whole"');
    expect(userText(labelA?.request as AiRequest)).toContain(`<text>\n${usText}\n</text>`);
    expect(labelB?.basis).toBe('abstract');
    expect(labelB?.request.maxTokens).toBe(4000);
    expect(labelB?.request.content[0]).toMatchObject({ type: 'document_text', text: waText });
    expect(screen?.request.content).toEqual([{ type: 'text', text: block }]);
    expect(screen?.request.thinking).toBe('disabled');
    expect(words?.request.content).toEqual([
      { type: 'text', text: `<page url="${PAGE_URL}" retrieved="2026-11-19">${PAGE_TEXT}</page>` },
    ]);
    expect(missing).toBeNull();
    expect(source.held.size).toBe(0);
    expect(source.vocabulary.issues).toHaveLength(19);
  });
});

describe('ai-submit --kind label and tag_only', () => {
  it('a tag entry becomes a tag request from the cached document', async () => {
    const bucket = createMemoryBucket();
    const sha = await storeText(bucket, tagDocument(FIXTURE_MATTER));
    await writeLabelQueue(bucket, [labelEntry('tag_only', sha)]);
    const ai = fakeAi();
    ai.scriptTagOnly(sha, { kind: 'tags', tags: [] });
    const ctx = labelContext(bucket);
    const source = await recordsLabelSource(ctx);
    const report = await runLabelSubmit(ctx, {
      ...submitDeps(new FixtureLabels(), ai),
      resolve: source.resolve,
      vocabulary: source.vocabulary,
    });
    expect(report.batches).toHaveLength(1);
    const [request] = ai.requests;
    expect(request?.kind).toBe('tag_only');
    expect(request?.key).toBe(`T${sha.slice(0, 40)}`);
    expect(userText(request?.request as AiRequest)).toBe(
      `<matter><title>${FIXTURE_MATTER.title}</title><text>${FIXTURE_MATTER.text}</text></matter>`,
    );
    expect(request?.request.system).toBe(tagOnlyFixedBlock(SCREEN_ISSUE_LINES));
    expect(request?.request).toMatchObject({
      maxTokens: 1000,
      thinking: 'disabled',
      cacheSystem: false,
    });
    expect(JSON.stringify(request?.params)).not.toContain('cache_control');
    const schema = request?.request.outputSchema as {
      properties: { tags: { items: { properties: { issue: { enum: string[] } } } } };
    };
    expect(schema.properties.tags.items.properties.issue.enum).toEqual(
      SCREEN_ISSUE_LINES.map((line) => line.issue),
    );
    expect(await readLabelQueue(bucket)).toEqual([]);
  });

  it('a missing document is dropped and counted', async () => {
    const bucket = createMemoryBucket();
    const missing = labelEntry('tag_only', 'f'.repeat(64));
    await writeLabelQueue(bucket, [missing]);
    const ai = fakeAi();
    const { log, lines } = captureLogger();
    const ctx = labelContext(bucket, { log });
    const source = await recordsLabelSource(ctx);
    const report = await runLabelSubmit(ctx, {
      ...submitDeps(new FixtureLabels(), ai),
      resolve: source.resolve,
      vocabulary: source.vocabulary,
    });
    expect(report).toMatchObject({ reserved: 0, batches: [], dropped: 1, exitCode: 0 });
    expect(ai.requests).toEqual([]);
    expect(await readLabelQueue(bucket)).toEqual([]);
    expect(lines.find((line) => line.parsed.event === 'label_submit.done')?.parsed).toMatchObject({
      textMissing: 1,
      tagTextMissing: 1,
    });
  });

  it('the manifest item records tag_only with its version key and body', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const sha = await labels.addMatter(bucket);
    const entry = labelEntry('tag_only', sha);
    await writeLabelQueue(bucket, [entry]);
    const ai = fakeAi();
    ai.scriptTagOnly(sha, { kind: 'tags', tags: [] });
    const report = await runLabelSubmit(labelContext(bucket), submitDeps(labels, ai));
    const manifest = await bucket.getJson(
      bucketKeys.aiBatchManifest(report.batches[0] ?? ''),
      LabelManifestSchema,
    );
    expect(manifest?.items).toHaveLength(1);
    expect(manifest?.items[0]).toMatchObject({
      custom_id: `T${sha.slice(0, 40)}`,
      kind: 'tag_only',
      text_sha256: sha,
      version_key: entry.version_key,
      body: FIXTURE_LOCAL_BODY,
      items: null,
      attempt: 1,
      entry,
    });
    expect(manifest?.items[0]).not.toHaveProperty('family_versions');
    // Reserved on the labels line.
    const reserves = (await readLedgerObjects(bucket, '2026-11'))
      .flatMap((object) => object.entries)
      .filter((e) => e.kind === 'reserve');
    expect(reserves.map((e) => [e.custom_id, e.line])).toEqual([
      [`T${sha.slice(0, 40)}`, 'labels'],
    ]);
  });

  it('with an incomplete rubric a tag entry is still submitted', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const ai = fakeAi();
    const { entries } = await mixedQueue(bucket, labels, ai);
    const tagSha = await labels.addMatter(bucket);
    await writeLabelQueue(bucket, [...entries, labelEntry('tag_only', tagSha)]);
    ai.scriptTagOnly(tagSha, { kind: 'tags', tags: [] });
    const { log, lines } = captureLogger();
    const report = await runLabelSubmit(
      labelContext(bucket, { log }),
      submitDeps(labels, ai, { rubric: rubricOf([]) }),
    );
    expect(report.exitCode).toBe(0);
    expect(ai.requests.map((r) => r.kind)).toEqual(['issue_screen', 'own_words', 'tag_only']);
    expect((await readLabelQueue(bucket)).map((e) => e.kind)).toEqual(['label_a']);
    expect(lines.find((line) => line.parsed.event === 'ai.skipped')?.parsed).toMatchObject({
      reason: 'rubric_incomplete',
      held: 1,
    });
  });

  it('without the key a queued tag entry is left untouched', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const sha = await labels.addMatter(bucket);
    await writeLabelQueue(bucket, [labelEntry('tag_only', sha)]);
    const queueBefore = await bucket.getBytes(bucketKeys.labelsQueue());
    const keysBefore = bucket.keys();
    const ai = fakeAi();
    const { log, lines } = captureLogger();
    const ctx = labelContext(bucket, { log });
    lines.length = 0;
    const [submit] = aiCommands({
      aiFor: () => ai,
      labels: () =>
        Promise.resolve({
          resolve: labels.resolve,
          vocabulary: FIXTURE_VOCABULARY,
          held: new Set(),
        }),
    });
    const exit = await submit?.run(
      { ...ctx, env: { ...ctx.env, ANTHROPIC_API_KEY: null } },
      parseArgs(['ai-submit', '--kind', 'label']),
      null,
    );
    expect(exit).toBe(0);
    expect(lines.map((line) => line.parsed)).toEqual([
      expect.objectContaining({ event: 'ai.skipped', reason: 'no_key' }),
    ]);
    expect(ai.requests).toEqual([]);
    expect(bucket.keys()).toEqual(keysBefore);
    const queueAfter = await bucket.getBytes(bucketKeys.labelsQueue());
    expect(queueBefore).not.toBeNull();
    expect(Buffer.from(queueAfter ?? []).equals(Buffer.from(queueBefore ?? []))).toBe(true);
  });
});

function measureRow(
  key: string,
  scope: string,
  body: string,
  identifier: string,
): RecordsMeasureRow {
  return RecordsMeasureRowSchema.parse({
    source_key: key,
    scope,
    body_key: body,
    session: '2025',
    identifier,
    measure_type: 'bill',
    title: 'Fixture measure title',
    source_url: 'https://fixture.example.test/measure',
    policy_area: null,
    subjects: [],
    summary_source: null,
    summary_sha256: null,
    checked_at: FIXTURE_NOW.toISOString(),
  });
}

function versionRow(
  measureKey: string,
  code: string,
  basis: 'whole' | 'abstract',
  sha: string,
  chars: number,
): VersionRow {
  return RecordsVersionRowSchema.parse({
    source_key: `${measureKey}@${code}`,
    measure_key: measureKey,
    version_code: code,
    version_date: null,
    dated_versions: [],
    source_url: null,
    raw_sha256: null,
    full_text_sha256: sha,
    full_text_chars: chars,
    text_basis: basis,
    text_sha256: sha,
    text_chars: chars,
    division_text_sha256: [],
    units_from_summary: false,
    code_half: { mixed: false, quote: null },
  });
}

/** Writes one complete ingest output of `stage` for `scope` holding the two files. */
async function ingest(
  ctx: ReturnType<typeof labelContext>,
  stage: RecordsIngestStage,
  scope: string,
  measures: readonly RecordsMeasureRow[],
  versions: readonly VersionRow[],
): Promise<void> {
  const module: StageModule = {
    id: stage,
    milestone: 15,
    blockingChecks: [],
    states: () => Promise.resolve([scope]),
    async run(_ctx, _state, opts) {
      const m = await writeRecordsRows(opts.out, 'measures', RecordsMeasureRowSchema, measures);
      const v = await writeRecordsRows(
        opts.out,
        'measure_versions',
        RecordsVersionRowSchema,
        versions,
      );
      return {
        files: [
          { name: 'measures', ...m },
          { name: 'measure_versions', ...v },
        ],
        checks: [],
        datasets: {},
      };
    },
  };
  const result = await runStage(module, ctx, [scope], { dryRun: false });
  expect(result.exitCode).toBe(0);
}
