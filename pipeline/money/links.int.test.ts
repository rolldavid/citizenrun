import { createHash } from 'node:crypto';
import { BFinanceFilerLinkSchema } from '@citizenrun/shared/kinds';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { NO_FETCHER, createRunContext, readStageRows, runStage } from '../lib/runner.ts';
import type { RunContext, StageModule } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { cclRows, cmRows, cnRows, linkFixture } from './links.fixtures.ts';
import {
  LinkCheckedRowSchema,
  LinkQueueStateSchema,
  LinkRunReportSchema,
  moneyLinksStage,
} from './links.ts';
import { LinkQueueItemSchema } from './types.ts';
import type { CmRow, CnRow, LeadershipRow } from './types.ts';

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
const EDITION = '2026-12-01';
const CRUZ = 'bioguide:C001098';

beforeEach(async () => {
  await resetStorage();
});

async function context(now: string = NOW): Promise<{ ctx: RunContext; bucket: DataBucket }> {
  const { bucket } = await getTestBucket('data');
  const { log } = captureLogger();
  const ctx = createRunContext({
    env: { ...ENV, PIPELINE_RUN_ID: testRunId() },
    now: new Date(now),
    bucket,
    fetcher: NO_FETCHER,
    log,
  });
  return { ctx, bucket };
}

async function writeLegislators(bucket: DataBucket): Promise<void> {
  const bytes = new TextEncoder().encode(linkFixture('legislators-current.csv'));
  await bucket.putBytes(
    bucketKeys.dataset('congress-legislators', EDITION, 'legislators-current.csv'),
    bytes,
    'text/csv',
  );
  await bucket.putBytes(
    bucketKeys.dataset('congress-legislators', EDITION, '_edition.json'),
    new TextEncoder().encode(
      JSON.stringify({
        dataset: 'congress-legislators',
        edition: EDITION,
        downloaded_on: EDITION,
        source_url: 'https://unitedstates.github.io/congress-legislators/legislators-current.csv',
        seeded: false,
        files: [
          {
            name: 'legislators-current.csv',
            url: null,
            sha256: createHash('sha256').update(bytes).digest('hex'),
            bytes: bytes.length,
            etag: null,
            last_modified: null,
          },
        ],
      }),
    ),
    'application/json',
  );
}

/** A made-up leadership PAC of 2026 whose sponsor name is a fixture member's. */
const SPONSOR_PAC: CmRow = {
  cycle: 2026,
  committeeId: 'C99999901',
  name: 'ZZ FIXTURE LEADERSHIP PAC',
  designation: 'D',
  type: 'Q',
  filingFrequency: 'Q',
  orgType: null,
  connectedOrgName: null,
  candidateId: null,
};
const SPONSOR_ROW: LeadershipRow = {
  cycle: 2026,
  committeeId: 'C99999901',
  sponsorName: 'CORNYN, JOHN',
  sponsorCandidateId: null,
};

function bulkStage(cn26: readonly CnRow[], withCcl24 = true, dropCcl26 = ''): StageModule {
  // scopes.yaml loads 2018, 2020 and 2022 too; their files here are empty.
  const files: Record<string, readonly object[]> = {
    fec_cn_2018: [],
    fec_ccl_2018: [],
    fec_cm_2018: [],
    fec_cn_2020: [],
    fec_ccl_2020: [],
    fec_cm_2020: [],
    fec_cn_2022: [],
    fec_ccl_2022: [],
    fec_cm_2022: [],
    fec_cn_2024: [],
    fec_cn_2026: cn26,
    fec_ccl_2026: cclRows('ccl26.txt', 2026).filter((row) => row.candidateId !== dropCcl26),
    fec_cm_2024: cmRows('cm24.txt', 2024),
    fec_cm_2026: [...cmRows('cm26.txt', 2026), SPONSOR_PAC],
    fec_leadership_2026: [SPONSOR_ROW],
  };
  if (withCcl24) {
    files['fec_ccl_2024'] = cclRows('ccl24.txt', 2024);
  }
  return {
    id: 's07-money-bulk',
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

async function rowsOf<T>(bucket: DataBucket, file: string, schema: ZodType<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, 's07-money-links', 'US', file, schema)) {
    out.push(row);
  }
  return out;
}

describe('money-links', () => {
  it('writes the links, the queue and the queue state, and keeps a vanished id from the last output', async () => {
    const { ctx, bucket } = await context();
    await writeLegislators(bucket);
    const cn26 = cnRows('cn26.txt', 2026);
    await runStage(bulkStage(cn26), ctx, ['US'], { dryRun: false });

    const first = await runStage(moneyLinksStage, ctx, ['US'], { dryRun: false });
    expect(first.exitCode).toBe(0);
    const links = await rowsOf(bucket, 'links', BFinanceFilerLinkSchema);
    expect(links.length).toBeGreaterThan(20);
    expect(links.some((row) => row.fec_committee_id === 'C00363770')).toBe(false); // a U link
    const queue = await rowsOf(bucket, 'queue', LinkQueueItemSchema);
    const state = await bucket.getJson(
      bucketKeys.fundingStateKey('link-queue.json'),
      LinkQueueStateSchema,
    );
    expect(state).toEqual({ version: 1, updated_at: NOW, items: queue });
    expect(
      queue.some((item) => item.kind === 'new_candidate_id' && item.candidateId === 'S6IA00314'),
    ).toBe(true);
    const [report] = await rowsOf(bucket, 'run_report', LinkRunReportSchema);
    expect(report?.links).toBe(links.length);
    expect(report?.loaded_cycles).toEqual([2018, 2020, 2022, 2024, 2026]);
    // Step 7 without the key: the sponsor name proposes the member, queued and never a row.
    expect(queue.filter((item) => item.kind === 'leadership_sponsor')).toEqual([
      {
        kind: 'leadership_sponsor',
        personKey: 'bioguide:C001056',
        cycle: 2026,
        candidateId: null,
        committeeId: 'C99999901',
        evidence: {
          method: 'leadership_file_name',
          candidateId: null,
          fileNumber: null,
          tokensMatched: 2,
          candidates: 1,
        },
      },
    ]);
    expect(links.some((row) => row.fec_committee_id === 'C99999901')).toBe(false);
    expect(report?.queue['leadership_sponsor']).toBe(1);
    expect(report?.sponsors.source).toEqual({
      2018: 'keyless',
      2020: 'keyless',
      2022: 'keyless',
      2024: 'keyless',
      2026: 'keyless',
    });
    expect(report?.sponsors.cycles.find((row) => row.cycle === 2026)).toMatchObject({
      leadership_pacs: 1,
      linked_by_ccl: 0,
      name: 1,
      none: 0,
    });
    expect(report?.lookups_skipped).toEqual(['leadership_sponsors']);
    expect(JSON.stringify(queue)).not.toContain('CORNYN');
    // No federal filings output exists here: the check says so and does not block.
    expect(first.summaries[0]?.status).toBe('done');

    // Cruz's id leaves cn and ccl: his last rows are kept and his ids are not checked.
    const cruzBefore = links.filter((row) => row.person_key === CRUZ && row.cycle === 2026);
    expect(cruzBefore.length).toBeGreaterThan(0);
    await runStage(
      bulkStage(
        cn26.filter((row) => row.candidateId !== 'S2TX00312'),
        true,
        'S2TX00312',
      ),
      ctx,
      ['US'],
      { dryRun: false },
    );
    const second = await runStage(moneyLinksStage, ctx, ['US'], { dryRun: false });
    expect(second.exitCode).toBe(0);
    const after = await rowsOf(bucket, 'links', BFinanceFilerLinkSchema);
    expect(after.filter((row) => row.person_key === CRUZ && row.cycle === 2026)).toEqual(
      cruzBefore,
    );
    const checked = await rowsOf(bucket, 'checked', LinkCheckedRowSchema);
    expect(
      checked.find((row) => row.personKey === CRUZ && row.cycle === 2026)?.candidateIdsChecked,
    ).toBe(false);
  });

  it('a missing bulk input fails the blocking input check and keeps the last good output', async () => {
    const { ctx, bucket } = await context();
    await writeLegislators(bucket);
    await runStage(bulkStage(cnRows('cn26.txt', 2026), false), ctx, ['US'], { dryRun: false });
    const result = await runStage(moneyLinksStage, ctx, ['US'], { dryRun: false });
    expect(result.exitCode).toBe(1);
    expect(result.summaries[0]?.failedChecks).toEqual(['input:s07-money-bulk']);
    expect(
      await bucket.getJson(bucketKeys.fundingStateKey('link-queue.json'), LinkQueueStateSchema),
    ).toBeNull();
  });

  it('on 2027-01-02 builds cleanly when 2028 has no published FEC bulk files yet, while still failing if a closed cycle is missing', async () => {
    const { ctx, bucket } = await context('2027-01-02T12:00:00.000Z');
    await writeLegislators(bucket);
    await runStage(bulkStage(cnRows('cn26.txt', 2026)), ctx, ['US'], { dryRun: false });
    const ok = await runStage(moneyLinksStage, ctx, ['US'], { dryRun: false });
    expect(ok.exitCode).toBe(0);
    const links = await rowsOf(bucket, 'links', BFinanceFilerLinkSchema);
    expect(links.length).toBeGreaterThan(20);
    expect(links.filter((row) => row.cycle === 2028)).toEqual([]);
    const [report] = await rowsOf(bucket, 'run_report', LinkRunReportSchema);
    expect(report?.loaded_cycles).toEqual([2018, 2020, 2022, 2024, 2026, 2028]);

    // A missing closed cycle (2024) still fails on 2027-01-02.
    await runStage(bulkStage(cnRows('cn26.txt', 2026), false), ctx, ['US'], { dryRun: false });
    const missingClosed = await runStage(moneyLinksStage, ctx, ['US'], { dryRun: false });
    expect(missingClosed.exitCode).toBe(1);
    expect(missingClosed.summaries[0]?.failedChecks).toEqual(['input:s07-money-bulk']);
  });
});
