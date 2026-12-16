import { AI_MODEL, DONOR_PROMPT_VERSION } from '@citizenrun/ai';
import type { DonorField } from '@citizenrun/ai';
import { beforeAll, describe, expect, it } from 'vitest';
import type { BatchResultLine } from '../../extract/batch-files.ts';
import type { DonorManifest } from '../../extract/manifest.ts';
import { fixtureContext } from '../../extract/queue.fixtures.ts';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { categoryInputHash, readCategoryCache } from './cache.ts';
import { DonorCollector, groundDonorQuote } from './collect.ts';
import { readCategoryQueue, writeCategoryQueue } from './queue.ts';
import type { CategoryQueueEntry } from './queue.ts';

let files: CategoryFiles;

/** The input hash of a normalised text under the files' scheme and the current prompt. */
function fixtureHash(files: CategoryFiles, field: DonorField, text: string): string {
  return categoryInputHash(files.scheme.scheme_version, DONOR_PROMPT_VERSION, field, text);
}
let stopWords: ReadonlySet<string>;

beforeAll(async () => {
  files = await loadCategoryFiles();
  stopWords = new Set(files.rules.stop_words);
});

const USAGE = {
  inputTokens: 1000,
  outputTokens: 100,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
};
const CUSTOM_ID = `D${'a'.repeat(40)}`;

function queued(
  field: DonorField,
  text: string,
  overrides: Partial<CategoryQueueEntry> = {},
): CategoryQueueEntry {
  return {
    hash: fixtureHash(files, field, text),
    field,
    text,
    cents: 100,
    scheme_version: files.scheme.scheme_version,
    prompt_version: DONOR_PROMPT_VERSION,
    attempt: 1,
    batch_id: 'msgbatch_fake_1',
    enqueued_on: '2026-11-20',
    ...overrides,
  };
}

function manifestOf(entries: readonly CategoryQueueEntry[], schemeVersion?: string): DonorManifest {
  return {
    run_id: 'submit-1-donors',
    created_at: '2026-11-20T15:00:00.000Z',
    purpose: 'donors',
    model: AI_MODEL,
    prompt_version: DONOR_PROMPT_VERSION,
    scheme_version: schemeVersion ?? files.scheme.scheme_version,
    cache: false,
    batch_id: 'msgbatch_fake_1',
    items: [
      {
        custom_id: CUSTOM_ID,
        kind: 'donor_category',
        texts: entries.map((entry, index) => ({
          n: index + 1,
          field: entry.field,
          hash: entry.hash,
          attempt: entry.attempt,
        })),
        reserved_micro_usd: 5000,
      },
    ],
  };
}

function answer(items: readonly { n: number; code: string; quote: string }[]): BatchResultLine {
  return {
    customId: CUSTOM_ID,
    type: 'succeeded',
    outcome: {
      kind: 'end_turn',
      blocks: [{ text: JSON.stringify({ items }), citedTexts: [] }],
      usage: USAGE,
    },
  };
}

async function collectOnce(
  bucket: MemoryBucket,
  entries: readonly CategoryQueueEntry[],
  result: BatchResultLine | undefined,
  schemeVersion?: string,
) {
  const ctx = fixtureContext(bucket);
  const collector = await DonorCollector.open(ctx, files);
  const manifest = manifestOf(entries, schemeVersion);
  const item = manifest.items[0];
  if (item === undefined) throw new Error('no item');
  const settle = collector.item(manifest, item, result);
  const report = await collector.finish();
  return { settle, report };
}

describe('groundDonorQuote', () => {
  it('a quote inside the text grounds', () => {
    expect(groundDonorQuote('Fixture Hospital', 'FIXTURE HOSPITAL GROUP 1', stopWords)).toEqual({
      start: 0,
      end: 16,
    });
    expect(groundDonorQuote('hospital group', 'FIXTURE HOSPITAL GROUP 1', stopWords)).toEqual({
      start: 8,
      end: 22,
    });
  });

  it('a quote not in the text is cached ungrounded', async () => {
    expect(groundDonorQuote('Fixture Clinic', 'FIXTURE HOSPITAL GROUP 1', stopWords)).toBeNull();
    const bucket = createMemoryBucket();
    const entry = queued('employer', 'FIXTURE HOSPITAL GROUP 1');
    await writeCategoryQueue(bucket, [entry]);
    const { report } = await collectOnce(
      bucket,
      [entry],
      answer([{ n: 1, code: 'naics-622', quote: 'Fixture Clinic' }]),
    );
    expect(report).toMatchObject({ grounded: 0, ungrounded: 1 });
    expect((await readCategoryCache(bucket)).get(entry.hash)).toMatchObject({
      code: 'ungrounded',
      quote_start: null,
      quote_end: null,
    });
    expect(await readCategoryQueue(bucket)).toEqual([]);
  });

  it('a two-letter quote does not ground', () => {
    expect(groundDonorQuote('AB', 'FIXTURE AB 1', stopWords)).toBeNull();
    expect(groundDonorQuote('A B', 'FIXTURE A B 1', stopWords)).toBeNull();
  });

  it('a quote of only stop words does not ground', () => {
    expect(stopWords.has('AND')).toBe(true);
    expect(stopWords.has('THE')).toBe(true);
    expect(groundDonorQuote('and the', 'FIXTURE AND THE COMPANY', stopWords)).toBeNull();
    // Digits are not letters: a three-digit word is not enough on its own.
    expect(groundDonorQuote('123', 'FIXTURE 123', stopWords)).toBeNull();
  });
});

describe('DonorCollector', () => {
  it('a grounded code enters the cache with its offsets and leaves the queue', async () => {
    const bucket = createMemoryBucket();
    const employer = queued('employer', 'FIXTURE HOSPITAL GROUP 1');
    const occupation = queued('occupation', 'FIXTURE OCCUPATION 1');
    const other = queued('employer', 'FIXTURE EMPLOYER 9', { batch_id: null });
    await writeCategoryQueue(bucket, [employer, occupation, other]);
    const { settle, report } = await collectOnce(
      bucket,
      [employer, occupation],
      answer([
        { n: 1, code: 'naics-622', quote: 'hospital' },
        { n: 2, code: 'none', quote: '' },
      ]),
    );
    expect(settle.microUsd).toBeGreaterThan(0);
    expect(report).toMatchObject({ requests: 1, grounded: 1, none: 1, ungrounded: 0 });
    const cache = await readCategoryCache(bucket);
    expect(cache.get(employer.hash)).toEqual({
      hash: employer.hash,
      field: 'employer',
      code: 'naics-622',
      quote_start: 8,
      quote_end: 16,
      model: AI_MODEL,
      scheme_version: files.scheme.scheme_version,
      prompt_version: DONOR_PROMPT_VERSION,
      decided_on: '2026-11-20',
    });
    expect(cache.get(occupation.hash)).toMatchObject({ code: 'none', quote_start: null });
    expect(await readCategoryQueue(bucket)).toEqual([other]);
  });

  it('a refusal caches nothing', async () => {
    const bucket = createMemoryBucket();
    const entry = queued('employer', 'FIXTURE EMPLOYER 1');
    await writeCategoryQueue(bucket, [entry]);
    const refusal: BatchResultLine = {
      customId: CUSTOM_ID,
      type: 'succeeded',
      outcome: { kind: 'refusal', usage: USAGE },
    };
    const first = await collectOnce(bucket, [entry], refusal);
    expect(first.settle.microUsd).toBeGreaterThan(0);
    expect(first.report).toMatchObject({ requeued: 1, dropped: 0 });
    expect((await readCategoryCache(bucket)).size).toBe(0);
    const [again] = await readCategoryQueue(bucket);
    expect(again).toEqual({ ...entry, attempt: 2, batch_id: null });
    if (again === undefined) return;
    // A second failure (here a truncation) drops the text, still caching nothing.
    const truncated: BatchResultLine = {
      customId: CUSTOM_ID,
      type: 'succeeded',
      outcome: { kind: 'max_tokens', usage: USAGE },
    };
    const second = await collectOnce(bucket, [again], truncated);
    expect(second.report).toMatchObject({ requeued: 0, dropped: 1 });
    expect(await readCategoryQueue(bucket)).toEqual([]);
    expect((await readCategoryCache(bucket)).size).toBe(0);
  });

  it('an errored or missing result settles at 0 and the text waits again at the same attempt', async () => {
    const bucket = createMemoryBucket();
    const entry = queued('employer', 'FIXTURE EMPLOYER 1');
    await writeCategoryQueue(bucket, [entry]);
    const { settle, report } = await collectOnce(bucket, [entry], {
      customId: CUSTOM_ID,
      type: 'errored',
      errorType: 'api_error',
    });
    expect(settle.microUsd).toBe(0);
    expect(report).toMatchObject({ requeued: 1 });
    expect(await readCategoryQueue(bucket)).toEqual([{ ...entry, batch_id: null }]);
    await collectOnce(bucket, [entry], undefined);
    expect(await readCategoryQueue(bucket)).toEqual([{ ...entry, batch_id: null }]);
  });

  it('an answer under an earlier scheme version is dropped, not cached', async () => {
    const bucket = createMemoryBucket();
    const entry = queued('employer', 'FIXTURE HOSPITAL GROUP 1');
    await writeCategoryQueue(bucket, [entry]);
    const { report } = await collectOnce(
      bucket,
      [entry],
      answer([{ n: 1, code: 'naics-622', quote: 'hospital' }]),
      '2000-01',
    );
    expect(report).toMatchObject({ stale: 1, grounded: 0 });
    expect((await readCategoryCache(bucket)).size).toBe(0);
    expect(await readCategoryQueue(bucket)).toEqual([]);
  });

  it('an answer that skips an item leaves that text at attempt 2', async () => {
    const bucket = createMemoryBucket();
    const first = queued('employer', 'FIXTURE HOSPITAL GROUP 1');
    const second = queued('employer', 'FIXTURE EMPLOYER 2');
    await writeCategoryQueue(bucket, [first, second]);
    await collectOnce(
      bucket,
      [first, second],
      answer([{ n: 1, code: 'naics-622', quote: 'hospital' }]),
    );
    expect(await readCategoryQueue(bucket)).toEqual([{ ...second, attempt: 2, batch_id: null }]);
  });
});
