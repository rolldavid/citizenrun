import { DONOR_PROMPT_VERSION } from '@citizenrun/ai';
import type { AiClient } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { EnvError } from '../env.ts';
import { parseArgs } from '../lib/args.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageMeta, runStage } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { writeOpenMarker } from './batch-files.ts';
import {
  aiSummariesTotalKey,
  ledgerMonth,
  readLedgerObjects,
  readStopped,
  readSummariesStopped,
} from './ledger.ts';
import { aiCommands, requireAiBudget, requireLabelsBudget, skipWithoutKey } from './commands.ts';
import { customIdFor } from './prompts.ts';
import { queueKey, readQueue, writeIncoming, writeQueue } from './queue.ts';
import type { QueueEntry } from './queue.ts';
import { FIXTURE_NOW, fixtureContext, fixtureEntry, storedEntry } from './queue.fixtures.ts';
import { S06_CRAWL_FILES, UnitRowSchema } from './stage6-files.ts';
import type { UnitRow } from './stage6-files.ts';
import { runSubmit, selectUrgent } from './submit.ts';
import { loadCategoryFiles } from '../lib/data-files-categories.ts';
import type { CategoryFiles } from '../lib/data-files-categories.ts';
import { categoryInputHash } from '../money/categories/cache.ts';
import {
  CATEGORY_QUEUE_KEY,
  readCategoryQueue,
  writeCategoryQueue,
} from '../money/categories/queue.ts';
import type { CategoryQueueEntry } from '../money/categories/queue.ts';
import {
  fixtureOutputs as fixtureSummaryOutputs,
  fixtureTierOf,
} from '../records/__fixtures__/summaries/zz-outputs.ts';
import {
  FixtureLabels,
  fixtureMeasure as fixtureLabelMeasure,
  labelContext,
  labelEntry,
  submitDeps,
} from '../records/label-queue.fixtures.ts';
import { customIdForLabel, runLabelSubmit, writeLabelQueue } from '../records/label-queue.ts';
import { runSummariesDue } from '../records/summary-due.ts';
import type { MeasureSource } from '../records/summary-measure.ts';
import { currentPairs, readSummaryQueue } from '../records/summary-queue.ts';
import type { SummaryTiersFile } from '../records/summary-tiers.ts';

/** Records every method called on the bucket, reads and writes alike. */
function watchedBucket(inner: DataBucket): { bucket: DataBucket; calls: string[] } {
  const calls: string[] = [];
  const bucket = new Proxy(inner, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof prop === 'string' && typeof value === 'function') {
        return (...args: unknown[]) => {
          calls.push(prop);
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      return value;
    },
  });
  return { bucket, calls };
}

/** A client every call of which is recorded and refused. */
function refusingAi(calls: string[]): AiClient {
  const refuse = (name: string) => () => {
    calls.push(name);
    throw new Error('no provider call is expected');
  };
  return {
    createMessage: refuse('createMessage'),
    createBatch: refuse('createBatch'),
    retrieveBatch: refuse('retrieveBatch'),
    batchResults: refuse('batchResults'),
    listBatches: refuse('listBatches'),
    countTokens: refuse('countTokens'),
  };
}

function command(name: string, ai: AiClient | null) {
  const found = aiCommands({ aiFor: () => ai }).find((c) => c.name === name);
  if (found === undefined) throw new Error(`no ${name} command`);
  return found;
}

function withEnv(
  ctx: ReturnType<typeof fixtureContext>,
  env: Partial<ReturnType<typeof fixtureContext>['env']>,
) {
  return { ...ctx, env: { ...ctx.env, ...env } };
}

describe('the AI commands', () => {
  it('skipWithoutKey logs ai.skipped once and returns true without a key', () => {
    const { log, lines } = captureLogger();
    const ctx = withEnv(fixtureContext(createMemoryBucket(), { log }), { ANTHROPIC_API_KEY: null });
    lines.length = 0;
    expect(skipWithoutKey(ctx, 'ai-submit')).toBe(true);
    expect(lines.map((line) => line.parsed)).toEqual([
      expect.objectContaining({
        level: 'warn',
        event: 'ai.skipped',
        command: 'ai-submit',
        reason: 'no_key',
      }),
    ]);
    lines.length = 0;
    expect(skipWithoutKey(withEnv(ctx, { ANTHROPIC_API_KEY: 'fixture-ai-key' }), 'ai-submit')).toBe(
      false,
    );
    expect(lines).toEqual([]);
  });

  it('requireAiBudget names AI_BUDGET_USD when unset', () => {
    const ctx = fixtureContext(createMemoryBucket());
    expect(requireAiBudget(ctx.env)).toBe(42);
    const unset = withEnv(ctx, { AI_BUDGET_USD: null }).env;
    expect(() => requireAiBudget(unset)).toThrow(EnvError);
    expect(() => requireAiBudget(unset)).toThrow(/AI_BUDGET_USD/);
  });

  it('requireLabelsBudget names AI_LABELS_BUDGET_USD when unset', () => {
    const ctx = fixtureContext(createMemoryBucket());
    expect(() => requireLabelsBudget(ctx.env)).toThrow(/AI_LABELS_BUDGET_USD/);
    expect(requireLabelsBudget(withEnv(ctx, { AI_LABELS_BUDGET_USD: 5 }).env)).toBe(5);
  });

  it('ai-submit --kind takes pages or label only', async () => {
    const submit = command('ai-submit', new FakeAi());
    const ctx = fixtureContext(createMemoryBucket());
    expect(await submit.run(ctx, parseArgs(['ai-submit', '--kind', 'tags']), null)).toBe(2);
    expect(
      await submit.run(ctx, parseArgs(['ai-submit', '--kind', 'label', '--pages', '3']), null),
    ).toBe(2);
    expect(await submit.run(ctx, parseArgs(['ai-submit', '--kind', 'pages']), null)).toBe(0);
  });

  it('ai-submit --kind label with the key needs AI_LABELS_BUDGET_USD, then a label source', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const ctx = fixtureContext(bucket, { log });
    const submit = command('ai-submit', new FakeAi());
    expect(await submit.run(ctx, parseArgs(['ai-submit', '--kind', 'label']), null)).toBe(2);
    expect(lines.find((line) => line.parsed.event === 'env.invalid')?.parsed).toMatchObject({
      variables: ['AI_LABELS_BUDGET_USD'],
    });
    const budgeted = withEnv(ctx, { AI_LABELS_BUDGET_USD: 5 });
    expect(await submit.run(budgeted, parseArgs(['ai-submit', '--kind', 'label']), null)).toBe(0);
    expect(lines.some((line) => line.parsed.event === 'label_submit.no_source')).toBe(true);
    expect(bucket.keys()).toEqual([]);
  });

  it('aiCommands also gives ai-collect without a fetcher', () => {
    const commands = aiCommands({ aiFor: () => new FakeAi() });
    expect(commands.map((command) => command.name)).toEqual([
      'ai-submit',
      'ai-calibrate',
      'ai-collect',
    ]);
    for (const command of commands) {
      expect(command.needsFetcher(parseArgs([command.name]))).toBe(false);
    }
  });

  it('ai-submit with a key and a budget runs submit on the empty queue', async () => {
    const bucket = createMemoryBucket();
    const [submit] = aiCommands({ aiFor: () => new FakeAi() });
    const { log, lines } = captureLogger();
    expect(await submit?.run(fixtureContext(bucket, { log }), parseArgs(['ai-submit']), null)).toBe(
      0,
    );
    expect(lines.find((line) => line.parsed.event === 'ai_submit.done')?.parsed).toMatchObject({
      entries: 0,
      reserved: 0,
      batches: 0,
    });
  });

  it('a wrong command line exits 2 before the key is read', async () => {
    const commands = aiCommands({ aiFor: () => new FakeAi() });
    const ctx = fixtureContext(createMemoryBucket());
    const submit = commands[0];
    const calibrate = commands[1];
    expect(await submit?.run(ctx, parseArgs(['ai-submit', '--pages', '3']), null)).toBe(2);
    expect(await submit?.run(ctx, parseArgs(['ai-submit', '--state', 'NC']), null)).toBe(2);
    for (const pages of ['0', '1001', '2.5', 'ten', '0200']) {
      expect(await calibrate?.run(ctx, parseArgs(['ai-calibrate', `--pages=${pages}`]), null)).toBe(
        2,
      );
    }
    expect(await calibrate?.run(ctx, parseArgs(['ai-calibrate']), null)).toBe(2);
    const collect = command('ai-collect', new FakeAi());
    expect(await collect.run(ctx, parseArgs(['ai-collect', '--pages', '3']), null)).toBe(2);
    expect(await collect.run(ctx, parseArgs(['ai-collect', '--state', 'NC']), null)).toBe(2);
    // --budget-minutes accepts 1..360 for pages submit and collect, and rejects invalid values.
    expect(await submit?.run(ctx, parseArgs(['ai-submit', '--budget-minutes', '75']), null)).toBe(
      0,
    );
    expect(await submit?.run(ctx, parseArgs(['ai-submit', '--budget-minutes', '0']), null)).toBe(2);
    expect(await submit?.run(ctx, parseArgs(['ai-submit', '--budget-minutes', '361']), null)).toBe(
      2,
    );
    expect(
      await submit?.run(
        ctx,
        parseArgs(['ai-submit', '--kind', 'label', '--budget-minutes', '30']),
        null,
      ),
    ).toBe(2);
    expect(await collect.run(ctx, parseArgs(['ai-collect', '--budget-minutes', '35']), null)).toBe(
      0,
    );
    expect(await collect.run(ctx, parseArgs(['ai-collect', '--budget-minutes', '0']), null)).toBe(
      2,
    );
  });

  it('ai-collect without a key logs ai.skipped and exits 0 before any bucket call', async () => {
    const { bucket, calls } = watchedBucket(createMemoryBucket());
    const { log, lines } = captureLogger();
    const ctx = withEnv(fixtureContext(bucket, { log }), { ANTHROPIC_API_KEY: null });
    lines.length = 0;
    const aiCalls: string[] = [];
    expect(
      await command('ai-collect', refusingAi(aiCalls)).run(ctx, parseArgs(['ai-collect']), null),
    ).toBe(0);
    expect(lines.map((line) => line.parsed)).toEqual([
      expect.objectContaining({ event: 'ai.skipped', command: 'ai-collect', reason: 'no_key' }),
    ]);
    expect(calls).toEqual([]);
    expect(aiCalls).toEqual([]);
  });

  it('ai-submit and ai-collect without a key skip before a text found in two states is merged', async () => {
    const inner = createMemoryBucket();
    const shared = 'a'.repeat(64);
    await writeIncoming(inner, 'YY', 'run-1', [fixtureEntry({ text_sha256: shared, state: 'YY' })]);
    await writeIncoming(inner, 'ZZ', 'run-1', [fixtureEntry({ text_sha256: shared, state: 'ZZ' })]);
    const before = inner.keys();
    for (const name of ['ai-submit', 'ai-collect']) {
      const { bucket, calls } = watchedBucket(inner);
      const { log, lines } = captureLogger();
      const ctx = withEnv(fixtureContext(bucket, { log }), { ANTHROPIC_API_KEY: null });
      lines.length = 0;
      const aiCalls: string[] = [];
      expect(await command(name, refusingAi(aiCalls)).run(ctx, parseArgs([name]), null)).toBe(0);
      expect(lines.map((line) => line.parsed)).toEqual([
        expect.objectContaining({ event: 'ai.skipped', command: name, reason: 'no_key' }),
      ]);
      expect(calls).toEqual([]);
      expect(aiCalls).toEqual([]);
    }
    expect(inner.keys()).toEqual(before);
  });

  it('ai-submit with a key merges past a text found in two states and submits the queued one', async () => {
    const bucket = createMemoryBucket();
    const yy = await storedEntry(bucket, 'Council members are paid $52,941 per year.', {
      state: 'YY',
    });
    const zz = { ...yy, state: 'ZZ', jurisdiction_keys: ['census:000009'] };
    await writeIncoming(bucket, 'YY', 'run-1', [yy]);
    await writeIncoming(bucket, 'ZZ', 'run-1', [zz]);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    ai.script(customIdFor(yy), { kind: 'findings', findings: [] });
    const { log, lines } = captureLogger();
    const exit = await command('ai-submit', ai).run(
      fixtureContext(bucket, { log, runId: 'submit-1' }),
      parseArgs(['ai-submit']),
      null,
    );
    expect(exit).toBe(0);
    expect(ai.batches.map((batch) => batch.customIds)).toEqual([[customIdFor(yy)]]);
    expect(
      lines.find((line) => line.parsed.event === 'ai_queue.union_mismatch')?.parsed,
    ).toMatchObject({ step: 'merge', entries: 1, samples: [{ differs: ['state'] }] });
  });

  it('ai-collect --dry-run lists the open markers and calls the client never', async () => {
    const inner = createMemoryBucket();
    for (const batchId of ['msgbatch_fixture_1', 'msgbatch_fixture_2']) {
      await writeOpenMarker(inner, {
        batch_id: batchId,
        created_at: FIXTURE_NOW.toISOString(),
        purpose: 'extract',
        items: 1,
      });
    }
    const before = inner.keys();
    const { bucket, calls } = watchedBucket(inner);
    const { log, lines } = captureLogger();
    const aiCalls: string[] = [];
    const exit = await command('ai-collect', refusingAi(aiCalls)).run(
      fixtureContext(bucket, { log }),
      parseArgs(['ai-collect', '--dry-run']),
      null,
    );
    expect(exit).toBe(0);
    expect(aiCalls).toEqual([]);
    expect(lines.find((line) => line.parsed.event === 'ai_collect.dry_run')?.parsed).toMatchObject({
      open: 2,
    });
    expect(calls.filter((name) => name !== 'list')).toEqual([]);
    expect(inner.keys()).toEqual(before);
  });

  it('ai-collect rebuilds s06-extract for the states it processed', async () => {
    const bucket = createMemoryBucket();
    const entry = await storedEntry(bucket, 'Council members are paid $52,941 per year.');
    await writeQueue(bucket, [entry]);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    ai.script(customIdFor(entry), { kind: 'findings', findings: [] });
    await runSubmit(fixtureContext(bucket, { runId: 'submit-1' }), {
      ai,
      budgetUsd: 42,
      purpose: 'extract',
    });
    ai.endAllBatches();
    expect(await readStageMeta(bucket, 's06-extract', 'ZZ')).toBeNull();
    const exit = await command('ai-collect', ai).run(
      fixtureContext(bucket, { runId: 'collect-1' }),
      parseArgs(['ai-collect']),
      null,
    );
    expect(exit).toBe(0);
    const meta = await readStageMeta(bucket, 's06-extract', 'ZZ');
    expect(meta?.run_id).toBe('collect-1');
    expect(meta?.files.map((file) => file.name)).toEqual([
      'facts',
      'notices',
      'holders',
      'candidates',
    ]);
    expect(await bucket.head(bucketKeys.findings(entry.text_sha256, 'A'))).not.toBeNull();
  });
});

/** The parsed command line of `ai-submit --urgent`, as the command line hands the switch on. */
function urgentArgs(extra: readonly string[] = []) {
  const args = parseArgs(['ai-submit', ...extra]);
  return { ...args, flags: new Map([...args.flags, ['urgent', '']]) };
}

/** Writes the state's `s06-crawl` units file with the given rows. */
async function writeUnits(bucket: DataBucket, units: readonly UnitRow[]): Promise<void> {
  const stage: StageModule = {
    id: 's06-crawl',
    milestone: 3,
    blockingChecks: [],
    states: () => Promise.resolve(['ZZ']),
    async run(_ctx, _state, opts) {
      const file = await opts.out.writeRows(
        S06_CRAWL_FILES.units,
        units.map((unit) => UnitRowSchema.parse(unit)),
      );
      return { files: [file], checks: [], datasets: {} };
    },
  };
  const ctx = fixtureContext(bucket, { runId: 'crawl-1' });
  expect((await runStage(stage, ctx, ['ZZ'], { dryRun: false })).exitCode).toBe(0);
}

async function urgentWorld(bucket: DataBucket) {
  const notice = await storedEntry(bucket, 'Notice of election: candidates file by today.', {
    urgency_days: 0,
    page_kind: 'notice',
  });
  const site = await storedEntry(bucket, 'Council members are paid $52,941 per year.', {
    urgency_days: 0,
    page_kind: 'site',
  });
  const later = await storedEntry(bucket, 'Notice of election: candidates file in five days.', {
    urgency_days: 5,
    page_kind: 'notice',
  });
  await writeQueue(bucket, [notice, site, later]);
  return { notice, site, later };
}

describe('ai-submit --urgent', () => {
  it('urgent submits only open-window notices', async () => {
    const bucket = createMemoryBucket();
    const { notice, site, later } = await urgentWorld(bucket);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    for (const entry of [notice, site, later]) {
      ai.script(customIdFor(entry), { kind: 'findings', findings: [] });
    }
    const { log, lines } = captureLogger();
    const exit = await command('ai-submit', ai).run(
      fixtureContext(bucket, { log, runId: 'urgent-1' }),
      urgentArgs(),
      null,
    );
    expect(exit).toBe(0);
    expect(ai.batches.map((batch) => batch.customIds)).toEqual([[customIdFor(notice)]]);
    expect((await readQueue(bucket)).map(queueKey).sort()).toEqual(
      [queueKey(site), queueKey(later)].sort(),
    );
    expect(lines.find((line) => line.parsed.event === 'ai_submit.done')?.parsed).toMatchObject({
      urgent: true,
      entries: 1,
      reserved: 1,
      batches: 1,
    });
    // The daily run then submits the rest.
    const daily = await command('ai-submit', ai).run(
      fixtureContext(bucket, { runId: 'daily-1' }),
      parseArgs(['ai-submit']),
      null,
    );
    expect(daily).toBe(0);
    expect(ai.batches.map((batch) => batch.customIds.length)).toEqual([1, 2]);
    expect(await readQueue(bucket)).toEqual([]);
  });

  it('urgent stops at the budget like the daily run', async () => {
    const bucket = createMemoryBucket();
    const { notice } = await urgentWorld(bucket);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    // A millionth of a dollar is less than one reservation.
    const ctx = withEnv(fixtureContext(bucket, { runId: 'urgent-1' }), { AI_BUDGET_USD: 0.000001 });
    expect(await command('ai-submit', ai).run(ctx, urgentArgs(), null)).toBe(0);
    expect(ai.batches).toEqual([]);
    expect(await readStopped(bucket, ledgerMonth(FIXTURE_NOW))).toEqual({
      at: FIXTURE_NOW.toISOString(),
      reason: 'share_exhausted',
    });
    expect(bucket.keys()).toContain(bucketKeys.aiLedgerStopped(ledgerMonth(FIXTURE_NOW)));
    expect((await readQueue(bucket)).map(queueKey)).toContain(queueKey(notice));
    // The stopped month holds the daily run too at the same budget: one ledger, one stop.
    const { log, lines } = captureLogger();
    const daily = withEnv(fixtureContext(bucket, { log, runId: 'daily-1' }), {
      AI_BUDGET_USD: 0.000001,
    });
    expect(await command('ai-submit', ai).run(daily, parseArgs(['ai-submit']), null)).toBe(0);
    expect(ai.batches).toEqual([]);
    expect(lines.find((line) => line.parsed.event === 'ai_submit.stopped')?.parsed).toMatchObject({
      reason: 'share_exhausted',
    });
    // Raising the monthly limit clears the stale share_exhausted stop file and resumes cleanly.
    const raised = fixtureContext(bucket, { log, runId: 'daily-2' });
    ai.script(customIdFor(notice), { kind: 'findings', findings: [] });
    expect(await command('ai-submit', ai).run(raised, urgentArgs(), null)).toBe(0);
    expect(await readStopped(bucket, ledgerMonth(FIXTURE_NOW))).toBeNull();
    expect(ai.batches).toHaveLength(1);
  });

  it("an entry the crawl queued is urgent when the crawl's units file puts its text on a notice page", async () => {
    const bucket = createMemoryBucket();
    const crawled = await storedEntry(bucket, 'Notice of election: the list of candidates.', {
      urgency_days: 0,
    });
    const calendarUnit = await storedEntry(bucket, 'Election calendar: filing closes today.', {
      urgency_days: 0,
    });
    const siteUnit = await storedEntry(bucket, 'The board meets on the first Monday.', {
      urgency_days: 0,
    });
    await writeQueue(bucket, [crawled, calendarUnit, siteUnit]);
    const unit = (entry: QueueEntry, pageKind: UnitRow['page_kind']): UnitRow => ({
      unit_sha256: entry.text_sha256,
      page_text_sha256: entry.text_sha256,
      url: entry.url,
      jurisdiction_key: 'census:000001',
      page_kind: pageKind,
      content: 'text',
      part: 1,
      parts: 1,
    });
    await writeUnits(bucket, [
      unit(crawled, 'notice'),
      unit(calendarUnit, 'calendar'),
      unit(siteUnit, 'site'),
    ]);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    for (const entry of [crawled, calendarUnit, siteUnit]) {
      ai.script(customIdFor(entry), { kind: 'findings', findings: [] });
    }
    const report = await runSubmit(fixtureContext(bucket, { runId: 'urgent-1' }), {
      ai,
      budgetUsd: 42,
      purpose: 'extract',
      urgent: true,
    });
    expect(report.exitCode).toBe(0);
    expect(ai.batches.flatMap((batch) => batch.customIds).sort()).toEqual(
      [customIdFor(crawled), customIdFor(calendarUnit)].sort(),
    );
    expect((await readQueue(bucket)).map(queueKey)).toEqual([queueKey(siteUnit)]);
  });

  it('selectUrgent keeps queue order and needs both urgency 0 and a notice or calendar page', () => {
    const a = fixtureEntry({
      text_sha256: 'a'.repeat(64),
      urgency_days: 0,
      page_kind: 'notice',
      population: 10,
    });
    const b = fixtureEntry({
      text_sha256: 'b'.repeat(64),
      urgency_days: 0,
      page_kind: 'calendar',
      population: 500,
    });
    const c = fixtureEntry({ text_sha256: 'c'.repeat(64), urgency_days: 0, page_kind: 'roster' });
    const d = fixtureEntry({
      text_sha256: 'd'.repeat(64),
      urgency_days: null,
      page_kind: 'notice',
    });
    const e = fixtureEntry({ text_sha256: 'e'.repeat(64), urgency_days: 0 });
    expect(selectUrgent([a, b, c, d, e])).toEqual([b, a]);
    expect(
      selectUrgent([e], new Map([[`ZZ|${e.text_sha256}`, new Set(['notice' as const])]])),
    ).toEqual([e]);
  });

  it('ai-submit --urgent takes no value and only the pages queue; without a key it skips', async () => {
    const submit = command('ai-submit', new FakeAi());
    const ctx = fixtureContext(createMemoryBucket());
    expect(await submit.run(ctx, urgentArgs(['--kind', 'label']), null)).toBe(2);
    expect(await submit.run(ctx, parseArgs(['ai-submit', '--urgent=yes']), null)).toBe(2);
    expect(await submit.run(ctx, urgentArgs(['--state', 'NC']), null)).toBe(2);
    const { bucket, calls } = watchedBucket(createMemoryBucket());
    const { log, lines } = captureLogger();
    const noKey = withEnv(fixtureContext(bucket, { log }), { ANTHROPIC_API_KEY: null });
    lines.length = 0;
    expect(await submit.run(noKey, urgentArgs(), null)).toBe(0);
    expect(lines.map((line) => line.parsed)).toEqual([
      expect.objectContaining({
        event: 'ai.skipped',
        command: 'ai-submit --urgent',
        reason: 'no_key',
      }),
    ]);
    expect(calls).toEqual([]);
  });

  it('ai-submit --hourly submits urgent notices and deferred escalated pages, and refuses invalid combinations', async () => {
    const hourlyArgs = (extra: readonly string[] = []) => {
      const args = parseArgs(['ai-submit', ...extra]);
      return { ...args, flags: new Map([...args.flags, ['hourly', '']]) };
    };
    const submit = command('ai-submit', new FakeAi());
    const ctx = fixtureContext(createMemoryBucket());
    expect(await submit.run(ctx, hourlyArgs(['--kind', 'label']), null)).toBe(2);
    expect(await submit.run(ctx, parseArgs(['ai-submit', '--hourly=yes']), null)).toBe(2);
    expect(
      await submit.run(
        ctx,
        {
          ...parseArgs(['ai-submit']),
          flags: new Map([
            ['urgent', ''],
            ['hourly', ''],
          ]),
        },
        null,
      ),
    ).toBe(2);

    const bucket = createMemoryBucket();
    const notice = await storedEntry(bucket, 'Notice of election: candidates file by today.', {
      urgency_days: 0,
      page_kind: 'notice',
    });
    const escalated = await storedEntry(bucket, 'Council Member: Jane Sample, District 1', {
      urgency_days: 10,
      page_kind: 'roster',
      escalate: 'empty_roster',
    });
    const clean = await storedEntry(bucket, 'Board meets on the first Monday.', {
      urgency_days: 10,
      page_kind: 'site',
    });
    await writeQueue(bucket, [notice, escalated, clean]);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    for (const entry of [notice, escalated, clean]) {
      ai.script(customIdFor(entry), { kind: 'findings', findings: [] });
    }
    const exit = await command('ai-submit', ai).run(
      fixtureContext(bucket, { runId: 'hourly-1' }),
      hourlyArgs(),
      null,
    );
    expect(exit).toBe(0);
    expect(ai.batches.flatMap((b) => b.customIds).sort()).toEqual(
      [customIdFor(notice), customIdFor(escalated)].sort(),
    );
    expect((await readQueue(bucket)).map(queueKey)).toEqual([queueKey(clean)]);
  });
});

describe('ai-submit --kind donor', () => {
  let files: CategoryFiles | null = null;
  const categoryFiles = async (): Promise<CategoryFiles> => {
    files ??= await loadCategoryFiles();
    return files;
  };

  async function waiting(text: string): Promise<CategoryQueueEntry> {
    const scheme = (await categoryFiles()).scheme.scheme_version;
    return {
      hash: categoryInputHash(scheme, DONOR_PROMPT_VERSION, 'employer', text),
      field: 'employer',
      text,
      cents: 100,
      scheme_version: scheme,
      prompt_version: DONOR_PROMPT_VERSION,
      attempt: 1,
      batch_id: null,
      enqueued_on: '2026-11-20',
    };
  }

  function donorCommand(ai: AiClient | null, donorAiOn?: boolean | null) {
    const found = aiCommands({
      aiFor: () => ai,
      categoryFiles,
      ...(donorAiOn === undefined ? {} : { donorAiOn }),
    }).find((c) => c.name === 'ai-submit');
    if (found === undefined) throw new Error('no ai-submit command');
    return found;
  }

  it('without the key ai-submit --kind donor logs no_key', async () => {
    const inner = createMemoryBucket();
    const { bucket, calls } = watchedBucket(inner);
    const aiCalls: string[] = [];
    const { log, lines } = captureLogger();
    const ctx = withEnv(fixtureContext(bucket, { log }), {
      ANTHROPIC_API_KEY: null,
      AI_DONORS_BUDGET_USD: 10,
    });
    lines.length = 0;
    const exit = await donorCommand(refusingAi(aiCalls), true).run(
      ctx,
      parseArgs(['ai-submit', '--kind', 'donor']),
      null,
    );
    expect(exit).toBe(0);
    expect(lines.map((line) => line.parsed)).toEqual([
      expect.objectContaining({
        event: 'ai.skipped',
        command: 'ai-submit --kind donor',
        reason: 'no_key',
      }),
    ]);
    expect(calls).toEqual([]);
    expect(aiCalls).toEqual([]);
  });

  it('with DONOR_AI_ON false it logs donor_ai_off and leaves the queue', async () => {
    const inner = createMemoryBucket();
    await writeCategoryQueue(inner, [await waiting('FIXTURE EMPLOYER 1')]);
    const before = await inner.getBytes(CATEGORY_QUEUE_KEY);
    // The measured switch as committed (null until the measurement) and an explicit false.
    for (const donorAiOn of [undefined, false, null]) {
      const { bucket, calls } = watchedBucket(inner);
      const aiCalls: string[] = [];
      const { log, lines } = captureLogger();
      const ctx = withEnv(fixtureContext(bucket, { log }), { AI_DONORS_BUDGET_USD: 10 });
      lines.length = 0;
      const exit = await donorCommand(refusingAi(aiCalls), donorAiOn).run(
        ctx,
        parseArgs(['ai-submit', '--kind', 'donor']),
        null,
      );
      expect(exit).toBe(0);
      expect(lines.map((line) => line.parsed)).toEqual([
        expect.objectContaining({
          event: 'ai.skipped',
          command: 'ai-submit --kind donor',
          reason: 'donor_ai_off',
        }),
      ]);
      expect(calls).toEqual([]);
      expect(aiCalls).toEqual([]);
    }
    expect(await inner.getBytes(CATEGORY_QUEUE_KEY)).toEqual(before);
  });

  it('with the switch on it needs AI_DONORS_BUDGET_USD and refuses --urgent', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const ctx = fixtureContext(bucket, { log });
    const submit = donorCommand(new FakeAi(), true);
    expect(await submit.run(ctx, parseArgs(['ai-submit', '--kind', 'donor']), null)).toBe(2);
    expect(lines.find((line) => line.parsed.event === 'env.invalid')?.parsed).toMatchObject({
      variables: ['AI_DONORS_BUDGET_USD'],
    });
    expect(await submit.run(ctx, urgentArgs(['--kind', 'donor']), null)).toBe(2);
    expect(bucket.keys()).toEqual([]);
  });

  it('a reservation over the sub-cap writes donors-stopped.json and page submission continues', async () => {
    const bucket = createMemoryBucket();
    await writeCategoryQueue(bucket, [await waiting('FIXTURE EMPLOYER 1')]);
    const page = await storedEntry(bucket, 'Council members are paid $52,941 per year.');
    await writeQueue(bucket, [page]);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    ai.script(customIdFor(page), { kind: 'findings', findings: [] });
    const { log, lines } = captureLogger();
    const ctx = withEnv(fixtureContext(bucket, { log, runId: 'submit-1' }), {
      AI_DONORS_BUDGET_USD: 0,
    });
    const submit = donorCommand(ai, true);
    expect(await submit.run(ctx, parseArgs(['ai-submit', '--kind', 'donor']), null)).toBe(0);
    const month = ledgerMonth(FIXTURE_NOW);
    expect(await bucket.head(`ai-ledger/${month}/donors-stopped.json`)).not.toBeNull();
    expect(await readStopped(bucket, month)).toBeNull();
    expect(ai.batches).toEqual([]);
    expect((await readCategoryQueue(bucket)).map((entry) => entry.batch_id)).toEqual([null]);
    expect(lines.find((line) => line.parsed.event === 'donor_submit.done')?.parsed).toMatchObject({
      stopped: 'donors_exhausted',
    });

    // The page queue goes on under the same month.
    expect(await submit.run(ctx, parseArgs(['ai-submit']), null)).toBe(0);
    expect(ai.batches.map((batch) => batch.customIds)).toEqual([[customIdFor(page)]]);
    expect(await readQueue(bucket)).toEqual([]);

    // A later donor run stops at the file before any reservation.
    lines.length = 0;
    expect(await submit.run(ctx, parseArgs(['ai-submit', '--kind', 'donor']), null)).toBe(0);
    expect(
      lines.find((line) => line.parsed.event === 'donor_submit.stopped')?.parsed,
    ).toMatchObject({ reason: 'donors_exhausted' });
    expect(ai.batches).toHaveLength(1);
  });
});

describe('ai-submit --kind summary', () => {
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

  function summaryCommand(ai: AiClient | null, summaries: () => Promise<MeasureSource>) {
    const found = aiCommands({ aiFor: () => ai, summaries }).find((c) => c.name === 'ai-submit');
    if (found === undefined) throw new Error('no ai-submit command');
    return found;
  }

  it('without the key, then without AI_SUMMARY_BUDGET_USD, it skips before any bucket call', async () => {
    for (const [env, reason] of [
      [{ ANTHROPIC_API_KEY: null, AI_SUMMARY_BUDGET_USD: 3 }, 'no_key'],
      [{ AI_SUMMARY_BUDGET_USD: null }, 'no_summary_budget'],
    ] as const) {
      const { bucket, calls } = watchedBucket(createMemoryBucket());
      const aiCalls: string[] = [];
      const { log, lines } = captureLogger();
      const ctx = withEnv(fixtureContext(bucket, { log }), env);
      lines.length = 0;
      const exit = await summaryCommand(refusingAi(aiCalls), () =>
        Promise.reject(new Error('never read')),
      ).run(ctx, parseArgs(['ai-submit', '--kind', 'summary']), null);
      expect(exit).toBe(0);
      expect(lines.map((line) => line.parsed)).toEqual([
        expect.objectContaining({
          event: 'ai.skipped',
          command: 'ai-submit --kind summary',
          reason,
        }),
      ]);
      expect(calls).toEqual([]);
      expect(aiCalls).toEqual([]);
    }
  });

  it('the summary kind reserves on its line', async () => {
    const bucket = createMemoryBucket();
    const ctx = withEnv(fixtureContext(bucket), { AI_SUMMARY_BUDGET_USD: 3 });
    await runSummariesDue(ctx, { source: () => Promise.resolve(SOURCE) });
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    for (const pair of currentPairs(SOURCE)) {
      ai.script(`P${pair.hash.slice(0, 40)}`, { kind: 'json', value: { sentences: [] } });
    }
    const exit = await summaryCommand(ai, () => Promise.resolve(SOURCE)).run(
      ctx,
      parseArgs(['ai-submit', '--kind', 'summary']),
      null,
    );
    expect(exit).toBe(0);
    expect(ai.batches).toHaveLength(1);
    const month = ledgerMonth(FIXTURE_NOW);
    const entries = (await readLedgerObjects(bucket, month)).flatMap((o) => o.entries);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((entry) => entry.line === 'summaries')).toBe(true);
    // The run has the sub-cap, so the summaries total is written beside the month total.
    expect(await bucket.head(aiSummariesTotalKey(month))).not.toBeNull();
    expect(await readSummaryQueue(bucket)).toEqual([]);
  });

  it('a refusal on the summaries line leaves the label submission running', async () => {
    const bucket = createMemoryBucket();
    const ctx = withEnv(labelContext(bucket), { AI_SUMMARY_BUDGET_USD: 0 });
    await runSummariesDue(ctx, { source: () => Promise.resolve(SOURCE) });
    const labels = new FixtureLabels();
    const sha = await labels.addMeasure(bucket, fixtureLabelMeasure());
    const entry = labelEntry('label_a', sha);
    await writeLabelQueue(bucket, [entry]);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    ai.script(customIdForLabel(entry), { kind: 'json', value: {} });
    const exit = await summaryCommand(ai, () => Promise.resolve(SOURCE)).run(
      ctx,
      parseArgs(['ai-submit', '--kind', 'summary']),
      null,
    );
    expect(exit).toBe(0);
    const month = ledgerMonth(FIXTURE_NOW);
    expect(await readSummariesStopped(bucket, month)).toMatchObject({
      reason: 'summaries_exhausted',
    });
    expect(await readStopped(bucket, month)).toBeNull();
    expect(ai.batches).toEqual([]);
    expect(await readSummaryQueue(bucket)).toHaveLength(1);

    // The labels queue is submitted in the same month.
    const report = await runLabelSubmit(ctx, submitDeps(labels, ai));
    expect(report).toMatchObject({ reserved: 1, stopped: null });
    expect(ai.batches.map((batch) => batch.customIds)).toEqual([[customIdForLabel(entry)]]);
  });
});
