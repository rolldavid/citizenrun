import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { BMoneySpendingLineSchema, BMoneySpendingPayeeSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { readStageMeta, readStageRows } from '../lib/runner.ts';
import type { StageMeta } from '../lib/runner.ts';
import { OPPEXP_FIELDS, parseOppexpFilings } from '../sources/fec/oppexp.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { runMoneyBuild } from './build.ts';
import { collect, fieldsOf, linesOf } from './bulk-test-support.ts';
import { emptyMoneyRows } from './bundle-rows.ts';
import { gate18 } from './bundle-spending.ts';
import { writeStageOutput } from './bundle-testing.ts';
import {
  OwnSpendingReportSchema,
  SPENDING_LINES_FILE,
  SPENDING_PAYEES_FILE,
  previousOwnSpending,
} from './own-spending.ts';
import { rawContext } from './raw-testing.ts';
import type { BFinanceFilerLink } from './types.ts';

const EXCERPT = join(
  import.meta.dirname,
  '..',
  'sources',
  'fec',
  '__fixtures__',
  'oppexp',
  'oppexp26.excerpt.txt',
);
const EDITION = '20261214T060000Z';
const LooseRowSchema = z.record(z.string(), z.unknown());
const A = 'C99000001';
const B = 'C99000002';

/** A zip of one deflated member, as the FEC's bulk zips hold their one text file. */
function zipOf(name: string, text: string): Uint8Array {
  const data = Buffer.from(text, 'utf8');
  const body = deflateRawSync(data);
  const nameBytes = Buffer.from(name);
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(8, 8);
  header.writeUInt32LE(crc32(data) >>> 0, 14);
  header.writeUInt32LE(body.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(nameBytes.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  return new Uint8Array(Buffer.concat([header, nameBytes, body, central]));
}

function link(committee: string): BFinanceFilerLink {
  return {
    source_key: `p:1|${committee}|2026`,
    person_key: 'p:1',
    scope: 'federal',
    cycle: 2026,
    filer_kind: 'fec_committee',
    fec_candidate_id: 'H6ZZ99901',
    fec_committee_id: committee,
    state_filer_id: null,
    committee_name: 'Fixture for Congress',
    fec_committee_type: 'H',
    fec_designation: committee === A ? 'P' : 'A',
    link_kind: 'campaign',
    campaign_group: 'house',
    method: 'admin',
    reviewed_on: '2026-12-01',
    checked_at: '2026-12-01T00:00:00.000Z',
  };
}

async function rows<T>(bucket: MemoryBucket, file: string, schema: { parse: (v: unknown) => T }) {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, 's07-funding', 'US', file, schema as never)) {
    out.push(row as T);
  }
  return out;
}

async function seed(bucket: MemoryBucket, opSpending: string): Promise<StageMeta> {
  const text = Buffer.from((await readSavedSample(EXCERPT)).bytes).toString('utf8');
  const filings = await collect(parseOppexpFilings(linesOf(text), 2026, OPPEXP_FIELDS));
  const summaryFields = await fieldsOf('fec-committee-summary');
  const csvRow = (committee: string, opExp: string) =>
    summaryFields
      .map((name) => (name === 'CMTE_ID' ? committee : name === 'OP_EXP' ? opExp : ''))
      .map((value) => `"${value}"`)
      .join(',');
  const summary = [summaryFields.join(','), csvRow(A, opSpending), csvRow(B, ''), ''].join('\n');
  await bucket.putBytes(
    bucketKeys.dataset('fec-oppexp', EDITION, 'oppexp26.zip'),
    zipOf('oppexp.txt', text),
    'application/zip',
  );
  await bucket.putBytes(
    bucketKeys.dataset('fec-committee-summary', EDITION, 'committee_summary_2026.csv'),
    Buffer.from(summary, 'utf8'),
    'text/csv',
  );
  const dataset = (url: string) => ({
    edition: EDITION,
    downloaded_on: '2026-12-14',
    source_url: url,
  });
  await writeStageOutput(
    bucket,
    's07-money-bulk',
    { fec_oppexp_2026: filings },
    {
      datasets: {
        'fec-oppexp@2026': dataset('https://www.fec.gov/files/bulk-downloads/2026/oppexp26.zip'),
        'fec-committee-summary@2026': dataset(
          'https://www.fec.gov/files/bulk-downloads/2026/committee_summary_2026.csv',
        ),
      },
    },
  );
  return writeStageOutput(bucket, 's07-funding', {
    finance_filer_links: [link(A), link(B)],
    money_receipts: [{ source_key: 'fixture-receipt', fixture: true }],
    'topic-queues.json': { fixture: true } as unknown as unknown[],
  });
}

describe('money-build --own-spending-only', () => {
  it('rebuilds the own-spending files from the stored file and copies every other file', async () => {
    const bucket = createMemoryBucket();
    const before = await seed(bucket, '100.00');
    const { ctx } = await rawContext(bucket, new Map());
    const result = await runMoneyBuild(ctx, { spendingOnly: false, ownSpendingOnly: true });
    expect(result.checks).toContainEqual({
      name: 'own_spending:2026',
      passed: true,
      detail: expect.stringMatching(/^\d+ lines$/),
    });
    const meta = await readStageMeta(bucket, 's07-funding', 'US');
    expect(meta?.files.map((file) => file.name).sort()).toEqual(
      [
        ...before.files.map((file) => file.name),
        'money_spending_lines',
        'money_spending_payees',
        'queue_spending_agreement',
        'report_own_spending',
      ].sort(),
    );
    expect(await rows(bucket, 'money_receipts', LooseRowSchema)).toEqual([
      { source_key: 'fixture-receipt', fixture: true },
    ]);
    expect(await rows(bucket, 'finance_filer_links', LooseRowSchema)).toEqual([link(A), link(B)]);
    const queues = await bucket.getBytes(
      bucketKeys.stageOut('s07-funding', 'US', 'topic-queues.json'),
    );
    expect(JSON.parse(Buffer.from(queues ?? new Uint8Array()).toString('utf8'))).toEqual({
      fixture: true,
    });
    expect(meta?.datasets['fec-oppexp@2026']?.edition).toBe(EDITION);
    const lines = await rows(bucket, SPENDING_LINES_FILE, BMoneySpendingLineSchema);
    const payees = await rows(bucket, SPENDING_PAYEES_FILE, BMoneySpendingPayeeSchema);
    expect(new Set(lines.map((line) => line.fec_committee_id))).toEqual(new Set([A, B]));
    // A's summary states $100.00 against its itemised thousands: a conflict, queued; B has none.
    expect(
      lines
        .filter((line) => line.fec_committee_id === A)
        .every((l) => l.totals_agreement === 'conflict'),
    ).toBe(true);
    expect(
      lines
        .filter((line) => line.fec_committee_id === B)
        .every((l) => l.totals_agreement === 'no_second_source'),
    ).toBe(true);
    const moneyRows = emptyMoneyRows();
    moneyRows.finance_filer_links = [link(A), link(B)];
    expect(gate18({ lines, payees }, moneyRows).passed).toBe(true);
    const report = (await rows(bucket, 'report_own_spending', OwnSpendingReportSchema))[0];
    expect(report).toMatchObject({ mode: 'own_spending_only', superseded_files: 2 });
    expect(report?.agreement).toEqual({ agrees: 0, conflict: 1, no_second_source: 1 });
    const queue = await bucket.getBytes(
      bucketKeys.stageOut('s07-funding', 'US', 'queue_spending_agreement.ndjson.gz'),
    );
    expect(queue).not.toBeNull();
  });

  it('keeps the last good lines of a cycle whose bulk output has no operating expenditures parse', async () => {
    const bucket = createMemoryBucket();
    await seed(bucket, '100.00');
    const first = await rawContext(bucket, new Map());
    await runMoneyBuild(first.ctx, { spendingOnly: false, ownSpendingOnly: true });
    const kept = await rows(bucket, SPENDING_LINES_FILE, BMoneySpendingLineSchema);
    await writeStageOutput(bucket, 's07-money-bulk', {});
    const second = await rawContext(bucket, new Map(), { runId: 'run-2' });
    const result = await runMoneyBuild(second.ctx, { spendingOnly: false, ownSpendingOnly: true });
    expect(result.checks.find((check) => check.name === 'own_spending:2026')).toMatchObject({
      passed: false,
      detail: expect.stringContaining('carried'),
    });
    expect(await rows(bucket, SPENDING_LINES_FILE, BMoneySpendingLineSchema)).toEqual(kept);
  });

  it("a carried cycle keeps only the lines of the cycle's current P and A committees", async () => {
    const bucket = createMemoryBucket();
    await seed(bucket, '100.00');
    const first = await rawContext(bucket, new Map());
    await runMoneyBuild(first.ctx, { spendingOnly: false, ownSpendingOnly: true });
    const built = await rows(bucket, SPENDING_LINES_FILE, BMoneySpendingLineSchema);
    const builtPayees = await rows(bucket, SPENDING_PAYEES_FILE, BMoneySpendingPayeeSchema);
    expect(new Set(built.map((line) => line.fec_committee_id))).toEqual(new Set([A, B]));
    // B's link is gone from the funding output, and the bulk output has no oppexp parse to rebuild
    // from: B's last good lines must not be carried past money_gate_18.
    await writeStageOutput(bucket, 's07-funding', {
      finance_filer_links: [link(A)],
      [SPENDING_LINES_FILE]: built,
      [SPENDING_PAYEES_FILE]: builtPayees,
    });
    await writeStageOutput(bucket, 's07-money-bulk', {});
    const second = await rawContext(bucket, new Map(), { runId: 'run-2' });
    const result = await runMoneyBuild(second.ctx, { spendingOnly: false, ownSpendingOnly: true });
    expect(result.checks.find((check) => check.name === 'own_spending:2026')).toMatchObject({
      passed: false,
      detail: expect.stringContaining('carried'),
    });
    const lines = await rows(bucket, SPENDING_LINES_FILE, BMoneySpendingLineSchema);
    const payees = await rows(bucket, SPENDING_PAYEES_FILE, BMoneySpendingPayeeSchema);
    expect(lines).toEqual(built.filter((line) => line.fec_committee_id === A));
    expect(payees.every((payee) => payee.line_source_key.includes(A))).toBe(true);
    const moneyRows = emptyMoneyRows();
    moneyRows.finance_filer_links = [link(A)];
    expect(gate18({ lines, payees }, moneyRows).passed).toBe(true);
  });

  it("a copy of the last good files keeps only the build's own campaign links' lines", async () => {
    const bucket = createMemoryBucket();
    await seed(bucket, '100.00');
    const first = await rawContext(bucket, new Map());
    await runMoneyBuild(first.ctx, { spendingOnly: false, ownSpendingOnly: true });
    const built = await rows(bucket, SPENDING_LINES_FILE, BMoneySpendingLineSchema);
    const { ctx } = await rawContext(bucket, new Map(), { runId: 'run-2' });
    const copied = await previousOwnSpending(ctx, [link(A)]);
    expect(copied?.lines).toEqual(built.filter((line) => line.fec_committee_id === A));
    expect(copied?.payees.every((payee) => payee.line_source_key.includes(A))).toBe(true);
    // The queue and the report's totals follow the lines kept: A's conflict stays, B is gone.
    expect(copied?.queue.items.map((item) => item.committee_id)).toEqual([A]);
    expect(copied?.report.agreement).toEqual({ agrees: 0, conflict: 1, no_second_source: 0 });
    expect(copied?.report.lines).toBe(copied?.lines.length);
    const moneyRows = emptyMoneyRows();
    moneyRows.finance_filer_links = [link(A)];
    expect(
      gate18({ lines: copied?.lines ?? [], payees: copied?.payees ?? [] }, moneyRows).passed,
    ).toBe(true);
    expect(await previousOwnSpending(ctx, [])).toMatchObject({ lines: [], payees: [] });
  });

  it('with no funding output to start from, writes nothing and fails the blocking input check', async () => {
    const bucket = createMemoryBucket();
    const { ctx } = await rawContext(bucket, new Map());
    const result = await runMoneyBuild(ctx, { spendingOnly: false, ownSpendingOnly: true });
    expect(result.checks).toContainEqual(
      expect.objectContaining({ name: 'input:s07-funding', passed: false }),
    );
    expect(await readStageMeta(bucket, 's07-funding', 'US')).toBeNull();
  });
});
