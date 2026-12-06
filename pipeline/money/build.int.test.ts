import { beforeEach, describe, expect, it } from 'vitest';
import { loadFundingFiles } from '../lib/data-files-funding.ts';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import { repoRoot } from '../lib/paths.ts';
import { readStageMeta } from '../lib/runner.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import {
  FILING_FACTS_FILE,
  FUNDING_FILES,
  FUNDING_SCHEMAS,
  moneyBuildExitCode,
  runMoneyBuild,
} from './build.ts';
import {
  buildContext,
  readFundingOutput,
  rowsOf,
  writeBuildInputs,
  writeBulk,
} from './build-testing.ts';
import { byteOrder } from './direct.ts';
import { REPORT_NAMES, reportFileName } from './reports.ts';
import { FilingFactSchema } from './types.ts';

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
    const result = await runMoneyBuild(ctx, { spendingOnly: false });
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

  it('the same inputs twice give byte-identical files', async () => {
    const { bucket, ctx } = await setup();
    await runMoneyBuild(ctx, { spendingOnly: false });
    const first = await readFundingOutput(bucket);
    const { ctx: again } = buildContext(bucket);
    await runMoneyBuild(again, { spendingOnly: false });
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
    await runMoneyBuild(ctx, { spendingOnly: false });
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
    await runMoneyBuild(ctx, { spendingOnly: false });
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
    await runMoneyBuild(ctx, { spendingOnly: false });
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
    await runMoneyBuild(ctx, { spendingOnly: false });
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
    await runMoneyBuild(ctx, { spendingOnly: false });
    const good = await readStageMeta(bucket, 's07-funding', 'US');
    const base = loadFundingFiles(repoRoot());
    const scopes = base.scopes.map((scope) =>
      scope.scope === 'federal' ? { ...scope, cycles: [2024] } : scope,
    );
    const { ctx: later } = buildContext(bucket);
    const result = await runMoneyBuild(
      later,
      { spendingOnly: false },
      { fundingFiles: files({ scopes }) },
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
    await runMoneyBuild(ctx, { spendingOnly: false });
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
    const result = await runMoneyBuild(daily, { spendingOnly: true });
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
    await runMoneyBuild(ctx, { spendingOnly: false });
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
    await runMoneyBuild(ctx, { spendingOnly: false });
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
    await runMoneyBuild(ctx, { spendingOnly: false });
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
});
