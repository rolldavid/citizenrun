import { describe, it, expect } from 'vitest';
import { officeRef } from '../../bundle/testing/rows.ts';
import type { HolderRow } from '../../extract/stage6-files.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { StageMetaSchema } from '../../lib/runner.ts';
import { rosterPageHoldings } from '../../stages/s09-local.ts';
import { writeStageOutput } from '../../testing/filings.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { ATTEMPTS_FILE } from './attempts.ts';
import { bit, prepare, PlanSchema } from './engine.ts';
import { collectAttempts } from './feedback.ts';
import type { Observation } from './feedback.ts';
import { buildLedger, LedgerSchema, officeSteps } from './office-ledger.ts';
import { CAPACITY_FILE, CapacitySchema, pendingCapacity } from './roster-capacity.ts';

const day = '2026-12-20';
const slug = 'fixture-city-council';
const o: Observation = {
  unit: 'census:123456',
  district: 'tiger:place:5101000',
  seats: 1,
  type: 'city-council',
  hits: 0,
  page: false,
  due: null,
};
const ref = officeRef(slug, {
  jurisdiction_kind: 'city',
  jurisdiction_key: o.unit,
  district_key: 'tiger:place:5101000',
  office_type_id: o.type,
});
const refs = new Map([[slug, ref]]);
const offices = new Map([
  [slug, o],
  ['different-office', o],
]);
const fixture = (name: string, extra: Partial<HolderRow> = {}): HolderRow => ({
  name,
  office_key: slug,
  checked_at: '2026-12-18T16:00:00.000Z',
  unit_sha256: 'e'.repeat(64),
  quote: name + ' council member',
  url: 'https://council.example.gov/roster',
  evidence_kind: 'page',
  ...extra,
});
const rows = [
  fixture('Avery Quill'),
  fixture('Blake Birch', { checked_at: '2026-12-19T19:15:00.000Z' }),
];
const check = CapacitySchema.parse(rosterPageHoldings(rows, refs).capacity[0]);
const plan = (record = check) =>
  prepare({
    state: 'VA',
    day,
    version: '20261220T090000Z-full',
    receipts: [],
    offices,
    capacity: [record],
    pending: 0,
    access: [],
    previous: null,
  });
describe('capacity review', () => {
  it('measures distinct names without storing a name or accepting a candidate', () => {
    const raw = rosterPageHoldings(
      [...rows, ...rows, fixture('Casey Field', { evidence_kind: 'scanned' })],
      refs,
    );
    expect(raw.holdings).toEqual([]);
    expect(raw.counts).toMatchObject({ roster_page_ambiguous: 2, roster_page_skipped: 1 });
    expect(raw.capacity).toEqual([
      {
        office: slug,
        type: o.type,
        unit: o.unit,
        district: o.district,
        seats: 1,
        listed: 2,
        pages: 1,
        labels: 0,
        oldest: rows[0]?.checked_at,
        newest: rows[1]?.checked_at,
      },
    ]);
    expect(JSON.stringify(raw.capacity)).not.toMatch(/Quill|Birch|council\.example|https:/u);
    const exact = rosterPageHoldings(rows, new Map([[slug, { ...ref, seats: 2 }]]));
    expect(exact.holdings).toHaveLength(2);
    expect(exact.capacity).toEqual([]);
  });
  it('rejects stale, ambiguous or mismatched inventory without aging the source on replay', () => {
    const pending = (overrides: Partial<typeof check> = {}) =>
      pendingCapacity([{ ...check, ...overrides }], offices, day, bit('sourcedRoster')).size;
    expect(pending()).toBe(1);
    for (const value of [
      { office: 'other' },
      { unit: 'other' },
      { district: 'other' },
      { seats: 2 },
      { type: 'mayor' },
      { oldest: '2026-08-20T10:00:00.000Z' },
      { newest: '2026-12-21T00:00:00.000Z' },
    ])
      expect(pending(value)).toBe(0);
    expect(pendingCapacity([check, check], offices, day, bit('sourcedRoster')).size).toBe(0);
    expect(
      pendingCapacity(
        [check],
        new Map([[slug, { ...o, hits: bit('sourcedRoster') }]]),
        day,
        bit('sourcedRoster'),
      ).size,
    ).toBe(0);
    for (const value of [
      { listed: 1 },
      { pages: 3 },
      { labels: 5 },
      { quote: 'discard' },
      { oldest: '2027-01-01T00:00:00.000Z' },
    ])
      expect(CapacitySchema.safeParse({ ...check, ...value }).success).toBe(false);
  });
  it('changes the affected office route only and protects every measured denominator', () => {
    const r = plan(),
      result = PlanSchema.parse(r.plan);
    expect(result.receipts).toEqual([]);
    expect(
      result.actions.find((a) => a.office === slug && a.field === 'sourcedRoster'),
    ).toMatchObject({
      lane: 'pipeline-results',
      rule: 'verify-body-composition',
      refreshDays: 1,
      review: 'identity',
    });
    expect(result.metrics.find((m) => m.field === 'sourcedRoster')).toMatchObject({
      n: 2,
      observed: 0,
      deficit: 2,
    });
    const { book } = buildLedger(result, offices, null, r.capacity);
    LedgerSchema.parse(book);
    for (const item of book.offices) {
      const row = officeSteps(book, item).find((s) => s.field === 'sourcedRoster');
      if (item.office === slug)
        expect(row).toMatchObject({ rule: 'verify-body-composition', lane: 'pipeline-results' });
      else expect(row?.rule).not.toBe('verify-body-composition');
      expect(row?.channels).not.toContain('paid-discovery-review');
    }
    const labelled = plan({ ...check, labels: 2 });
    expect(
      labelled.plan.actions.find((a) => a.office === slug && a.field === 'sourcedRoster'),
    ).toMatchObject({ rule: 'review-district-seats', lane: 'pipeline-base' });
    expect(
      plan({ ...check, pages: 2 }).plan.actions.find(
        (a) => a.office === slug && a.field === 'sourcedRoster',
      )?.rule,
    ).toBe('reconcile-roster-pages');
  });
  it('verifies the side file under the local stage manifest and reads prior versions', async () => {
    const bucket = createMemoryBucket(),
      key = bucketKeys.stageMeta('s09-local', 'VA');
    async function write(files: Record<string, readonly Record<string, unknown>[]>) {
      await writeStageOutput(bucket, 's09-local', 'VA', { [ATTEMPTS_FILE]: [], ...files });
      const meta = await bucket.getJson(key, StageMetaSchema);
      if (!meta) throw Error('fixture');
      await bucket.putJson(
        key,
        { ...meta, checks: [{ name: 'local', passed: true, detail: 'ok' }] },
        StageMetaSchema,
      );
    }
    await write({});
    expect((await collectAttempts(bucket, 'VA')).capacity).toEqual([]);
    await write({ [CAPACITY_FILE]: [check] });
    expect((await collectAttempts(bucket, 'VA')).capacity).toEqual([check]);
    await write({ [CAPACITY_FILE]: [{ ...check, listed: 1 }] });
    await expect(collectAttempts(bucket, 'VA')).rejects.toThrow();
  });
});
