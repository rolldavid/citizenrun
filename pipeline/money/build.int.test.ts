import { gunzipSync } from 'node:zlib';
import { ISSUE_IDS } from '@citizenrun/shared';
import {
  BDonorEntitySchema,
  BEntityTopicLinkSchema,
  BIssueMoneyListSchema,
  BMoneyScopeSchema,
} from '@citizenrun/shared/kinds';
import { beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadFundingFiles } from '../lib/data-files-funding.ts';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import { repoRoot } from '../lib/paths.ts';
import { readStageMeta } from '../lib/runner.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import {
  BuildRunReportSchema,
  FILING_FACTS_FILE,
  FUNDING_FILES,
  FUNDING_SCHEMAS,
  TOPIC_CHECKS_FILE,
  TOPIC_LINKS_FILE,
  TOPIC_LISTS_FILE,
  TOPIC_QUEUES_FILE,
  moneyBuildExitCode,
  runMoneyBuild,
} from './build.ts';
import type { BuildDeps } from './build.ts';
import {
  buildContext,
  readFundingOutput,
  rowsOf,
  writeBuildInputs,
  writeBulk,
} from './build-testing.ts';
import { byteOrder } from './direct.ts';
import { REPORT_NAMES, reportFileName } from './reports.ts';
import { TopicChecksFileSchema } from './topics-run.ts';
import type { TopicStepInput } from './topics-run.ts';
import { TopicQueuesSchema } from './topics.ts';
import type { TopicDecision } from './topics.ts';
import { FilingFactSchema } from './types.ts';
import {
  WIN_BENCHMARKS_FILE,
  WIN_BENCHMARKS_REPORT_FILE,
  WinBenchmarkReportSchema,
} from './win-benchmarks.ts';
import { BMoneyWinBenchmarkSchema } from '@citizenrun/shared/kinds';

// Made-up inputs (__fixtures__/build/): Fixture committees C99999xxx and people in state ZZ.
// C99999101 is a reconciled raw-read conduit, C99999102 an unreconciled one that rule M makes
// major, C99999201 a bulk giver, C99999301 a super PAC spending in full, C99999302 a spender the
// screen holds, C99999303 a communication-cost filer. The marker strings below appear only where
// a reader must drop them: transaction ids, legislators' and filings' names.
const MARKERS = ['ZZTXN', 'EARMARK OF', 'Zzmarker', 'Fixture Person'];
// Each case writes the fixture inputs and runs the whole build, some twice; on a loaded machine
// that takes longer than the default.
const BUILD_CASE_MS = 120_000;

beforeEach(async () => {
  await resetStorage();
});

// Made-up topic files for the build's fixture committees; no real rubric or topics file is read.
// SPENDER hits the super PAC C99999301 (the held spender C99999302 has no row, and its name is an
// exclusion), GIVING and CONDUIT hit C99999201 and C99999101. The decisions list C99999201 by its
// name, keep a candidate committee queued and name a committee in no loaded cm.
const decision = (entity: string, term: string): TopicDecision => ({
  entity,
  status: 'listed',
  basis: 'name',
  term,
  quote: null,
  quote_url: null,
  read_on: null,
  saved_copy_sha256: null,
  connected_org: null,
  decided_on: '2026-11-20',
});
const BUILD_TOPICS: TopicStepInput['files'] = {
  blocks: [
    {
      issueId: 'rent-housing',
      subject: 'Fixture subject one',
      scanTerms: ['SPENDER'],
      exclusions: ['HELD SPENDER'],
      approvedOn: null,
      rubricVersion: '2026.1',
    },
    {
      issueId: 'wages-workers',
      subject: 'Fixture subject two',
      scanTerms: [],
      exclusions: [],
      approvedOn: null,
      rubricVersion: '2026.1',
    },
    {
      issueId: 'defund-israel',
      subject: 'Fixture subject three',
      scanTerms: ['GIVING', 'CONDUIT'],
      exclusions: [],
      approvedOn: '2026-11-30',
      rubricVersion: '2026.2',
    },
  ],
  identityTerms: ['JEWISH'],
  decisions: new Map([
    [
      'defund-israel',
      [
        decision('fec:C99999201', 'GIVING'),
        decision('fec:C99999003', 'CONGRESS'),
        decision('fec:C99999499', 'FIXTURE'),
      ],
    ],
  ]),
  issueIds: [...ISSUE_IDS],
};
const TOPICS: BuildDeps = { topicFiles: BUILD_TOPICS };
const TOPIC_FILE_NAMES = [TOPIC_LINKS_FILE, TOPIC_LISTS_FILE, TOPIC_QUEUES_FILE, TOPIC_CHECKS_FILE];

/** The output file's bytes as `_meta.json` lists it. */
async function outputBytes(bucket: DataBucket, name: string): Promise<Uint8Array | null> {
  const file = name.endsWith('.json') ? name : `${name}.ndjson.gz`;
  return bucket.getBytes(bucketKeys.stageOut('s07-funding', 'US', file));
}

async function setup(edit: Parameters<typeof writeBuildInputs>[1] = {}) {
  const { bucket } = await getTestBucket('data');
  const { ctx } = buildContext(bucket);
  await writeBuildInputs(ctx, edit);
  return { bucket, ctx };
}

function files(overrides: Partial<FundingFiles> = {}): FundingFiles {
  return { ...loadFundingFiles(repoRoot()), ...overrides };
}

describe('money-build', { timeout: BUILD_CASE_MS }, () => {
  it('every output file parses row by row with its B- schema and is sorted by source_key', async () => {
    const { bucket, ctx } = await setup();
    const result = await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS);
    expect(moneyBuildExitCode(result)).toBe(0);
    const out = await readFundingOutput(bucket);
    expect(out.meta).not.toBeNull();
    for (const name of FUNDING_FILES) {
      const rows = rowsOf(out.text, name);
      const keys = rows.map((row) => String(row['source_key']));
      expect([...keys].sort(byteOrder)).toEqual(keys);
      for (const row of rows) {
        const parsed: unknown = FUNDING_SCHEMAS[name].parse(row);
        // Keys in schema order: the parse rebuilds the row in its schema's order.
        expect(JSON.stringify(parsed)).toBe(JSON.stringify(row));
      }
    }
    expect(rowsOf(out.text, 'money_receipts').length).toBeGreaterThan(0);
    expect(rowsOf(out.text, 'money_scopes')).toHaveLength(1);
    const scope = rowsOf(out.text, 'money_scopes')[0];
    expect(scope?.['current_cycle']).toBe(2026);
    expect(scope?.['periods']).toEqual([
      { cycle: 2024, summary_through: '2024-12-31', spending_through: '2025-01-14' },
      { cycle: 2026, summary_through: '2026-09-30', spending_through: '2026-11-30' },
    ]);
    expect(scope?.['through']).toBe('2026-09-30');
  });

  it('writes the winners benchmark and its report after the windows, and a spending-only run copies them', async () => {
    const { bucket, ctx } = await setup();
    expect(moneyBuildExitCode(await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS))).toBe(0);
    const out = await readFundingOutput(bucket);
    const names = (out.meta?.files ?? []).map((file) => file.name);
    expect(names).toContain(WIN_BENCHMARKS_FILE);
    expect(names).toContain(WIN_BENCHMARKS_REPORT_FILE);
    const rows = rowsOf(out.text, WIN_BENCHMARKS_FILE);
    const keys = rows.map((row) => String(row['source_key']));
    expect([...keys].sort(byteOrder)).toEqual(keys);
    for (const row of rows) {
      expect(JSON.stringify(BMoneyWinBenchmarkSchema.parse(row))).toBe(JSON.stringify(row));
    }
    const [report] = rowsOf(out.text, WIN_BENCHMARKS_REPORT_FILE);
    const parsed = WinBenchmarkReportSchema.parse(report);
    expect(parsed.counts.rows).toBe(rows.length);
    const [run] = rowsOf(out.text, 'run_report');
    expect((run?.['counts'] as Record<string, number>)['win_benchmarks']).toBe(rows.length);

    const { ctx: daily } = buildContext(bucket);
    expect(moneyBuildExitCode(await runMoneyBuild(daily, { spendingOnly: true }, TOPICS))).toBe(0);
    const copied = await readFundingOutput(bucket);
    expect(copied.sha.get(WIN_BENCHMARKS_FILE)).toBe(out.sha.get(WIN_BENCHMARKS_FILE));
    expect(copied.sha.get(WIN_BENCHMARKS_REPORT_FILE)).toBe(
      out.sha.get(WIN_BENCHMARKS_REPORT_FILE),
    );
  });

  it('the same inputs twice give byte-identical files', async () => {
    const { bucket, ctx } = await setup();
    await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS);
    const first = await readFundingOutput(bucket);
    const { ctx: again } = buildContext(bucket);
    await runMoneyBuild(again, { spendingOnly: false }, TOPICS);
    const second = await readFundingOutput(bucket);
    expect(second.meta?.run_id).not.toBe(first.meta?.run_id);
    for (const [name, sha] of first.sha) {
      // The run report names its run; every other file is the same bytes.
      if (name !== 'run_report') {
        expect(second.sha.get(name), name).toBe(sha);
      }
    }
    expect(first.sha.size).toBe(second.sha.size);
  });

  it('an unreconciled raw filer writes its filer row with raw_filings and no money row', async () => {
    const { bucket, ctx } = await setup();
    await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS);
    const out = await readFundingOutput(bucket);
    const filer = rowsOf(out.text, 'money_filers').find(
      (row) => row['source_key'] === 'fec:C99999102|2026',
    );
    expect(filer?.['line23_status']).toBe('unreconciled');
    expect(filer?.['itemised_from']).toBe('raw');
    expect(filer?.['line23_itemised_cents']).toBe(199_999_999);
    expect(filer?.['raw_filings']).toEqual([
      {
        file_number: 9_000_102,
        form: 'F3XN',
        coverage_from: '2025-01-01',
        coverage_through: '2026-09-30',
        amends: null,
        line23_cents: 200_000_000,
        rows_cents: 199_999_999,
        rows: 50,
        own_cents: 0,
        earmark_cents: 199_999_999,
      },
    ]);
    expect(
      rowsOf(out.text, 'money_receipts').filter((row) => row['committee_id'] === 'C99999102'),
    ).toEqual([]);
    const reconciled = rowsOf(out.text, 'money_filers').find(
      (row) => row['source_key'] === 'fec:C99999101|2026',
    );
    expect(reconciled?.['line23_status']).toBe('reconciled');
    const failed = rowsOf(out.text, reportFileName('report-failed-reads'))[0] as {
      unreconciled: { committee_id: string; filings: { difference_cents: number }[] }[];
    };
    expect(failed.unreconciled.map((u) => u.committee_id)).toEqual(['C99999102']);
    expect(failed.unreconciled[0]?.filings[0]?.difference_cents).toBe(-1);
  });

  it('a held spender has no spending row and is in the held-spenders queue', async () => {
    const { bucket, ctx } = await setup();
    await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS);
    const out = await readFundingOutput(bucket);
    expect(
      rowsOf(out.text, 'money_receipts').filter((row) => row['committee_id'] === 'C99999302'),
    ).toEqual([]);
    const queue = rowsOf(out.text, reportFileName('queue-held-spenders'))[0] as {
      items: { committeeId: string; cycle: number; evidence: Record<string, unknown> }[];
    };
    expect(queue.items.map((item) => [item.committeeId, item.cycle])).toEqual([
      ['C99999302', 2026],
    ]);
    // The spender that spent in full is shown, complete, with its filer facts.
    const spender = rowsOf(out.text, 'money_filers').find(
      (row) => row['source_key'] === 'fec:C99999301|2026',
    );
    expect(spender?.['spend_status']).toBe('complete');
    expect(spender?.['ie_summary_cents']).toBe(5_000_000);
    expect(spender?.['ie_itemised_cents']).toBe(5_000_000);
    expect(spender?.['ie_candidate_count']).toBe(1);
    expect(spender?.['receipts_individuals_cents']).toBe(4_000_000);
    expect(spender?.['receipts_orgs_cents']).toBe(2_000_000);
    expect(spender?.['receipts_individual_contributors']).toBe(5);
  });

  it('a filer with comm_cost or ec rows only has spend_status partial, and its rows carry filer_status partial', async () => {
    const { bucket, ctx } = await setup();
    await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS);
    const out = await readFundingOutput(bucket);
    const rows = rowsOf(out.text, 'money_receipts').filter(
      (row) => row['committee_id'] === 'C99999303',
    );
    expect(
      rows.map((row) => [row['channel'], row['amount_net_cents'], row['filer_status']]),
    ).toEqual([['comm_cost_support', 2_000_000, 'partial']]);
    const filer = rowsOf(out.text, 'money_filers').find(
      (row) => row['source_key'] === 'fec:C99999303|2026',
    );
    expect(filer?.['spend_status']).toBe('partial');
    expect(filer?.['ie_summary_cents']).toBeNull();
  });

  it('a race with one unreviewed filed candidate gives every candidate race_pending for the coming cycle', async () => {
    const { bucket, ctx } = await setup();
    await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS);
    const out = await readFundingOutput(bucket);
    const coverage = new Map(
      rowsOf(out.text, 'money_person_cycles').map((row) => [row['source_key'], row['coverage']]),
    );
    expect(coverage.get('filing:fec:zz-fixture-3|federal|2026')).toBe('race_pending');
    expect(coverage.get('bioguide:Z000001|federal|2026')).toBe('race_pending');
    // The incumbent's closed period and the senator's race are unaffected.
    expect(coverage.get('bioguide:Z000001|federal|2024')).toBe('covered');
    expect(coverage.get('bioguide:Z000002|federal|2026')).toBe('covered');
  });

  it('a cycle missing from scopes.yaml fails current_cycle_loaded and keeps the last good output', async () => {
    const { bucket, ctx } = await setup();
    await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS);
    const good = await readStageMeta(bucket, 's07-funding', 'US');
    const base = loadFundingFiles(repoRoot());
    const scopes = base.scopes.map((scope) =>
      scope.scope === 'federal' ? { ...scope, cycles: [2024] } : scope,
    );
    const { ctx: later } = buildContext(bucket);
    const result = await runMoneyBuild(
      later,
      { spendingOnly: false },
      { ...TOPICS, fundingFiles: files({ scopes }) },
    );
    expect(moneyBuildExitCode(result)).toBe(1);
    expect(result.checks).toContainEqual({
      name: 'current_cycle_loaded',
      passed: false,
      detail: "the current cycle 2026 is not in scopes.yaml's federal cycles",
    });
    expect((await readStageMeta(bucket, 's07-funding', 'US'))?.run_id).toBe(good?.run_id);
  });

  it('a display name with an added never-used word fails display_name_scan', async () => {
    const { bucket, ctx } = await setup();
    const result = await runMoneyBuild(
      ctx,
      { spendingOnly: false },
      {
        ...TOPICS,
        fundingFiles: files({
          displayNames: [
            {
              entity: 'fec:C99999201',
              display_name: 'Pro-Fixture Giving PAC',
              decided_on: '2026-11-01',
            },
          ],
        }),
      },
    );
    expect(moneyBuildExitCode(result)).toBe(1);
    const check = result.checks.find((c) => c.name === 'display_name_scan');
    expect(check?.passed).toBe(false);
    expect(check?.detail).toContain('fec:C99999201');
    expect(await readStageMeta(bucket, 's07-funding', 'US')).toBeNull();
  });

  it('--spending-only replaces the spending rows and leaves every other row byte-identical', async () => {
    const { bucket, ctx } = await setup();
    await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS);
    const before = await readFundingOutput(bucket);
    // A new 24-hour notice of the super PAC after its cut-off arrives with the daily file.
    const { ctx: daily } = buildContext(bucket, '2026-12-05T06:00:00.000Z', testRunId());
    await writeBulk(daily, (bulk) => {
      bulk['fec_ie_2026']?.push({
        cycle: 2026,
        candidateId: 'H6ZZ01001',
        spenderId: 'C99999301',
        position: 'support',
        amountCents: 1_000_000,
        expenditureDate: '2026-10-10',
        disseminationDate: '2026-10-10',
        fileNumber: 9_000_304,
        amendment: 'N',
        transactionId: 'ZZTXN304',
        previousFileNumber: null,
        electionCode: 'G2026',
      });
    });
    const result = await runMoneyBuild(daily, { spendingOnly: true }, TOPICS);
    expect(moneyBuildExitCode(result)).toBe(0);
    const after = await readFundingOutput(bucket);
    for (const name of [
      'donor_entities',
      'donor_entity_names',
      'entity_groups',
      'entity_links',
      'money_scopes',
      'finance_filer_links',
      'money_person_cycles',
    ]) {
      expect(after.text.get(name), name).toBe(before.text.get(name));
    }
    const spending = new Set([
      'ie_support',
      'ie_oppose',
      'comm_cost_support',
      'comm_cost_oppose',
      'ec',
    ]);
    const lines = (text: string | undefined, keep: (row: Record<string, unknown>) => boolean) =>
      (text ?? '')
        .split('\n')
        .filter((line) => line !== '' && keep(JSON.parse(line) as Record<string, unknown>));
    const notSpending = (row: Record<string, unknown>) => !spending.has(String(row['channel']));
    expect(lines(after.text.get('money_receipts'), notSpending)).toEqual(
      lines(before.text.get('money_receipts'), notSpending),
    );
    const ie = rowsOf(after.text, 'money_receipts').find(
      (row) => row['committee_id'] === 'C99999301',
    );
    expect(ie?.['gross_cents']).toBe(6_000_000);
    expect(ie?.['notice_cents']).toBe(1_000_000);
    expect(ie?.['notices_from']).toBe('2026-10-10');
    const beforeIe = rowsOf(before.text, 'money_receipts').find(
      (row) => row['committee_id'] === 'C99999301',
    );
    expect(beforeIe?.['gross_cents']).toBe(5_000_000);
    // Filers of no spending are copied as they were.
    const filerLine = (text: string | undefined, key: string) =>
      lines(text, (row) => row['source_key'] === key);
    for (const key of ['fec:C99999101|2026', 'fec:C99999102|2026', 'fec:C99999201|2026']) {
      expect(filerLine(after.text.get('money_filers'), key)).toEqual(
        filerLine(before.text.get('money_filers'), key),
      );
    }
    const spender = rowsOf(after.text, 'money_filers').find(
      (row) => row['source_key'] === 'fec:C99999301|2026',
    );
    expect(spender?.['ie_notice_cents']).toBe(1_000_000);
    const facts = rowsOf(after.text, FILING_FACTS_FILE).map((row) => row['fileNumber']);
    expect(facts).toContain(9_000_304);
  });

  it('filing-facts names every file number cited, each with a form', async () => {
    const { bucket, ctx } = await setup();
    await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS);
    const out = await readFundingOutput(bucket);
    const cited = new Set<number>();
    for (const row of rowsOf(out.text, 'money_receipts')) {
      for (const n of (row['source_files'] as number[] | null) ?? []) {
        cited.add(n);
      }
    }
    for (const row of rowsOf(out.text, 'money_filers')) {
      for (const n of row['file_numbers'] as number[]) {
        cited.add(n);
      }
    }
    const facts = rowsOf(out.text, FILING_FACTS_FILE).map((row) => FilingFactSchema.parse(row));
    expect(facts.map((f) => f.fileNumber)).toEqual([...cited].sort((a, b) => a - b));
    const byNumber = new Map(facts.map((f) => [f.fileNumber, f]));
    expect(byNumber.get(9_000_101)).toMatchObject({ form: 'F3XN', source: 'header' });
    expect(byNumber.get(9_000_201)).toMatchObject({
      form: 'F3XN',
      source: 'log',
      reportType: 'M9',
    });
    expect(byNumber.get(9_000_301)).toMatchObject({
      form: 'F3X',
      source: 'bulk',
      reportType: 'Q3',
      coverageThrough: '2026-09-30',
    });
    expect(byNumber.get(9_000_311)).toMatchObject({ form: 'F7', source: 'bulk' });
    for (const fact of facts) {
      expect(fact.form).toMatch(/^F\d/);
    }
  });

  it('no output or report file contains a transaction id, a memo string or a marker name from the fixtures', async () => {
    const { bucket, ctx } = await setup();
    await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS);
    const out = await readFundingOutput(bucket);
    expect(out.text.size).toBeGreaterThan(0);
    for (const [name, text] of out.text) {
      for (const marker of MARKERS) {
        expect(text.includes(marker), `${name} holds ${marker}`).toBe(false);
      }
    }
  });

  it('every queue file is written, empty lists included', async () => {
    const { bucket, ctx } = await setup();
    await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS);
    const out = await readFundingOutput(bucket);
    for (const name of REPORT_NAMES) {
      const rows = rowsOf(out.text, reportFileName(name));
      expect(rows, name).toHaveLength(1);
      if (name.startsWith('queue-')) {
        expect(Array.isArray(rows[0]?.['items']), name).toBe(true);
      }
    }
    const links = rowsOf(out.text, reportFileName('queue-links'))[0] as {
      items: { kind: string; candidateId: string | null }[];
    };
    expect(links.items).toEqual([
      expect.objectContaining({ kind: 'filed_candidate_proposal', candidateId: 'H6ZZ01003' }),
    ]);
    const empty = rowsOf(out.text, reportFileName('queue-quotes-failed'))[0] as {
      items: unknown[];
    };
    expect(empty.items).toEqual([]);
    expect(out.meta?.files.map((f) => f.name)).toContain(FILING_FACTS_FILE);
  });

  it('the build writes the topic files, each row parsing with its schema', async () => {
    const { bucket, ctx } = await setup();
    const result = await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS);
    expect(moneyBuildExitCode(result)).toBe(0);
    const out = await readFundingOutput(bucket);
    expect(out.meta?.files.map((f) => f.name)).toEqual(expect.arrayContaining(TOPIC_FILE_NAMES));
    const links = rowsOf(out.text, TOPIC_LINKS_FILE);
    expect(links).toEqual([
      expect.objectContaining({
        source_key: 'fec:C99999201|defund-israel',
        basis: 'name',
        term: 'GIVING',
        status: 'listed',
        method: 'term_scan',
        reviewed_on: '2026-11-20',
      }),
    ]);
    const lists = rowsOf(out.text, TOPIC_LISTS_FILE);
    for (const [name, schema, rows] of [
      [TOPIC_LINKS_FILE, BEntityTopicLinkSchema, links],
      [TOPIC_LISTS_FILE, BIssueMoneyListSchema, lists],
    ] as const) {
      const keys = rows.map((row) => String(row['source_key']));
      expect([...keys].sort(byteOrder), name).toEqual(keys);
      for (const row of rows) {
        expect(JSON.stringify(schema.parse(row))).toBe(JSON.stringify(row));
      }
    }
    // The empty draft has no row; the other two carry their blocks and counts.
    expect(lists.map((row) => [row['issue_id'], row['queued_count'], row['listed_count']])).toEqual(
      [
        ['defund-israel', 3, 1],
        ['rent-housing', 1, 0],
      ],
    );
    const queues = TopicQueuesSchema.parse(JSON.parse(out.text.get(TOPIC_QUEUES_FILE) ?? ''));
    expect(queues.map((q) => q.issue_id)).toEqual([
      'rent-housing',
      'wages-workers',
      'defund-israel',
    ]);
    expect(queues[2]?.entries.map((e) => [e.fec_id, e.reason])).toEqual([
      ['C99999003', 'kind_not_allowed'],
      ['C99999101', 'new_hit'],
      ['C99999499', 'committee_unknown'],
    ]);
    expect(queues[0]?.entries.map((e) => [e.fec_id, e.reason])).toEqual([['C99999301', 'new_hit']]);
    expect(TopicChecksFileSchema.parse(JSON.parse(out.text.get(TOPIC_CHECKS_FILE) ?? ''))).toEqual({
      checks: [],
    });
    const report = BuildRunReportSchema.parse(rowsOf(out.text, 'run_report')[0]);
    expect(report.topics).toMatchObject({
      hits: 3,
      empty_blocks: ['wages-workers'],
      issues: {
        'rent-housing': { queued: 1, listed: 0, rejected: 0 },
        'wages-workers': { queued: 0, listed: 0, rejected: 0 },
        'defund-israel': { queued: 3, listed: 1, rejected: 0 },
      },
    });
  });

  it('every topic committee has an entity row', async () => {
    const { bucket, ctx } = await setup();
    await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS);
    const out = await readFundingOutput(bucket);
    const entities = new Set(
      rowsOf(out.text, 'donor_entities').map((row) => BDonorEntitySchema.parse(row).source_key),
    );
    for (const row of rowsOf(out.text, TOPIC_LINKS_FILE)) {
      expect(entities.has(String(row['entity_key']))).toBe(true);
    }
    // The candidate committee has no money row of its own; its listed decision gives it a row.
    expect(entities.has('fec:C99999003')).toBe(true);
    expect(entities.has('fec:C99999301')).toBe(true);
    // A committee in no loaded cm gets none, and is queued instead.
    expect(entities.has('fec:C99999499')).toBe(false);
  });

  it('the same inputs twice give byte-identical topic files', async () => {
    const { bucket, ctx } = await setup();
    await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS);
    const first = await readFundingOutput(bucket);
    const bytes = await Promise.all(TOPIC_FILE_NAMES.map((name) => outputBytes(bucket, name)));
    const { ctx: again } = buildContext(bucket);
    await runMoneyBuild(again, { spendingOnly: false }, TOPICS);
    const second = await readFundingOutput(bucket);
    for (const [i, name] of TOPIC_FILE_NAMES.entries()) {
      expect(second.sha.get(name), name).toBe(first.sha.get(name));
      expect(await outputBytes(bucket, name), name).toEqual(bytes[i]);
    }
    // The ndjson files are gzip level 9 with a zero header mtime.
    const gz = bytes[0] ?? new Uint8Array();
    expect([gz[4], gz[5], gz[6], gz[7]]).toEqual([0, 0, 0, 0]);
    expect(gunzipSync(gz).toString('utf8')).toBe(first.text.get(TOPIC_LINKS_FILE));
  });

  it('--spending-only leaves the four topic files byte-identical', async () => {
    const { bucket, ctx } = await setup();
    await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS);
    const before = await Promise.all(TOPIC_FILE_NAMES.map((name) => outputBytes(bucket, name)));
    const { ctx: daily } = buildContext(bucket, '2026-12-05T06:00:00.000Z', testRunId());
    // Different topic files on the daily run change nothing: the run copies the last good ones.
    const result = await runMoneyBuild(
      daily,
      { spendingOnly: true },
      { topicFiles: { ...BUILD_TOPICS, decisions: new Map() } },
    );
    expect(moneyBuildExitCode(result)).toBe(0);
    const after = await readFundingOutput(bucket);
    expect(after.meta?.run_id).not.toBe(undefined);
    for (const [i, name] of TOPIC_FILE_NAMES.entries()) {
      expect(await outputBytes(bucket, name), name).toEqual(before[i]);
    }
    const report = BuildRunReportSchema.parse(rowsOf(after.text, 'run_report')[0]);
    expect(report.mode).toBe('spending_only');
    expect(report.topics).toBeNull();
  });

  it("topic_lines_live is the scope file's value", async () => {
    const { bucket, ctx } = await setup();
    await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS);
    const off = rowsOf((await readFundingOutput(bucket)).text, 'money_scopes');
    expect(BMoneyScopeSchema.parse(off[0]).topic_lines_live).toBe(false);
    const base = loadFundingFiles(repoRoot());
    const scopes = base.scopes.map((scope) =>
      scope.scope === 'federal'
        ? { ...scope, topic_lines_live: true, topics_matched_on: '2026-12-01' }
        : scope,
    );
    const { ctx: later } = buildContext(bucket);
    // The build writes the flag as filed even while queues are open; the bundle writer refuses it.
    const result = await runMoneyBuild(
      later,
      { spendingOnly: false },
      { ...TOPICS, fundingFiles: files({ scopes }) },
    );
    expect(moneyBuildExitCode(result)).toBe(0);
    const on = rowsOf((await readFundingOutput(bucket)).text, 'money_scopes');
    expect(BMoneyScopeSchema.parse(on[0]).topic_lines_live).toBe(true);
  });

  it('on 2027-01-02 builds cleanly as an empty 2028 current cycle when no 2028 FEC files exist yet', async () => {
    const { bucket } = await getTestBucket('data');
    const { ctx } = buildContext(bucket, '2027-01-02T12:00:00.000Z');
    await writeBuildInputs(ctx);
    const result = await runMoneyBuild(ctx, { spendingOnly: false }, TOPICS);
    expect(moneyBuildExitCode(result)).toBe(0);
    expect(result.checks).toContainEqual({
      name: 'current_cycle_loaded',
      passed: true,
      detail: 'cycle 2028',
    });
    expect(result.checks).toContainEqual(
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

    // A partially populated early 2028 cycle (before 2028 has any prior populated output)
    // is treated as empty so a single early FEC file does not block the build.
    const { ctx: partialCtx } = buildContext(bucket, '2027-01-02T13:00:00.000Z', testRunId());
    await writeBulk(partialCtx, (bulk) => {
      bulk['fec_cm_2028'] = [];
    });
    const partial = await runMoneyBuild(partialCtx, { spendingOnly: false }, TOPICS);
    expect(moneyBuildExitCode(partial)).toBe(0);
    expect(partial.checks).toContainEqual({
      name: 'current_cycle_loaded',
      passed: true,
      detail: 'cycle 2028',
    });
  });
});
