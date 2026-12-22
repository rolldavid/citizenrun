import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateRawSync, gunzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { PlatformsFileSchema, loadFundingFiles } from '../lib/data-files.ts';
import type { FundingFiles, PlatformEntry } from '../lib/data-files.ts';
import { TestClock, makeFetcher, robotsAnswer } from '../lib/fetch/test-fakes.ts';
import { repoRoot } from '../lib/paths.ts';
import { createRunContext, readStageRows, runStage } from '../lib/runner.ts';
import type { RunContext, StageId, StageModule } from '../lib/runner.ts';
import { parseYamlWith } from '../lib/yaml.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import {
  ConduitRunReportSchema,
  ConduitsStateSchema,
  moneyConduitsStage,
  runMoneyConduits,
} from './conduits.ts';
import { PlatformCampaignsSchema, PlatformTotalSchema, platformFiles } from './platforms.ts';
import type { PlatformTotal } from './platforms.ts';
import type { BFinanceFilerLink, CmRow } from './types.ts';

const NOW = '2026-12-04T12:00:00.000Z';
const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: null,
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'platforms');
const INDIV = readFileSync(join(FIXTURES, 'zz-indiv-platform.txt'));
const TXN_2026 = readFileSync(join(FIXTURES, 'zz-txn-2026-C99999101-C99999901.ndjson.gz'));
const TXN_2024 = readFileSync(join(FIXTURES, 'zz-txn-2024-C99999101-C99999901.ndjson.gz'));
const ZZ_PLATFORMS: PlatformEntry[] = parseYamlWith(
  readFileSync(join(FIXTURES, 'zz-platforms.yaml'), 'utf8'),
  'zz-platforms.yaml',
  PlatformsFileSchema,
);

const CAMPAIGN = 'C99999101';
const LEADERSHIP_PAC = 'C99999102';
const PLATFORM = 'C99999801';
const CONDUIT = 'C99999901';
const STAGE = 's07-money-conduits';
const URL_24 = 'https://www.fec.gov/files/bulk-downloads/2024/indiv24.zip';
const URL_26 = 'https://www.fec.gov/files/bulk-downloads/2026/indiv26.zip';
const M14_FILES = [
  'five_flags',
  'org_pairs',
  'pairs_15e',
  'pairs_24',
  'platform_candidates',
  'recipient_counts',
];

beforeEach(async () => {
  await resetStorage();
});

/** A zip of deflated entries whose sizes follow the data, as the FEC's zips are written. */
function zipOf(entries: Readonly<Record<string, Uint8Array>>): Uint8Array {
  const parts: Buffer[] = [];
  const u16 = (n: number) => {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(n);
    return b;
  };
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n >>> 0);
    return b;
  };
  for (const [name, data] of Object.entries(entries)) {
    const body = deflateRawSync(data);
    const nameBytes = Buffer.from(name);
    parts.push(
      u32(0x04034b50),
      u16(20),
      u16(0x0008),
      u16(8),
      u16(0),
      u16(0),
      u32(0),
      u32(0),
      u32(0),
      u16(nameBytes.length),
      u16(0),
      nameBytes,
      body,
      u32(0x08074b50),
      u32(crc32(data)),
      u32(body.length),
      u32(data.length),
    );
  }
  parts.push(u32(0x02014b50), Buffer.alloc(42));
  return new Uint8Array(Buffer.concat(parts));
}

function cm(cycle: number, committeeId: string, type: string): CmRow {
  return {
    cycle,
    committeeId,
    name: `FIXTURE COMMITTEE ${committeeId}`,
    designation: type === 'H' ? 'P' : 'U',
    type,
    filingFrequency: 'Q',
    orgType: null,
    connectedOrgName: null,
    candidateId: null,
  };
}

function link(
  cycle: number,
  committeeId: string,
  kind: 'campaign' | 'leadership_pac',
): BFinanceFilerLink {
  const campaign = kind === 'campaign';
  return {
    source_key: `bioguide:Z000001|${committeeId}|${String(cycle)}`,
    person_key: 'bioguide:Z000001',
    scope: 'federal',
    cycle,
    filer_kind: 'fec_committee',
    fec_candidate_id: 'H6ZZ99001',
    fec_committee_id: committeeId,
    state_filer_id: null,
    committee_name: campaign ? 'FIXTURE CAMPAIGN' : 'FIXTURE LEADERSHIP PAC',
    fec_committee_type: campaign ? 'H' : 'Q',
    fec_designation: campaign ? 'P' : 'D',
    link_kind: kind,
    campaign_group: campaign ? 'house' : null,
    method: 'congress_legislators',
    reviewed_on: null,
    checked_at: NOW,
  };
}

function fixtureStage(
  id: StageId,
  files: Readonly<Record<string, readonly object[]>>,
): StageModule {
  return {
    id,
    milestone: 14,
    blockingChecks: [],
    states: () => Promise.resolve(['US']),
    async run(_ctx, _state, opts) {
      const written = [];
      for (const [name, rows] of Object.entries(files)) {
        written.push(await opts.out.writeRows(name, rows as Record<string, unknown>[]));
      }
      return { files: written, checks: [], datasets: {} };
    },
  };
}

/** The funding files with these platforms, and the federal periods the fixtures hold. */
function conduitsWith(platforms: PlatformEntry[]): StageModule {
  const base = loadFundingFiles(repoRoot());
  const scopes = base.scopes.map((scope) =>
    scope.scope === 'federal' ? { ...scope, cycles: [2024, 2026] } : scope,
  );
  const files: FundingFiles = { ...base, scopes, platforms };
  return {
    ...moneyConduitsStage,
    run: (ctx, _state, opts) => runMoneyConduits(ctx, opts, { files }),
  };
}

async function keysOf(bucket: DataBucket): Promise<string[]> {
  const keys: string[] = [];
  for await (const info of bucket.list('')) {
    keys.push(info.key);
  }
  return keys.sort();
}

async function context(bucket: DataBucket): Promise<RunContext> {
  const { log } = captureLogger();
  const made = await makeFetcher({
    bucket,
    log,
    clock: new TestClock(NOW),
    handler: (_req, url) => {
      if (url.pathname === '/robots.txt') {
        return robotsAnswer(url);
      }
      if (url.href === URL_26 || url.href === URL_24) {
        // The same made-up rows serve both cycles; 2024's conduit line has no earmarks.
        return {
          status: 200,
          headers: { 'content-type': 'application/zip' },
          body: zipOf({ 'itcont.txt': INDIV }),
          chunkSize: 97,
        };
      }
      return { status: 404, body: 'not found' };
    },
  });
  return createRunContext({
    env: { ...ENV, PIPELINE_RUN_ID: testRunId() },
    now: new Date(NOW),
    bucket,
    fetcher: made.fetcher,
    log,
  });
}

/** The earlier stages' outputs and the conduit's private lines the command reads. */
async function prepare(bucket: DataBucket, ctx: RunContext): Promise<void> {
  const cmRows = (cycle: number) => [
    cm(cycle, CAMPAIGN, 'H'),
    cm(cycle, LEADERSHIP_PAC, 'Q'),
    cm(cycle, PLATFORM, 'Q'),
    cm(cycle, CONDUIT, 'Q'),
  ];
  await runStage(
    fixtureStage('s07-money-bulk', { fec_cm_2024: cmRows(2024), fec_cm_2026: cmRows(2026) }),
    ctx,
    ['US'],
    { dryRun: false },
  );
  await runStage(
    fixtureStage('s07-money-links', {
      links: [2024, 2026].flatMap((cycle) => [
        link(cycle, CAMPAIGN, 'campaign'),
        link(cycle, LEADERSHIP_PAC, 'leadership_pac'),
      ]),
    }),
    ctx,
    ['US'],
    { dryRun: false },
  );
  await bucket.putBytes(bucketKeys.txnKey(2026, CAMPAIGN, CONDUIT), TXN_2026, 'application/gzip');
  await bucket.putBytes(bucketKeys.txnKey(2024, CAMPAIGN, CONDUIT), TXN_2024, 'application/gzip');
}

async function totalsOf(bucket: DataBucket, cycle: number): Promise<PlatformTotal[]> {
  const out: PlatformTotal[] = [];
  for await (const row of readStageRows(
    bucket,
    STAGE,
    'US',
    platformFiles(cycle).totals,
    PlatformTotalSchema,
  )) {
    out.push(row);
  }
  return out;
}

async function reportOf(bucket: DataBucket) {
  const out = [];
  for await (const row of readStageRows(
    bucket,
    STAGE,
    'US',
    'run_report',
    ConduitRunReportSchema,
  )) {
    out.push(row);
  }
  return out[0];
}

function campaignsOf(bucket: DataBucket, cycle: number) {
  return bucket.getJson(
    bucketKeys.stageOut(STAGE, 'US', platformFiles(cycle).campaigns),
    PlatformCampaignsSchema,
  );
}

async function m14Bytes(bucket: DataBucket): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const cycle of [2024, 2026]) {
    for (const name of M14_FILES) {
      const key = bucketKeys.stageOut(STAGE, 'US', `${name}_${String(cycle)}.ndjson.gz`);
      const bytes = await bucket.getBytes(key);
      out.set(key, Buffer.from(bytes ?? new Uint8Array()).toString('base64'));
    }
  }
  return out;
}

const PLATFORM_FIELDS = [
  'platforms_listed',
  'platform_rows_seen',
  'matched_rows',
  'remainder_rows',
  'campaigns_pending',
] as const;

/**
 * The report but for the platform fields, and but for the conduit counts: an unlisted platform is
 * a rule-1 conduit by PIPE-money-conduits' rules, a listed one never is.
 */
function withoutPlatformFields(report: Awaited<ReturnType<typeof reportOf>>) {
  return {
    ...report,
    run_id: null,
    cycles: (report?.cycles ?? []).map((cycle) => {
      const dropped: ReadonlySet<string> = new Set([...PLATFORM_FIELDS, 'conduits', 'read']);
      return Object.fromEntries(Object.entries(cycle).filter(([field]) => !dropped.has(field)));
    }),
  };
}

describe('money-conduits writes the platform totals (PIPE-money-platforms)', () => {
  it('money-conduits writes platform-totals-<cycle>.ndjson.gz with the matched total and platform-campaigns-<cycle>.json with the covered campaigns, and nothing else changes in its outputs', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = await context(bucket);
    await prepare(bucket, ctx);
    const result = await runStage(conduitsWith(ZZ_PLATFORMS), ctx, ['US'], { dryRun: false });
    expect(result.exitCode).toBe(0);

    // 2026: twelve platform rows, six of them the conduit's earmarks; the other six and a $500
    // refund are the remainder. The memo row is skipped.
    expect(await totalsOf(bucket, 2026)).toEqual([
      {
        campaign_committee_id: CAMPAIGN,
        platform_committee_id: PLATFORM,
        cycle: 2026,
        status: 'total',
        cents: 365_000 - 50_000,
        rows: 7,
        matched_rows: 6,
        matched_cents: 460_000,
      },
    ]);
    // 2024: the conduit's private line was written before earmarks existed.
    expect(await totalsOf(bucket, 2024)).toEqual([
      {
        campaign_committee_id: CAMPAIGN,
        platform_committee_id: PLATFORM,
        cycle: 2024,
        status: 'pending_conduit_rows',
        cents: null,
        rows: null,
        matched_rows: null,
        matched_cents: null,
      },
    ]);
    // The P-linked campaign only; the D-linked leadership PAC is not a campaign.
    for (const cycle of [2024, 2026]) {
      expect(await campaignsOf(bucket, cycle)).toEqual({
        version: 1,
        cycle,
        covered_campaigns: [CAMPAIGN],
      });
    }
    const report = await reportOf(bucket);
    expect(report?.cycles.map((cycle) => PLATFORM_FIELDS.map((field) => cycle[field]))).toEqual([
      [1, 13, 'under_5', 13, 1],
      [1, 13, 6, 7, 0],
    ]);
    // A listed platform is never a conduit; the conduit the campaign named is.
    const state = await bucket.getJson(
      bucketKeys.fundingStateKey('conduits.json'),
      ConduitsStateSchema,
    );
    expect(
      state?.conduits.map((record) => [record.committeeId, record.cycle, record.read]),
    ).toEqual([
      [CONDUIT, 2024, true],
      [CONDUIT, 2026, true],
    ]);
    expect(report?.cycles.map((cycle) => [cycle.conduits, cycle.read])).toEqual([
      [1, 1],
      [1, 1],
    ]);

    // The same run with no platform listed writes the same conduit files, byte for byte, and
    // the same report but for the platform fields.
    const listed = await m14Bytes(bucket);
    const listedReport = withoutPlatformFields(report);
    await resetStorage();
    const again = await context(bucket);
    await prepare(bucket, again);
    expect((await runStage(conduitsWith([]), again, ['US'], { dryRun: false })).exitCode).toBe(0);
    expect(await m14Bytes(bucket)).toEqual(listed);
    expect(withoutPlatformFields(await reportOf(bucket))).toEqual(listedReport);
  });

  it('with platforms.yaml empty no platform row is kept, the totals file is empty and covered_campaigns is []', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = await context(bucket);
    await prepare(bucket, ctx);
    const result = await runStage(conduitsWith([]), ctx, ['US'], { dryRun: false });
    expect(result.exitCode).toBe(0);
    for (const cycle of [2024, 2026]) {
      expect(await totalsOf(bucket, cycle)).toEqual([]);
      expect(await campaignsOf(bucket, cycle)).toEqual({
        version: 1,
        cycle,
        covered_campaigns: [],
      });
    }
    const report = await reportOf(bucket);
    for (const cycle of report?.cycles ?? []) {
      expect(PLATFORM_FIELDS.map((field) => cycle[field])).toEqual([
        0,
        'under_5',
        'under_5',
        'under_5',
        0,
      ]);
    }
    // The real data file is the same empty list until the owner reviews it.
    expect(loadFundingFiles(repoRoot()).platforms).toEqual([]);
  });

  it('no new key appears in the bucket but the stage outputs', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = await context(bucket);
    await prepare(bucket, ctx);
    const before = new Set(await keysOf(bucket));
    const result = await runStage(conduitsWith(ZZ_PLATFORMS), ctx, ['US'], { dryRun: false });
    expect(result.exitCode).toBe(0);
    const added = (await keysOf(bucket)).filter(
      (key) => !before.has(key) && !key.startsWith('cache/robots/'),
    );
    const prefix = bucketKeys.stageOutPrefix(STAGE, 'US');
    expect(added).toEqual(
      [
        ...[2024, 2026].flatMap((cycle) => [
          ...[...M14_FILES, 'platform_totals'].map(
            (name) => `${prefix}${name}_${String(cycle)}.ndjson.gz`,
          ),
          `${prefix}platform-campaigns-${String(cycle)}.json`,
        ]),
        `${prefix}run_report.ndjson.gz`,
        `${prefix}_meta.json`,
        bucketKeys.fundingStateKey('conduits.json'),
      ].sort(),
    );
    // The private lines are read, never rewritten; no stored output holds a name, a transaction
    // id or an earmark's date.
    expect(
      Buffer.from((await bucket.getBytes(bucketKeys.txnKey(2026, CAMPAIGN, CONDUIT))) ?? []),
    ).toEqual(TXN_2026);
    for (const key of added) {
      const bytes = Buffer.from((await bucket.getBytes(key)) ?? new Uint8Array());
      const text = (key.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8');
      expect(text, key).not.toContain('Fixture Person');
      expect(text, key).not.toContain('FIXTURE-');
      expect(text, key).not.toContain('2026-09-0');
    }
  });
});
