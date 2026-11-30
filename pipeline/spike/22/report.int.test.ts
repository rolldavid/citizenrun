// `spike-labels --part report` with findings, manifests and token counts written directly to the
// test bucket; member votes are given, so nothing is fetched.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeManifest, writeOpenMarker } from '../../extract/batch-files.ts';
import type { LabelManifest } from '../../extract/manifest.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import { repoRoot } from '../../lib/paths.ts';
import { NO_FETCHER } from '../../lib/runner.ts';
import { LabelFindingsFileSchema } from '../../records/label-collect.ts';
import { enqueueLabels } from '../../records/label-queue.ts';
import type { RollCallFacts } from '../../records/select.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { getTestBucket, resetStorage } from '../../testing/setup.ts';
import { MeasuresJsonSchema } from './measurements.ts';
import { agreeingPair, fixturePlan, fixtureVersion, sha } from './measurements.fixtures.ts';
import { PricingFileChanged } from './pricing-writer.ts';
import { runSpikeReport } from './report.ts';
import { readPlan, writePlan } from './resolver.ts';
import type { SpikePlan, VersionRow } from './resolver.ts';
import type { MemberVote } from './worksheets.ts';

const NOW = new Date('2026-12-02T12:00:00.000Z');
const RUN = 'zz-report-run';
const FAMILY = 'climate.emission-limits';
const BATCH = 'msgbatch_fake_1';
const roots: string[] = [];

function manifest(versions: readonly VersionRow[]): LabelManifest {
  return {
    run_id: `${RUN}-labels`,
    created_at: '2026-11-30T12:00:00.000Z',
    purpose: 'labels',
    model: 'claude-haiku-5-5',
    prompt_versions: { label: 'label-v1', screen: 'screen-v1' },
    cache: true,
    vocabulary: { issues: [], families: [], countries: [], rubric_versions: {} },
    batch_id: BATCH,
    items: versions.map((v) => {
      const text = v.parts[0]?.text_sha256 ?? '';
      const entry = {
        kind: 'label_a' as const,
        text_sha256: text,
        body: v.body,
        version_key: v.version_key,
        items: null,
        page_url: null,
        last_vote_on: null,
        est_input_tokens: 1000,
        attempt: 1 as const,
        enqueued_at: '2026-11-30T12:00:00.000Z',
      };
      return {
        custom_id: `L${text.slice(0, 40)}A`,
        kind: 'label_a' as const,
        text_sha256: text,
        version_key: v.version_key,
        body: v.body,
        items: null,
        attempt: 1 as const,
        basis: 'whole' as const,
        entry,
        reserved_micro_usd: 1625,
      };
    }),
  };
}

function fact(v: VersionRow, n: number): RollCallFacts {
  return {
    key: `house:119:1:${String(n)}`,
    measureKey: v.measure_key,
    body: 'us-house',
    date: '2025-03-04',
    question: 'On Passage',
    kind: 'passage',
    yesRelation: 'for_measure',
    fastTrackStatute: null,
    ruleId: 'house-passage',
    yes: 220,
    no: 200,
    contest: 'contested',
    isDecidingVote: true,
    twoDecidingKinds: false,
    versionCode: v.version_code,
    storedReason: null,
    bodyPassed: true,
  };
}

/** 60 Congress and 60 Washington versions, each labelled with an agreeing direction. */
async function world(bucket: DataBucket, planOverrides: Partial<SpikePlan> = {}) {
  const versions: VersionRow[] = [];
  for (let n = 1; n <= 120; n += 1) {
    const group = n <= 60 ? 'congress' : 'washington';
    versions.push(
      fixtureVersion(n, { group, body: group === 'congress' ? 'us-house' : 'wa-house' }),
    );
  }
  await bucket.putBytes(
    bucketKeys.spikeReport(RUN, 'versions.ndjson.gz'),
    encodeNdjsonGz(versions),
    'application/gzip',
  );
  const facts = versions.filter((v) => v.group === 'congress').map((v, i) => fact(v, i + 1));
  await bucket.putBytes(
    bucketKeys.spikeReport(RUN, 'rollcalls.ndjson.gz'),
    encodeNdjsonGz(facts),
    'application/gzip',
  );
  for (const [i, v] of versions.entries()) {
    const text = v.parts[0]?.text_sha256 ?? sha(i);
    const pair = agreeingPair(text, FAMILY, i % 2 === 0 ? 'advances' : 'reverses');
    const la = {
      ...pair.la,
      batch_id: BATCH,
      usage: { ...pair.la.usage, cache_read_tokens: 6000, cache_write_tokens: i === 0 ? 4000 : 0 },
    };
    await bucket.putJson(bucketKeys.labelFindings(text, 'LA'), la, LabelFindingsFileSchema);
    await bucket.putJson(
      bucketKeys.labelFindings(text, 'LB'),
      { ...pair.lb, batch_id: BATCH },
      LabelFindingsFileSchema,
    );
  }
  await writeManifest(bucket, bucketKeys.aiBatchManifest(BATCH), manifest(versions));
  const keys = versions.map((v) => v.version_key);
  const plan = fixturePlan({
    run_id: RUN,
    halves: { one: keys, two: [] },
    half_one_submitted_at: '2026-11-30T12:00:00.000Z',
    half_two_submitted_at: '2026-12-01T12:00:00.000Z',
    ...planOverrides,
  });
  await writePlan(bucket, plan);
  const memberVotes = new Map<string, readonly MemberVote[]>(
    facts.map((f, i) => [
      f.key,
      Array.from({ length: 40 }, (_, p) => ({
        personKey: `bioguide:Z${String(p).padStart(6, '0')}`,
        option: (i + p) % 3 === 0 ? ('no' as const) : ('yes' as const),
      })),
    ]),
  );
  return { versions, plan, memberVotes };
}

async function pricingRoot(transform: (s: string) => string = (s) => s): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'spike-report-'));
  roots.push(root);
  await mkdir(join(root, 'packages', 'ai'), { recursive: true });
  const source = await readFile(join(repoRoot(), 'packages', 'ai', 'pricing.ts'), 'utf8');
  await writeFile(join(root, 'packages', 'ai', 'pricing.ts'), transform(source));
  return root;
}

function ctx(bucket: DataBucket) {
  return fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW, runId: 'zz-report-call' });
}

async function text(bucket: DataBucket, file: string): Promise<string | null> {
  const bytes = await bucket.getBytes(bucketKeys.spikeReport(RUN, file));
  return bytes === null ? null : Buffer.from(bytes).toString('utf8');
}

beforeEach(async () => {
  await resetStorage();
});

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('spike-labels --part report', () => {
  it('the four worksheets and machine-half.json are written', async () => {
    const { bucket } = await getTestBucket('data');
    const { memberVotes } = await world(bucket);
    const root = await pricingRoot();
    const result = await runSpikeReport(ctx(bucket), {
      repoRoot: root,
      draw: 1,
      memberVotes: () => Promise.resolve(memberVotes),
    });
    expect(result.exitCode).toBe(0);
    for (const file of [
      'labels.csv',
      'lines.csv',
      'walk.csv',
      'measures.json',
      'machine-half.json',
    ]) {
      expect(await text(bucket, file), file).not.toBeNull();
    }
    expect((await text(bucket, 'labels.csv'))?.trimEnd().split('\n')).toHaveLength(101);
    expect((await text(bucket, 'lines.csv'))?.trimEnd().split('\n')).toHaveLength(31);
    expect((await text(bucket, 'walk.csv'))?.trimEnd().split('\n')).toHaveLength(13);
    const measures = MeasuresJsonSchema.parse(
      JSON.parse((await text(bucket, 'measures.json')) ?? '{}'),
    );
    expect(measures.label_run).toBe('made');
    expect(measures.two_pass_agreement).toEqual({
      measures_with_direction: 120,
      agreeing: 120,
      rate_bp: 10_000,
    });
    const half = JSON.parse((await text(bucket, 'machine-half.json')) ?? '{}') as Record<
      string,
      { result: string }
    >;
    expect(half['agreement']?.result).toBe('pass');
    // The walked roll calls are not among the fixture's facts, and no self-test has run.
    expect(half['walk']?.result).toBe('fail');
    expect(half['filings']?.result).toBe('pending');
  });

  it('the pricing writer replaces the three lines in a temporary copy of pricing.ts and refuses a changed file', async () => {
    const { bucket } = await getTestBucket('data');
    const { memberVotes } = await world(bucket);
    const root = await pricingRoot();
    await runSpikeReport(ctx(bucket), {
      repoRoot: root,
      draw: 1,
      memberVotes: () => Promise.resolve(memberVotes),
    });
    const written = await readFile(join(root, 'packages', 'ai', 'pricing.ts'), 'utf8');
    // 720,000 read of 724,000 cached tokens in half one.
    expect(written).toContain(
      'export const LABEL_CACHE: boolean | null = true; // measured by spike 22 (D-100): hit rate 99.4%',
    );
    expect(written).toMatch(
      /export const EXPECTED_LABEL_INPUT_TOKENS_P95: number \| null = \d+; \/\/ measured by spike 22 \(D-100\)/,
    );
    expect(written).toMatch(
      /export const EXPECTED_LABEL_OUTPUT_TOKENS_P95: number \| null = 100; \/\/ measured by spike 22 \(D-100\)/,
    );

    await resetStorage();
    const again = await world(bucket);
    const changed = await pricingRoot((s) =>
      s.replace('EXPECTED_LABEL_OUTPUT_TOKENS_P95', 'EXPECTED_LABEL_OUT_P95'),
    );
    await expect(
      runSpikeReport(ctx(bucket), {
        repoRoot: changed,
        draw: 1,
        memberVotes: () => Promise.resolve(again.memberVotes),
      }),
    ).rejects.toBeInstanceOf(PricingFileChanged);
  });

  it('status becomes reported only when the label run is complete', async () => {
    const { bucket } = await getTestBucket('data');
    const { memberVotes, versions } = await world(bucket, { half_two_submitted_at: null });
    const root = await pricingRoot();
    const deps = { repoRoot: root, draw: 1, memberVotes: () => Promise.resolve(memberVotes) };
    await runSpikeReport(ctx(bucket), deps);
    expect((await readPlan(bucket, RUN))?.status).toBe('selected');
    const pristine = await readFile(join(root, 'packages', 'ai', 'pricing.ts'), 'utf8');
    expect(pristine).toBe(await readFile(join(repoRoot(), 'packages', 'ai', 'pricing.ts'), 'utf8'));

    // Both halves submitted, but a batch of the plan is still open.
    const plan = await readPlan(bucket, RUN);
    if (plan === null) throw new Error('no plan');
    await writePlan(bucket, { ...plan, half_two_submitted_at: '2026-12-01T12:00:00.000Z' });
    await writeOpenMarker(bucket, {
      batch_id: BATCH,
      created_at: '2026-11-30T12:00:00.000Z',
      purpose: 'labels',
      items: 120,
    });
    await runSpikeReport(ctx(bucket), deps);
    expect((await readPlan(bucket, RUN))?.status).toBe('selected');

    // Collected, but an entry of the plan is still queued.
    await bucket.delete([bucketKeys.aiBatchOpen(BATCH)]);
    const v = versions[0];
    await bucket.delete([bucketKeys.labelFindings(v?.parts[0]?.text_sha256 ?? '', 'LB')]);
    await enqueueLabels(bucket, [
      {
        kind: 'label_b',
        text_sha256: v?.parts[0]?.text_sha256 ?? '',
        body: 'us-house',
        version_key: v?.version_key ?? null,
        items: null,
        page_url: null,
        last_vote_on: null,
        est_input_tokens: 1000,
        attempt: 1,
        enqueued_at: '2026-12-01T12:00:00.000Z',
      },
    ]);
    await runSpikeReport(ctx(bucket), deps);
    expect((await readPlan(bucket, RUN))?.status).toBe('selected');
  });

  it('draw 2 writes under draw-2/ with different rows', async () => {
    const { bucket } = await getTestBucket('data');
    const { memberVotes } = await world(bucket, { half_two_submitted_at: null });
    const root = await pricingRoot();
    const deps = { repoRoot: root, memberVotes: () => Promise.resolve(memberVotes) };
    await runSpikeReport(ctx(bucket), { ...deps, draw: 1 });
    await runSpikeReport(ctx(bucket), { ...deps, draw: 2 });
    const one = {
      labels: await text(bucket, 'labels.csv'),
      lines: await text(bucket, 'lines.csv'),
    };
    const two = {
      labels: await text(bucket, 'draw-2/labels.csv'),
      lines: await text(bucket, 'draw-2/lines.csv'),
    };
    expect(two.labels).not.toBeNull();
    expect(two.lines).not.toBeNull();
    expect(two.labels).not.toBe(one.labels);
    expect(two.lines).not.toBe(one.lines);
    expect(two.labels?.split('\n')[1]?.startsWith('2,1,')).toBe(true);
  });
});
