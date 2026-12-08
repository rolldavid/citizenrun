import type { ScreeningClient, ScreeningClientOptions } from '@citizenrun/ai';
import { createLogger } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { testWorkerEnv } from '../testing/env.ts';
import { FakeAi } from '../testing/fakes/ai.ts';
import { createWorkerAi } from './ai.ts';
import { workerUserAgent } from './outbound-fetch.ts';

const FIXTURE_KEY = 'sk-ant-fixture-000000000000000000';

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

  it('the real client is built when no factory is given', () => {
    const { logger } = capturingLogger();
    const env = testWorkerEnv({ ANTHROPIC_API_KEY: FIXTURE_KEY, AI_BUDGET_USD: '8' });
    const client = createWorkerAi(env, logger);
    expect(client).not.toBeNull();
    expect(client?.model).toBe(new FakeAi().model);
  });
});
