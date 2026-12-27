import type { ScreeningClient, ScreeningClientOptions } from '@citizenrun/ai';
import { createLogger } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { testWorkerEnv } from '../testing/env.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import { createWorkerAi } from './ai.ts';
import { workerUserAgent } from './outbound-fetch.ts';

const FIXTURE_KEY = 'sk-ant-fixture-000000000000000000';
const SECOND_KEY = 'sk-ant-fixture-000000000000000002';

function capturingLogger(): { logger: ReturnType<typeof createLogger>; lines: string[] } {
  const lines: string[] = [];
  return {
    lines,
    logger: createLogger({ service: 'worker', level: 'debug', sink: (line) => lines.push(line) }),
  };
}

function recordingCreate(): {
  create: (options: ScreeningClientOptions) => ScreeningClient;
  calls: ScreeningClientOptions[];
} {
  const calls: ScreeningClientOptions[] = [];
  return {
    calls,
    create: (options) => {
      calls.push(options);
      return new FakeAi();
    },
  };
}

function aiClientLines(lines: readonly string[]): Record<string, unknown>[] {
  return lines
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((line) => line.event === 'ai.client');
}

describe('the worker AI client', () => {
  it('no key, no client', () => {
    const { logger, lines } = capturingLogger();
    const recording = recordingCreate();
    expect(createWorkerAi(testWorkerEnv(), logger, { create: recording.create })).toBeNull();
    expect(recording.calls).toEqual([]);
    expect(aiClientLines(lines)).toEqual([expect.objectContaining({ mode: 'none' })]);
  });

  it('a key builds the client from configuration alone', () => {
    const { logger, lines } = capturingLogger();
    const recording = recordingCreate();
    const env = testWorkerEnv({ ANTHROPIC_API_KEY: FIXTURE_KEY, AI_BUDGET_USD: '8' });
    const client = createWorkerAi(env, logger, { create: recording.create });
    expect(client).toBeInstanceOf(FakeAi);
    expect(recording.calls).toEqual([
      { apiKey: FIXTURE_KEY, userAgent: workerUserAgent(), timeoutMs: 10_000 },
    ]);
    expect(aiClientLines(lines)).toEqual([expect.objectContaining({ mode: 'anthropic' })]);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).not.toContain(FIXTURE_KEY);
    }
  });

  it('a second key is passed on with its order, and a resting key is logged as 1 or 2', () => {
    const { logger, lines } = capturingLogger();
    const recording = recordingCreate();
    const env = testWorkerEnv({
      ANTHROPIC_API_KEY: FIXTURE_KEY,
      ANTHROPIC_API_KEY_2: SECOND_KEY,
      AI_KEY_ORDER: '2,1',
      AI_BUDGET_USD: '8',
    });
    expect(createWorkerAi(env, logger, { create: recording.create })).toBeInstanceOf(FakeAi);
    expect(recording.calls).toHaveLength(1);
    expect(recording.calls[0]).toMatchObject({
      apiKey: FIXTURE_KEY,
      secondApiKey: SECOND_KEY,
      keyOrder: [2, 1],
      timeoutMs: 10_000,
    });
    expect(aiClientLines(lines)).toEqual([
      expect.objectContaining({ mode: 'anthropic', keys: 2, first: 2 }),
    ]);

    recording.calls[0]?.onKeyRest?.({ key: 2, reason: 'credit_balance' });
    recording.calls[0]?.onKeyRejected?.(2);
    const resting = lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line.event === 'ai.key_resting');
    expect(resting).toEqual([
      expect.objectContaining({ level: 'warn', key: 2, reason: 'credit_balance' }),
    ]);
    const rejected = lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line.event === 'ai.key_rejected');
    expect(rejected).toEqual([expect.objectContaining({ level: 'warn', key: 2 })]);
    for (const line of lines) {
      expect(line).not.toContain(FIXTURE_KEY);
      expect(line).not.toContain(SECOND_KEY);
      expect(line).not.toContain('sk-ant');
    }
  });

  it('a second key equal to the first counts as none', () => {
    const { logger, lines } = capturingLogger();
    const recording = recordingCreate();
    const env = testWorkerEnv({
      ANTHROPIC_API_KEY: FIXTURE_KEY,
      ANTHROPIC_API_KEY_2: FIXTURE_KEY,
      AI_KEY_ORDER: '2,1',
      AI_BUDGET_USD: '8',
    });
    createWorkerAi(env, logger, { create: recording.create });
    expect(recording.calls).toHaveLength(1);
    for (const option of ['secondApiKey', 'keyOrder', 'onKeyRest', 'onKeyRejected']) {
      expect(recording.calls[0]).not.toHaveProperty(option);
    }
    const [started] = aiClientLines(lines);
    expect(started).toMatchObject({ mode: 'anthropic' });
    expect(started).not.toHaveProperty('keys');
  });

  it('the real client is built when no factory is given', () => {
    const { logger } = capturingLogger();
    const env = testWorkerEnv({ ANTHROPIC_API_KEY: FIXTURE_KEY, AI_BUDGET_USD: '8' });
    const client = createWorkerAi(env, logger);
    expect(client).not.toBeNull();
    expect(client?.model).toBe(new FakeAi().model);
  });
});
