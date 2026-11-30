// The spike's label source: plans, the held set, and requests built from the run's files only.
import { describe, expect, it } from 'vitest';
import { storeText } from '../../crawlers/text-store.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { LabelQueueEntry } from '../../records/label-queue.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { fixturePlan, fixtureVersion } from './measurements.fixtures.ts';
import {
  SCREEN_ITEMS,
  fixedTokensOf,
  heldKeys,
  listPlans,
  loadSpikeRubric,
  newestOpenPlan,
  openRuns,
  screenRequests,
  spikeResolver,
  writePlan,
} from './resolver.ts';
import type { VersionRow } from './resolver.ts';

const MARKER = 'MARKER-PERSON-VOTE-PARTY';

async function withVersions(bucket: MemoryBucket, runId: string, rows: VersionRow[]) {
  await bucket.putBytes(
    bucketKeys.spikeReport(runId, 'versions.ndjson.gz'),
    encodeNdjsonGz(rows),
    'application/gzip',
  );
}

async function version(
  bucket: MemoryBucket,
  n: number,
  overrides: Partial<VersionRow> = {},
): Promise<VersionRow> {
  const text = `SEC. 1. Fixture text of measure ${String(n)}.`;
  const sha = await storeText(bucket, text);
  return fixtureVersion(n, {
    parts: [{ text_sha256: sha, heading: null, quote_source: 'text', chars: text.length }],
    ...overrides,
  });
}

function entry(
  kind: LabelQueueEntry['kind'],
  sha: string,
  overrides: Partial<LabelQueueEntry> = {},
): LabelQueueEntry {
  return {
    kind,
    text_sha256: sha,
    body: 'us-house',
    version_key: null,
    items: null,
    page_url: null,
    last_vote_on: null,
    est_input_tokens: 1000,
    attempt: 1,
    enqueued_at: '2026-11-30T12:00:00.000Z',
    ...overrides,
  };
}

describe('the plans', () => {
  it('the newest open plan, or the named run', async () => {
    const bucket = createMemoryBucket();
    await writePlan(
      bucket,
      fixturePlan({ run_id: 'run-a', created_at: '2026-11-01T00:00:00.000Z' }),
    );
    await writePlan(
      bucket,
      fixturePlan({ run_id: 'run-b', created_at: '2026-11-02T00:00:00.000Z' }),
    );
    await writePlan(
      bucket,
      fixturePlan({ run_id: 'run-c', created_at: '2026-11-03T00:00:00.000Z', status: 'reported' }),
    );
    expect((await listPlans(bucket)).map((p) => p.run_id)).toEqual(['run-c', 'run-b', 'run-a']);
    expect((await newestOpenPlan(bucket))?.run_id).toBe('run-b');
    expect((await newestOpenPlan(bucket, 'run-c'))?.run_id).toBe('run-c');
    expect(await newestOpenPlan(createMemoryBucket())).toBeNull();
  });
});

describe('the resolver', () => {
  it("a label's cache setting is its half's, whatever the caller passes", async () => {
    const bucket = createMemoryBucket();
    const one = await version(bucket, 1);
    const two = await version(bucket, 2);
    const plan = fixturePlan({ halves: { one: [one.version_key], two: [two.version_key] } });
    await writePlan(bucket, plan);
    await withVersions(bucket, plan.run_id, [one, two]);
    const rubric = await loadSpikeRubric();
    const resolve = spikeResolver(bucket, await openRuns(bucket, [plan]), rubric);
    const shaOne = one.parts[0]?.text_sha256 ?? '';
    const shaTwo = two.parts[0]?.text_sha256 ?? '';
    expect((await resolve(entry('label_a', shaOne), false))?.request.cacheSystem).toBe(true);
    expect((await resolve(entry('label_b', shaOne), false))?.request.cacheSystem).toBe(true);
    expect((await resolve(entry('label_a', shaTwo), true))?.request.cacheSystem).toBe(false);
    const retry = await resolve(entry('label_a', shaTwo, { attempt: 2 }), true);
    expect(retry?.request.maxTokens).toBe(4000);
    expect((await resolve(entry('label_a', shaOne), true))?.request.maxTokens).toBe(2500);
    expect((await resolve(entry('label_a', shaOne), true))?.fixedTokens).toBe(
      fixedTokensOf(rubric.fixedBlock),
    );
    expect(await resolve(entry('label_a', 'e'.repeat(64)), true)).toBeNull();
  });

  it('a request carries the measure fields and nothing about a person (INV-72)', async () => {
    const bucket = createMemoryBucket();
    const v = await version(bucket, 1, { subjects: [`Fixture subject ${MARKER}`] });
    // Fields a version row may not carry into a request.
    const polluted = { ...v, sponsor: MARKER, party: MARKER, tally: MARKER } as VersionRow;
    const plan = fixturePlan({ halves: { one: [v.version_key], two: [] } });
    await withVersions(bucket, plan.run_id, [v]);
    const runs = await openRuns(bucket, [plan]);
    const resolve = spikeResolver(
      bucket,
      { ...runs, parts: new Map([[v.parts[0]?.text_sha256 ?? '', { plan, version: polluted }]]) },
      await loadSpikeRubric(),
    );
    for (const kind of ['label_a', 'label_b'] as const) {
      const request = await resolve(entry(kind, v.parts[0]?.text_sha256 ?? ''), true);
      expect(JSON.stringify(request)).not.toContain(MARKER);
    }
  });

  it('the screen holds at most 25 Washington versions without a keyword hit', async () => {
    const bucket = createMemoryBucket();
    const rows: VersionRow[] = [];
    for (let n = 1; n <= 60; n += 1) {
      rows.push(
        await version(bucket, n, {
          group: 'washington',
          body: 'wa-house',
          keyword_issues: n % 10 === 0 ? ['climate'] : [],
        }),
      );
    }
    rows.push(await version(bucket, 99));
    const screens = await screenRequests(bucket, rows);
    expect(screens.map((s) => s.items.length)).toEqual([25, 25, 4]);
    expect(SCREEN_ITEMS).toBe(25);
    const listed = screens.flatMap((s) => s.items);
    expect(
      listed.some((key) => rows.find((r) => r.measure_key === key)?.keyword_issues?.length),
    ).toBe(false);
    expect(listed).toEqual([...listed].sort());
    const plan = fixturePlan();
    await withVersions(bucket, plan.run_id, rows);
    const runs = await openRuns(bucket, [plan]);
    const resolve = spikeResolver(bucket, runs, await loadSpikeRubric());
    const first = screens[0];
    const request = await resolve(
      entry('issue_screen', first?.textSha256 ?? '', { items: [...(first?.items ?? [])] }),
      true,
    );
    expect(request?.request.cacheSystem).toBe(false);
    expect(request?.request.thinking).toBe('disabled');
    expect(request?.request.maxTokens).toBe(1000);
  });

  it('the held set holds every entry of an open run', async () => {
    const bucket = createMemoryBucket();
    const v = await version(bucket, 1);
    const w = await version(bucket, 2, {
      group: 'washington',
      body: 'wa-house',
      keyword_issues: [],
    });
    const plan = fixturePlan();
    await withVersions(bucket, plan.run_id, [v, w]);
    const held = heldKeys(await openRuns(bucket, [plan]));
    const sha = v.parts[0]?.text_sha256 ?? '';
    expect(held.has(`label_a|${sha}`)).toBe(true);
    expect(held.has(`label_b|${sha}`)).toBe(true);
    expect([...held].filter((key) => key.startsWith('issue_screen|'))).toHaveLength(1);
    expect(held.has(`label_a|${'e'.repeat(64)}`)).toBe(false);
  });
});
