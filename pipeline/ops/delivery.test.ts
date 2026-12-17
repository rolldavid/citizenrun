import { FilingMatchReceiptSchema, filingMatchReceiptKey } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { FIXTURE_VERSION } from '../bundle/__fixtures__/coverage-report/zz-stats.fixtures.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { writeCoverageAndSaves } from './__fixtures__/zz-home.ts';
import { deliverySummary } from './delivery.ts';

const now = '2026-12-10T09:30:00.000Z';
const snapshot = {
  generated_at: now,
  coverage: { version: FIXTURE_VERSION, generated_at: now, states: [] },
  sources: [],
};
const receipt = {
  version: FIXTURE_VERSION,
  checked_at: now,
  status: 'matched' as const,
  outcome: { known: 12, matched: 0, created: 0, queued: 8, gone: 2, results_closed: 1 },
  inventory: {
    active: 110,
    pending: 16,
    no_jurisdiction: 4,
    no_office: 3,
    no_election: 7,
    ambiguous_office: 1,
    review: 1,
    unresolved_results: 32,
  },
};

describe('daily data delivery', () => {
  it('separates unknown publications and missing worker evidence from measured zeros', async () => {
    const bucket = createMemoryBucket();
    await writeCoverageAndSaves(bucket);
    const report = await deliverySummary(bucket, snapshot);
    expect(report.warnings).toContain('full bundle lacks a matching worker receipt');
    expect(report.warnings).toContain('money publication missing or invalid');
    expect(report.warnings).toContain('Full publication is over 48 hours old');
    expect(report.warnings).toContain('Filing source inventory is unmeasured');
    expect(report.warnings).toContain('No record body dates available to check');
    expect(report.warnings).toContain('Conflict checks are incomplete');
    expect(report.markdown).toContain('Oldest record date');
    expect(report.markdown).toContain('| TN |');
    expect(report.markdown).toContain('votes_state');
    expect(report.markdown).not.toContain('active filings 0');
  });
  it('reports held and all-queued passes, keeping pass counts separate from accumulated totals', async () => {
    const bucket = createMemoryBucket();
    await writeCoverageAndSaves(bucket);
    await bucket.putJson(
      filingMatchReceiptKey(FIXTURE_VERSION),
      { ...receipt, status: 'held' },
      FilingMatchReceiptSchema,
    );
    const report = await deliverySummary(bucket, snapshot);
    expect(report.warnings).toContain('full filing match was held');
    expect(report.warnings).toContain('full queued filings without a new match or creation');
    expect(report.markdown).toContain('queued 8');
    expect(report.markdown).toContain('active filings 110');
    expect(report.markdown).toContain('election 7');
    expect(report.markdown).toContain('unresolved result entries 32');
  });
  it('separates pre-pass leads from new matches and rejects private or inconsistent rechecks', async () => {
    const bucket = createMemoryBucket();
    await writeCoverageAndSaves(bucket);
    const counts = { state: 'ZZ', checked: 7, offices: 4, contests: 2 };
    await bucket.putJson(
      filingMatchReceiptKey(FIXTURE_VERSION),
      { ...receipt, recheck: [counts, { ...counts, state: 'ZY', contests: 3 }] },
      FilingMatchReceiptSchema,
    );
    const report = await deliverySummary(bucket, snapshot);
    expect(report.markdown).toContain(
      'open placement failures 14 · live office hints 8 · compatible contests 5 · review only',
    );
    expect(report.markdown).toContain('by state · ZY 3 · ZZ 2');
    expect(report.markdown).toContain('matched 0');
    for (const recheck of [
      [counts, counts],
      [{ ...counts, name: 'Fixture' }],
      [{ ...counts, offices: 8 }],
      [{ ...counts, contests: 5 }],
      [{ ...counts, contests: -1 }],
    ]) {
      expect(FilingMatchReceiptSchema.safeParse({ ...receipt, recheck }).success).toBe(false);
    }
  });
  it('refuses a report under the wrong edition and rejects private and invalid fields', async () => {
    const bucket = createMemoryBucket();
    await writeCoverageAndSaves(bucket);
    await bucket.putJson(
      filingMatchReceiptKey(FIXTURE_VERSION),
      { ...receipt, version: '20261103T030000Z-full' },
      FilingMatchReceiptSchema,
    );
    const report = await deliverySummary(bucket, { ...snapshot, sources: null, coverage: null });
    expect(report.warnings).toContain('full bundle lacks a matching worker receipt');
    expect(report.warnings).toContain('Source freshness is unmeasured');
    expect(report.markdown).not.toContain('active filings 110');
    expect(
      FilingMatchReceiptSchema.safeParse({
        ...receipt,
        outcome: { ...receipt.outcome, raw: 'private' },
      }).success,
    ).toBe(false);
    expect(
      FilingMatchReceiptSchema.safeParse({
        ...receipt,
        inventory: { ...receipt.inventory, pending: -1 },
      }).success,
    ).toBe(false);
    expect(() => filingMatchReceiptKey('../raw')).toThrow();
  });
});
