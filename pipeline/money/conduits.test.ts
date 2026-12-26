import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { loadFundingFiles } from '../lib/data-files.ts';
import type { FundingFiles } from '../lib/data-files.ts';
import { TestClock, makeFetcher, robotsAnswer } from '../lib/fetch/test-fakes.ts';
import type { Handler } from '../lib/fetch/test-fakes.ts';
import { repoRoot } from '../lib/paths.ts';
import { createRunContext, readStageRows, runStage } from '../lib/runner.ts';
import type { StageId, StageModule } from '../lib/runner.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import type { IndivStreamResult } from '../sources/fec/indiv-stream.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  CONDUITS_READER_VERSION,
  ConduitRunReportSchema,
  ConduitsStateSchema,
  MONEY_CONDUITS_STAGE,
  OrgPairRowSchema,
  Pair15eRowSchema,
  conduitsFromStream,
  excludedFromConduits,
  line23GapPasses,
  moneyConduitsStage,
  platformCandidates,
  readList,
  runMoneyConduits,
  weeklyConduitTests,
} from './conduits.ts';
import { PlatformCampaignsSchema, PlatformTotalSchema, platformFiles } from './platforms.ts';
import type {
  BDonorEntity,
  BFinanceFilerLink,
  CmRow,
  CommitteeSummaryRow,
  CommitteeTxnRow,
} from './types.ts';

// Made-up committee ids of the C99999xxx range; no real committee.
const CYCLE = 2026;
const GIVER = 'C99999001';
const CAMPAIGN = 'C99999101';
const OTHER_CAMPAIGN = 'C99999102';
const NOT_COVERED = 'C99999103';

function stream(parts: Partial<IndivStreamResult>): IndivStreamResult {
  return {
    pairs15e: [],
    pairs24: [],
    orgPairs: [],
    fiveOrMore: [],
    recipientCounts: [],
    counts: { lines: 0, memoSkipped: 0, no15eConduitId: 0 },
    ...parts,
  };
}

function txn(parts: Partial<CommitteeTxnRow>): CommitteeTxnRow {
  return {
    source: 'oth',
    cycle: CYCLE,
    committeeId: GIVER,
    reportType: 'M10',
    amendment: 'N',
    electionCode: 'P2026',
    transactionType: '24K',
    entityType: 'CCM',
    date: '2026-09-01',
    amountCents: 0,
    otherId: CAMPAIGN,
    candidateId: null,
    fileNumber: 1_000_001,
    memo: false,
    earmark: false,
    transactionId: null,
    ...parts,
  };
}

function summary(committeeId: string, line23Cents: number | null): CommitteeSummaryRow {
  return {
    cycle: CYCLE,
    committeeId,
    line23Cents,
    coverageEnd: '2026-09-30',
    totalReceiptsCents: null,
    individualContributionsCents: null,
    otherCommitteeContributionsCents: null,
    partyContributionsCents: null,
    totalDisbursementsCents: null,
  };
}

function cmRow(committeeId: string, type: string): CmRow {
  return {
    cycle: CYCLE,
    committeeId,
    name: 'FIXTURE COMMITTEE',
    designation: 'U',
    type,
    filingFrequency: 'Q',
    orgType: null,
    connectedOrgName: null,
    candidateId: null,
  };
}

function gapRecords(line23Cents: number, codedCents: number) {
  return weeklyConduitTests({
    cycle: CYCLE,
    txns: [txn({ amountCents: codedCents })],
    summaries: new Map([[GIVER, summary(GIVER, line23Cents)]]),
    excluded: new Set(),
  });
}

describe('conduit rule 3: the line 23 gap', () => {
  it('the gap rule passes at exactly $50,000 and half short, and fails at $49,999.99 or at 49% short', () => {
    // $100,000.00 on line 23, $50,000.00 coded: exactly $50,000 and exactly half short.
    expect(line23GapPasses(10_000_000, 5_000_000)).toBe(true);
    expect(gapRecords(10_000_000, 5_000_000)).toEqual([
      {
        committeeId: GIVER,
        cycle: CYCLE,
        basis: ['line23_gap'],
        recipientSideCents: null,
        read: true,
      },
    ]);
    // $49,999.99 short, still half short.
    expect(line23GapPasses(9_999_998, 4_999_999)).toBe(false);
    expect(gapRecords(9_999_998, 4_999_999)).toEqual([]);
    // $98,000.00 short of $200,000.00: 49% short.
    expect(line23GapPasses(20_000_000, 10_200_000)).toBe(false);
    expect(gapRecords(20_000_000, 10_200_000)).toEqual([]);
  });

  it('only the giver own non-memo 24K and 24Z rows in oth count as coded', () => {
    const records = weeklyConduitTests({
      cycle: CYCLE,
      txns: [
        txn({ amountCents: 4_000_000 }),
        txn({ amountCents: 5_000_000, memo: true }),
        txn({ amountCents: 5_000_000, source: 'pas2' }),
        txn({ amountCents: 5_000_000, transactionType: '24E' }),
        txn({ amountCents: 5_000_000, cycle: 2024 }),
      ],
      summaries: new Map([[GIVER, summary(GIVER, 10_000_000)]]),
      excluded: new Set(),
    });
    expect(records.map((record) => record.basis)).toEqual([['line23_gap']]);
  });
});

describe('platforms and the committees that are never conduits', () => {
  const recipients = Array.from({ length: 1000 }, (_, i) => `C9999${String(5000 + i)}`);

  it('a committee forwarding to 1,000 recipient committees is proposed as a platform and is not a conduit', () => {
    const result = stream({
      pairs15e: recipients.map((recipient) => ({
        recipient,
        conduit: GIVER,
        cents: 500_000,
        rows: 1,
      })),
      recipientCounts: [{ conduit: GIVER, recipients: 1000 }],
    });
    const candidates = platformCandidates(result, CYCLE, new Set());
    expect(candidates).toEqual([
      {
        kind: 'platform_candidate',
        personKey: null,
        cycle: CYCLE,
        candidateId: null,
        committeeId: GIVER,
        evidence: { recipients: 1000 },
      },
    ]);
    const excluded = excludedFromConduits([], new Set(), new Set([GIVER]));
    expect(conduitsFromStream(result, CYCLE, excluded, new Set(recipients))).toEqual([]);
    // Already in platforms.yaml: no new candidate.
    expect(platformCandidates(result, CYCLE, new Set([GIVER]))).toEqual([]);
  });

  it('999 recipients is not', () => {
    const result = stream({
      pairs15e: recipients
        .slice(0, 999)
        .map((recipient) => ({ recipient, conduit: GIVER, cents: 500_000, rows: 1 })),
      recipientCounts: [{ conduit: GIVER, recipients: 999 }],
    });
    expect(platformCandidates(result, CYCLE, new Set())).toEqual([]);
    const found = conduitsFromStream(result, CYCLE, new Set(), new Set([recipients[0] ?? '']));
    expect(found.map((record) => [record.committeeId, record.read])).toEqual([[GIVER, true]]);
  });

  it('platforms, party committees and candidate committees are never conduits', () => {
    const types = ['X', 'Y', 'Z', 'H', 'S', 'P'];
    const ids = types.map((_, i) => `C9999920${String(i)}`);
    const pac = 'C99999300';
    const platform = 'C99999400';
    const excluded = excludedFromConduits(
      [...ids.map((id, i) => cmRow(id, types[i] ?? '')), cmRow(pac, 'Q')],
      new Set([platform]),
      new Set(),
    );
    expect([...excluded].sort()).toEqual([...ids, platform].sort());
    const all = [...ids, pac, platform];
    const fromStream = conduitsFromStream(
      stream({
        pairs15e: all.map((conduit) => ({ recipient: CAMPAIGN, conduit, cents: 500_000, rows: 1 })),
        pairs24: all.map((conduit) => ({ conduit, recipient: CAMPAIGN, cents: 500_000, rows: 1 })),
      }),
      CYCLE,
      excluded,
      new Set([CAMPAIGN]),
    );
    expect(fromStream.map((record) => record.committeeId)).toEqual([pac]);
    const weekly = weeklyConduitTests({
      cycle: CYCLE,
      txns: all.map((committeeId) => txn({ committeeId, earmark: true, amountCents: 100 })),
      summaries: new Map(all.map((id) => [id, summary(id, 10_000_000)])),
      excluded,
    });
    expect(weekly.map((record) => record.committeeId)).toEqual([pac]);
  });
});

describe('which conduits are read', () => {
  it('a rule-1 conduit is read at $1,000.00 to a covered committee and not at $999.99', () => {
    const at = (cents: number) =>
      conduitsFromStream(
        stream({
          pairs15e: [
            { recipient: CAMPAIGN, conduit: GIVER, cents, rows: 1 },
            // Money to a committee no covered person owns never counts toward the floor.
            { recipient: NOT_COVERED, conduit: GIVER, cents: 10_000_000, rows: 9 },
          ],
        }),
        CYCLE,
        new Set(),
        new Set([CAMPAIGN, OTHER_CAMPAIGN]),
      );
    expect(at(100_000)).toEqual([
      {
        committeeId: GIVER,
        cycle: CYCLE,
        basis: ['recipient_15e'],
        recipientSideCents: 100_000,
        read: true,
      },
    ]);
    expect(at(99_999)).toEqual([
      {
        committeeId: GIVER,
        cycle: CYCLE,
        basis: ['recipient_15e'],
        recipientSideCents: 99_999,
        read: false,
      },
    ]);
  });

  it('the 24T and 24I side never adds to the recipient side', () => {
    const records = conduitsFromStream(
      stream({
        pairs15e: [{ recipient: CAMPAIGN, conduit: GIVER, cents: 60_000, rows: 1 }],
        pairs24: [{ conduit: GIVER, recipient: CAMPAIGN, cents: 60_000, rows: 1 }],
      }),
      CYCLE,
      new Set(),
      new Set([CAMPAIGN]),
    );
    expect(records).toEqual([
      {
        committeeId: GIVER,
        cycle: CYCLE,
        basis: ['recipient_15e', 'conduit_24t_24i'],
        recipientSideCents: 60_000,
        read: false,
      },
    ]);
  });

  it('rules 2 and 3 are always read', () => {
    const records = weeklyConduitTests({
      cycle: CYCLE,
      txns: [txn({ committeeId: GIVER, transactionType: '24K', earmark: true, amountCents: 100 })],
      summaries: new Map([[OTHER_CAMPAIGN, summary(OTHER_CAMPAIGN, 5_000_000)]]),
      excluded: new Set(),
    });
    expect(records).toEqual([
      {
        committeeId: GIVER,
        cycle: CYCLE,
        basis: ['bulk_earmark_text'],
        recipientSideCents: null,
        read: true,
      },
      {
        committeeId: OTHER_CAMPAIGN,
        cycle: CYCLE,
        basis: ['line23_gap'],
        recipientSideCents: null,
        read: true,
      },
    ]);
  });

  it('readList unions the bases of one committee', () => {
    const quarterly = [
      {
        committeeId: GIVER,
        cycle: CYCLE,
        basis: ['recipient_15e' as const],
        recipientSideCents: 10,
        read: false,
      },
      {
        committeeId: CAMPAIGN,
        cycle: CYCLE,
        basis: ['conduit_24t_24i' as const],
        recipientSideCents: null,
        read: false,
      },
      {
        committeeId: GIVER,
        cycle: 2024,
        basis: ['recipient_15e' as const],
        recipientSideCents: 100_000,
        read: true,
      },
    ];
    const weekly = [
      {
        committeeId: GIVER,
        cycle: CYCLE,
        basis: ['line23_gap' as const, 'bulk_earmark_text' as const],
        recipientSideCents: null,
        read: true,
      },
    ];
    expect(readList(quarterly, weekly)).toEqual([
      { committeeId: GIVER, cycle: 2024, basis: ['recipient_15e'] },
      {
        committeeId: GIVER,
        cycle: CYCLE,
        basis: ['recipient_15e', 'bulk_earmark_text', 'line23_gap'],
      },
    ]);
  });
});

const CONDUIT_TEST_ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: null,
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const URL_24 = 'https://www.fec.gov/files/bulk-downloads/2024/indiv24.zip';
const URL_24_INSERT = 'https://www.fec.gov/files/bulk-downloads/2024/indiv24_insert.zip';
const URL_24_DELETE = 'https://www.fec.gov/files/bulk-downloads/2024/indiv24_delete.zip';
const URL_26 = 'https://www.fec.gov/files/bulk-downloads/2026/indiv26.zip';
const SYNTHETIC_INDIV = readFileSync(
  join(import.meta.dirname, '__fixtures__', 'conduits', 'zz-indiv-synthetic.txt'),
);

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

function testFundingFiles(cycles: readonly number[] = [2024, 2026]): FundingFiles {
  const base = loadFundingFiles(repoRoot());
  return {
    ...base,
    scopes: base.scopes.map((scope) =>
      scope.scope === 'federal' ? { ...scope, cycles: [...cycles] } : scope,
    ),
    platforms: [],
  };
}

function testLink(cycle: number, committeeId: string, candidateId: string): BFinanceFilerLink {
  return {
    source_key: `bioguide:Z000001|${committeeId}|${String(cycle)}`,
    person_key: 'bioguide:Z000001',
    scope: 'federal',
    cycle,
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
    checked_at: '2026-12-04T12:00:00.000Z',
  };
}

describe('money-conduits closed-cycle reuse', () => {
  const zip24 = storedZip([{ name: 'itcont.txt', data: SYNTHETIC_INDIV }]);
  const zip26 = storedZip([{ name: 'itcont.txt', data: SYNTHETIC_INDIV }]);

  async function makeCtx(
    bucket: ReturnType<typeof createMemoryBucket>,
    nowIso: string,
    runId: string,
    handler: Handler,
  ) {
    const { log } = captureLogger();
    const made = await makeFetcher({
      bucket,
      log,
      clock: new TestClock(nowIso),
      handler: (req, url) => {
        if (url.pathname === '/robots.txt') return robotsAnswer(url);
        return handler(req, url);
      },
    });
    const ctx = createRunContext({
      env: { ...CONDUIT_TEST_ENV, PIPELINE_RUN_ID: runId },
      now: new Date(nowIso),
      bucket,
      fetcher: made.fetcher,
      log,
    });
    return { ctx, requests: () => made.transport.pages().map((req) => `${req.method} ${req.url}`) };
  }

  async function seedBulkAndLinks(
    bucket: ReturnType<typeof createMemoryBucket>,
    cycles: readonly number[],
  ) {
    const { ctx } = await makeCtx(bucket, '2026-12-04T12:00:00.000Z', 'seed-1', () => ({
      status: 404,
    }));
    const cmFiles: Record<string, CmRow[]> = {};
    for (const cycle of cycles) {
      cmFiles[`fec_cm_${String(cycle)}`] = [
        { ...cmRow('C00303305', 'H'), cycle, designation: 'P' },
        { ...cmRow('C00369033', 'S'), cycle, designation: 'P' },
        { ...cmRow('C00363770', 'Q'), cycle },
        { ...cmRow('C00843003', 'V'), cycle },
      ];
    }
    await runStage(fixtureStage('s07-money-bulk', cmFiles), ctx, ['US'], { dryRun: false });
    await runStage(
      fixtureStage('s07-money-links', {
        links: cycles.flatMap((cycle) => [
          testLink(cycle, 'C00303305', 'H2TX03126'),
          testLink(cycle, 'C00369033', 'S2TX00106'),
        ]),
      }),
      ctx,
      ['US'],
      { dryRun: false },
    );
  }

  function stageFor(
    files: FundingFiles,
    extra: { force?: boolean; readerVersion?: number } = {},
  ): StageModule {
    return {
      ...moneyConduitsStage,
      run: (ctx, _state, opts) => runMoneyConduits(ctx, opts, { files, ...extra }),
    };
  }

  it('reuses prior per-cycle conduit and platform files for an unchanged closed cycle without re-streaming indiv<yy>.zip', async () => {
    const bucket = createMemoryBucket();
    await seedBulkAndLinks(bucket, [2024, 2026]);
    const files = testFundingFiles([2024, 2026]);

    // First run streams both 2024 (closed) and 2026 (open).
    const first = await makeCtx(bucket, '2026-12-04T12:00:00.000Z', 'run-1', (req, url) => {
      if (url.href === URL_24) {
        return {
          status: 200,
          headers: {
            'content-type': 'application/zip',
            'content-length': String(zip24.byteLength),
          },
          ...(req.method === 'HEAD' ? {} : { body: zip24 }),
        };
      }
      if (url.href === URL_26) {
        return {
          status: 200,
          headers: {
            'content-type': 'application/zip',
            'content-length': String(zip26.byteLength),
          },
          ...(req.method === 'HEAD' ? {} : { body: zip26 }),
        };
      }
      return { status: 404 };
    });
    expect((await runStage(stageFor(files), first.ctx, ['US'], { dryRun: false })).exitCode).toBe(
      0,
    );
    expect(first.requests()).toEqual([`GET ${URL_24}`, `GET ${URL_26}`]);

    // Second run on a later date: 2024 change zips are empty (<= 192 bytes) and size matches -> reuse!
    // 2026 is the open current cycle -> streams as usual.
    const second = await makeCtx(bucket, '2026-12-11T12:00:00.000Z', 'run-2', (req, url) => {
      if (url.href === URL_24 && req.method === 'HEAD') {
        return {
          status: 200,
          headers: {
            'content-length': String(zip24.byteLength),
            'last-modified': 'Fri, 11 Dec 2026 06:00:00 GMT',
          },
        };
      }
      if (url.href === URL_24_INSERT || url.href === URL_24_DELETE) {
        return { status: 200, headers: { 'content-length': '128' } };
      }
      if (url.href === URL_26) {
        return {
          status: 200,
          headers: {
            'content-type': 'application/zip',
            'content-length': String(zip26.byteLength),
          },
          ...(req.method === 'HEAD' ? {} : { body: zip26 }),
        };
      }
      return { status: 404 };
    });
    expect((await runStage(stageFor(files), second.ctx, ['US'], { dryRun: false })).exitCode).toBe(
      0,
    );
    expect(second.requests()).toEqual([
      `HEAD ${URL_24}`,
      `HEAD ${URL_24_INSERT}`,
      `HEAD ${URL_24_DELETE}`,
      `GET ${URL_26}`,
    ]);

    // Verify carried-forward 2024 stage files, state, and run report remain intact.
    const pairs24: unknown[] = [];
    for await (const row of readStageRows(
      bucket,
      MONEY_CONDUITS_STAGE,
      'US',
      'pairs_15e_2024',
      Pair15eRowSchema,
    )) {
      pairs24.push(row);
    }
    expect(pairs24).toEqual([
      { recipient: 'C00303305', conduit: 'C00363770', cents: 100_000, rows: 1 },
      { recipient: 'C00369033', conduit: 'C00363770', cents: 75_000, rows: 2 },
    ]);
    const totals24: unknown[] = [];
    for await (const row of readStageRows(
      bucket,
      MONEY_CONDUITS_STAGE,
      'US',
      platformFiles(2024).totals,
      PlatformTotalSchema,
    )) {
      totals24.push(row);
    }
    expect(totals24).toEqual([]);
    expect(
      await bucket.getJson(
        bucketKeys.stageOut(MONEY_CONDUITS_STAGE, 'US', platformFiles(2024).campaigns),
        PlatformCampaignsSchema,
      ),
    ).toEqual({ version: 1, cycle: 2024, covered_campaigns: [] });

    const state = await bucket.getJson(
      bucketKeys.fundingStateKey('conduits.json'),
      ConduitsStateSchema,
    );
    expect(state?.streamed_at).toEqual({
      '2024': '2026-12-04T12:00:00.000Z',
      '2026': '2026-12-11T12:00:00.000Z',
    });
    expect(state?.conduits).toEqual([
      {
        committeeId: 'C00363770',
        cycle: 2024,
        basis: ['recipient_15e', 'conduit_24t_24i'],
        recipientSideCents: 175_000,
        read: true,
      },
      {
        committeeId: 'C00363770',
        cycle: 2026,
        basis: ['recipient_15e', 'conduit_24t_24i'],
        recipientSideCents: 175_000,
        read: true,
      },
    ]);

    const reports = [];
    for await (const row of readStageRows(
      bucket,
      MONEY_CONDUITS_STAGE,
      'US',
      'run_report',
      ConduitRunReportSchema,
    )) {
      reports.push(row);
    }
    expect(reports[0]?.cycles.map((c) => [c.cycle, c.lines, c.conduits])).toEqual([
      [2024, 17, 1],
      [2026, 17, 1],
    ]);
  });

  it('re-streams a closed cycle when change zip exceeds 192 bytes or rule inputs change', async () => {
    const bucket = createMemoryBucket();
    await seedBulkAndLinks(bucket, [2024]);
    const files = testFundingFiles([2024]);

    const first = await makeCtx(bucket, '2026-12-04T12:00:00.000Z', 'run-1', (req, url) => {
      if (url.href === URL_24) {
        return {
          status: 200,
          headers: { 'content-length': String(zip24.byteLength) },
          ...(req.method === 'HEAD' ? {} : { body: zip24 }),
        };
      }
      return { status: 404 };
    });
    expect((await runStage(stageFor(files), first.ctx, ['US'], { dryRun: false })).exitCode).toBe(
      0,
    );

    // Non-empty insert zip (> 192 bytes) forces full re-stream.
    const changed = await makeCtx(bucket, '2026-12-11T12:00:00.000Z', 'run-2', (req, url) => {
      if (url.href === URL_24) {
        return {
          status: 200,
          headers: { 'content-length': String(zip24.byteLength) },
          ...(req.method === 'HEAD' ? {} : { body: zip24 }),
        };
      }
      if (url.href === URL_24_INSERT) return { status: 200, headers: { 'content-length': '256' } };
      if (url.href === URL_24_DELETE) return { status: 200, headers: { 'content-length': '128' } };
      return { status: 404 };
    });
    expect((await runStage(stageFor(files), changed.ctx, ['US'], { dryRun: false })).exitCode).toBe(
      0,
    );
    expect(changed.requests()).toEqual([
      `HEAD ${URL_24}`,
      `HEAD ${URL_24_INSERT}`,
      `HEAD ${URL_24_DELETE}`,
      `GET ${URL_24}`,
    ]);

    // Adding a listed platform changes the rule version and forces re-stream without even HEADing change zips.
    const withPlatform: FundingFiles = {
      ...files,
      platforms: [
        {
          entity: 'fec:C99999801',
          basis: 'own_words',
          cycle: null,
          recipient_count: null,
          quote: 'Fixture payment platform committee registration.',
          quote_url: 'https://www.fec.gov/data/committee/C99999801/',
          read_on: '2026-12-04',
          saved_copy_sha256: null,
          decided_on: '2026-12-04',
        },
      ],
    };
    const ruleChanged = await makeCtx(bucket, '2026-12-12T12:00:00.000Z', 'run-3', (req, url) => {
      if (url.href === URL_24) {
        return {
          status: 200,
          headers: { 'content-length': String(zip24.byteLength) },
          ...(req.method === 'HEAD' ? {} : { body: zip24 }),
        };
      }
      if (url.href === URL_24_INSERT || url.href === URL_24_DELETE) {
        return { status: 200, headers: { 'content-length': '128' } };
      }
      return { status: 404 };
    });
    expect(
      (await runStage(stageFor(withPlatform), ruleChanged.ctx, ['US'], { dryRun: false })).exitCode,
    ).toBe(0);
    expect(ruleChanged.requests()).toEqual([`GET ${URL_24}`]);
  });

  it('keeps closed cycles cached when a new major committee or link appears, recomputing conduits from stored pairs, and re-streams on readerVersion bump or --force', async () => {
    const bucket = createMemoryBucket();
    // Seed 2024 with ONLY C00369033 linked initially (recipientSideCents = 75_000 -> read: false).
    // Also mark C00843003 as a regular PAC (type Q) rather than a super PAC to verify org_pairs
    // are stored for every committee regardless of ruleM.
    const seed = await makeCtx(bucket, '2026-12-04T12:00:00.000Z', 'seed-1', () => ({
      status: 404,
    }));
    await runStage(
      fixtureStage('s07-money-bulk', {
        fec_cm_2024: [
          { ...cmRow('C00303305', 'H'), cycle: 2024, designation: 'P' },
          { ...cmRow('C00369033', 'S'), cycle: 2024, designation: 'P' },
          { ...cmRow('C00363770', 'Q'), cycle: 2024 },
          { ...cmRow('C00843003', 'Q'), cycle: 2024 },
        ],
      }),
      seed.ctx,
      ['US'],
      { dryRun: false },
    );
    await runStage(
      fixtureStage('s07-money-links', {
        links: [testLink(2024, 'C00369033', 'S2TX00106')],
      }),
      seed.ctx,
      ['US'],
      { dryRun: false },
    );
    const files = testFundingFiles([2024]);

    const serve2024: Handler = (req, url) => {
      if (url.href === URL_24) {
        return {
          status: 200,
          headers: { 'content-length': String(zip24.byteLength) },
          ...(req.method === 'HEAD' ? {} : { body: zip24 }),
        };
      }
      if (url.href === URL_24_INSERT || url.href === URL_24_DELETE) {
        return { status: 200, headers: { 'content-length': '128' } };
      }
      return { status: 404 };
    };

    // Run 1: streams 2024, stores org_pairs for non-super-PAC C00843003, conduit read=false (75_000).
    const first = await makeCtx(bucket, '2026-12-04T12:00:00.000Z', 'run-1', serve2024);
    expect((await runStage(stageFor(files), first.ctx, ['US'], { dryRun: false })).exitCode).toBe(
      0,
    );
    expect(first.requests()).toEqual([`GET ${URL_24}`]);

    const orgPairs = [];
    for await (const row of readStageRows(
      bucket,
      MONEY_CONDUITS_STAGE,
      'US',
      'org_pairs_2024',
      OrgPairRowSchema,
    )) {
      orgPairs.push(row);
    }
    expect(orgPairs).toEqual([
      { recipient: 'C00843003', orgName: 'FIXTURE CIVIC ORG', cents: 1_500_000 },
    ]);
    const state1 = await bucket.getJson(
      bucketKeys.fundingStateKey('conduits.json'),
      ConduitsStateSchema,
    );
    expect(state1?.conduits).toEqual([
      {
        committeeId: 'C00363770',
        cycle: 2024,
        basis: ['recipient_15e', 'conduit_24t_24i'],
        recipientSideCents: 75_000,
        read: false,
      },
    ]);

    // Add a new major committee in s07-funding and a new link (C00303305 -> +100_000) in s07-money-links.
    const majorEntity: BDonorEntity = {
      source_key: 'fec:C00843003',
      entity_type: 'fec_committee',
      scope: 'federal',
      fec_committee_id: 'C00843003',
      name_as_filed: 'FIXTURE COMMITTEE',
      display_name: null,
      display_name_on: null,
      fec_committee_type: 'Q',
      fec_designation: 'U',
      fec_org_type: null,
      connected_org_name: null,
      connected_org_source: null,
      connected_org_relationship: null,
      is_lobbyist_registrant: null,
      is_conduit: false,
      conduit_basis: null,
      is_platform: false,
      platform_basis: null,
      is_major: true,
      major_channel: 'direct',
      major_cycle: 2026,
      major_amount_cents: 50_000_000,
      group_key: null,
      lda_registrant_ids: null,
      lda_registrant_name: null,
      lda_issue_codes: null,
      reviewed_on: null,
      field_meta: {},
    };
    const updateCtx = await makeCtx(bucket, '2026-12-10T12:00:00.000Z', 'seed-2', () => ({
      status: 404,
    }));
    await runStage(
      fixtureStage('s07-funding', { donor_entities: [majorEntity] }),
      updateCtx.ctx,
      ['US'],
      { dryRun: false },
    );
    await runStage(
      fixtureStage('s07-money-links', {
        links: [testLink(2024, 'C00369033', 'S2TX00106'), testLink(2024, 'C00303305', 'H2TX03126')],
      }),
      updateCtx.ctx,
      ['US'],
      { dryRun: false },
    );

    // Run 2: 2024 must NOT re-stream indiv24.zip, yet conduits.json updates to 175_000 & read: true.
    const second = await makeCtx(bucket, '2026-12-11T12:00:00.000Z', 'run-2', serve2024);
    expect((await runStage(stageFor(files), second.ctx, ['US'], { dryRun: false })).exitCode).toBe(
      0,
    );
    expect(second.requests()).toEqual([
      `HEAD ${URL_24}`,
      `HEAD ${URL_24_INSERT}`,
      `HEAD ${URL_24_DELETE}`,
    ]);
    const state2 = await bucket.getJson(
      bucketKeys.fundingStateKey('conduits.json'),
      ConduitsStateSchema,
    );
    expect(state2?.conduits).toEqual([
      {
        committeeId: 'C00363770',
        cycle: 2024,
        basis: ['recipient_15e', 'conduit_24t_24i'],
        recipientSideCents: 175_000,
        read: true,
      },
    ]);
    const reports2 = [];
    for await (const row of readStageRows(
      bucket,
      MONEY_CONDUITS_STAGE,
      'US',
      'run_report',
      ConduitRunReportSchema,
    )) {
      reports2.push(row);
    }
    expect(reports2[0]?.cycles[0]?.read).toBe(1);

    // Run 3: raising CONDUITS_READER_VERSION invalidates the fingerprint and forces a re-stream.
    const bumped = await makeCtx(bucket, '2026-12-12T12:00:00.000Z', 'run-3', serve2024);
    expect(
      (
        await runStage(
          stageFor(files, { readerVersion: CONDUITS_READER_VERSION + 1 }),
          bumped.ctx,
          ['US'],
          { dryRun: false },
        )
      ).exitCode,
    ).toBe(0);
    expect(bumped.requests()).toEqual([`GET ${URL_24}`]);

    // Run 4: --force bypasses closed-cycle reuse even when everything matches.
    const forced = await makeCtx(bucket, '2026-12-13T12:00:00.000Z', 'run-4', serve2024);
    expect(
      (
        await runStage(
          stageFor(files, { force: true, readerVersion: CONDUITS_READER_VERSION + 1 }),
          forced.ctx,
          ['US'],
          { dryRun: false },
        )
      ).exitCode,
    ).toBe(0);
    expect(forced.requests()).toEqual([`GET ${URL_24}`]);
  });
});
