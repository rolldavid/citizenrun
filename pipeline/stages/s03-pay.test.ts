import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { payCommand } from '../cli.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { NO_FETCHER, readStageMeta, runStage } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import type { StatutePayEntry } from '../pay/data-files.ts';
import type { StatutePayRow } from '../pay/schema.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { officePay } from './expand/pay.ts';
import { groundStatutes, makeS03Pay } from './s03-pay.ts';

const URL = 'https://example.test/zz/pay-code';
const QUOTE = 'Fixture text: the office of sheriff is a full-time office.';

const ENTRY: StatutePayEntry = {
  key: 'zz-sheriff-full-time',
  office_types: ['sheriff'],
  applies_to: {
    jurisdiction_kind: 'county',
    special_district_functions: null,
    name_pattern: null,
    population_min: null,
    population_max: null,
  },
  pay: null,
  pay_max: null,
  benefits: null,
  full_time: { value: true, source_url: URL, quote: QUOTE, citation: 'Fixture Code 2-1' },
  hours_per_week: null,
  note: null,
};

/** A fetcher that answers each request with the next answer and records the request. */
function scriptedFetcher(
  bucket: DataBucket,
  answers: (FetchResult | { body: string; etag: string | null })[],
): Fetcher & { requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  return {
    requests,
    async fetch(req) {
      requests.push(req);
      const answer = answers.shift();
      if (answer === undefined) {
        return { kind: 'error', status: null, reason: 'network' };
      }
      if ('kind' in answer) {
        return answer;
      }
      const bytes = new TextEncoder().encode(answer.body);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const cacheKey = bucketKeys.rawCache(sha256, 'txt');
      await bucket.putBytes(cacheKey, bytes, 'text/plain');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'text/plain',
        etag: answer.etag,
        lastModified: null,
        sha256,
        bytes: bytes.byteLength,
        cacheKey,
      };
    },
    download: () => Promise.reject(new Error('no download')),
    stream: () => Promise.reject(new Error('no stream')),
  };
}

const DAY_1 = new Date('2026-12-06T07:29:00.000Z');
const DAY_2 = new Date('2026-12-07T07:29:00.000Z');
const DAY_3 = new Date('2026-12-08T07:29:00.000Z');
const PAGE = `Fixture statute page. ${QUOTE} Other fixture text.`;

async function ground(
  bucket: DataBucket,
  fetcher: Fetcher,
  now: Date,
  previous = {
    rows: [] as StatutePayRow[],
    pages: [] as Awaited<ReturnType<typeof groundStatutes>>['pages'][number][],
  },
) {
  const ctx = fixtureContext({ bucket, fetcher, now });
  return groundStatutes(ctx, 'ZZ', [ENTRY], previous);
}

describe('statute change detection (D-945)', () => {
  it('an unchanged page is not re-grounded', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptedFetcher(bucket, [
      { body: PAGE, etag: '"v1"' },
      { kind: 'not_modified', finalUrl: URL },
      // A new validator but the same text: still unchanged.
      { body: PAGE, etag: '"v2"' },
    ]);
    const first = await ground(bucket, fetcher, DAY_1);
    expect(first.rows[0]?.grounded.full_time).toEqual({
      grounded: true,
      checked_at: DAY_1.toISOString(),
      reason: 'grounded',
    });
    expect(first.counts).toMatchObject({ statute_regrounded: 1, statute_unchanged: 0 });
    expect(fetcher.requests[0]?.conditional).toBeUndefined();

    // The earlier text is gone from the cache: a re-grounding would find nothing to check against.
    for (const key of bucket.keys().filter((k) => k.startsWith('cache/text/'))) {
      await bucket.delete([key]);
    }
    const second = await ground(bucket, fetcher, DAY_2, {
      rows: [...first.rows],
      pages: [...first.pages],
    });
    expect(fetcher.requests[1]?.conditional).toEqual({ etag: '"v1"', lastModified: null });
    expect(second.counts).toMatchObject({
      statute_unchanged: 1,
      statute_regrounded: 0,
      statute_changed: 0,
    });
    expect(second.rows[0]?.grounded.full_time).toEqual({
      grounded: true,
      checked_at: DAY_2.toISOString(),
      reason: 'grounded',
    });
    expect(second.pages[0]).toMatchObject({ etag: '"v1"', checked_at: DAY_2.toISOString() });

    const third = await ground(bucket, fetcher, DAY_3, {
      rows: [...second.rows],
      pages: [...second.pages],
    });
    expect(third.counts).toMatchObject({ statute_unchanged: 1, statute_regrounded: 0 });
    expect(third.pages[0]?.etag).toBe('"v2"');
  });

  it('a changed page whose quote is gone gives statute_changed and Low', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptedFetcher(bucket, [
      { body: PAGE, etag: '"v1"' },
      { body: 'Fixture statute page, amended. The office is part-time.', etag: '"v2"' },
    ]);
    const first = await ground(bucket, fetcher, DAY_1);
    const second = await ground(bucket, fetcher, DAY_2, {
      rows: [...first.rows],
      pages: [...first.pages],
    });
    expect(second.counts).toMatchObject({ statute_changed: 1, statute_quote_ungrounded: 1 });
    expect(second.review).toEqual(['zz-sheriff-full-time:full_time']);
    expect(second.rows[0]?.grounded.full_time).toEqual({
      grounded: false,
      checked_at: DAY_2.toISOString(),
      reason: 'ungrounded',
    });
    const office = officePay({
      office: {
        source_key: 'zz-fixture-county-sheriff',
        jurisdiction_key: 'census:990001',
        jurisdiction_kind: 'county',
        special_district_function: null,
        unit_name: 'Fixture County',
        population: 5000,
        office_type_id: 'sheriff',
        title: 'Fixture County Sheriff',
        placeholder: false,
      },
      template: [],
      county: null,
      inputs: { register: [], statute: second.rows },
      now: DAY_2,
    });
    expect(office.columns.full_time).toBe(true);
    expect(office.meta['full_time']).toMatchObject({ confidence: 'low', source_url: URL });
  });

  it('a page that cannot be read carries an earlier grounding with its own check', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptedFetcher(bucket, [
      { body: PAGE, etag: null },
      { kind: 'challenge', status: 403 },
    ]);
    const first = await ground(bucket, fetcher, DAY_1);
    const second = await ground(bucket, fetcher, DAY_2, {
      rows: [...first.rows],
      pages: [...first.pages],
    });
    expect(second.rows[0]?.grounded.full_time).toEqual({
      grounded: true,
      checked_at: DAY_1.toISOString(),
      reason: 'carried',
    });
    expect(second.counts).toMatchObject({ statute_unreachable: 1 });
    // A page never read before is unreachable.
    const fresh = await ground(
      createMemoryBucket(),
      scriptedFetcher(bucket, [{ kind: 'challenge', status: 403 }]),
      DAY_1,
    );
    expect(fresh.rows[0]?.grounded.full_time).toMatchObject({
      grounded: false,
      reason: 'unreachable',
    });
  });

  it('a new quote on an unchanged page is grounded against the cached text', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptedFetcher(bucket, [
      { body: PAGE, etag: '"v1"' },
      { kind: 'not_modified', finalUrl: URL },
    ]);
    const first = await ground(bucket, fetcher, DAY_1);
    const ctx = fixtureContext({ bucket, fetcher, now: DAY_2 });
    const moved = {
      ...ENTRY,
      full_time: { ...ENTRY.full_time, quote: 'Other fixture text.' },
    } as StatutePayEntry;
    const second = await groundStatutes(ctx, 'ZZ', [moved], {
      rows: [...first.rows],
      pages: [...first.pages],
    });
    expect(second.rows[0]?.grounded.full_time).toMatchObject({
      grounded: true,
      reason: 'grounded',
    });
    expect(second.counts).toMatchObject({ statute_unchanged: 1, statute_regrounded: 1 });
  });
});

describe('the pay stage', () => {
  let temp: string | null = null;
  afterEach(async () => {
    if (temp !== null) await rm(temp, { recursive: true, force: true });
    temp = null;
  });

  it('a state with no register rows and no statute file writes empty files', async () => {
    temp = await mkdtemp(join(tmpdir(), 'pay-stage-'));
    const bucket = createMemoryBucket();
    const module = makeS03Pay({
      registers: [],
      statutesDir: join(temp, 'statutes'),
      dataDir: join(import.meta.dirname, '..', '..', 'data'),
      sources: () => Promise.resolve([]),
    });
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: DAY_1, runId: 'pay-empty' });
    const result = await runStage(module, ctx, ['WY'], { dryRun: false });
    expect(result.exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's03-pay', 'WY');
    expect(meta?.files.map((file) => [file.name, file.rows])).toEqual([
      ['register_pay', 0],
      ['statute_pay', 0],
      ['statute_pages', 0],
      ['coverage', 9],
    ]);
    expect(module.countsOf('WY')).toMatchObject({ units_missing: 1, statute_entries: 0 });
  });

  it('runs every state', async () => {
    const states = await makeS03Pay().states(
      fixtureContext({ bucket: createMemoryBucket(), fetcher: NO_FETCHER, now: DAY_1 }),
    );
    expect(states).toEqual(PIPELINE_STATES.map((row) => row.code));
    expect(states).toHaveLength(51);
  });

  it('the pay command writes the plan of every state and fetches nothing', async () => {
    temp = await mkdtemp(join(tmpdir(), 'pay-plan-'));
    const out = join(temp, 'plan.json');
    const ctx = fixtureContext({ bucket: createMemoryBucket(), fetcher: NO_FETCHER, now: DAY_1 });
    const command = payCommand();
    expect(
      command.needsFetcher({
        command: ['pay'],
        states: null,
        dryRun: false,
        flags: new Map([['plan-out', out]]),
      }),
    ).toBe(false);
    const code = await command.run(
      ctx,
      { command: ['pay'], states: 'all', dryRun: false, flags: new Map([['plan-out', out]]) },
      null,
    );
    expect(code).toBe(0);
    expect(JSON.parse(await readFile(out, 'utf8'))).toEqual({
      states: PIPELINE_STATES.map((row) => row.code),
    });
    expect(
      await command.run(
        ctx,
        { command: ['pay'], states: 'all', dryRun: false, flags: new Map([['fetch', 'yes']]) },
        null,
      ),
    ).toBe(2);
  });
});
