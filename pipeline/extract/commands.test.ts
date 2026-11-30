import type { AiClient } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { EnvError } from '../env.ts';
import { parseArgs } from '../lib/args.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageMeta } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { writeOpenMarker } from './batch-files.ts';
import { aiCommands, requireAiBudget, requireLabelsBudget, skipWithoutKey } from './commands.ts';
import { customIdFor } from './prompts.ts';
import { writeQueue } from './queue.ts';
import { FIXTURE_NOW, fixtureContext, storedEntry } from './queue.fixtures.ts';
import { runSubmit } from './submit.ts';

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
    expect(meta?.files.map((file) => file.name)).toEqual(['facts', 'notices', 'holders']);
    expect(await bucket.head(bucketKeys.findings(entry.text_sha256, 'A'))).not.toBeNull();
  });
});
