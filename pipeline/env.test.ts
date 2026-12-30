import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AI_SHARE_USD, SUMMARY_BUDGET_MAX_USD } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import {
  DONORS_BUDGET_MAX_USD,
  EXA_DAILY_BUDGET_USD_DEFAULT,
  EXA_DAILY_BUDGET_USD_MAX,
  EXA_MAX_DOLLARS_PER_RUN_DEFAULT,
  EXA_MAX_DOLLARS_PER_RUN_MAX,
  EXA_MAX_REQUESTS_PER_RUN_DEFAULT,
  EXA_MAX_REQUESTS_PER_RUN_MAX,
  EXA_MONTHLY_BUDGET_USD_DEFAULT,
  EXA_MONTHLY_BUDGET_USD_MAX,
  EnvError,
  LABELS_BUDGET_MAX_USD,
  MINUTES_BUDGET_DEFAULT_USD,
  MINUTES_BUDGET_MAX_USD,
  PipelineEnvSchema,
  loadEnv,
} from './env.ts';
import { aiCommands } from './extract/commands.ts';
import { fixtureContext } from './extract/queue.fixtures.ts';
import { parseArgs } from './lib/args.ts';
import { DAILY_CAP } from './lib/fetch/host-lock.ts';
import { captureLogger } from './testing/capture-log.ts';
import { FakeAi } from './testing/fakes/ai.ts';
import { createMemoryBucket } from './testing/memory-bucket.ts';

const BASE: Readonly<Record<string, string>> = {
  DATA_BUCKET: 'fixture-bucket',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture-access-id',
  DATA_SECRET_ACCESS_KEY: 'fixture-secret-value',
};

function readExample(): Record<string, string> {
  const text = readFileSync(join(import.meta.dirname, '.env.example'), 'utf8');
  const values: Record<string, string> = {};
  for (const line of text.split('\n')) {
    if (line.trim() === '' || line.startsWith('#')) {
      continue;
    }
    const equals = line.indexOf('=');
    values[line.slice(0, equals)] = line.slice(equals + 1);
  }
  return values;
}

function missingLines(
  lines: readonly { raw: string; parsed: Record<string, unknown> }[],
  variable = 'FEC_API_KEY',
) {
  return lines.filter(
    (line) => line.parsed.event === 'env.input_missing' && line.parsed.variable === variable,
  );
}

function envErrorMessage(attempt: () => unknown): string {
  try {
    attempt();
  } catch (error) {
    expect(error).toBeInstanceOf(EnvError);
    return error instanceof Error ? error.message : '';
  }
  return '';
}

describe('loadEnv', () => {
  it('the schema has no DATABASE_URL', () => {
    const names = Object.keys(PipelineEnvSchema.shape);
    expect(names).toContain('DATA_BUCKET');
    expect(names.filter((name) => /DATABASE|MEDIA_|BACKUPS_|LEGAL_/.test(name))).toEqual([]);
  });

  it('parses the local example', () => {
    const { log } = captureLogger();
    const env = loadEnv(readExample(), log);
    expect(env.S3_FORCE_PATH_STYLE).toBe(true);
    expect(env.DATA_BUCKET).toBe('data');
    expect(env.LOG_LEVEL).toBe('debug');
    expect(env.FEC_API_KEY).toBeNull();
    expect(env.ANTHROPIC_API_KEY).toBeNull();
    expect(env.AI_BUDGET_USD).toBe(42);
    expect(env.AI_LABELS_BUDGET_USD).toBe(5);
    expect(env.AI_DONORS_BUDGET_USD).toBe(10);
    expect(env.AI_SUMMARY_BUDGET_USD).toBe(3);
  });

  it('AI_SUMMARY_BUDGET_USD parses 3 and 10, refuses 11 naming the variable, unset is null', () => {
    const { log } = captureLogger();
    expect(SUMMARY_BUDGET_MAX_USD).toBe(10);
    expect(loadEnv({ ...BASE, AI_SUMMARY_BUDGET_USD: '3' }, log).AI_SUMMARY_BUDGET_USD).toBe(3);
    expect(loadEnv({ ...BASE, AI_SUMMARY_BUDGET_USD: '10' }, log).AI_SUMMARY_BUDGET_USD).toBe(10);
    expect(loadEnv({ ...BASE, AI_SUMMARY_BUDGET_USD: '2.5' }, log).AI_SUMMARY_BUDGET_USD).toBe(2.5);
    for (const value of ['11', '10.01', '100', '-1', 'three']) {
      const message = envErrorMessage(() =>
        loadEnv({ ...BASE, AI_SUMMARY_BUDGET_USD: value }, log),
      );
      expect(message).toContain('AI_SUMMARY_BUDGET_USD');
    }
    expect(loadEnv(BASE, log).AI_SUMMARY_BUDGET_USD).toBeNull();
    expect(loadEnv({ ...BASE, AI_SUMMARY_BUDGET_USD: '' }, log).AI_SUMMARY_BUDGET_USD).toBeNull();
    const above = envErrorMessage(() =>
      loadEnv({ ...BASE, AI_BUDGET_USD: '2', AI_SUMMARY_BUDGET_USD: '3' }, log),
    );
    expect(above).toContain('AI_SUMMARY_BUDGET_USD');
  });

  it('FEC_API_KEY unset is null and logged once', () => {
    const { log, lines } = captureLogger();
    const env = loadEnv(BASE, log);
    expect(env.FEC_API_KEY).toBeNull();
    const missing = missingLines(lines);
    expect(missing).toHaveLength(1);
    expect(missing[0]?.parsed).toMatchObject({
      level: 'warn',
      variable: 'FEC_API_KEY',
      ownerInput: 'OI-datagov-key',
    });
    for (const value of Object.values(BASE)) {
      expect(missing[0]?.raw).not.toContain(value);
    }
  });

  it('FEC_API_KEY set turns the path on', () => {
    const { log, lines } = captureLogger();
    const env = loadEnv({ ...BASE, FEC_API_KEY: 'fixture-fec-key' }, log);
    expect(env.FEC_API_KEY).toBe('fixture-fec-key');
    expect(missingLines(lines)).toEqual([]);
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('fixture-fec-key');
  });

  it('empty FEC_API_KEY counts as unset', () => {
    const { log, lines } = captureLogger();
    expect(loadEnv({ ...BASE, FEC_API_KEY: '' }, log).FEC_API_KEY).toBeNull();
    expect(missingLines(lines)).toHaveLength(1);
  });

  it('a missing DATA_BUCKET fails naming it', () => {
    const { log } = captureLogger();
    const source = { ...BASE, DATA_BUCKET: undefined };
    const attempt = (): unknown => loadEnv(source, log);
    expect(attempt).toThrow(EnvError);
    let message = '';
    try {
      attempt();
    } catch (error) {
      message = error instanceof Error ? error.message : '';
    }
    expect(message).toContain('DATA_BUCKET');
    for (const value of Object.values(BASE)) {
      expect(message).not.toContain(value);
    }
  });

  it('a bad endpoint fails naming it and never its value', () => {
    const { log } = captureLogger();
    expect(() => loadEnv({ ...BASE, DATA_ENDPOINT: 'ftp://fixture-host' }, log)).toThrow(
      /DATA_ENDPOINT/,
    );
    expect(() => loadEnv({ ...BASE, PIPELINE_RUN_ID: 'has spaces' }, log)).toThrow(
      /PIPELINE_RUN_ID/,
    );
  });

  it('PIPELINE_SCRATCH_URL unset or empty is null', () => {
    const { log } = captureLogger();
    expect(loadEnv(BASE, log).PIPELINE_SCRATCH_URL).toBeNull();
    expect(loadEnv({ ...BASE, PIPELINE_SCRATCH_URL: '' }, log).PIPELINE_SCRATCH_URL).toBeNull();
    expect(loadEnv(readExample(), log).PIPELINE_SCRATCH_URL).toBeNull();
  });

  it('PIPELINE_SCRATCH_URL set is kept', () => {
    const { log } = captureLogger();
    for (const url of [
      'postgresql://fixture:fixture@127.0.0.1:55432/postgres',
      'postgres://fixture:fixture@localhost:5432/postgres',
    ]) {
      expect(loadEnv({ ...BASE, PIPELINE_SCRATCH_URL: url }, log).PIPELINE_SCRATCH_URL).toBe(url);
    }
  });

  it('a bad PIPELINE_SCRATCH_URL fails naming it and never its value', () => {
    const { log } = captureLogger();
    for (const value of [
      'http://fixture-scratch-host/postgres',
      'not a url',
      `postgresql://fixture@localhost/${'x'.repeat(520)}`,
    ]) {
      let message = '';
      try {
        loadEnv({ ...BASE, PIPELINE_SCRATCH_URL: value }, log);
      } catch (error) {
        expect(error).toBeInstanceOf(EnvError);
        message = error instanceof Error ? error.message : '';
      }
      expect(message).toContain('PIPELINE_SCRATCH_URL');
      expect(message).not.toContain(value);
    }
  });

  it('CI=true sets isCi', () => {
    const { log } = captureLogger();
    expect(loadEnv({ ...BASE, CI: 'true' }, log).isCi).toBe(true);
    expect(loadEnv({ ...BASE, CI: '1' }, log).isCi).toBe(false);
    expect(loadEnv(BASE, log).isCi).toBe(false);
  });

  it('defaults', () => {
    const { log } = captureLogger();
    const env = loadEnv(BASE, log);
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.S3_FORCE_PATH_STYLE).toBe(false);
    expect(env.PIPELINE_RUN_ID).toBeNull();
    expect(Object.isFrozen(env)).toBe(true);
  });

  it('ANTHROPIC_API_KEY unset is null and logged once', () => {
    const { log, lines } = captureLogger();
    const env = loadEnv(BASE, log);
    expect(env.ANTHROPIC_API_KEY).toBeNull();
    const missing = missingLines(lines, 'ANTHROPIC_API_KEY');
    expect(missing).toHaveLength(1);
    expect(missing[0]?.parsed).toMatchObject({
      level: 'warn',
      variable: 'ANTHROPIC_API_KEY',
      ownerInput: 'OI-anthropic-workspaces',
    });
    expect(Object.keys(missing[0]?.parsed ?? {}).sort()).toEqual(
      ['event', 'level', 'ownerInput', 'service', 'time', 'variable'].sort(),
    );
    for (const value of Object.values(BASE)) {
      expect(missing[0]?.raw).not.toContain(value);
    }
  });

  it('an empty key counts as unset', () => {
    const { log, lines } = captureLogger();
    expect(loadEnv({ ...BASE, ANTHROPIC_API_KEY: '' }, log).ANTHROPIC_API_KEY).toBeNull();
    expect(missingLines(lines, 'ANTHROPIC_API_KEY')).toHaveLength(1);
  });

  it('a set key is returned and not logged', () => {
    const { log, lines } = captureLogger();
    const env = loadEnv({ ...BASE, ANTHROPIC_API_KEY: 'fixture-ai-key' }, log);
    expect(env.ANTHROPIC_API_KEY).toBe('fixture-ai-key');
    expect(missingLines(lines, 'ANTHROPIC_API_KEY')).toEqual([]);
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('fixture-ai-key');
  });

  it('a key longer than 512 characters fails naming the variable and never its value', () => {
    const { log } = captureLogger();
    const value = 'k'.repeat(513);
    const message = envErrorMessage(() => loadEnv({ ...BASE, ANTHROPIC_API_KEY: value }, log));
    expect(message).toContain('ANTHROPIC_API_KEY');
    expect(message).not.toContain(value);
  });

  it('ANTHROPIC_API_KEY_2, AI_KEY_1_BUDGET_USD, AI_KEY_2_BUDGET_USD, and AI_KEY_ORDER are optional and validated', () => {
    const { log, lines } = captureLogger();
    const unset = loadEnv(BASE, log);
    expect(unset.ANTHROPIC_API_KEY_2).toBeNull();
    expect(unset.AI_KEY_1_BUDGET_USD).toBeNull();
    expect(unset.AI_KEY_2_BUDGET_USD).toBeNull();
    expect(unset.AI_KEY_ORDER).toBeUndefined();
    expect(missingLines(lines, 'ANTHROPIC_API_KEY_2')).toEqual([]);

    const both = loadEnv(
      {
        ...BASE,
        ANTHROPIC_API_KEY: 'fixture-api-key-1',
        ANTHROPIC_API_KEY_2: 'fixture-api-key-2',
        AI_KEY_1_BUDGET_USD: '0',
        AI_KEY_2_BUDGET_USD: '185.5',
        AI_KEY_ORDER: '2,1',
      },
      log,
    );
    expect(both.ANTHROPIC_API_KEY_2).toBe('fixture-api-key-2');
    expect(both.AI_KEY_1_BUDGET_USD).toBe(0);
    expect(both.AI_KEY_2_BUDGET_USD).toBe(185.5);
    expect(both.AI_KEY_ORDER).toEqual([2, 1]);
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('fixture-api-key-2');

    expect(envErrorMessage(() => loadEnv({ ...BASE, AI_KEY_1_BUDGET_USD: '501' }, log))).toContain(
      'AI_KEY_1_BUDGET_USD',
    );
    expect(envErrorMessage(() => loadEnv({ ...BASE, AI_KEY_2_BUDGET_USD: '-1' }, log))).toContain(
      'AI_KEY_2_BUDGET_USD',
    );
    expect(envErrorMessage(() => loadEnv({ ...BASE, AI_KEY_ORDER: '3,1' }, log))).toContain(
      'AI_KEY_ORDER',
    );
  });

  it('AI_BUDGET_USD parses 500, 72, 42 and 41.5', () => {
    const { log } = captureLogger();
    expect(loadEnv({ ...BASE, AI_BUDGET_USD: '500' }, log).AI_BUDGET_USD).toBe(500);
    expect(loadEnv({ ...BASE, AI_BUDGET_USD: '72' }, log).AI_BUDGET_USD).toBe(72);
    expect(loadEnv({ ...BASE, AI_BUDGET_USD: '73' }, log).AI_BUDGET_USD).toBe(73);
    expect(loadEnv({ ...BASE, AI_BUDGET_USD: '42' }, log).AI_BUDGET_USD).toBe(42);
    expect(loadEnv({ ...BASE, AI_BUDGET_USD: '41.5' }, log).AI_BUDGET_USD).toBe(41.5);
    expect(loadEnv({ ...BASE, AI_BUDGET_USD: '0.01' }, log).AI_BUDGET_USD).toBe(0.01);
  });

  it('AI_BUDGET_USD above the pipeline share of 500 fails naming the variable', () => {
    const { log } = captureLogger();
    for (const value of ['500.01', '501', '1000', '4.123', '-1', 'forty']) {
      const message = envErrorMessage(() => loadEnv({ ...BASE, AI_BUDGET_USD: value }, log));
      expect(message).toContain('AI_BUDGET_USD');
      expect(message).not.toContain(value);
    }
  });

  it('crawl-style use needs no budget', () => {
    const { log } = captureLogger();
    const env = loadEnv(BASE, log);
    expect(env.AI_BUDGET_USD).toBeNull();
    expect(env.ANTHROPIC_API_KEY).toBeNull();
    expect(loadEnv({ ...BASE, AI_BUDGET_USD: '' }, log).AI_BUDGET_USD).toBeNull();
  });

  it('AI_LABELS_BUDGET_USD parses 5 and 0 and 14.5 and 15 and 29.5 and 30 and 99.99', () => {
    const { log } = captureLogger();
    expect(loadEnv({ ...BASE, AI_LABELS_BUDGET_USD: '5' }, log).AI_LABELS_BUDGET_USD).toBe(5);
    expect(loadEnv({ ...BASE, AI_LABELS_BUDGET_USD: '0' }, log).AI_LABELS_BUDGET_USD).toBe(0);
    expect(loadEnv({ ...BASE, AI_LABELS_BUDGET_USD: '14.5' }, log).AI_LABELS_BUDGET_USD).toBe(14.5);
    expect(loadEnv({ ...BASE, AI_LABELS_BUDGET_USD: '15' }, log).AI_LABELS_BUDGET_USD).toBe(15);
    expect(loadEnv({ ...BASE, AI_LABELS_BUDGET_USD: '29.5' }, log).AI_LABELS_BUDGET_USD).toBe(29.5);
    expect(loadEnv({ ...BASE, AI_LABELS_BUDGET_USD: '30' }, log).AI_LABELS_BUDGET_USD).toBe(30);
    expect(loadEnv({ ...BASE, AI_LABELS_BUDGET_USD: '99.99' }, log).AI_LABELS_BUDGET_USD).toBe(
      99.99,
    );
  });

  it('AI_LABELS_BUDGET_USD of 101 fails naming the variable', () => {
    const { log } = captureLogger();
    for (const value of ['101', '100.01', '1000', '4.125', '-1', 'five']) {
      const message = envErrorMessage(() => loadEnv({ ...BASE, AI_LABELS_BUDGET_USD: value }, log));
      expect(message).toContain('AI_LABELS_BUDGET_USD');
      expect(message).not.toContain(value);
    }
  });

  it('the labels cap is 100 and the pipeline share holds it with the page share', () => {
    expect(LABELS_BUDGET_MAX_USD).toBe(100);
    expect(AI_SHARE_USD.pipeline).toBeGreaterThanOrEqual(LABELS_BUDGET_MAX_USD + 42);
    expect(AI_SHARE_USD.screening).toBe(8);
  });

  it('AI_MINUTES_BUDGET_USD is 10 when unset, accepts 0 to 200, and stays within AI_BUDGET_USD', () => {
    const { log } = captureLogger();
    expect(MINUTES_BUDGET_DEFAULT_USD).toBe(10);
    expect(MINUTES_BUDGET_MAX_USD).toBe(200);
    expect(loadEnv(BASE, log).AI_MINUTES_BUDGET_USD).toBe(10);
    expect(loadEnv({ ...BASE, AI_MINUTES_BUDGET_USD: '' }, log).AI_MINUTES_BUDGET_USD).toBe(10);
    expect(loadEnv(readExample(), log).AI_MINUTES_BUDGET_USD).toBe(10);
    expect(loadEnv({ ...BASE, AI_MINUTES_BUDGET_USD: '0' }, log).AI_MINUTES_BUDGET_USD).toBe(0);
    expect(loadEnv({ ...BASE, AI_MINUTES_BUDGET_USD: '12.5' }, log).AI_MINUTES_BUDGET_USD).toBe(
      12.5,
    );
    expect(loadEnv({ ...BASE, AI_MINUTES_BUDGET_USD: '200' }, log).AI_MINUTES_BUDGET_USD).toBe(200);
    for (const value of ['200.01', '201', '-1', 'ten']) {
      const message = envErrorMessage(() =>
        loadEnv({ ...BASE, AI_MINUTES_BUDGET_USD: value }, log),
      );
      expect(message).toContain('AI_MINUTES_BUDGET_USD');
    }
    const above = envErrorMessage(() =>
      loadEnv({ ...BASE, AI_BUDGET_USD: '42', AI_MINUTES_BUDGET_USD: '43' }, log),
    );
    expect(above).toContain('AI_MINUTES_BUDGET_USD');
    expect(
      loadEnv({ ...BASE, AI_BUDGET_USD: '42', AI_MINUTES_BUDGET_USD: '42' }, log)
        .AI_MINUTES_BUDGET_USD,
    ).toBe(42);
  });

  it('AI_LABELS_BUDGET_USD accepts 60 and 100, and refuses 101', () => {
    const { log } = captureLogger();
    expect(loadEnv({ ...BASE, AI_LABELS_BUDGET_USD: '60' }, log).AI_LABELS_BUDGET_USD).toBe(60);
    expect(loadEnv({ ...BASE, AI_LABELS_BUDGET_USD: '100' }, log).AI_LABELS_BUDGET_USD).toBe(
      LABELS_BUDGET_MAX_USD,
    );
    const budget = String(AI_SHARE_USD.pipeline);
    const both = loadEnv({ ...BASE, AI_BUDGET_USD: budget, AI_LABELS_BUDGET_USD: '100' }, log);
    expect(both.AI_LABELS_BUDGET_USD).toBe(100);
    expect(both.AI_BUDGET_USD).toBe(AI_SHARE_USD.pipeline);
    const message = envErrorMessage(() =>
      loadEnv({ ...BASE, AI_BUDGET_USD: budget, AI_LABELS_BUDGET_USD: '101' }, log),
    );
    expect(message).toContain('AI_LABELS_BUDGET_USD');
    expect(message).not.toContain('101');
  });

  it('AI_LABELS_BUDGET_USD above a set AI_BUDGET_USD is refused naming the labels variable', () => {
    const { log, lines } = captureLogger();
    for (const [budget, labels] of [
      ['42', '60'],
      ['50', '50.01'],
      ['0', '5'],
    ] as const) {
      const message = envErrorMessage(() =>
        loadEnv({ ...BASE, AI_BUDGET_USD: budget, AI_LABELS_BUDGET_USD: labels }, log),
      );
      expect(message).toContain('AI_LABELS_BUDGET_USD');
      expect(message).not.toContain(labels);
    }
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('50.01');
    const equal = loadEnv({ ...BASE, AI_BUDGET_USD: '60', AI_LABELS_BUDGET_USD: '60' }, log);
    expect(equal.AI_LABELS_BUDGET_USD).toBe(60);
    expect(equal.AI_BUDGET_USD).toBe(60);
  });

  it('AI_BUDGET_USD at the new share is accepted and above it refused', () => {
    const { log } = captureLogger();
    const share = AI_SHARE_USD.pipeline;
    expect(loadEnv({ ...BASE, AI_BUDGET_USD: String(share) }, log).AI_BUDGET_USD).toBe(share);
    expect(loadEnv({ ...BASE, AI_BUDGET_USD: '142' }, log).AI_BUDGET_USD).toBe(142);
    for (const value of [`${String(share)}.01`, String(share + 1)]) {
      const message = envErrorMessage(() => loadEnv({ ...BASE, AI_BUDGET_USD: value }, log));
      expect(message).toContain('AI_BUDGET_USD');
      expect(message).not.toContain(value);
    }
  });

  it('AI_LABELS_BUDGET_USD unset is null and loadEnv succeeds', () => {
    const { log } = captureLogger();
    expect(loadEnv(BASE, log).AI_LABELS_BUDGET_USD).toBeNull();
    expect(loadEnv({ ...BASE, AI_LABELS_BUDGET_USD: '' }, log).AI_LABELS_BUDGET_USD).toBeNull();
  });

  it('AI_DONORS_BUDGET_USD: 50 parses and 50.01 fails', () => {
    const { log, lines } = captureLogger();
    expect(DONORS_BUDGET_MAX_USD).toBe(50);
    expect(loadEnv({ ...BASE, AI_DONORS_BUDGET_USD: '50' }, log).AI_DONORS_BUDGET_USD).toBe(50);
    expect(loadEnv({ ...BASE, AI_DONORS_BUDGET_USD: '0' }, log).AI_DONORS_BUDGET_USD).toBe(0);
    expect(loadEnv({ ...BASE, AI_DONORS_BUDGET_USD: '10' }, log).AI_DONORS_BUDGET_USD).toBe(10);
    expect(loadEnv({ ...BASE, AI_DONORS_BUDGET_USD: '49.99' }, log).AI_DONORS_BUDGET_USD).toBe(
      49.99,
    );
    for (const value of ['50.01', '51', '100', '-1', '10.125', 'ten']) {
      const message = envErrorMessage(() => loadEnv({ ...BASE, AI_DONORS_BUDGET_USD: value }, log));
      expect(message, value).toContain('AI_DONORS_BUDGET_USD');
      expect(message, value).not.toContain(value);
    }
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('50.01');
  });

  it('AI_DONORS_BUDGET_USD unset is null', () => {
    const { log } = captureLogger();
    expect(loadEnv(BASE, log).AI_DONORS_BUDGET_USD).toBeNull();
    expect(loadEnv({ ...BASE, AI_DONORS_BUDGET_USD: '' }, log).AI_DONORS_BUDGET_USD).toBeNull();
    // The labels sub-cap does not stand in for it, nor it for the labels sub-cap.
    const labelsOnly = loadEnv({ ...BASE, AI_LABELS_BUDGET_USD: '5' }, log);
    expect(labelsOnly.AI_DONORS_BUDGET_USD).toBeNull();
    const donorsOnly = loadEnv({ ...BASE, AI_DONORS_BUDGET_USD: '10' }, log);
    expect(donorsOnly.AI_LABELS_BUDGET_USD).toBeNull();
  });

  it('FEC_API_KEY of DEMO_KEY fails naming the variable and not the value', () => {
    const { log, lines } = captureLogger();
    const message = envErrorMessage(() => loadEnv({ ...BASE, FEC_API_KEY: 'DEMO_KEY' }, log));
    expect(message).toContain('FEC_API_KEY');
    expect(message).not.toContain('DEMO_KEY');
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('DEMO_KEY');
    // Any other key is accepted.
    expect(loadEnv({ ...BASE, FEC_API_KEY: 'fixture-demo-key' }, log).FEC_API_KEY).toBe(
      'fixture-demo-key',
    );
  });

  it('local model variables are optional', () => {
    const { log } = captureLogger();
    const env = loadEnv(BASE, log);
    expect(env.LOCAL_LLM_ENDPOINT).toBeUndefined();
    expect(env.LOCAL_LLM_MODEL).toBeUndefined();
    // The local example leaves both commented out, so a copy of it leaves them unset.
    const example = loadEnv(readExample(), log);
    expect(example.LOCAL_LLM_ENDPOINT).toBeUndefined();
    expect(example.LOCAL_LLM_MODEL).toBeUndefined();
    // Set, both are kept as given.
    const set = loadEnv(
      {
        ...BASE,
        LOCAL_LLM_ENDPOINT: 'http://localhost:11434/v1',
        LOCAL_LLM_MODEL: 'fixture-model',
      },
      log,
    );
    expect(set.LOCAL_LLM_ENDPOINT).toBe('http://localhost:11434/v1');
    expect(set.LOCAL_LLM_MODEL).toBe('fixture-model');
  });

  it('an endpoint must be a URL', () => {
    const { log, lines } = captureLogger();
    for (const value of ['localhost', 'ftp://localhost/v1', 'localhost:11434']) {
      const message = envErrorMessage(() => loadEnv({ ...BASE, LOCAL_LLM_ENDPOINT: value }, log));
      expect(message).toContain('LOCAL_LLM_ENDPOINT');
      expect(message).not.toContain(value);
    }
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('localhost:11434');
    const tooLong = envErrorMessage(() =>
      loadEnv({ ...BASE, LOCAL_LLM_MODEL: 'm'.repeat(101) }, log),
    );
    expect(tooLong).toContain('LOCAL_LLM_MODEL');
  });

  it('an empty value is unset', () => {
    const { log } = captureLogger();
    const env = loadEnv({ ...BASE, LOCAL_LLM_ENDPOINT: '', LOCAL_LLM_MODEL: '' }, log);
    expect(env.LOCAL_LLM_ENDPOINT).toBeUndefined();
    expect(env.LOCAL_LLM_MODEL).toBeUndefined();
  });

  it('no warning for the local model', () => {
    const { log, lines } = captureLogger();
    loadEnv(BASE, log);
    expect(missingLines(lines, 'LOCAL_LLM_ENDPOINT')).toEqual([]);
    expect(missingLines(lines, 'LOCAL_LLM_MODEL')).toEqual([]);
    const named = lines
      .filter((line) => line.parsed.event === 'env.input_missing')
      .map((line) => line.parsed.variable);
    expect(named.sort()).toEqual(['ANTHROPIC_API_KEY', 'FEC_API_KEY']);
  });

  it('the GitHub run variables are optional and not logged as missing', () => {
    const { log, lines } = captureLogger();
    const env = loadEnv(BASE, log);
    expect(env.GITHUB_WORKFLOW_REF).toBeUndefined();
    expect(env.GITHUB_JOB).toBeUndefined();
    expect(env.GITHUB_EVENT_NAME).toBeUndefined();
    expect(env.GITHUB_RUN_ATTEMPT).toBeUndefined();
    expect(missingLines(lines, 'GITHUB_WORKFLOW_REF')).toEqual([]);
  });

  it('the GitHub run variables are read when set, and the reference is never logged', () => {
    const { log, lines } = captureLogger();
    const ref = 'fixture-owner/fixture-repo/.github/workflows/pipeline-filings.yml@refs/heads/main';
    const env = loadEnv(
      {
        ...BASE,
        GITHUB_WORKFLOW_REF: ref,
        GITHUB_JOB: 'filings',
        GITHUB_EVENT_NAME: 'schedule',
        GITHUB_RUN_ATTEMPT: '2',
      },
      log,
    );
    expect(env.GITHUB_WORKFLOW_REF).toBe(ref);
    expect(env.GITHUB_JOB).toBe('filings');
    expect(env.GITHUB_EVENT_NAME).toBe('schedule');
    expect(env.GITHUB_RUN_ATTEMPT).toBe(2);
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('fixture-owner');
  });

  it('the GitHub token is GITHUB_TOKEN, else GH_TOKEN, optional and never logged', () => {
    const { log, lines } = captureLogger();
    const token = 'fixture-github-job-token-0123';
    const other = 'fixture-gh-cli-token-0123';
    expect(loadEnv(BASE, log).GITHUB_TOKEN).toBeUndefined();
    expect(loadEnv({ ...BASE, GITHUB_TOKEN: '' }, log).GITHUB_TOKEN).toBeUndefined();
    expect(loadEnv({ ...BASE, GITHUB_TOKEN: token }, log).GITHUB_TOKEN).toBe(token);
    expect(loadEnv({ ...BASE, GH_TOKEN: other }, log).GITHUB_TOKEN).toBe(other);
    expect(loadEnv({ ...BASE, GITHUB_TOKEN: token, GH_TOKEN: other }, log).GITHUB_TOKEN).toBe(
      token,
    );
    const message = envErrorMessage(() =>
      loadEnv({ ...BASE, GITHUB_TOKEN: `${token}${'x'.repeat(512)}` }, log),
    );
    expect(message).toContain('GITHUB_TOKEN');
    expect(message).not.toContain(token);
    const raw = lines.map((line) => line.raw).join('\n');
    expect(raw).not.toContain(token);
    expect(raw).not.toContain(other);
    expect(missingLines(lines, 'GITHUB_TOKEN')).toEqual([]);
  });

  it('the owner-saves folder is optional, empty in the example, and kept when set', () => {
    const { log, lines } = captureLogger();
    expect(loadEnv(BASE, log).OWNER_SAVES_DIR).toBeUndefined();
    expect(loadEnv(readExample(), log).OWNER_SAVES_DIR).toBeUndefined();
    const dir = '/fixture/owner-saves';
    expect(loadEnv({ ...BASE, OWNER_SAVES_DIR: dir }, log).OWNER_SAVES_DIR).toBe(dir);
    expect(lines.some((line) => line.parsed.variable === 'OWNER_SAVES_DIR')).toBe(false);
  });

  it('the host daily cap is unset by default, 2000 in the example, and read when set', () => {
    const { log } = captureLogger();
    expect(loadEnv(BASE, log).PIPELINE_HOST_DAILY_CAP).toBeUndefined();
    expect(
      loadEnv({ ...BASE, PIPELINE_HOST_DAILY_CAP: '' }, log).PIPELINE_HOST_DAILY_CAP,
    ).toBeUndefined();
    expect(loadEnv(readExample(), log).PIPELINE_HOST_DAILY_CAP).toBe(DAILY_CAP);
    expect(loadEnv({ ...BASE, PIPELINE_HOST_DAILY_CAP: '0' }, log).PIPELINE_HOST_DAILY_CAP).toBe(0);
    expect(loadEnv({ ...BASE, PIPELINE_HOST_DAILY_CAP: '5000' }, log).PIPELINE_HOST_DAILY_CAP).toBe(
      5000,
    );
  });

  it('a host daily cap that is not a whole number of zero or more fails naming it', () => {
    const { log } = captureLogger();
    for (const value of ['-1', 'many', '1.5', ' 10', '1e3', '9999999999']) {
      const message = envErrorMessage(() =>
        loadEnv({ ...BASE, PIPELINE_HOST_DAILY_CAP: value }, log),
      );
      expect(message).toContain('PIPELINE_HOST_DAILY_CAP');
    }
  });

  it('the browser switch is off by default and in the example, on only for 1', () => {
    const { log } = captureLogger();
    expect(loadEnv(BASE, log).PIPELINE_BROWSER).toBe(false);
    expect(loadEnv(readExample(), log).PIPELINE_BROWSER).toBe(false);
    expect(loadEnv({ ...BASE, PIPELINE_BROWSER: '' }, log).PIPELINE_BROWSER).toBe(false);
    expect(loadEnv({ ...BASE, PIPELINE_BROWSER: '1' }, log).PIPELINE_BROWSER).toBe(true);
    for (const value of ['0', 'true', 'yes', '2']) {
      const message = envErrorMessage(() => loadEnv({ ...BASE, PIPELINE_BROWSER: value }, log));
      expect(message).toContain('PIPELINE_BROWSER');
    }
  });

  it('the browser host cap is unset by default, 0 in the example, and a whole number when set', () => {
    const { log } = captureLogger();
    expect(loadEnv(BASE, log).PIPELINE_BROWSER_HOST_CAP).toBeUndefined();
    expect(loadEnv(readExample(), log).PIPELINE_BROWSER_HOST_CAP).toBe(0);
    expect(
      loadEnv({ ...BASE, PIPELINE_BROWSER_HOST_CAP: '500' }, log).PIPELINE_BROWSER_HOST_CAP,
    ).toBe(500);
    for (const value of ['-1', 'many', '1.5', '1e3', '9999999999']) {
      const message = envErrorMessage(() =>
        loadEnv({ ...BASE, PIPELINE_BROWSER_HOST_CAP: value }, log),
      );
      expect(message).toContain('PIPELINE_BROWSER_HOST_CAP');
    }
  });

  it('the Corpus Law key is optional, empty in the example, kept when set and never logged', () => {
    const { log, lines } = captureLogger();
    expect(loadEnv(BASE, log).CORPUS_LAW_KEY).toBeUndefined();
    expect(loadEnv(readExample(), log).CORPUS_LAW_KEY).toBeUndefined();
    const env = loadEnv({ ...BASE, CORPUS_LAW_KEY: 'fixture-corpus-key' }, log);
    expect(env.CORPUS_LAW_KEY).toBe('fixture-corpus-key');
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('fixture-corpus-key');
    expect(missingLines(lines, 'CORPUS_LAW_KEY')).toEqual([]);
    const message = envErrorMessage(() =>
      loadEnv({ ...BASE, CORPUS_LAW_KEY: 'k'.repeat(513) }, log),
    );
    expect(message).toContain('CORPUS_LAW_KEY');
    expect(message).not.toContain('kkkk');
  });

  it('the Open States key is optional, empty in the example, kept when set and never logged', () => {
    const { log, lines } = captureLogger();
    expect(loadEnv(BASE, log).OPENSTATES_API_KEY).toBeUndefined();
    expect(loadEnv(readExample(), log).OPENSTATES_API_KEY).toBeUndefined();
    const env = loadEnv({ ...BASE, OPENSTATES_API_KEY: 'fixture-openstates-key' }, log);
    expect(env.OPENSTATES_API_KEY).toBe('fixture-openstates-key');
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('fixture-openstates-key');
    const message = envErrorMessage(() =>
      loadEnv({ ...BASE, OPENSTATES_API_KEY: 'k'.repeat(513) }, log),
    );
    expect(message).toContain('OPENSTATES_API_KEY');
    expect(message).not.toContain('kkkk');
  });

  it('the Corpus Law monthly cap defaults to 900 and is refused above the quota', () => {
    const { log } = captureLogger();
    expect(loadEnv(BASE, log).CORPUS_LAW_MONTHLY_CAP).toBe(900);
    expect(loadEnv(readExample(), log).CORPUS_LAW_MONTHLY_CAP).toBe(900);
    expect(loadEnv({ ...BASE, CORPUS_LAW_MONTHLY_CAP: '' }, log).CORPUS_LAW_MONTHLY_CAP).toBe(900);
    expect(loadEnv({ ...BASE, CORPUS_LAW_MONTHLY_CAP: '0' }, log).CORPUS_LAW_MONTHLY_CAP).toBe(0);
    expect(loadEnv({ ...BASE, CORPUS_LAW_MONTHLY_CAP: '1000' }, log).CORPUS_LAW_MONTHLY_CAP).toBe(
      1000,
    );
    for (const value of ['1001', '-1', 'many', '1.5', '90000']) {
      const message = envErrorMessage(() =>
        loadEnv({ ...BASE, CORPUS_LAW_MONTHLY_CAP: value }, log),
      );
      expect(message).toContain('CORPUS_LAW_MONTHLY_CAP');
    }
  });

  it('a run attempt that is not a positive whole number fails naming it', () => {
    const { log } = captureLogger();
    for (const value of ['0', 'x', '1.5']) {
      const message = envErrorMessage(() => loadEnv({ ...BASE, GITHUB_RUN_ATTEMPT: value }, log));
      expect(message).toContain('GITHUB_RUN_ATTEMPT');
    }
  });

  it('Exa env variables default safely, never log EXA_API_KEY, and refuse values above ceilings', () => {
    const { log, lines } = captureLogger();
    const defaults = loadEnv(BASE, log);
    expect(defaults.EXA_API_KEY).toBeUndefined();
    expect(defaults.EXA_MAX_REQUESTS_PER_RUN).toBe(EXA_MAX_REQUESTS_PER_RUN_DEFAULT);
    expect(defaults.EXA_MAX_DOLLARS_PER_RUN).toBe(EXA_MAX_DOLLARS_PER_RUN_DEFAULT);
    expect(defaults.EXA_DAILY_BUDGET_USD).toBe(EXA_DAILY_BUDGET_USD_DEFAULT);
    expect(defaults.EXA_MONTHLY_BUDGET_USD).toBe(EXA_MONTHLY_BUDGET_USD_DEFAULT);
    expect(missingLines(lines, 'EXA_API_KEY')).toEqual([]);

    const custom = loadEnv(
      {
        ...BASE,
        EXA_API_KEY: 'fixture-exa-key-env',
        EXA_MAX_REQUESTS_PER_RUN: String(EXA_MAX_REQUESTS_PER_RUN_MAX),
        EXA_MAX_DOLLARS_PER_RUN: String(EXA_MAX_DOLLARS_PER_RUN_MAX),
        EXA_DAILY_BUDGET_USD: String(EXA_DAILY_BUDGET_USD_MAX),
        EXA_MONTHLY_BUDGET_USD: String(EXA_MONTHLY_BUDGET_USD_MAX),
      },
      log,
    );
    expect(custom.EXA_API_KEY).toBe('fixture-exa-key-env');
    expect(custom.EXA_MAX_REQUESTS_PER_RUN).toBe(250);
    expect(custom.EXA_MAX_DOLLARS_PER_RUN).toBe(2);
    expect(custom.EXA_DAILY_BUDGET_USD).toBe(5);
    expect(custom.EXA_MONTHLY_BUDGET_USD).toBe(40);
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('fixture-exa-key-env');

    expect(
      envErrorMessage(() => loadEnv({ ...BASE, EXA_MAX_REQUESTS_PER_RUN: '251' }, log)),
    ).toContain('EXA_MAX_REQUESTS_PER_RUN');
    expect(
      envErrorMessage(() => loadEnv({ ...BASE, EXA_MAX_DOLLARS_PER_RUN: '2.01' }, log)),
    ).toContain('EXA_MAX_DOLLARS_PER_RUN');
    expect(
      envErrorMessage(() => loadEnv({ ...BASE, EXA_DAILY_BUDGET_USD: '5.01' }, log)),
    ).toContain('EXA_DAILY_BUDGET_USD');
    expect(
      envErrorMessage(() => loadEnv({ ...BASE, EXA_MONTHLY_BUDGET_USD: '40.01' }, log)),
    ).toContain('EXA_MONTHLY_BUDGET_USD');
    const longKey = 'k'.repeat(513);
    const keyErr = envErrorMessage(() => loadEnv({ ...BASE, EXA_API_KEY: longKey }, log));
    expect(keyErr).toContain('EXA_API_KEY');
    expect(keyErr).not.toContain(longKey);
  });
});

// The label, screen and own-words call kinds share the labels queue and its one submit,
// `ai-submit --kind label` (PIPE-ai-label).
describe('the labels sub-cap in regular use', () => {
  function labelSubmit() {
    const submit = aiCommands({ aiFor: () => new FakeAi() }).find((c) => c.name === 'ai-submit');
    if (submit === undefined) throw new Error('no ai-submit command');
    return submit;
  }

  it('the local example holds AI_LABELS_BUDGET_USD=5 and DATA_BUCKET=data', () => {
    const example = readExample();
    expect(example['AI_LABELS_BUDGET_USD']).toBe('5');
    expect(example['DATA_BUCKET']).toBe('data');
    expect(loadEnv(example, captureLogger().log).AI_LABELS_BUDGET_USD).toBe(5);
  });

  it('a value above 100 or below 0 is refused naming the variable and not the value', () => {
    const { log, lines } = captureLogger();
    for (const value of ['100.5', '-0.5', '-5']) {
      const message = envErrorMessage(() => loadEnv({ ...BASE, AI_LABELS_BUDGET_USD: value }, log));
      expect(message).toContain('AI_LABELS_BUDGET_USD');
      expect(message).not.toContain(value);
    }
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('100.5');
  });

  it('a label submit with the key set and AI_LABELS_BUDGET_USD unset fails at start with env.invalid', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const ctx = fixtureContext(bucket, { log });
    expect(ctx.env.ANTHROPIC_API_KEY).not.toBeNull();
    expect(ctx.env.AI_LABELS_BUDGET_USD).toBeNull();
    lines.length = 0;
    const code = await labelSubmit().run(ctx, parseArgs(['ai-submit', '--kind', 'label']), null);
    expect(code).toBe(2);
    expect(lines.map((line) => line.parsed)).toContainEqual(
      expect.objectContaining({ event: 'env.invalid', variables: ['AI_LABELS_BUDGET_USD'] }),
    );
    expect(bucket.keys()).toEqual([]);
  });

  it('with the key unset a label submit skips with no_key and exits 0', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const base = fixtureContext(bucket, { log });
    const ctx = {
      ...base,
      env: { ...base.env, ANTHROPIC_API_KEY: null, AI_LABELS_BUDGET_USD: null },
    };
    lines.length = 0;
    const code = await labelSubmit().run(ctx, parseArgs(['ai-submit', '--kind', 'label']), null);
    expect(code).toBe(0);
    expect(lines.map((line) => line.parsed)).toEqual([
      expect.objectContaining({ event: 'ai.skipped', reason: 'no_key' }),
    ]);
    expect(bucket.keys()).toEqual([]);
  });
});
