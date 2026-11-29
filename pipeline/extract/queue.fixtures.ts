// Test fixtures of the extract tests: made-up `ZZ` entries, stored texts and a run context.
import { createHash } from 'node:crypto';
import {
  EXTRACT_V1_INSTRUCTIONS,
  estimateExtractionTokens,
  extractionUserText,
} from '@citizenrun/ai';
import type { ExtractionPage } from '@citizenrun/ai';
import { createLogger } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { storeText } from '../crawlers/text-store.ts';
import { loadEnv } from '../env.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { NO_FETCHER, createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import type { FindingsFile } from './findings-file.ts';
import type { QueueEntry } from './queue.ts';

export const FIXTURE_URL = 'https://fixture.example.gov/zz/council';
export const FIXTURE_NOW = new Date('2026-11-20T15:00:00.000Z');

/** A fixed 64-hex hash named by a seed. */
export function fixtureSha(seed: string): string {
  return createHash('sha256').update(`fixture:${seed}`).digest('hex');
}

/** A pass A text entry of the made-up state ZZ for one office. */
export function fixtureEntry(overrides: Partial<QueueEntry> = {}): QueueEntry {
  return {
    text_sha256: fixtureSha('page'),
    pass: 'A',
    url: FIXTURE_URL,
    state: 'ZZ',
    jurisdiction_keys: ['census:000001'],
    refs: [
      {
        ref: 'o1',
        kind: 'office',
        key: 'fixture-council',
        label: 'Council member, Fixture City, 5 seats',
      },
    ],
    fields: ['pay_amount', 'pay_period', 'seats'],
    urgency_days: 30,
    population: 1000,
    est_input_tokens: 1000,
    enqueued_at: '2026-11-19T10:00:00.000Z',
    content: 'text',
    ...overrides,
  };
}

function pageOf(entry: QueueEntry, text: string): ExtractionPage {
  return {
    url: entry.url,
    state: entry.state,
    retrievedOn: entry.enqueued_at.slice(0, 10),
    content: { kind: 'text', text },
    refs: entry.refs.map(({ ref, kind, label }) => ({ ref, kind, label })),
    fields: entry.fields,
  };
}

/**
 * A page text whose pass A request is estimated at exactly `tokens` for this entry: a fixture
 * sentence, padded. `tokens` must be even so that tokens × 2.5 characters is a whole number.
 */
export function textForTokens(entry: QueueEntry, tokens: number, seed: string): string {
  const head = `Fixture page ${seed}. The council meets monthly.\n`;
  const baseChars = EXTRACT_V1_INSTRUCTIONS.length + extractionUserText(pageOf(entry, head)).length;
  const pad = Math.floor(tokens * 2.5) - baseChars;
  if (pad < 0) {
    throw new Error('the fixture text cannot be that small');
  }
  const text = `${head}${'x'.repeat(pad)}`;
  if (estimateExtractionTokens(pageOf(entry, text)) !== tokens) {
    throw new Error('the fixture text does not reach the estimate');
  }
  return text;
}

/** Stores `text` under `cache/text/` and returns the entry for it. */
export async function storedEntry(
  bucket: DataBucket,
  text: string,
  overrides: Partial<QueueEntry> = {},
): Promise<QueueEntry> {
  const sha = await storeText(bucket, text);
  return fixtureEntry({ ...overrides, text_sha256: sha });
}

/** A quiet logger for tests that read no line. */
export function quietLog(): Logger {
  return createLogger({ service: 'pipeline', level: 'error', sink: () => undefined });
}

/** A run context over `bucket` with a fixture environment that has a key and a budget. */
export function fixtureContext(
  bucket: DataBucket,
  opts: { readonly now?: Date; readonly log?: Logger; readonly runId?: string } = {},
): RunContext {
  const log = opts.log ?? quietLog();
  const env = loadEnv(
    {
      DATA_BUCKET: 'fixture-bucket',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture-access-id',
      DATA_SECRET_ACCESS_KEY: 'fixture-secret-value',
      FEC_API_KEY: 'fixture-fec-key',
      ANTHROPIC_API_KEY: 'fixture-ai-key',
      AI_BUDGET_USD: '42',
      PIPELINE_RUN_ID: opts.runId ?? 'run-1',
    },
    log,
  );
  return createRunContext({
    env,
    now: opts.now ?? FIXTURE_NOW,
    bucket,
    fetcher: NO_FETCHER,
    log,
  });
}

/** A findings file of `entry` with the given kept findings, as collect would write it. */
export function fixtureFindingsFile(
  entry: QueueEntry,
  findings: FindingsFile['findings'] = [],
): FindingsFile {
  return {
    text_sha256: entry.text_sha256,
    pass: entry.pass,
    url: entry.url,
    state: entry.state,
    jurisdiction_keys: entry.jurisdiction_keys,
    refs: entry.refs,
    fields: entry.fields,
    content: entry.content,
    batch_id: 'msgbatch_fixture_1',
    custom_id: `${entry.text_sha256.slice(0, 40)}${entry.pass}`,
    model: 'claude-haiku-5-5',
    prompt_version: entry.pass === 'A' ? 'extract-v1' : 'second-pass-v1',
    status: 'ok',
    collected_at: '2026-11-20T16:00:00.000Z',
    findings,
    dropped: {},
  };
}
