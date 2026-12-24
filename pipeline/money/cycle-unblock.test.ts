import { createHash } from 'node:crypto';
import { ISSUE_IDS } from '@citizenrun/shared';
import { BFinanceFilerLinkSchema, BMoneyScopeSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageRows, runStage } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { moneyBuildExitCode, runMoneyBuild } from './build.ts';
import {
  buildContext,
  readFundingOutput,
  rowsOf,
  writeBuildInputs,
  writeBulk,
} from './build-testing.ts';
import { runMoneyBundle } from './bundle.ts';
import { writeCategoryInputs } from './bundle-categories-testing.ts';
import { buildFiles, fundingFiles, writeBundleInputs } from './bundle-testing.ts';
import { loadLegislators } from './inputs.ts';
import { cclRows, cmRows, cnRows, linkFixture } from './links.fixtures.ts';
import { LinkRunReportSchema, moneyLinksStage } from './links.ts';
import { rawContext } from './raw-testing.ts';
import type { TopicStepInput } from './topics-run.ts';

const EDITION = '2026-12-01';
const HEADER =
  'last_name,first_name,middle_name,suffix,nickname,full_name,birthday,gender,type,state,district,senate_class,party,url,address,phone,contact_form,rss_url,twitter,facebook,youtube,youtube_id,bioguide_id,thomas_id,opensecrets_id,lis_id,fec_ids,cspan_id,govtrack_id,votesmart_id,ballotpedia_id,washington_post_id,icpsr_id,wikipedia_id';

async function writeLegislatorsCsv(bucket: DataBucket, csv: string): Promise<void> {
  const bytes = new TextEncoder().encode(csv);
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

function linksBulkStage(
  opts: { readonly with2026Ccl?: boolean; readonly partial2028Cn?: boolean } = {},
): StageModule {
  const { with2026Ccl = true, partial2028Cn = false } = opts;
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
    fec_ccl_2024: cclRows('ccl24.txt', 2024),
    fec_cm_2024: cmRows('cm24.txt', 2024),
    fec_cn_2026: cnRows('cn26.txt', 2026),
    fec_cm_2026: cmRows('cm26.txt', 2026),
  };
  if (with2026Ccl) {
    files['fec_ccl_2026'] = cclRows('ccl26.txt', 2026);
  }
  if (partial2028Cn) {
    files['fec_cn_2028'] = [];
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

const TOPICS: TopicStepInput['files'] = {
  blocks: [],
  identityTerms: [],
  decisions: new Map(),
  issueIds: [...ISSUE_IDS],
};

describe('money coverage, 2028 cycle rollover, and early bundle gate refusal', () => {
  it('loadLegislators drops territorial delegates outside covered states and logs the excluded count', async () => {
    const bucket = createMemoryBucket();
    const { ctx, events } = buildContext(bucket, '2026-12-04T12:00:00.000Z', 'legislators-1');
    const csv = [
      HEADER,
      'Member,Wyoming,,,,Wyoming Member,,,rep,WY,0,,Fixture,,,,,,,,,,Z000011,,,,H6WY00011,,,,,,,',
      'Delegate,Guam,,,,Guam Delegate,,,rep,GU,0,,Fixture,,,,,,,,,,Z000012,,,,H6GU00012,,,,,,,',
    ].join('\n');
    await writeLegislatorsCsv(bucket, csv);
    const members = await loadLegislators(ctx);
    expect(members.map((member) => [member.personKey, member.state])).toEqual([
      ['bioguide:Z000011', 'WY'],
    ]);
    expect(events().filter((line) => line['event'] === 'money.members_outside_coverage')).toEqual([
      expect.objectContaining({ event: 'money.members_outside_coverage', members: 1 }),
    ]);
  });

  it('money-links passes with empty or single-file partial 2028 FEC bulk and still fails if 2026 is missing', async () => {
    const bucket = createMemoryBucket();
    const { ctx } = buildContext(bucket, '2027-01-02T12:00:00.000Z', 'links-2027-ok');
    await writeLegislatorsCsv(bucket, linkFixture('legislators-current.csv'));
    await runStage(linksBulkStage(), ctx, ['US'], { dryRun: false });

    const ok = await runStage(moneyLinksStage, ctx, ['US'], { dryRun: false });
    expect(ok.exitCode).toBe(0);
    const links = [];
    for await (const row of readStageRows(
      bucket,
      's07-money-links',
      'US',
      'links',
      BFinanceFilerLinkSchema,
    )) {
      links.push(row);
    }
    expect(links.length).toBeGreaterThan(20);
    expect(links.filter((row) => row.cycle === 2028)).toEqual([]);
    const reports = [];
    for await (const row of readStageRows(
      bucket,
      's07-money-links',
      'US',
      'run_report',
      LinkRunReportSchema,
    )) {
      reports.push(row);
    }
    expect(reports[0]?.loaded_cycles).toEqual([2018, 2020, 2022, 2024, 2026, 2028]);

    // A single early 2028 FEC file (cn without ccl/cm) treats the brand-new 2028 cycle as empty
    // both in December 2026 (future cycle) and in January 2027 (current cycle).
    const { ctx: earlyDecCtx } = buildContext(
      bucket,
      '2026-12-28T12:00:00.000Z',
      'links-2026-early-2028',
    );
    await runStage(linksBulkStage({ partial2028Cn: true }), earlyDecCtx, ['US'], { dryRun: false });
    const earlyDec = await runStage(moneyLinksStage, earlyDecCtx, ['US'], { dryRun: false });
    expect(earlyDec.exitCode).toBe(0);

    const { ctx: partialJanCtx } = buildContext(
      bucket,
      '2027-01-02T12:30:00.000Z',
      'links-2027-partial-2028',
    );
    const partialJan = await runStage(moneyLinksStage, partialJanCtx, ['US'], { dryRun: false });
    expect(partialJan.exitCode).toBe(0);

    // Missing a closed cycle (<= 2026) still fails money-links.
    const { ctx: missingCtx } = buildContext(bucket, '2027-01-02T13:00:00.000Z', 'links-2027-fail');
    await runStage(linksBulkStage({ with2026Ccl: false }), missingCtx, ['US'], { dryRun: false });
    const missing = await runStage(moneyLinksStage, missingCtx, ['US'], { dryRun: false });
    expect(missing.exitCode).toBe(1);
    expect(missing.summaries[0]?.failedChecks).toEqual(['input:s07-money-bulk']);
  }, 60_000);

  it('money-build treats a single early 2028 FEC file as empty while still failing a previously populated cycle', async () => {
    const bucket = createMemoryBucket();
    const { ctx } = buildContext(bucket, '2027-01-02T12:00:00.000Z', 'build-2027-ok');
    await writeBuildInputs(ctx);

    const ok = await runMoneyBuild(ctx, { spendingOnly: false }, { topicFiles: TOPICS });
    expect(moneyBuildExitCode(ok)).toBe(0);
    expect(ok.checks).toContainEqual({
      name: 'current_cycle_loaded',
      passed: true,
      detail: 'cycle 2028',
    });
    expect(ok.checks).toContainEqual(
      expect.objectContaining({ name: 'own_spending:2028', passed: true }),
    );
    const out = await readFundingOutput(bucket);
    const scope = BMoneyScopeSchema.parse(rowsOf(out.text, 'money_scopes')[0]);
    expect(scope.current_cycle).toBe(2028);
    expect(scope.cycles).toEqual([2024, 2026, 2028]);
    expect(scope.periods).toEqual([
      { cycle: 2024, summary_through: '2024-12-31', spending_through: '2025-01-14' },
      { cycle: 2026, summary_through: '2026-09-30', spending_through: '2026-11-30' },
      { cycle: 2028, summary_through: null, spending_through: null },
    ]);

    // A single early 2028 FEC file (e.g. fec_cm_2028 before cn/ccl/pas2/oth) does not crash the
    // build in December 2026 (future cycle) or January 2027 (brand-new current cycle).
    const { ctx: partialDecCtx } = buildContext(
      bucket,
      '2026-12-28T12:00:00.000Z',
      'build-2026-partial-2028',
    );
    await writeBulk(partialDecCtx, (bulk) => {
      bulk['fec_cm_2028'] = [];
    });
    const partialDec = await runMoneyBuild(
      partialDecCtx,
      { spendingOnly: false },
      { topicFiles: TOPICS },
    );
    expect(moneyBuildExitCode(partialDec)).toBe(0);

    const { ctx: partialJanCtx } = buildContext(
      bucket,
      '2027-01-02T13:00:00.000Z',
      'build-2027-partial-2028',
    );
    const partialJan = await runMoneyBuild(
      partialJanCtx,
      { spendingOnly: false },
      { topicFiles: TOPICS },
    );
    expect(moneyBuildExitCode(partialJan)).toBe(0);
    const partialOut = await readFundingOutput(bucket);
    const partialScope = BMoneyScopeSchema.parse(rowsOf(partialOut.text, 'money_scopes')[0]);
    expect(partialScope.periods).toContainEqual({
      cycle: 2028,
      summary_through: null,
      spending_through: null,
    });

    // Once 2028 has been populated in a prior funding output, missing core bulk files still fail.
    const { ctx: populatedCtx } = buildContext(
      bucket,
      '2027-02-02T12:00:00.000Z',
      'build-2027-populated',
    );
    await runStage(
      {
        id: 's07-funding',
        milestone: 14,
        blockingChecks: [],
        states: () => Promise.resolve(['US']),
        async run(_c, _s, opts) {
          return {
            files: [
              await opts.out.writeRows('money_scopes', [
                {
                  ...partialScope,
                  periods: partialScope.periods.map((period) =>
                    period.cycle === 2028 ? { ...period, summary_through: '2027-01-31' } : period,
                  ),
                },
              ]),
            ],
            checks: [],
            datasets: {},
          };
        },
      },
      populatedCtx,
      ['US'],
      { dryRun: false },
    );
    const degraded = await runMoneyBuild(
      populatedCtx,
      { spendingOnly: false },
      { topicFiles: TOPICS },
    );
    expect(moneyBuildExitCode(degraded)).toBe(1);
    expect(degraded.checks).toContainEqual(
      expect.objectContaining({ name: 'input:s07-money-bulk', passed: false }),
    );
  }, 60_000);

  it('runMoneyBundle skips categoryChecks when an earlier cheap gate fails', async () => {
    const bucket = createMemoryBucket();
    await writeBundleInputs(bucket, {
      files: {
        money_receipts: buildFiles({ nn: '01', file: 'money_receipts' })['money_receipts'] ?? [],
      },
    });
    await writeCategoryInputs(bucket);
    const { ctx, events } = await rawContext(bucket, new Map());
    const outcome = await runMoneyBundle(ctx, {
      exportsDir: null,
      artifactDir: null,
      files: fundingFiles(),
    });
    expect(outcome.published).toBeNull();
    expect(outcome.result.checks.filter((check) => !check.passed).map((c) => c.name)).toContain(
      'money_gate_01',
    );
    const names = outcome.result.checks.map((check) => check.name);
    expect(names).not.toContain('money_gate_16');
    expect(names).not.toContain('category_five_rule');
    expect(events().some((line) => line['event'] === 'categories.federal_cells')).toBe(false);
  }, 60_000);
});
