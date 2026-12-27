import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { loadFundingFiles } from '../../lib/data-files.ts';
import { TestClock, makeFetcher, robotsAnswer } from '../../lib/fetch/test-fakes.ts';
import { repoRoot } from '../../lib/paths.ts';
import { StageMetaSchema, createRunContext, readStageRows, runStage } from '../../lib/runner.ts';
import type { RunContext, StageId, StageModule } from '../../lib/runner.ts';
import {
  ConduitsStateSchema,
  OrgPairRowSchema,
  moneyConduitsStage,
  runMoneyConduits,
} from '../../money/conduits.ts';
import { platformFiles } from '../../money/platforms.ts';
import type { BFinanceFilerLink, CmRow } from '../../money/types.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { getTestBucket, resetStorage, testRunId } from '../../testing/setup.ts';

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

const SYNTHETIC = readFileSync(
  join(repoRoot(), 'pipeline', 'money', '__fixtures__', 'conduits', 'zz-indiv-synthetic.txt'),
);
const URL_24 = 'https://www.fec.gov/files/bulk-downloads/2024/indiv24.zip';
const URL_26 = 'https://www.fec.gov/files/bulk-downloads/2026/indiv26.zip';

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
    designation: type === 'H' || type === 'S' ? 'P' : 'U',
    type,
    filingFrequency: 'Q',
    orgType: null,
    connectedOrgName: null,
    candidateId: null,
  };
}

function committeeLink(committeeId: string, candidateId: string): BFinanceFilerLink {
  return {
    source_key: `bioguide:Z000001|${committeeId}|2026`,
    person_key: 'bioguide:Z000001',
    scope: 'federal',
    cycle: 2026,
    filer_kind: 'fec_committee',
    fec_candidate_id: candidateId,
    fec_committee_id: committeeId,
    state_filer_id: null,
    committee_name: 'FIXTURE CAMPAIGN',
    fec_committee_type: candidateId.startsWith('H') ? 'H' : 'S',
    fec_designation: 'P',
    link_kind: 'campaign',
    campaign_group: candidateId.startsWith('H') ? 'house' : 'senate_2026',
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

/** `money-conduits` over the federal periods the fixtures hold, 2024 and 2026. */
function conduitsStage(): StageModule {
  const base = loadFundingFiles(repoRoot());
  const scopes = base.scopes.map((scope) =>
    scope.scope === 'federal' ? { ...scope, cycles: [2024, 2026] } : scope,
  );
  return {
    ...moneyConduitsStage,
    run: (ctx, _state, opts) => runMoneyConduits(ctx, opts, { files: { ...base, scopes } }),
  };
}

async function keysOf(bucket: DataBucket): Promise<string[]> {
  const keys: string[] = [];
  for await (const info of bucket.list('')) {
    keys.push(info.key);
  }
  return keys.sort();
}

async function context(bucket: DataBucket): Promise<{ ctx: RunContext; requests: () => string[] }> {
  const { log } = captureLogger();
  const made = await makeFetcher({
    bucket,
    log,
    clock: new TestClock(NOW),
    handler: (_req, url) => {
      if (url.pathname === '/robots.txt') {
        return robotsAnswer(url);
      }
      if (url.href === URL_26) {
        return {
          status: 200,
          headers: { 'content-type': 'application/zip' },
          body: zipOf({ 'itcont.txt': SYNTHETIC }),
          chunkSize: 61,
        };
      }
      if (url.href === URL_24) {
        return {
          status: 200,
          headers: { 'content-type': 'application/zip' },
          body: zipOf({ 'itcont.txt': new Uint8Array() }),
        };
      }
      return { status: 404, body: 'not found' };
    },
  });
  const ctx = createRunContext({
    env: { ...ENV, PIPELINE_RUN_ID: testRunId() },
    now: new Date(NOW),
    bucket,
    fetcher: made.fetcher,
    log,
  });
  return { ctx, requests: () => made.transport.pages().map((req) => req.url) };
}

describe('streamIndiv in money-conduits', () => {
  it('streamIndiv writes nothing to the bucket', async () => {
    const { bucket } = await getTestBucket('data');
    const { ctx, requests } = await context(bucket);
    // The earlier stages' outputs the command reads: cm of both cycles and a links output.
    const cmRows = (cycle: number) => [
      cm(cycle, 'C00303305', 'H'),
      cm(cycle, 'C00369033', 'S'),
      cm(cycle, 'C00363770', 'Q'),
      cm(cycle, 'C00843003', 'V'),
    ];
    await runStage(
      fixtureStage('s07-money-bulk', { fec_cm_2024: cmRows(2024), fec_cm_2026: cmRows(2026) }),
      ctx,
      ['US'],
      { dryRun: false },
    );
    await runStage(
      fixtureStage('s07-money-links', {
        links: [committeeLink('C00303305', 'H2TX03126'), committeeLink('C00369033', 'S2TX00106')],
      }),
      ctx,
      ['US'],
      { dryRun: false },
    );
    const before = new Set(await keysOf(bucket));

    const result = await runStage(conduitsStage(), ctx, ['US'], { dryRun: false });
    expect(result.exitCode).toBe(0);
    expect(requests()).toEqual([URL_24, URL_26]);

    const added = (await keysOf(bucket)).filter((key) => !before.has(key));
    // The fetcher's robots cache is the fetcher's own; every other new key is a stage output.
    const outputs = added.filter((key) => !key.startsWith('cache/robots/'));
    const prefix = bucketKeys.stageOutPrefix('s07-money-conduits', 'US');
    const expected = [
      ...[2024, 2026].flatMap((cycle) =>
        [
          'five_flags',
          'org_pairs',
          'pairs_15e',
          'pairs_24',
          'platform_candidates',
          'recipient_counts',
        ].map((name) => `${prefix}${name}_${String(cycle)}.ndjson.gz`),
      ),
      // Each cycle's platform totals and campaigns read (PIPE-money-platforms),
      // written with no platform listed too.
      ...[2024, 2026].flatMap((cycle) => [
        `${prefix}${platformFiles(cycle).totals}.ndjson.gz`,
        `${prefix}${platformFiles(cycle).campaigns}`,
      ]),
      `${prefix}run_report.ndjson.gz`,
      `${prefix}_meta.json`,
      bucketKeys.fundingStateKey('conduits.json'),
    ].sort();
    expect(outputs).toEqual(expected);
    expect(added.some((key) => key.startsWith('cache/raw/') || key.startsWith('datasets/'))).toBe(
      false,
    );

    const state = await bucket.getJson(
      bucketKeys.fundingStateKey('conduits.json'),
      ConduitsStateSchema,
    );
    expect(state).toEqual({
      version: 1,
      streamed_at: { '2024': NOW, '2026': NOW },
      conduits: [
        {
          committeeId: 'C00363770',
          cycle: 2026,
          basis: ['recipient_15e', 'conduit_24t_24i'],
          recipientSideCents: 175_000,
          read: true,
        },
      ],
      cycle_meta: {
        '2024': { content_length: expect.any(Number), rule_version: expect.any(String) },
        '2026': { content_length: expect.any(Number), rule_version: expect.any(String) },
      },
    });
    const orgPairs = [];
    for await (const row of readStageRows(
      bucket,
      's07-money-conduits',
      'US',
      'org_pairs_2026',
      OrgPairRowSchema,
    )) {
      orgPairs.push(row);
    }
    expect(orgPairs).toEqual([
      { recipient: 'C00843003', orgName: 'FIXTURE CIVIC ORG', cents: 1_500_000 },
    ]);
    // No stored byte holds a contributor's name.
    for (const key of outputs) {
      const bytes = await bucket.getBytes(key);
      expect(Buffer.from(bytes ?? new Uint8Array()).includes('Fixture Person')).toBe(false);
    }
  });

  it('without a links output no rule-1 conduit is read and the report says links_missing', async () => {
    const { bucket } = await getTestBucket('data');
    const { ctx } = await context(bucket);
    const cmRows = (cycle: number) => [cm(cycle, 'C00363770', 'Q')];
    await runStage(
      fixtureStage('s07-money-bulk', { fec_cm_2024: cmRows(2024), fec_cm_2026: cmRows(2026) }),
      ctx,
      ['US'],
      { dryRun: false },
    );
    const result = await runStage(conduitsStage(), ctx, ['US'], { dryRun: false });
    expect(result.exitCode).toBe(0);
    const state = await bucket.getJson(
      bucketKeys.fundingStateKey('conduits.json'),
      ConduitsStateSchema,
    );
    expect(
      state?.conduits.map((record) => [record.committeeId, record.recipientSideCents, record.read]),
    ).toEqual([['C00363770', 0, false]]);
    const meta = await bucket.getJson(
      bucketKeys.stageMeta('s07-money-conduits', 'US'),
      StageMetaSchema,
    );
    expect(meta?.checks).toContainEqual({
      name: 'links_missing',
      passed: false,
      detail: 'no s07-money-links output: no rule-1 conduit is read',
    });
  });

  it('a missing cm output fails the blocking input check and writes nothing', async () => {
    const { bucket } = await getTestBucket('data');
    const { ctx, requests } = await context(bucket);
    const result = await runStage(moneyConduitsStage, ctx, ['US'], { dryRun: false });
    expect(result.exitCode).toBe(1);
    expect(result.summaries[0]?.failedChecks).toEqual(['input:s07-money-bulk']);
    expect(requests()).toEqual([]);
    expect(
      await bucket.getJson(bucketKeys.fundingStateKey('conduits.json'), ConduitsStateSchema),
    ).toBeNull();
  });
});
