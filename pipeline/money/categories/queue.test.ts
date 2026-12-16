import { gunzipSync } from 'node:zlib';
import {
  DONOR_PROMPT_VERSION,
  LedgerObjectSchema,
  donorCustomId,
  donorUserText,
} from '@citizenrun/ai';
import type { DonorCategoryItem, DonorField } from '@citizenrun/ai';
import { beforeAll, describe, expect, it } from 'vitest';
import { FIXTURE_NOW, fixtureContext } from '../../extract/queue.fixtures.ts';
import { DonorManifestSchema } from '../../extract/manifest.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import { FakeAi } from '../../testing/fakes/ai.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { categoryInputHash } from './cache.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import {
  CATEGORY_QUEUE_KEY,
  compareCategoryQueue,
  donorSchemeOf,
  mergeIntoCategoryQueue,
  readCategoryQueue,
  runDonorSubmit,
  writeCategoryQueue,
} from './queue.ts';
import type { CategoryQueueEntry } from './queue.ts';

let files: CategoryFiles;

/** The input hash of a normalised text under the files' scheme and the current prompt. */
function fixtureHash(files: CategoryFiles, field: DonorField, text: string): string {
  return categoryInputHash(files.scheme.scheme_version, DONOR_PROMPT_VERSION, field, text);
}

beforeAll(async () => {
  files = await loadCategoryFiles();
});

function queued(
  field: DonorField,
  text: string,
  cents: number,
  overrides: Partial<CategoryQueueEntry> = {},
): CategoryQueueEntry {
  return {
    hash: fixtureHash(files, field, text),
    field,
    text,
    cents,
    scheme_version: files.scheme.scheme_version,
    prompt_version: DONOR_PROMPT_VERSION,
    attempt: 1,
    batch_id: null,
    enqueued_on: '2026-11-20',
    ...overrides,
  };
}

function customIdOf(entries: readonly CategoryQueueEntry[]): string {
  const items: DonorCategoryItem[] = entries.map((entry, index) => ({
    n: index + 1,
    field: entry.field,
    text: entry.text,
  }));
  return donorCustomId(donorUserText(items));
}

function context(bucket: DataBucket) {
  const ctx = fixtureContext(bucket, { runId: 'submit-1' });
  return { ...ctx, env: { ...ctx.env, AI_DONORS_BUDGET_USD: 10 } };
}

describe('the category queue', () => {
  it('orders organisation names first, then cents descending, then hash', () => {
    const org = queued('organisation', 'FIXTURE COMMITTEE 1', 1);
    const big = queued('employer', 'FIXTURE EMPLOYER 1', 90_000);
    const small = queued('occupation', 'FIXTURE OCCUPATION 1', 100);
    const tieA = queued('employer', 'FIXTURE EMPLOYER 2', 500);
    const tieB = queued('employer', 'FIXTURE EMPLOYER 3', 500);
    const ties = [tieA, tieB].sort((a, b) => (a.hash < b.hash ? -1 : 1));
    expect([small, ...ties.slice().reverse(), big, org].sort(compareCategoryQueue)).toEqual([
      org,
      big,
      ...ties,
      small,
    ]);
  });

  it('merging keeps a queued text attempt and batch and takes the larger cents', async () => {
    const bucket = createMemoryBucket();
    const sent = queued('employer', 'FIXTURE EMPLOYER 1', 500, {
      attempt: 2,
      batch_id: 'msgbatch_fixture_1',
    });
    await writeCategoryQueue(bucket, [sent]);
    const added = await mergeIntoCategoryQueue(bucket, [
      queued('employer', 'FIXTURE EMPLOYER 1', 900),
      queued('occupation', 'FIXTURE OCCUPATION 1', 100),
    ]);
    expect(added).toBe(1);
    const queue = await readCategoryQueue(bucket);
    expect(queue).toEqual([
      { ...sent, cents: 900 },
      queued('occupation', 'FIXTURE OCCUPATION 1', 100),
    ]);
    expect(await mergeIntoCategoryQueue(bucket, [])).toBe(0);
  });

  it('refuses a text longer than its field allows', async () => {
    await expect(
      writeCategoryQueue(createMemoryBucket(), [
        queued('occupation', `FIXTURE OCCUPATION ${'X'.repeat(60)}`, 1),
      ]),
    ).rejects.toThrow();
  });

  it('donorSchemeOf gives every category in sort order with a one-line definition', () => {
    const scheme = donorSchemeOf(files);
    expect(scheme.map((c) => c.code)).toEqual(
      [...files.scheme.categories].sort((a, b) => a.sort - b.sort).map((c) => c.code),
    );
    expect(scheme.some((c) => c.kind === 'status')).toBe(true);
    for (const category of scheme) {
      expect(category.definition.length).toBeGreaterThan(0);
      expect(category.definition.length).toBeLessThanOrEqual(200);
      expect(category.definition).not.toMatch(/[\r\n]/);
    }
  });
});

describe('runDonorSubmit', () => {
  it('reserves on donors, writes a manifest with hashes and no text, and marks the texts sent', async () => {
    const bucket = createMemoryBucket();
    const org = queued('organisation', 'FIXTURE COMMITTEE 1', 10);
    const employer = queued('employer', 'FIXTURE EMPLOYER 1', 5_000);
    await writeCategoryQueue(bucket, [employer, org]);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    const customId = customIdOf([org, employer]);
    ai.script(customId, { kind: 'json', value: { items: [] } });
    const report = await runDonorSubmit(context(bucket), {
      ai,
      budgetUsd: 42,
      donorsBudgetUsd: 10,
      files,
      cache: false,
      workflow: 'ai-submit',
    });
    expect(report).toEqual({
      requests: 1,
      batches: ['msgbatch_fake_1'],
      dropped: 0,
      stopped: null,
      exitCode: 0,
    });
    expect(ai.batches).toEqual([{ batchId: 'msgbatch_fake_1', customIds: [customId] }]);
    const manifest = await bucket.getJson(
      bucketKeys.aiBatchManifest('msgbatch_fake_1'),
      DonorManifestSchema,
    );
    expect(manifest?.items[0]?.texts).toEqual([
      { n: 1, field: 'organisation', hash: org.hash, attempt: 1 },
      { n: 2, field: 'employer', hash: employer.hash, attempt: 1 },
    ]);
    // Only the private queue holds a text.
    for (const key of bucket.keys()) {
      const bytes = Buffer.from((await bucket.getBytes(key)) ?? new Uint8Array());
      const body = (key.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8');
      if (key === CATEGORY_QUEUE_KEY) continue;
      expect(body).not.toContain('FIXTURE EMPLOYER 1');
      expect(body).not.toContain('FIXTURE COMMITTEE 1');
    }
    expect((await readCategoryQueue(bucket)).map((e) => e.batch_id)).toEqual([
      'msgbatch_fake_1',
      'msgbatch_fake_1',
    ]);
    const object = await bucket.getJson(
      bucketKeys.aiLedgerRun('2026-11', 'submit-1-donors'),
      LedgerObjectSchema,
    );
    expect(object?.entries.map((e) => [e.kind, e.line])).toEqual([['reserve', 'donors']]);
    expect(await bucket.head('ai-ledger/2026-11/donors-total.json')).not.toBeNull();
  });

  it('a text of another scheme or prompt version is taken off the queue unsent', async () => {
    const bucket = createMemoryBucket();
    await writeCategoryQueue(bucket, [
      queued('employer', 'FIXTURE EMPLOYER 1', 5, { scheme_version: '2000-01' }),
      queued('employer', 'FIXTURE EMPLOYER 2', 5, { prompt_version: 'donor-category-v0' }),
    ]);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    const report = await runDonorSubmit(context(bucket), {
      ai,
      budgetUsd: 42,
      donorsBudgetUsd: 10,
      files,
      cache: false,
      workflow: 'ai-submit',
    });
    expect(report).toMatchObject({ requests: 0, dropped: 2, batches: [] });
    expect(await readCategoryQueue(bucket)).toEqual([]);
    expect(ai.batches).toEqual([]);
  });

  it('a text already in a batch is not sent again', async () => {
    const bucket = createMemoryBucket();
    await writeCategoryQueue(bucket, [
      queued('employer', 'FIXTURE EMPLOYER 1', 5, { batch_id: 'msgbatch_fixture_1' }),
    ]);
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    const report = await runDonorSubmit(context(bucket), {
      ai,
      budgetUsd: 42,
      donorsBudgetUsd: 10,
      files,
      cache: false,
      workflow: 'ai-submit',
    });
    expect(report).toMatchObject({ requests: 0, batches: [] });
    expect(ai.batches).toEqual([]);
  });

  it('a dry run writes nothing and calls no provider', async () => {
    const inner = createMemoryBucket();
    await writeCategoryQueue(inner, [queued('employer', 'FIXTURE EMPLOYER 1', 5)]);
    const before = inner.keys();
    const writes: string[] = [];
    const dry = new Proxy(inner, {
      get(target, prop, receiver) {
        if (prop === 'dryRun') return true;
        if (
          typeof prop === 'string' &&
          ['putBytes', 'putJson', 'putStream', 'delete'].includes(prop)
        ) {
          return () => {
            writes.push(prop);
            return Promise.resolve();
          };
        }
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });
    const ai = new FakeAi({ now: () => FIXTURE_NOW });
    const report = await runDonorSubmit(context(dry), {
      ai,
      budgetUsd: 42,
      donorsBudgetUsd: 10,
      files,
      cache: false,
      workflow: 'ai-submit',
    });
    expect(report).toMatchObject({ requests: 1, batches: [] });
    expect(ai.batches).toEqual([]);
    expect(writes).toEqual([]);
    expect(inner.keys()).toEqual(before);
  });
});
