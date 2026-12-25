// The collect half of the batch flow (TEST-pipeline-extraction `batch flow`), against FakeAi.
import {
  AI_MODEL,
  EXTRACT_PROMPT_VERSION,
  SECOND_PASS_PROMPT_VERSION,
  buildExtractionRequest,
  costMicroUsd,
} from '@citizenrun/ai';
import type { AiBatchItem } from '@citizenrun/ai';
import { AiMonthTotalSchema, AiSummariesTotalSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { textSha256 } from '../crawlers/text-store.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import type { FakeScript } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  CITED_TEXT_MAX_CHARS,
  OpenMarkerSchema,
  listOpenMarkers,
  readBatchResults,
  readManifest,
  readPageManifest,
  writeManifest,
  writeOpenMarker,
} from './batch-files.ts';
import { RESULT_INVALID, runCollect } from './collect.ts';
import type { CollectDeps } from './collect.ts';
import { readFindings, writeFindings } from './findings-file.ts';
import { aiSummariesTotalKey, readLedgerObjects } from './ledger.ts';
import { customIdFor, requestForEntry } from './prompts.ts';
import { readQueue, writeIncoming, writeQueue } from './queue.ts';
import type { QueueEntry } from './queue.ts';
import {
  FIXTURE_NOW,
  FIXTURE_URL,
  fixtureContext,
  fixtureFindingsFile,
  storedEntry,
} from './queue.fixtures.ts';
import { S06_CRAWL_FILES, UnitRowSchema } from './stage6-files.ts';
import type { UnitRow } from './stage6-files.ts';
import { runStage } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import {
  FIXTURE_MINUTES,
  FIXTURE_MINUTES_ANSWER,
  FIXTURE_MINUTES_BODY,
  FixtureLabels,
  FixtureMinutes,
  QUOTE_DIRECTION,
  QUOTE_RENT,
  fixtureMeasure,
  labelContext,
  labelEntry,
  submitDeps,
} from '../records/label-queue.fixtures.ts';
import { readTagFindings } from '../records/label-collect.ts';
import {
  customIdForLabel,
  readLabelQueue,
  runLabelSubmit,
  writeLabelQueue,
} from '../records/label-queue.ts';
import { readMinutesFindings } from './minutes-collect.ts';
import { runMinutesSubmit } from './minutes-submit.ts';
import { runSubmit } from './submit.ts';
import {
  fixtureOutputs as fixtureSummaryOutputs,
  fixtureTierOf,
} from '../records/__fixtures__/summaries/zz-outputs.ts';
import { readSummaryFindings } from '../records/summary-collect.ts';
import { runSummariesDue } from '../records/summary-due.ts';
import type { MeasureSource } from '../records/summary-measure.ts';
import { currentPairs, runSummarySubmit } from '../records/summary-queue.ts';
import type { SummaryTiersFile } from '../records/summary-tiers.ts';
import { DONOR_PROMPT_VERSION, donorCustomId, donorUserText } from '@citizenrun/ai';
import { loadCategoryFiles } from '../lib/data-files-categories.ts';
import { categoryInputHash, readCategoryCache } from '../money/categories/cache.ts';
import {
  readCategoryQueue,
  runDonorSubmit,
  writeCategoryQueue,
} from '../money/categories/queue.ts';

const MONTH = '2026-11';
const COLLECT_NOW = new Date('2026-11-20T18:00:00.000Z');
const PAY_QUOTE = 'Council members are paid $52,941 per year.';
const SEATS_QUOTE = 'The council has 5 seats.';
const PAGE = `${PAY_QUOTE}\n${SEATS_QUOTE}`;
const PAY = { field: 'o1.pay_amount', value: '52941', quote: PAY_QUOTE };
const SEATS = { field: 'o1.seats', value: '5', quote: SEATS_QUOTE };

function fakeAi(now: Date = FIXTURE_NOW): FakeAi {
  return new FakeAi({ now: () => now });
}

/** Stores a page per text and returns its pass A entry, urgency 1, 2, ... in that order. */
async function seed(bucket: DataBucket, texts: readonly string[]): Promise<QueueEntry[]> {
  const entries: QueueEntry[] = [];
  for (const [index, text] of texts.entries()) {
    entries.push(await storedEntry(bucket, text, { urgency_days: index + 1 }));
  }
  return entries;
}

/** Queues the entries, scripts each answer and submits them in one batch. */
async function submit(
  bucket: DataBucket,
  ai: FakeAi,
  scripts: readonly (readonly [QueueEntry, FakeScript])[],
  opts: { readonly now?: Date; readonly runId?: string } = {},
): Promise<string> {
  await writeQueue(
    bucket,
    scripts.map(([entry]) => entry),
  );
  for (const [entry, script] of scripts) {
    ai.script(customIdFor(entry), script);
  }
  const report = await runSubmit(
    fixtureContext(bucket, { now: opts.now ?? FIXTURE_NOW, runId: opts.runId ?? 'submit-1' }),
    { ai, budgetUsd: 42, purpose: 'extract' },
  );
  expect(report.exitCode).toBe(0);
  const [batchId] = report.batches;
  if (batchId === undefined) throw new Error('no batch was created');
  return batchId;
}

function collectDeps(ai: FakeAi, rebuilt: string[][] = []): CollectDeps {
  return {
    ai,
    budgetUsd: 42,
    rebuildStates: (_ctx: RunContext, states: readonly string[]) => {
      rebuilt.push([...states]);
      return Promise.resolve();
    },
  };
}

function collectCtx(bucket: DataBucket, opts: { now?: Date; runId?: string } = {}): RunContext {
  return fixtureContext(bucket, {
    now: opts.now ?? COLLECT_NOW,
    runId: opts.runId ?? 'collect-1',
  });
}

/** Settle entries of the month's `ai-collect` objects. */
async function settles(bucket: DataBucket, month = MONTH) {
  return (await readLedgerObjects(bucket, month))
    .filter((object) => object.workflow === 'ai-collect')
    .flatMap((object) => object.entries.filter((entry) => entry.kind === 'settle'));
}

/** Records the method and key of every write and delete, in order. */
function recordingBucket(inner: DataBucket): { bucket: DataBucket; writes: string[] } {
  const writes: string[] = [];
  const recorded = new Set(['putBytes', 'putJson', 'putStream', 'delete', 'copyFrom']);
  const bucket = new Proxy(inner, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof prop === 'string' && recorded.has(prop) && typeof value === 'function') {
        return (...args: unknown[]) => {
          const first = args[0];
          writes.push(`${prop} ${Array.isArray(first) ? first.join(',') : String(first)}`);
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      return value;
    },
  });
  return { bucket, writes };
}

describe('collect', () => {
  it('batch flow: submit, end, collect', async () => {
    const bucket = createMemoryBucket();
    const [entry] = await seed(bucket, [PAGE]);
    if (entry === undefined) throw new Error('one entry');
    const ai = fakeAi();
    const batchId = await submit(bucket, ai, [[entry, { kind: 'findings', findings: [PAY] }]]);
    ai.endAllBatches();
    const rebuilt: string[][] = [];
    const { log, lines } = captureLogger();
    const report = await runCollect(
      fixtureContext(bucket, { now: COLLECT_NOW, runId: 'collect-1', log }),
      collectDeps(ai, rebuilt),
    );
    expect(report).toMatchObject({
      ended: 1,
      open: 0,
      items: 1,
      requeued: 0,
      passB: 1,
      adopted: 0,
      states: ['ZZ'],
      exitCode: 0,
    });
    const findings = await readFindings(bucket, entry.text_sha256, 'A');
    expect(findings).toMatchObject({
      status: 'ok',
      batch_id: batchId,
      custom_id: customIdFor(entry),
      model: AI_MODEL,
      prompt_version: 'extract-v1',
      collected_at: COLLECT_NOW.toISOString(),
      findings: [
        { ref: 'o1', field: 'pay_amount', value: 5_294_100, quote: PAY_QUOTE, scanned: false },
      ],
      dropped: {},
    });
    expect(await settles(bucket)).toHaveLength(1);
    expect(await listOpenMarkers(bucket)).toEqual([]);
    expect(await bucket.head(bucketKeys.aiBatchOpen(batchId))).toBeNull();
    // readBatchResults parses every line with BatchResultLineSchema.
    const results = await readBatchResults(bucket, batchId);
    expect(results?.map((line) => [line.customId, line.type])).toEqual([
      [customIdFor(entry), 'succeeded'],
    ]);
    const queue = await readQueue(bucket);
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({
      text_sha256: entry.text_sha256,
      pass: 'B',
      refs: entry.refs,
      fields: ['pay_amount'],
      content: 'text',
      enqueued_at: COLLECT_NOW.toISOString(),
    });
    expect(rebuilt).toEqual([['ZZ']]);
    const done = lines.find((line) => line.parsed.event === 'ai_collect.done')?.parsed;
    expect(done).toMatchObject({ ended: 1, items: 1, passB: 1, states: 1 });
  });

  it('collect settles from usage', async () => {
    const bucket = createMemoryBucket();
    const [entry] = await seed(bucket, [PAGE]);
    if (entry === undefined) throw new Error('one entry');
    const ai = fakeAi();
    await submit(bucket, ai, [
      [entry, { kind: 'findings', findings: [SEATS], usage: { inputTokens: 5000 } }],
    ]);
    ai.endAllBatches();
    const report = await runCollect(collectCtx(bucket), collectDeps(ai));
    // 5,000 input tokens at $0.05 and 400 output tokens at $0.25 per million: 250 + 100.
    expect(report.settledMicroUsd).toBe(350);
    expect(await settles(bucket)).toEqual([
      expect.objectContaining({ micro_usd: 350, input_tokens: 5000, output_tokens: 400 }),
    ]);
    const total = await bucket.getJson(bucketKeys.aiLedgerTotal(MONTH), AiMonthTotalSchema);
    expect(total).toMatchObject({ settled_micro_usd: 350, reserved_micro_usd: 0 });
  });

  it('collect records a refusal as no value and settles from usage', async () => {
    const bucket = createMemoryBucket();
    const [entry] = await seed(bucket, [PAGE]);
    if (entry === undefined) throw new Error('one entry');
    const ai = fakeAi();
    await submit(bucket, ai, [[entry, { kind: 'refusal' }]]);
    ai.endAllBatches();
    await runCollect(collectCtx(bucket), collectDeps(ai));
    const findings = await readFindings(bucket, entry.text_sha256, 'A');
    expect(findings).toMatchObject({ status: 'no_value', findings: [] });
    const sent = ai.requests[0]?.request.estimatedPromptTokens ?? 0;
    const expected = costMicroUsd(AI_MODEL, 'batch', {
      inputTokens: sent,
      outputTokens: 400,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
      cacheReadTokens: 0,
    });
    expect(expected).toBeGreaterThan(0);
    expect((await settles(bucket)).map((entry) => entry.micro_usd)).toEqual([expected]);
    expect(await readQueue(bucket)).toEqual([]);
  });

  it('an invalid answer or another stop reason is recorded as invalid', async () => {
    const bucket = createMemoryBucket();
    const [a, b] = await seed(bucket, [PAGE, `${PAGE}\nFixture second page.`]);
    if (a === undefined || b === undefined) throw new Error('two entries');
    const ai = fakeAi();
    await submit(bucket, ai, [
      [a, { kind: 'schema_error' }],
      [b, { kind: 'other_stop', stopReason: 'pause_turn' }],
    ]);
    ai.endAllBatches();
    await runCollect(collectCtx(bucket), collectDeps(ai));
    expect((await readFindings(bucket, a.text_sha256, 'A'))?.status).toBe('invalid');
    expect((await readFindings(bucket, b.text_sha256, 'A'))?.status).toBe('invalid');
    expect(await settles(bucket)).toHaveLength(2);
  });

  it('a pass B citation of more than 10,000 characters is stored as received and its item collected', async () => {
    const bucket = createMemoryBucket();
    // A page the API cites whole: one span of about 13,000 characters.
    const longPage = `${PAY_QUOTE} ${'Fixture filler words follow here'.repeat(400)}`;
    expect(longPage.length).toBeGreaterThan(10_000);
    const [entry] = await seed(bucket, [longPage]);
    if (entry === undefined) throw new Error('one entry');
    const ai = fakeAi();
    await submit(bucket, ai, [[entry, { kind: 'findings', findings: [PAY] }]]);
    ai.endAllBatches();
    expect((await runCollect(collectCtx(bucket), collectDeps(ai))).passB).toBe(1);
    const [passB] = await readQueue(bucket);
    if (passB === undefined) throw new Error('pass B queued');
    const batchId = await submit(
      bucket,
      ai,
      [
        [
          passB,
          { kind: 'lines', lines: [{ line: 'o1.pay_amount: $52,941', citedText: longPage }] },
        ],
      ],
      { now: COLLECT_NOW, runId: 'submit-2' },
    );
    ai.endAllBatches();
    const report = await runCollect(
      collectCtx(bucket, { now: new Date('2026-11-20T19:00:00.000Z'), runId: 'collect-2' }),
      collectDeps(ai),
    );
    expect(report).toMatchObject({ ended: 1, items: 1, requeued: 0, exitCode: 0 });
    const [line] = (await readBatchResults(bucket, batchId)) ?? [];
    expect(
      line?.type === 'succeeded' && line.outcome.kind === 'end_turn'
        ? line.outcome.blocks[0]?.citedTexts[0]
        : null,
    ).toBe(longPage);
    // The findings file keeps no quote past its cap: the long citation is counted, not stored.
    const findings = await readFindings(bucket, entry.text_sha256, 'B');
    expect(findings).toMatchObject({ status: 'ok', findings: [], dropped: { quote_too_long: 1 } });
    expect(await settles(bucket)).toHaveLength(2);
  });

  it('a result past the stored bounds is recorded as invalid for its item alone', async () => {
    const bucket = createMemoryBucket();
    const [tooLong, fine] = await seed(bucket, [`${PAGE}\nFixture one.`, PAGE]);
    if (tooLong === undefined || fine === undefined) throw new Error('two entries');
    const ai = fakeAi();
    const oversized = 'y'.repeat(CITED_TEXT_MAX_CHARS + 1);
    const batchId = await submit(bucket, ai, [
      [tooLong, { kind: 'lines', lines: [{ line: 'o1.seats: 5', citedText: oversized }] }],
      [fine, { kind: 'findings', findings: [PAY] }],
    ]);
    ai.endAllBatches();
    const { log, lines } = captureLogger();
    const report = await runCollect(
      fixtureContext(bucket, { now: COLLECT_NOW, runId: 'collect-1', log }),
      collectDeps(ai),
    );
    expect(report).toMatchObject({ ended: 1, items: 2, requeued: 0, exitCode: 0 });
    expect(await readFindings(bucket, tooLong.text_sha256, 'A')).toMatchObject({
      status: 'invalid',
      findings: [],
    });
    expect((await readFindings(bucket, fine.text_sha256, 'A'))?.findings).toHaveLength(1);
    const stored = await readBatchResults(bucket, batchId);
    expect(stored?.find((line) => line.customId === customIdFor(tooLong))).toMatchObject({
      type: 'succeeded',
      outcome: { kind: 'other_stop', stopReason: RESULT_INVALID },
    });
    // It settles at its cost, from the usage the result carried.
    const settled = await settles(bucket);
    expect(settled).toHaveLength(2);
    expect(settled.every((entry) => entry.micro_usd > 0)).toBe(true);
    const warned = lines.filter((line) => line.parsed.event === 'ai_collect.result_invalid');
    expect(warned.map((line) => line.parsed)).toEqual([
      expect.objectContaining({
        level: 'warn',
        type: 'succeeded',
        recordedAs: 'other_stop',
        issues: [{ at: 'outcome.blocks.0.citedTexts.0', issue: 'too_big' }],
      }),
    ]);
    expect(warned[0]?.raw).not.toContain('yyyy');
  });

  it('errored and canceled settle at zero and are re-queued; expired is re-queued for the next submit', async () => {
    const bucket = createMemoryBucket();
    const [errored, canceled, expired] = await seed(bucket, [
      `${PAGE}\nFixture one.`,
      `${PAGE}\nFixture two.`,
      `${PAGE}\nFixture three.`,
    ]);
    if (errored === undefined || canceled === undefined || expired === undefined) {
      throw new Error('three entries');
    }
    const ai = fakeAi();
    await submit(bucket, ai, [
      [errored, { kind: 'errored' }],
      [canceled, { kind: 'canceled' }],
      [expired, { kind: 'expired' }],
    ]);
    ai.endAllBatches();
    const report = await runCollect(collectCtx(bucket), collectDeps(ai));
    expect(report).toMatchObject({ items: 3, requeued: 3, settledMicroUsd: 0 });
    expect((await settles(bucket)).map((entry) => entry.micro_usd)).toEqual([0, 0, 0]);
    for (const entry of [errored, canceled, expired]) {
      expect(await readFindings(bucket, entry.text_sha256, 'A')).toBeNull();
    }
    const queue = await readQueue(bucket);
    expect(queue).toEqual([{ ...expired, resubmit: true }, errored, canceled]);
    const total = await bucket.getJson(bucketKeys.aiLedgerTotal(MONTH), AiMonthTotalSchema);
    expect(total).toMatchObject({ settled_micro_usd: 0, reserved_micro_usd: 0 });

    // The next submit takes the expired entry first, ahead of more urgent ones.
    for (const entry of [errored, canceled, expired]) {
      ai.script(customIdFor(entry), { kind: 'findings', findings: [] });
    }
    const next = await runSubmit(fixtureContext(bucket, { now: COLLECT_NOW, runId: 'submit-2' }), {
      ai,
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(next.reserved).toBe(3);
    expect(ai.batches[1]?.customIds[0]).toBe(customIdFor(expired));
  });

  it('max tokens splits the text into two entries for next month when escalation is off', async () => {
    const bucket = createMemoryBucket();
    const text = 'Fixture council pay line.\nFixture council seat line.';
    const [entry] = await seed(bucket, [text]);
    if (entry === undefined) throw new Error('one entry');
    const ai = fakeAi();
    await submit(bucket, ai, [[entry, { kind: 'max_tokens' }]]);
    ai.endAllBatches();
    const report = await runCollect(collectCtx(bucket), {
      ...collectDeps(ai),
      escalationOn: false,
    });
    expect(report.requeued).toBe(2);
    expect((await readFindings(bucket, entry.text_sha256, 'A'))?.status).toBe('truncated');
    expect(await settles(bucket)).toHaveLength(1);
    const halves = ['Fixture council pay line.', 'Fixture council seat line.'];
    const queue = await readQueue(bucket);
    expect(queue.map((e) => e.text_sha256).sort()).toEqual(halves.map(textSha256).sort());
    for (const queued of queue) {
      expect(queued).toMatchObject({
        pass: 'A',
        url: entry.url,
        state: entry.state,
        jurisdiction_keys: entry.jurisdiction_keys,
        refs: entry.refs,
        fields: entry.fields,
        content: 'text',
        not_before: '2026-12-01',
        enqueued_at: COLLECT_NOW.toISOString(),
      });
      expect(queued.est_input_tokens).toBeLessThan(entry.est_input_tokens + 100);
    }
    for (const half of halves) {
      expect(await bucket.head(bucketKeys.textCache(textSha256(half)))).not.toBeNull();
    }
  });

  it('grounded act-on findings queue pass B; a PDF does not', async () => {
    const bucket = createMemoryBucket();
    const [payPage, seatsPage] = await seed(bucket, [PAGE, `${PAGE}\nFixture seats only.`]);
    if (payPage === undefined || seatsPage === undefined) throw new Error('two entries');
    const ai = fakeAi();
    await submit(bucket, ai, [
      [payPage, { kind: 'findings', findings: [PAY, SEATS] }],
      [seatsPage, { kind: 'findings', findings: [SEATS] }],
    ]);
    // A native PDF's batch, written with the batch-file functions: its value is scanned.
    const pdf: QueueEntry = { ...payPage, text_sha256: textSha256('fixture pdf'), content: 'pdf' };
    ai.script(customIdFor(pdf), { kind: 'findings', findings: [PAY] });
    const request = buildExtractionRequest({
      url: pdf.url,
      state: pdf.state,
      retrievedOn: '2026-11-19',
      content: { kind: 'pdf', base64: '', pages: 1 },
      refs: pdf.refs.map(({ ref, kind, label }) => ({ ref, kind, label })),
      fields: pdf.fields,
    });
    await writeBatch(bucket, ai, [{ customId: customIdFor(pdf), request }], [pdf]);
    ai.endAllBatches();
    const report = await runCollect(collectCtx(bucket), collectDeps(ai));
    expect(report.passB).toBe(1);
    const pdfFindings = await readFindings(bucket, pdf.text_sha256, 'A');
    expect(pdfFindings?.findings).toEqual([
      { ref: 'o1', field: 'pay_amount', value: 5_294_100, quote: PAY_QUOTE, scanned: true },
    ]);
    const queue = await readQueue(bucket);
    expect(queue.map((e) => [e.text_sha256, e.pass])).toEqual([[payPage.text_sha256, 'B']]);
    // The PDF's reservation was missing, so collect recorded it before settling.
    const [object] = (await readLedgerObjects(bucket, MONTH)).filter(
      (o) => o.workflow === 'ai-collect',
    );
    expect(object?.entries).toContainEqual(
      expect.objectContaining({ kind: 'reserve', custom_id: customIdFor(pdf), micro_usd: 900 }),
    );
  });

  it('a repeated collect after a crash settles nothing twice', async () => {
    const bucket = createMemoryBucket();
    const [entry] = await seed(bucket, [PAGE]);
    if (entry === undefined) throw new Error('one entry');
    const ai = fakeAi();
    const batchId = await submit(bucket, ai, [[entry, { kind: 'findings', findings: [PAY] }]]);
    ai.endAllBatches();
    const marker = await bucket.getJson(bucketKeys.aiBatchOpen(batchId), OpenMarkerSchema);
    await runCollect(collectCtx(bucket), collectDeps(ai));
    expect(await settles(bucket)).toHaveLength(1);
    // The crash left the marker: collect runs again.
    if (marker === null) throw new Error('the marker was written');
    await bucket.putJson(bucketKeys.aiBatchOpen(batchId), marker, OpenMarkerSchema);
    const again = await runCollect(collectCtx(bucket, { runId: 'collect-2' }), collectDeps(ai));
    expect(again).toMatchObject({ ended: 1, items: 1, settledMicroUsd: 0 });
    expect(await settles(bucket)).toHaveLength(1);
    expect(bucket.keys().filter((key) => key.includes('/pipeline/collect-2'))).toEqual([]);
    expect(await listOpenMarkers(bucket)).toEqual([]);
  });

  it('an orphan batch is adopted', async () => {
    const bucket = createMemoryBucket();
    const entries = await seed(bucket, [PAGE, `${PAGE}\nFixture two.`]);
    const ai = fakeAi();
    await writeQueue(bucket, entries);
    for (const entry of entries) ai.script(customIdFor(entry), { kind: 'findings', findings: [] });
    // The batch is created but the submit run stops before it learns the batch id.
    ai.failNextCreate('server_error');
    const report = await runSubmit(fixtureContext(bucket, { runId: 'submit-1' }), {
      ai,
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(report.exitCode).toBe(1);
    const pendingKey = bucketKeys.aiBatchPendingManifest('submit-1', 1);
    const pending = await readPageManifest(bucket, pendingKey);
    if (pending === null) throw new Error('the pending manifest stays');
    const items: AiBatchItem[] = [];
    for (const entry of entries) {
      items.push({
        customId: customIdFor(entry),
        request: (await requestForEntry(bucket, entry)).request,
      });
    }
    const { batchId } = await ai.createBatch(items);
    // A pending manifest of another run, 36 days old, that matches no batch.
    const staleKey = bucketKeys.aiBatchPendingManifest('submit-0', 1);
    await writeManifest(bucket, staleKey, {
      ...pending,
      run_id: 'submit-0',
      created_at: '2026-10-15T18:00:00.000Z',
      items: pending.items.slice(0, 1),
    });
    ai.endAllBatches();
    const { log, lines } = captureLogger();
    const collected = await runCollect(
      fixtureContext(bucket, { now: COLLECT_NOW, runId: 'collect-1', log }),
      collectDeps(ai),
    );
    expect(collected).toMatchObject({ adopted: 1, ended: 1, items: 2 });
    expect((await readManifest(bucket, bucketKeys.aiBatchManifest(batchId)))?.batch_id).toBe(
      batchId,
    );
    expect(await bucket.head(pendingKey)).toBeNull();
    expect(await bucket.head(staleKey)).toBeNull();
    expect(await listOpenMarkers(bucket)).toEqual([]);
    for (const entry of entries) {
      expect((await readFindings(bucket, entry.text_sha256, 'A'))?.status).toBe('ok');
    }
    const [object] = await readLedgerObjects(bucket, MONTH);
    expect(object?.workflow).toBe('ai-collect');
    const reserves = object?.entries.filter((e) => e.kind === 'reserve') ?? [];
    expect(reserves.map((e) => [e.custom_id, e.batch_id])).toEqual(
      entries.map((entry) => [customIdFor(entry), batchId]),
    );
    expect(object?.entries.filter((e) => e.kind === 'settle')).toHaveLength(2);
    expect(
      lines
        .filter((line) => line.parsed.event === 'ai_collect.orphan_adopted')
        .map((l) => l.parsed),
    ).toEqual([expect.objectContaining({ batchId })]);
  });

  it("a settle of last month's reservation is written into last month's folder", async () => {
    const bucket = createMemoryBucket();
    const [entry] = await seed(bucket, [PAGE]);
    if (entry === undefined) throw new Error('one entry');
    const submittedAt = new Date('2026-10-31T23:00:00.000Z');
    const ai = fakeAi(submittedAt);
    await submit(bucket, ai, [[entry, { kind: 'findings', findings: [PAY] }]], {
      now: submittedAt,
    });
    ai.endAllBatches();
    await runCollect(
      collectCtx(bucket, { now: new Date('2026-11-01T01:17:00.000Z') }),
      collectDeps(ai),
    );
    expect(await settles(bucket, '2026-10')).toHaveLength(1);
    expect(await readLedgerObjects(bucket, '2026-11')).toEqual([]);
    expect(bucket.keys().filter((key) => key.startsWith('ai-ledger/2026-10/pipeline/'))).toEqual([
      'ai-ledger/2026-10/pipeline/collect-1.json',
      'ai-ledger/2026-10/pipeline/submit-1.json',
    ]);
    const total = await bucket.getJson(bucketKeys.aiLedgerTotal('2026-10'), AiMonthTotalSchema);
    expect(total?.reserved_micro_usd).toBe(0);
  });

  it('a batch still in progress is left open', async () => {
    const bucket = createMemoryBucket();
    const [entry] = await seed(bucket, [PAGE]);
    if (entry === undefined) throw new Error('one entry');
    const ai = fakeAi();
    const batchId = await submit(bucket, ai, [[entry, { kind: 'findings', findings: [PAY] }]]);
    const rebuilt: string[][] = [];
    const report = await runCollect(collectCtx(bucket), collectDeps(ai, rebuilt));
    expect(report).toMatchObject({ ended: 0, open: 1, items: 0, settledMicroUsd: 0 });
    expect(await bucket.head(bucketKeys.aiBatchResults(batchId))).toBeNull();
    expect(await settles(bucket)).toEqual([]);
    expect(await listOpenMarkers(bucket)).toEqual([batchId]);
    expect(await readFindings(bucket, entry.text_sha256, 'A')).toBeNull();
    expect(rebuilt).toEqual([]);
  });

  it('a label batch is routed to the label collector and settled on the labels line', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const sha = await labels.addMeasure(bucket, fixtureMeasure());
    const entry = labelEntry('label_a', sha);
    await writeLabelQueue(bucket, [entry]);
    // A page entry rides in the same run, in its own batch.
    const [page] = await seed(bucket, [PAGE]);
    if (page === undefined) throw new Error('expected a page entry');
    const ai = fakeAi();
    ai.script(customIdForLabel(entry), {
      kind: 'json',
      value: {
        labels: [
          {
            issue: 'defund-israel',
            family: 'defund-israel.military-aid-israel',
            country: 'IL',
            yes_means: 'unclear',
            quote: QUOTE_DIRECTION,
          },
        ],
        has_unrelated_provisions: { value: false, quote: null },
        binding: true,
      },
    });
    const labelReport = await runLabelSubmit(labelContext(bucket), submitDeps(labels, ai));
    const pageBatch = await submit(bucket, ai, [[page, { kind: 'findings', findings: [PAY] }]], {
      runId: 'submit-pages',
    });
    const [labelBatch] = labelReport.batches;
    expect(labelBatch).toBeDefined();
    ai.endAllBatches();
    const { log, lines } = captureLogger();
    const report = await runCollect(labelContext(bucket, { now: COLLECT_NOW, log }), {
      ai,
      budgetUsd: 42,
      rebuildStates: () => Promise.resolve(),
    });
    expect(report).toMatchObject({ ended: 2, items: 2, exitCode: 0 });
    expect(await bucket.head(bucketKeys.labelFindings(sha, 'LA'))).not.toBeNull();
    expect(await readFindings(bucket, page.text_sha256, 'A')).not.toBeNull();
    const settles = (await readLedgerObjects(bucket, MONTH))
      .flatMap((object) => object.entries)
      .filter((e) => e.kind === 'settle');
    const reserves = (await readLedgerObjects(bucket, MONTH))
      .flatMap((object) => object.entries)
      .filter((e) => e.kind === 'reserve');
    const lineOf = (customId: string) => {
      const reserve = reserves.find((e) => e.custom_id === customId);
      return settles.find((e) => e.reservation_id === reserve?.reservation_id)?.line;
    };
    expect(lineOf(customIdForLabel(entry))).toBe('labels');
    expect(lineOf(customIdFor(page))).toBe('pages');
    expect(lines.find((line) => line.parsed.event === 'ai_collect.done')?.parsed).toMatchObject({
      labelItems: 1,
    });
    expect(await listOpenMarkers(bucket)).toEqual([]);
    expect(pageBatch).not.toBe(labelBatch);
    // The labels total is written beside the month total when the run has the cap.
    expect(await bucket.head(bucketKeys.aiLabelsTotal(MONTH))).not.toBeNull();
  });

  it('collect writes T.json', async () => {
    const bucket = createMemoryBucket();
    const labels = new FixtureLabels();
    const sha = await labels.addMatter(bucket);
    const entry = labelEntry('tag_only', sha);
    await writeLabelQueue(bucket, [entry]);
    const ai = fakeAi();
    ai.scriptTagOnly(sha, {
      kind: 'tags',
      tags: [{ issue: 'rent-housing', quote: QUOTE_RENT }],
      usage: { inputTokens: 1200, outputTokens: 40 },
    });
    const submitted = await runLabelSubmit(labelContext(bucket), submitDeps(labels, ai));
    expect(submitted.batches).toHaveLength(1);
    ai.endAllBatches();
    const { log, lines } = captureLogger();
    const report = await runCollect(labelContext(bucket, { now: COLLECT_NOW, log }), {
      ai,
      budgetUsd: 42,
      rebuildStates: () => Promise.resolve(),
    });
    expect(report).toMatchObject({ ended: 1, items: 1, exitCode: 0 });
    expect(await bucket.head(`labels/findings/${sha}/T.json`)).not.toBeNull();
    expect(await readTagFindings(labelContext(bucket), sha)).toMatchObject({
      kind: 'tag_only',
      version_key: entry.version_key,
      stop: 'end_turn',
      tags: [{ issue: 'rent-housing', quote: QUOTE_RENT }],
    });
    const objects = await readLedgerObjects(bucket, MONTH);
    const settle = objects.flatMap((object) => object.entries).find((e) => e.kind === 'settle');
    expect(settle).toMatchObject({ line: 'labels', input_tokens: 1200, output_tokens: 40 });
    expect(lines.find((line) => line.parsed.event === 'ai_collect.done')?.parsed).toMatchObject({
      labelItems: 1,
    });
    expect(await listOpenMarkers(bucket)).toEqual([]);
  });

  it('MA and MB findings are written per text', async () => {
    const bucket = createMemoryBucket();
    const minutes = new FixtureMinutes();
    const sha = await minutes.add(bucket);
    const other = await minutes.add(bucket, {
      ...FIXTURE_MINUTES,
      text: `${FIXTURE_MINUTES.text}\nThe meeting adjourned at 9:12 p.m.`,
    });
    await writeLabelQueue(bucket, [
      labelEntry('minutes_a', sha),
      labelEntry('minutes_b', sha),
      labelEntry('minutes_a', other),
      labelEntry('minutes_b', other),
    ]);
    const ai = fakeAi();
    const empty = { ...FIXTURE_MINUTES_ANSWER, items: [] };
    ai.scriptMinutes(sha, 'A', {
      kind: 'minutes',
      output: FIXTURE_MINUTES_ANSWER,
      usage: { inputTokens: 900, outputTokens: 300 },
    });
    ai.scriptMinutes(sha, 'B', { kind: 'minutes', output: FIXTURE_MINUTES_ANSWER });
    ai.scriptMinutes(other, 'A', { kind: 'minutes', output: empty });
    ai.scriptMinutes(other, 'B', { kind: 'schema_error' });
    const submitted = await runMinutesSubmit(labelContext(bucket), {
      ai,
      budgetUsd: 42,
      minutesBudgetUsd: 10,
      resolve: minutes.resolve,
    });
    expect(submitted.batches).toHaveLength(1);
    ai.endAllBatches();
    const { log, lines } = captureLogger();
    const report = await runCollect(labelContext(bucket, { now: COLLECT_NOW, log }), {
      ai,
      budgetUsd: 42,
      rebuildStates: () => Promise.resolve(),
    });
    expect(report).toMatchObject({ ended: 1, items: 4, exitCode: 0 });
    const ma = await readMinutesFindings(bucket, sha, 'MA');
    expect(ma).toMatchObject({
      kind: 'minutes_a',
      pass: 'MA',
      text_sha256: sha,
      body: FIXTURE_MINUTES_BODY,
      prompt_version: 'minutes-a-v1',
      attempt: 1,
      status: 'ok',
      output: FIXTURE_MINUTES_ANSWER,
      usage: { input_tokens: 900, output_tokens: 300 },
    });
    expect(await readMinutesFindings(bucket, sha, 'MB')).toMatchObject({
      kind: 'minutes_b',
      pass: 'MB',
      prompt_version: 'minutes-b-v1',
      status: 'ok',
    });
    expect(await readMinutesFindings(bucket, other, 'MA')).toMatchObject({
      status: 'ok',
      output: empty,
    });
    expect(await readMinutesFindings(bucket, other, 'MB')).toMatchObject({
      status: 'invalid',
      output: null,
    });
    expect(bucket.keys().filter((key) => key.startsWith(`labels/findings/${sha}/`))).toEqual([
      `labels/findings/${sha}/MA.json`,
      `labels/findings/${sha}/MB.json`,
    ]);
    // Every settle is on the minutes line; the minutes total sits beside the labels total.
    const settles = (await readLedgerObjects(bucket, MONTH))
      .flatMap((object) => object.entries)
      .filter((e) => e.kind === 'settle');
    expect(settles).toHaveLength(4);
    expect(settles.every((e) => e.line === 'minutes')).toBe(true);
    expect(await bucket.head('ai-ledger/2026-11/minutes-total.json')).not.toBeNull();
    expect(lines.find((line) => line.parsed.event === 'ai_collect.done')?.parsed).toMatchObject({
      minutesItems: 4,
      labelItems: 0,
    });
    expect(await listOpenMarkers(bucket)).toEqual([]);
    expect(await readLabelQueue(bucket)).toEqual([]);
  });

  it('a refusal and a double max_tokens are recorded', async () => {
    const bucket = createMemoryBucket();
    const minutes = new FixtureMinutes();
    const sha = await minutes.add(bucket);
    await writeLabelQueue(bucket, [labelEntry('minutes_a', sha), labelEntry('minutes_b', sha)]);
    const ai = fakeAi();
    ai.scriptMinutes(sha, 'A', { kind: 'refusal' });
    ai.scriptMinutes(sha, 'B', { kind: 'max_tokens' });
    const deps = { ai, budgetUsd: 42, minutesBudgetUsd: 10, resolve: minutes.resolve };
    await runMinutesSubmit(labelContext(bucket, { runId: 'submit-1' }), deps);
    ai.endAllBatches();
    const collectDepsOf = { ai, budgetUsd: 42, rebuildStates: () => Promise.resolve() };
    await runCollect(labelContext(bucket, { now: COLLECT_NOW, runId: 'collect-1' }), collectDepsOf);
    // The refusal is "no value"; the first max_tokens stop writes nothing and is queued again at
    // 6,000 tokens.
    expect(await readMinutesFindings(bucket, sha, 'MA')).toMatchObject({
      status: 'no_value',
      output: null,
    });
    expect(await readMinutesFindings(bucket, sha, 'MB')).toBeNull();
    const queued = await readLabelQueue(bucket);
    expect(queued.map((e) => [e.kind, e.attempt])).toEqual([['minutes_b', 2]]);

    const retry = await runMinutesSubmit(labelContext(bucket, { runId: 'submit-2' }), deps);
    expect(retry.batches).toHaveLength(1);
    const retried = ai.requests.filter((r) => r.key === `M${sha.slice(0, 40)}B`);
    expect(retried.map((r) => (r.params as { max_tokens: number }).max_tokens)).toEqual([
      3_000, 6_000,
    ]);
    ai.endAllBatches();
    await runCollect(labelContext(bucket, { now: COLLECT_NOW, runId: 'collect-2' }), collectDepsOf);
    expect(await readMinutesFindings(bucket, sha, 'MB')).toMatchObject({
      status: 'truncated',
      attempt: 2,
      output: null,
    });
    expect(await readLabelQueue(bucket)).toEqual([]);
  });

  it('an errored minutes pass settles at zero and goes back in the queue', async () => {
    const bucket = createMemoryBucket();
    const minutes = new FixtureMinutes();
    const sha = await minutes.add(bucket);
    await writeLabelQueue(bucket, [labelEntry('minutes_a', sha), labelEntry('minutes_b', sha)]);
    const ai = fakeAi();
    ai.scriptMinutes(sha, 'A', { kind: 'errored' });
    ai.scriptMinutes(sha, 'B', { kind: 'expired' });
    await runMinutesSubmit(labelContext(bucket), {
      ai,
      budgetUsd: 42,
      minutesBudgetUsd: 10,
      resolve: minutes.resolve,
    });
    ai.endAllBatches();
    await runCollect(labelContext(bucket, { now: COLLECT_NOW, runId: 'collect-1' }), {
      ai,
      budgetUsd: 42,
      rebuildStates: () => Promise.resolve(),
    });
    expect(await readMinutesFindings(bucket, sha, 'MA')).toBeNull();
    expect(await readMinutesFindings(bucket, sha, 'MB')).toBeNull();
    expect((await readLabelQueue(bucket)).map((e) => [e.kind, e.attempt])).toEqual([
      ['minutes_a', 1],
      ['minutes_b', 1],
    ]);
    const settles = (await readLedgerObjects(bucket, MONTH))
      .flatMap((object) => object.entries)
      .filter((e) => e.kind === 'settle');
    expect(settles.map((e) => [e.line, e.micro_usd])).toEqual([
      ['minutes', 0],
      ['minutes', 0],
    ]);
  });

  it('a page batch is unchanged: its entries settle on pages and no labels total without the cap', async () => {
    const bucket = createMemoryBucket();
    const [entry] = await seed(bucket, [PAGE]);
    if (entry === undefined) throw new Error('expected an entry');
    const ai = fakeAi();
    await submit(bucket, ai, [[entry, { kind: 'findings', findings: [PAY] }]]);
    ai.endAllBatches();
    await runCollect(fixtureContext(bucket, { now: COLLECT_NOW, runId: 'collect-1' }), {
      ai,
      budgetUsd: 42,
      rebuildStates: () => Promise.resolve(),
    });
    const entries = (await readLedgerObjects(bucket, MONTH)).flatMap((object) => object.entries);
    expect(entries.length).toBe(2);
    expect(entries.every((e) => e.line === 'pages')).toBe(true);
    expect(await bucket.head(bucketKeys.aiLabelsTotal(MONTH))).toBeNull();
    expect(await bucket.head(bucketKeys.aiLedgerTotal(MONTH))).not.toBeNull();
  });

  it('keeps a failed state pending without repeating a settlement or resubmitting a batch', async () => {
    const bucket = createMemoryBucket();
    const [entry] = await seed(bucket, [PAGE]);
    if (!entry) throw Error('expected one entry');
    const ai = fakeAi();
    const batchId = await submit(bucket, ai, [[entry, { kind: 'findings', findings: [PAY] }]]);
    ai.endAllBatches();
    const first = await runCollect(collectCtx(bucket), {
      ...collectDeps(ai),
      rebuildStates: (_ctx, states) => Promise.resolve(states),
    });
    expect(first.exitCode).toBe(1);
    expect(first.states).toEqual(['ZZ']);
    expect(await bucket.head(bucketKeys.aiBatchOpen(batchId))).toBeNull();
    const rebuilt: string[][] = [];
    const retry = await runCollect(
      collectCtx(bucket, { runId: 'collect-2' }),
      collectDeps(ai, rebuilt),
    );
    expect(retry.exitCode).toBe(0);
    expect(retry.ended).toBe(0);
    expect(retry.settledMicroUsd).toBe(0);
    expect(rebuilt).toEqual([['ZZ']]);
    expect(await settles(bucket)).toHaveLength(1);
    const idle = await runCollect(collectCtx(bucket, { runId: 'collect-3' }), collectDeps(ai));
    expect(idle.states).toEqual([]);
    expect(await settles(bucket)).toHaveLength(1);
  });
  it('checkpoints batch settlement while retaining pending state retries on an unconfirmed state rebuild', async () => {
    const bucket = createMemoryBucket();
    const [entry] = await seed(bucket, [PAGE]);
    if (!entry) throw Error('expected one entry');
    const ai = fakeAi();
    const batchId = await submit(bucket, ai, [[entry, { kind: 'findings', findings: [PAY] }]]);
    ai.endAllBatches();
    await expect(
      runCollect(collectCtx(bucket), {
        ...collectDeps(ai),
        rebuildStates: () => Promise.resolve(['KY']),
      }),
    ).rejects.toThrow('Unknown state');
    // Batch was already checkpointed (marker deleted, settled once) and ZZ remains pending for rebuild.
    expect(await bucket.head(bucketKeys.aiBatchOpen(batchId))).toBeNull();
    expect(await settles(bucket)).toHaveLength(1);
    const rebuilt: string[][] = [];
    const retry = await runCollect(
      collectCtx(bucket, { runId: 'collect-2' }),
      collectDeps(ai, rebuilt),
    );
    expect(retry.exitCode).toBe(0);
    expect(rebuilt).toEqual([['ZZ']]);
    expect(await settles(bucket)).toHaveLength(1);
  });
  it('the month total is written after ledger object and marker delete per batch', async () => {
    const inner = createMemoryBucket();
    const [entry] = await seed(inner, [PAGE]);
    if (entry === undefined) throw new Error('one entry');
    const ai = fakeAi();
    const batchId = await submit(inner, ai, [[entry, { kind: 'findings', findings: [PAY] }]]);
    ai.endAllBatches();
    const { bucket, writes } = recordingBucket(inner);
    await runCollect(collectCtx(bucket), collectDeps(ai));
    const ledgerObject = `putJson ${bucketKeys.aiLedgerRun(MONTH, 'collect-1')}`;
    const markerDelete = `delete ${bucketKeys.aiBatchOpen(batchId)}`;
    const total = `putJson ${bucketKeys.aiLedgerTotal(MONTH)}`;
    expect(writes.indexOf(ledgerObject)).toBeGreaterThan(-1);
    expect(writes.indexOf(ledgerObject)).toBeLessThan(writes.indexOf(markerDelete));
    expect(writes.indexOf(markerDelete)).toBeLessThan(writes.indexOf(total));
    // The results are stored before the findings file.
    expect(writes.indexOf(`putBytes ${bucketKeys.aiBatchResults(batchId)}`)).toBeLessThan(
      writes.indexOf(`putJson ${bucketKeys.findings(entry.text_sha256, 'A')}`),
    );
  });

  it('checkpoints each ended batch independently and stops cleanly on time budget without deadlocking', async () => {
    const bucket = createMemoryBucket();
    const [e1, e2] = await seed(bucket, [
      `${PAY_QUOTE}\nFixture city one.`,
      `${PAY_QUOTE}\nFixture city two.`,
    ]);
    if (e1 === undefined || e2 === undefined) throw new Error('two entries');
    const ai = fakeAi();
    const batch1 = await submit(bucket, ai, [[e1, { kind: 'findings', findings: [PAY] }]], {
      runId: 'submit-1',
    });
    const batch2 = await submit(
      bucket,
      ai,
      [
        [
          { ...e2, state: 'YY' },
          { kind: 'findings', findings: [PAY] },
        ],
      ],
      { runId: 'submit-2' },
    );
    ai.endAllBatches();

    let nowMs = 1_000_000;
    const innerBucket = bucket;
    const clockBucket: DataBucket = new Proxy(innerBucket, {
      get(target, prop, receiver) {
        if (prop === 'delete') {
          return (keys: readonly string[]) => {
            if (keys.includes(bucketKeys.aiBatchOpen(batch1))) {
              // Cross the 1-minute budget immediately after batch 1 checkpoints.
              nowMs += 90_000;
            }
            return target.delete(keys);
          };
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    const rebuiltFirst: string[][] = [];
    const first = await runCollect(collectCtx(clockBucket, { runId: 'collect-1' }), {
      ...collectDeps(ai, rebuiltFirst),
      budgetMinutes: 1,
      clock: () => nowMs,
    });
    expect(first).toMatchObject({
      ended: 1,
      open: 1,
      items: 1,
      stopped: 'time_budget',
      exitCode: 0,
    });
    // Batch 1 is closed and settled; batch 2 remains open; rebuild was deferred for next run.
    expect(await listOpenMarkers(bucket)).toEqual([batch2]);
    expect((await readFindings(bucket, e1.text_sha256, 'A'))?.status).toBe('ok');
    expect(await readFindings(bucket, e2.text_sha256, 'A')).toBeNull();
    expect(await settles(bucket)).toHaveLength(1);
    expect(rebuiltFirst).toEqual([]);

    // Next hourly run collects batch 2, settles only batch 2, and rebuilds both YY and ZZ.
    const rebuiltSecond: string[][] = [];
    const second = await runCollect(
      collectCtx(bucket, { runId: 'collect-2' }),
      collectDeps(ai, rebuiltSecond),
    );
    expect(second).toMatchObject({
      ended: 1,
      open: 0,
      items: 1,
      stopped: null,
      exitCode: 0,
    });
    expect(await listOpenMarkers(bucket)).toEqual([]);
    expect((await readFindings(bucket, e2.text_sha256, 'A'))?.status).toBe('ok');
    expect(await settles(bucket)).toHaveLength(2);
    expect(rebuiltSecond).toEqual([['YY', 'ZZ']]);
  });

  it('collects distinct page items in bounded parallel while keeping deterministic settlement order', async () => {
    const bucket = createMemoryBucket();
    const entries = await seed(bucket, [
      `${PAY_QUOTE}\nFixture page one.`,
      `${PAY_QUOTE}\nFixture page two.`,
      `${PAY_QUOTE}\nFixture page three.`,
      `${PAY_QUOTE}\nFixture page four.`,
    ]);
    const ai = fakeAi();
    await submit(
      bucket,
      ai,
      entries.map((entry) => [entry, { kind: 'findings', findings: [PAY] }] as const),
    );
    ai.endAllBatches();

    let inFlight = 0;
    let peakInFlight = 0;
    const delayedBucket: DataBucket = new Proxy(bucket, {
      get(target, prop, receiver) {
        if (prop === 'getBytes') {
          return async (key: string) => {
            if (key.startsWith('cache/text/')) {
              inFlight += 1;
              peakInFlight = Math.max(peakInFlight, inFlight);
              await new Promise((resolve) => setTimeout(resolve, 15));
              try {
                return await target.getBytes(key);
              } finally {
                inFlight -= 1;
              }
            }
            return target.getBytes(key);
          };
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    const report = await runCollect(collectCtx(delayedBucket), {
      ...collectDeps(ai),
      pageConcurrency: 4,
    });
    expect(report).toMatchObject({ ended: 1, items: 4, exitCode: 0 });
    expect(peakInFlight).toBeGreaterThan(1);
    expect(peakInFlight).toBeLessThanOrEqual(4);
    expect(await settles(bucket)).toHaveLength(4);
  });

  it('retries invalid and truncated findings up to the attempt cap and then stops', async () => {
    const bucket = createMemoryBucket();
    const [entry] = await seed(bucket, [PAGE]);
    if (entry === undefined) throw new Error('one entry');
    const ai = fakeAi();

    // Attempt 1: schema error writes status 'invalid' with attempt 1.
    await submit(bucket, ai, [[entry, { kind: 'schema_error' }]], { runId: 'submit-1' });
    ai.endAllBatches();
    await runCollect(collectCtx(bucket, { runId: 'collect-1' }), collectDeps(ai));
    expect(await readFindings(bucket, entry.text_sha256, 'A')).toMatchObject({
      status: 'invalid',
      attempt: 1,
    });

    // Next incoming merge re-queues the entry because attempt 1 < cap (2).
    await writeIncoming(bucket, 'ZZ', 'crawl-2', [entry]);
    const mergedFirst = await runSubmit(fixtureContext(bucket, { runId: 'submit-2' }), {
      ai,
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(mergedFirst.reserved).toBe(1);
    ai.endAllBatches();
    await runCollect(collectCtx(bucket, { runId: 'collect-2' }), collectDeps(ai));
    expect(await readFindings(bucket, entry.text_sha256, 'A')).toMatchObject({
      status: 'invalid',
      attempt: 2,
    });

    // Once attempt reaches 2, incoming merge treats it as done and does not loop forever.
    await writeIncoming(bucket, 'ZZ', 'crawl-3', [entry]);
    const mergedSecond = await runSubmit(fixtureContext(bucket, { runId: 'submit-3' }), {
      ai,
      budgetUsd: 42,
      purpose: 'extract',
    });
    expect(mergedSecond.reserved).toBe(0);
    expect(await readQueue(bucket)).toEqual([]);
  });
});

/** The crawl's units file of ZZ, one unit per entry with the page kind given. */
async function writeUnits(
  bucket: DataBucket,
  units: readonly (readonly [QueueEntry, UnitRow['page_kind']])[],
): Promise<void> {
  const rows: UnitRow[] = units.map(([entry, kind], i) => ({
    unit_sha256: entry.text_sha256,
    page_text_sha256: entry.text_sha256,
    url: `${FIXTURE_URL}/${String(i)}`,
    jurisdiction_key: 'census:000001',
    page_kind: kind,
    content: 'text',
    part: 1,
    parts: 1,
  }));
  const crawl: StageModule = {
    id: 's06-crawl',
    milestone: 3,
    blockingChecks: [],
    states: () => Promise.resolve(['ZZ']),
    async run(_ctx, _state, opts) {
      const file = await opts.out.writeRows(
        S06_CRAWL_FILES.units,
        rows.map((row) => UnitRowSchema.parse(row)),
      );
      return { files: [file], checks: [], datasets: {} };
    },
  };
  const ctx = fixtureContext(bucket, { runId: 'crawl-1' });
  expect((await runStage(crawl, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
}

describe('re-extraction under the current prompt version', () => {
  it('old-version notices are queued again', async () => {
    const bucket = createMemoryBucket();
    const notice = await storedEntry(bucket, 'Notice of election. Candidates: Fixture Person One.');
    const site = await storedEntry(bucket, PAGE);
    await writeUnits(bucket, [
      [notice, 'notice'],
      [site, 'site'],
    ]);
    // Both texts have pass A findings from `extract-v1`.
    await writeFindings(bucket, fixtureFindingsFile(notice));
    await writeFindings(bucket, fixtureFindingsFile(site));
    await writeIncoming(bucket, 'ZZ', 'crawl-2', [notice, site]);
    const ai = fakeAi();
    expect((await runCollect(collectCtx(bucket), collectDeps(ai))).exitCode).toBe(0);
    // The notice text is sent again under `extract-v4`; the site page is not.
    expect((await readQueue(bucket)).map((entry) => [entry.text_sha256, entry.pass])).toEqual([
      [notice.text_sha256, 'A'],
    ]);
    // Once: a file of the current version is current.
    await writeQueue(bucket, []);
    await writeFindings(bucket, { ...fixtureFindingsFile(notice), prompt_version: 'extract-v4' });
    await writeIncoming(bucket, 'ZZ', 'crawl-3', [notice, site]);
    expect(
      (await runCollect(collectCtx(bucket, { runId: 'collect-2' }), collectDeps(ai))).exitCode,
    ).toBe(0);
    expect(await readQueue(bucket)).toEqual([]);
  });
});

/** A batch created at the fake provider, its manifest and marker written with the batch-file functions. */
async function writeBatch(
  bucket: DataBucket,
  ai: FakeAi,
  items: readonly AiBatchItem[],
  entries: readonly QueueEntry[],
): Promise<string> {
  const { batchId } = await ai.createBatch(items);
  await writeManifest(bucket, bucketKeys.aiBatchManifest(batchId), {
    run_id: 'submit-pdf',
    created_at: FIXTURE_NOW.toISOString(),
    purpose: 'extract',
    model: AI_MODEL,
    prompt_versions: { A: EXTRACT_PROMPT_VERSION, B: SECOND_PASS_PROMPT_VERSION },
    batch_id: batchId,
    items: entries.map((entry) => ({
      custom_id: customIdFor(entry),
      text_sha256: entry.text_sha256,
      pass: entry.pass,
      refs: entry.refs,
      fields: entry.fields,
      entry,
      reserved_micro_usd: 900,
    })),
  });
  await writeOpenMarker(bucket, {
    batch_id: batchId,
    created_at: FIXTURE_NOW.toISOString(),
    purpose: 'extract',
    items: entries.length,
  });
  return batchId;
}

describe('donor category batches', () => {
  it('donor items settle on the donors line', async () => {
    const files = await loadCategoryFiles();
    const bucket = createMemoryBucket();
    const text = 'FIXTURE HOSPITAL GROUP 1';
    const hash = categoryInputHash(
      files.scheme.scheme_version,
      DONOR_PROMPT_VERSION,
      'employer',
      text,
    );
    await writeCategoryQueue(bucket, [
      {
        hash,
        field: 'employer',
        text,
        cents: 5000,
        scheme_version: files.scheme.scheme_version,
        prompt_version: DONOR_PROMPT_VERSION,
        attempt: 1,
        batch_id: null,
        enqueued_on: '2026-11-20',
      },
    ]);
    // A page entry rides in the same run, in its own batch.
    const [page] = await seed(bucket, [PAGE]);
    if (page === undefined) throw new Error('expected a page entry');
    const ai = fakeAi();
    const customId = donorCustomId(donorUserText([{ n: 1, field: 'employer', text }]));
    ai.script(customId, {
      kind: 'json',
      value: { items: [{ n: 1, code: 'naics-622', quote: 'Hospital' }] },
    });
    const withDonors = (ctx: RunContext): RunContext => ({
      ...ctx,
      env: { ...ctx.env, AI_DONORS_BUDGET_USD: 10 },
    });
    const submitted = await runDonorSubmit(
      withDonors(fixtureContext(bucket, { runId: 'submit-donors' })),
      { ai, budgetUsd: 42, donorsBudgetUsd: 10, files, cache: false, workflow: 'ai-submit' },
    );
    const [donorBatch] = submitted.batches;
    if (donorBatch === undefined) throw new Error('expected a donor batch');
    await submit(bucket, ai, [[page, { kind: 'findings', findings: [PAY] }]], {
      runId: 'submit-pages',
    });
    ai.endAllBatches();
    const { log, lines } = captureLogger();
    const report = await runCollect(withDonors(fixtureContext(bucket, { now: COLLECT_NOW, log })), {
      ai,
      budgetUsd: 42,
      rebuildStates: () => Promise.resolve(),
      categoryFiles: () => Promise.resolve(files),
    });
    expect(report).toMatchObject({ ended: 2, items: 2, exitCode: 0 });
    const objects = await readLedgerObjects(bucket, MONTH);
    const settles = objects.flatMap((o) => o.entries).filter((e) => e.kind === 'settle');
    const reserves = objects.flatMap((o) => o.entries).filter((e) => e.kind === 'reserve');
    const lineOf = (id: string) => {
      const reserve = reserves.find((e) => e.custom_id === id);
      return settles.find((e) => e.reservation_id === reserve?.reservation_id)?.line;
    };
    expect(lineOf(customId)).toBe('donors');
    expect(lineOf(customIdFor(page))).toBe('pages');
    expect(settles.find((e) => e.line === 'donors')?.micro_usd).toBeGreaterThan(0);
    // Grounded into the cache with the quote's offsets; the text leaves the queue.
    expect((await readCategoryCache(bucket)).get(hash)).toMatchObject({
      code: 'naics-622',
      quote_start: 8,
      quote_end: 16,
    });
    expect(await readCategoryQueue(bucket)).toEqual([]);
    // The answers quote a private text, so a donor batch's results are not stored.
    expect(await bucket.head(bucketKeys.aiBatchResults(donorBatch))).toBeNull();
    expect(await listOpenMarkers(bucket)).toEqual([]);
    expect(await bucket.head('ai-ledger/2026-11/donors-total.json')).not.toBeNull();
    expect(lines.find((line) => line.parsed.event === 'ai_collect.done')?.parsed).toMatchObject({
      donorItems: 1,
    });
    expect(lines.map((line) => line.raw).join('\n')).not.toContain(text);
  });
});

describe('position summary batches', () => {
  const TIERS_ON: SummaryTiersFile = {
    version: 'fixture-1',
    enabled: true,
    tiers: [
      {
        tier: 1,
        on: true,
        max_items: 40,
        max_output_tokens: 400,
        max_sentences: 4,
        min_regen_days: 0,
      },
      {
        tier: 2,
        on: true,
        max_items: 25,
        max_output_tokens: 300,
        max_sentences: 3,
        min_regen_days: 0,
      },
      {
        tier: 3,
        on: true,
        max_items: 15,
        max_output_tokens: 220,
        max_sentences: 2,
        min_regen_days: 14,
      },
      {
        tier: 4,
        on: true,
        max_items: 10,
        max_output_tokens: 160,
        max_sentences: 2,
        min_regen_days: 30,
      },
    ],
  };
  const SOURCE: MeasureSource = {
    outputs: fixtureSummaryOutputs(),
    holds: new Set(),
    tierOf: fixtureTierOf,
    topicNameOf: (issue) => (issue === 'rent-housing' ? 'Rent and housing costs' : null),
    tiers: TIERS_ON,
  };

  it('a summary batch is routed to the summary collect and settled on the summaries line', async () => {
    const bucket = createMemoryBucket();
    const withCap = (ctx: RunContext): RunContext => ({
      ...ctx,
      env: { ...ctx.env, AI_LABELS_BUDGET_USD: 5, AI_SUMMARY_BUDGET_USD: 3 },
    });
    const submitCtx = withCap(fixtureContext(bucket, { runId: 'submit-1' }));
    await runSummariesDue(submitCtx, { source: () => Promise.resolve(SOURCE) });
    const [current] = currentPairs(SOURCE);
    if (current === undefined) throw new Error('the fixture has a pair');
    const customId = `P${current.hash.slice(0, 40)}`;
    const ai = fakeAi();
    ai.script(customId, {
      kind: 'json',
      value: {
        sentences: [
          { text: 'The member voted no on the Fixture Rent Relief Act.', cites: ['i1'] },
          { text: 'The member is a radical.', cites: ['i1'] },
        ],
      },
    });
    // A page entry rides in the same run, in its own batch.
    const [page] = await seed(bucket, [PAGE]);
    if (page === undefined) throw new Error('expected a page entry');
    await submit(bucket, ai, [[page, { kind: 'findings', findings: [PAY] }]]);
    const report = await runSummarySubmit(submitCtx, {
      ai,
      budgetUsd: 42,
      summariesBudgetUsd: 3,
      source: () => Promise.resolve(SOURCE),
    });
    const [batchId] = report.batches;
    if (batchId === undefined) throw new Error('a summary batch was created');
    ai.endAllBatches();

    const { log, lines } = captureLogger();
    const collected = await runCollect(
      withCap(fixtureContext(bucket, { now: COLLECT_NOW, runId: 'collect-1', log })),
      { ...collectDeps(ai), summaryBannedTerms: () => Promise.resolve(['radical']) },
    );
    expect(collected).toMatchObject({ ended: 2, items: 2, exitCode: 0 });
    const findings = await readSummaryFindings(bucket, current.hash);
    expect(findings?.sentences).toEqual([
      {
        text: 'The member voted no on the Fixture Rent Relief Act.',
        cites: [current.recordKeys.get('i1')],
      },
    ]);
    expect(findings?.dropped).toEqual({ banned_term: 1 });
    // The page batch is collected as before.
    expect(await readFindings(bucket, page.text_sha256, 'A')).not.toBeNull();
    const reserves = (await readLedgerObjects(bucket, MONTH))
      .flatMap((object) => object.entries)
      .filter((e) => e.kind === 'reserve');
    const reserve = reserves.find((e) => e.custom_id === customId);
    const settle = (await settles(bucket)).find(
      (e) => e.reservation_id === reserve?.reservation_id,
    );
    expect(settle?.line).toBe('summaries');
    expect(settle?.micro_usd).toBeGreaterThan(0);
    expect(await listOpenMarkers(bucket)).toEqual([]);
    expect(await bucket.head(bucketKeys.aiBatchResults(batchId))).not.toBeNull();
    expect(await bucket.getJson(aiSummariesTotalKey(MONTH), AiSummariesTotalSchema)).toMatchObject({
      reserved_micro_usd: 0,
      settled_micro_usd: settle?.micro_usd,
    });
    expect(lines.find((line) => line.parsed.event === 'ai_collect.done')?.parsed).toMatchObject({
      summaryItems: 1,
      summariesWritten: 1,
    });
    // No log line holds a sentence or an item.
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('Fixture');

    // The next due check finds the pair unchanged.
    const due = await runSummariesDue(withCap(fixtureContext(bucket, { now: COLLECT_NOW })), {
      source: () => Promise.resolve(SOURCE),
    });
    expect(due.report.tiers['1']).toMatchObject({ unchanged: 1, due: 0 });
  });
});
