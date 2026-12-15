import { beforeEach, describe, expect, it } from 'vitest';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { CORE_BULK_DATASETS, loadBulkInputs } from './build-inputs.ts';
import { buildContext, writeBulk } from './build-testing.ts';
import { bulkFileName } from './bulk.ts';
import { moneyRawCommand } from './commands.ts';

// A real cycle's bulk files hold hundreds of thousands of kept rows, more than a call can take as
// spread arguments. Made-up rows: a Fixture conduit C99999101 forwarding earmarks to C99999201.
const KEPT_ROWS = 300_000;
const LARGE_CASE_MS = 180_000;

beforeEach(async () => {
  await resetStorage();
});

function earmarks(count: number): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < count; i++) {
    rows.push({
      source: 'oth',
      cycle: 2026,
      committeeId: 'C99999101',
      reportType: 'M9',
      amendment: 'N',
      electionCode: 'G2026',
      transactionType: '24K',
      entityType: 'PAC',
      date: '2026-08-15',
      amountCents: 2_500,
      otherId: 'C99999201',
      candidateId: null,
      fileNumber: 9_000_101,
      memo: false,
      earmark: true,
      transactionId: null,
    });
  }
  return rows;
}

async function largeBulk() {
  const { bucket } = await getTestBucket('data');
  const { ctx, events } = buildContext(bucket);
  await writeBulk(ctx, (files) => {
    files['fec_oth_2026'] = earmarks(KEPT_ROWS);
    // money-raw reads every loaded period of scopes.yaml; 2018's to 2022's parses hold no row.
    for (const name of CORE_BULK_DATASETS) {
      for (const cycle of [2018, 2020, 2022]) {
        files[bulkFileName(name, cycle)] = [];
      }
    }
  });
  return { ctx, events };
}

describe('large bulk files', { timeout: LARGE_CASE_MS }, () => {
  it('money-raw reads every kept bulk row and goes on to its next input', async () => {
    const { ctx, events } = await largeBulk();
    // Only the bulk output exists, so the command stops at the link output, past the bulk rows.
    expect(await moneyRawCommand(ctx, { committee: null, backfill: true })).toBe(1);
    const missing = events().filter((event) => event['event'] === 'money.input_missing');
    expect(missing.map((event) => event['stage'])).toContain('s07-money-links');
  });

  it('the money build loads every kept bulk row', async () => {
    const { ctx } = await largeBulk();
    const bulk = await loadBulkInputs(ctx, [2024, 2026]);
    expect(bulk.txns.filter((row) => row.committeeId === 'C99999101')).toHaveLength(KEPT_ROWS);
  });
});
