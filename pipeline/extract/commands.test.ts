import { describe, expect, it } from 'vitest';
import { EnvError } from '../env.ts';
import { parseArgs } from '../lib/args.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { aiCommands, requireAiBudget, skipWithoutKey } from './commands.ts';
import { fixtureContext } from './queue.fixtures.ts';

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

  it('aiCommands gives ai-submit and ai-calibrate without a fetcher', () => {
    const commands = aiCommands({ aiFor: () => new FakeAi() });
    expect(commands.map((command) => command.name)).toEqual(['ai-submit', 'ai-calibrate']);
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
  });
});
