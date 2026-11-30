// `spike-labels --part select` against the test bucket and a fake transport (PIPE-spike-labels).
import { createHash } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { makeFetcher, removeStateDirs } from '../../lib/fetch/test-fakes.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { getTestBucket, resetStorage } from '../../testing/setup.ts';
import { MeasureEntrySchema } from './measures.ts';
import type { MeasureList } from './measures.ts';
import { z } from 'zod';
import { readPlan, readVersions } from './resolver.ts';
import { runSpikeSelect } from './select.ts';
import { FIXTURE_BILL, fixtureHandler, twoEntryRoot } from './select.fixtures.ts';

const NOW = new Date('2026-11-30T12:00:00.000Z');
const roots: string[] = [];

/** The two-entry list, read without the 300-entry rule. */
async function shortList(root: string): Promise<MeasureList> {
  const text = await readFile(join(root, 'pipeline', 'spike', '22', 'measures.yaml'), 'utf8');
  const parsed = parseYamlWith(
    text,
    'measures.yaml',
    z.strictObject({
      seed: z.literal(20261115),
      built_on: z.string(),
      entries: z.array(MeasureEntrySchema),
    }),
  );
  const list: MeasureList = parsed;
  return list;
}

/** The bucket, recording the order of every write. */
function recording(bucket: DataBucket, order: string[]): DataBucket {
  return {
    ...bucket,
    name: bucket.name,
    dryRun: bucket.dryRun,
    getBytes: (k) => bucket.getBytes(k),
    getStream: (k) => bucket.getStream(k),
    getJson: (k, s) => bucket.getJson(k, s),
    readIndexFile: (k, s) => bucket.readIndexFile(k, s),
    head: (k) => bucket.head(k),
    list: (p) => bucket.list(p),
    delete: (k) => bucket.delete(k),
    copyFrom: (src, k) => bucket.copyFrom(src, k),
    dryRunCounts: () => bucket.dryRunCounts(),
    putBytes: (k, body, type) => {
      order.push(k);
      return bucket.putBytes(k, body, type);
    },
    putJson: (k, value, schema) => {
      order.push(k);
      return bucket.putJson(k, value, schema);
    },
    putStream: (k, body, type) => {
      order.push(k);
      return bucket.putStream(k, body, type);
    },
  };
}

async function run() {
  const { bucket } = await getTestBucket('data');
  const order: string[] = [];
  const made = await makeFetcher({ bucket, handler: await fixtureHandler() });
  const root = await twoEntryRoot();
  roots.push(root);
  const ctx = fixtureContext({
    bucket: recording(bucket, order),
    fetcher: made.fetcher,
    now: NOW,
    runId: 'zz-select-run',
  });
  const result = await runSpikeSelect(ctx, { repoRoot: root, loadList: shortList });
  return { bucket, order, result };
}

beforeEach(async () => {
  await resetStorage();
});

afterEach(async () => {
  await removeStateDirs();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('spike-labels --part select', () => {
  it('plan.json is written last and names both halves', async () => {
    const { bucket, order, result } = await run();
    expect(result).toEqual({ runId: 'zz-select-run', exitCode: 0 });
    expect(order.at(-1)).toBe(bucketKeys.spikeReport('zz-select-run', 'plan.json'));
    const plan = await readPlan(bucket, 'zz-select-run');
    expect(plan?.status).toBe('selected');
    expect([...(plan?.halves.one ?? []), ...(plan?.halves.two ?? [])].sort()).toEqual([
      'congress:119:hr:1834@eh',
      expect.stringMatching(/^openstates:ocd-bill\/0{8}-0{4}-4000-8000-0{11}1@t[0-9a-f]{12}$/),
    ]);
    expect(plan?.halves.one).toHaveLength(1);
    for (const file of ['versions.ndjson.gz', 'rollcalls.ndjson.gz', 'select.json']) {
      expect(order).toContain(bucketKeys.spikeReport('zz-select-run', file));
    }
  });

  it("every part's text is in cache/text and its hash matches", async () => {
    const { bucket } = await run();
    const versions = await readVersions(bucket, 'zz-select-run');
    expect(versions.map((v) => v.version_key)).toHaveLength(2);
    const congress = versions.find((v) => v.group === 'congress');
    expect(congress).toMatchObject({
      body: 'us-house',
      identifier: 'H.R. 1834',
      version_code: 'eh',
      basis: 'whole',
    });
    for (const v of versions) {
      for (const part of v.parts) {
        const bytes = await bucket.getBytes(bucketKeys.textCache(part.text_sha256));
        expect(bytes).not.toBeNull();
        const text = gunzipSync(bytes ?? new Uint8Array()).toString('utf8');
        expect(createHash('sha256').update(text, 'utf8').digest('hex')).toBe(part.text_sha256);
        expect(text.length).toBe(part.chars);
      }
    }
  });

  it('keyword hits honour negatives', async () => {
    const { bucket } = await run();
    const versions = await readVersions(bucket, 'zz-select-run');
    const wa = versions.find((v) => v.measure_key === `openstates:${FIXTURE_BILL}`);
    // The title names Israel (a keyword) and antisemitism (a negative of the same issue).
    expect(wa?.title).toMatch(/\bIsrael\b/);
    expect(wa?.keyword_issues).toEqual([]);
    expect(wa?.body).toBe('wa-house');
  });

  it('nothing is written outside reports/spike-22/, cache/text/, cache/raw/ and datasets/', async () => {
    const { bucket, order } = await run();
    const allowed = ['reports/spike-22/', 'cache/text/', 'cache/raw/', 'datasets/'];
    for (const key of order) {
      expect(
        allowed.some((prefix) => key.startsWith(prefix)),
        key,
      ).toBe(true);
    }
    const stored: string[] = [];
    for await (const object of bucket.list('')) stored.push(object.key);
    const outside = stored.filter((key) => !allowed.some((prefix) => key.startsWith(prefix)));
    // The fetcher's own robots cache is the only other prefix (PIPE-fetch).
    expect(
      outside.every((key) => key.startsWith('cache/robots/')),
      outside.join(', '),
    ).toBe(true);
  });
});
