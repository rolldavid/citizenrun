import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { bit } from './engine.ts';
import type { Plan } from './engine.ts';
import type { Observation, Receipt } from './feedback.ts';
import {
  buildLedger,
  ledgerKey,
  LedgerSchema,
  officeSteps,
  publishLedger,
  readLedger,
} from './office-ledger.ts';
import type { Ledger } from './office-ledger.ts';
import { combineRefresh, refreshCounts, refreshLine, verifiedChecks } from './refresh.ts';

const start = '2026-12-18';
const plan: Plan = {
  state: 'IA',
  version: '20261218T000000Z-full',
  day: start,
  receipts: [],
  access: [],
  metrics: [],
  actions: [],
  pending: 0,
};
const scope = { type: 'mayor', unit: 'census:111111', district: 'tiger:county:19003', seats: 1 };
const base: Observation = {
  ...scope,
  due: null,
  hits: bit('nonPlaceholder') | bit('contact'),
  page: false,
};
const receipt: Receipt = {
  ...scope,
  office: 'mayor',
  method: 'body-page',
  field: 'contact',
  date: start,
  digest: 'a'.repeat(64),
  rejected: false,
};
const verified = { ...base, evidence: { contact: receipt.digest } };
const one = (o: Observation = base) => new Map([['mayor', o]]);
function read(book: Ledger, field: string) {
  const row = book.offices[0];
  if (!row) throw Error('Missing office');
  const step = officeSteps(book, row).find((r) => r.field === field);
  if (!step) throw Error('Missing field');
  return step;
}
describe('office refresh history', () => {
  it('carries the first missed check through a long gap and an identical edition, including applicability checks', () => {
    const first = buildLedger(plan, one(), null);
    const later = buildLedger({ ...plan, day: '2027-03-01' }, one(), first.book);
    expect(later.refresh.overdue).toBe(later.refresh.scheduled);
    expect(later.refresh.overdue).toBeGreaterThan(45);
    for (const field of first.book.fields) {
      const a = read(first.book, field),
        b = read(later.book, field);
      expect(b.checkOn).toBe(a.checkOn);
      expect(b.lastVerified).toBeNull();
      expect(b.overdue).toBe(a.checkOn !== null);
    }
    const combined = refreshCounts();
    combineRefresh(combined, later.refresh);
    expect(refreshLine(combined)).toContain('oldest due ' + start);
    expect(combined.verified).toBe(0);
    expect(later.book.offices[0]?.changes).toBeUndefined();
  });
  it('migrates the first known suggestion from v1 and does not fall back on damaged v2 history', async () => {
    const bucket = createMemoryBucket();
    const legacy = buildLedger(plan, one(), null).book;
    for (const row of legacy.offices) delete row.start;
    await bucket.putJson('reports/collection/v1/offices/IA.json', legacy, LedgerSchema);
    const { refresh } = await publishLedger(bucket, { ...plan, day: '2027-01-30' }, one());
    expect(refresh.overdue).toBe(refresh.scheduled);
    const book = await readLedger(bucket, 'IA');
    expect(book?.offices[0]?.start).toBe(start);
    await bucket.putJson(ledgerKey('IA'), legacy, LedgerSchema);
    await expect(readLedger(bucket, 'IA')).rejects.toThrow('Incomplete');
  });
  it('advances only a matching published and rechecked field without laundering an old observation', () => {
    const first = buildLedger({ ...plan, receipts: [receipt] }, one(verified), null);
    expect(first.refresh.verified).toBe(1);
    expect(read(first.book, 'contact')).toMatchObject({
      lastVerified: start,
      checkOn: '2026-12-25',
    });
    const replay = buildLedger(
      { ...plan, day: '2026-12-28', receipts: [receipt] },
      one(verified),
      first.book,
    );
    expect(read(replay.book, 'contact')).toMatchObject({
      lastVerified: start,
      checkOn: '2026-12-25',
      overdue: true,
    });
    const later = { ...receipt, date: '2026-12-27', digest: 'b'.repeat(64) };
    const regained = buildLedger(
      { ...plan, version: '20261228T000000Z-full', day: '2026-12-28', receipts: [later] },
      one({ ...base, evidence: { contact: later.digest } }),
      replay.book,
    );
    expect(read(regained.book, 'contact')).toMatchObject({
      lastVerified: later.date,
      checkOn: '2027-01-03',
      overdue: false,
    });
    expect(read(regained.book, 'bodyPage').checkOn).toBe(read(first.book, 'bodyPage').checkOn);
    expect(LedgerSchema.parse(regained.book)).toEqual(regained.book);
  });
  it('does not extend a verified deadline on lost proof or a subsequent replay of a withdrawn proof', () => {
    const book = buildLedger({ ...plan, receipts: [receipt] }, one(verified), null).book;
    const next = { ...plan, day: '2026-12-19', version: '20261219T000000Z-full' };
    const removed = buildLedger(next, one(), book);
    expect(read(removed.book, 'contact').checkOn).toBe(next.day);
    const returned = buildLedger(
      { ...next, day: '2026-12-20', receipts: [receipt] },
      one(verified),
      removed.book,
    );
    expect(read(returned.book, 'contact')).toMatchObject({ overdue: true, checkOn: next.day });
    expect(removed.refresh.verified).toBe(0);
  });
  it('resets only the affected filing cohort and resets a changed jurisdiction, district or seat count', () => {
    const earlier = buildLedger(plan, one({ ...base, due: '2026-12-24' }), null).book;
    const next = { ...plan, day: '2026-12-21', version: '20261221T000000Z-full' };
    const changed = buildLedger(next, one({ ...base, due: '2026-12-29' }), earlier).book;
    expect(read(changed, 'nearThreshold').checkOn).toBe(next.day);
    expect(read(changed, 'contact').checkOn).toBe(start);
    for (const edit of [
      { seats: 2 },
      { district: null },
      { type: 'city-council' },
      { unit: 'census:222222' },
    ]) {
      const reset = buildLedger(
        { ...next, receipts: [receipt] },
        one({ ...verified, ...edit }),
        earlier,
      );
      expect(reset.book.offices[0]?.start).toBe(next.day);
      expect(reset.refresh.verified).toBe(0);
      expect(read(reset.book, 'nearThreshold').checkOn).toBeNull();
    }
  });
  it('rejects unrelated evidence and future, incomplete or disputed source observations', () => {
    for (const edit of [
      { rejected: true },
      { date: '2027-01-02' },
      { field: 'bodyPage' as const },
      { seats: 2 },
      { office: 'other' },
      { district: null },
    ]) {
      const book = buildLedger(
        { ...plan, receipts: [{ ...receipt, ...edit }] },
        one(verified),
        null,
      );
      expect(book.refresh.verified).toBe(0);
    }
    expect(buildLedger({ ...plan, receipts: [receipt] }, one(), null).refresh.verified).toBe(0);
    expect(() => buildLedger({ ...plan, receipts: [receipt, receipt] }, one(), null)).toThrow(
      'Duplicate',
    );
  });
  it('requires independent receipts covering every roster seat and uses the oldest member date', () => {
    const row = { ...scope, seats: 2 };
    const a: Receipt = {
      ...row,
      office: 'mayor',
      date: '2026-12-16',
      method: 'roster-page',
      digest: '1'.repeat(64),
      rejected: false,
    };
    const b = { ...a, date: start, digest: '2'.repeat(64) };
    const receipts = new Map([
      [a.digest, a],
      [b.digest, b],
    ]);
    const check = (list: string[]) =>
      verifiedChecks('mayor', row, start, { sourcedRoster: list }, receipts)?.get('sourcedRoster');
    expect(check([a.digest])).toBeUndefined();
    expect(check([a.digest, a.digest])).toBeUndefined();
    expect(check([a.digest, b.digest])).toBe(a.date);
    receipts.set(b.digest, { ...b, rejected: true });
    expect(check([a.digest, b.digest])).toBeUndefined();
  });
  it('refuses impossible dates, invented source clocks and closed filing obligations', () => {
    const book = buildLedger(plan, one(), null).book;
    const row = book.offices[0];
    if (!row) throw Error('Missing office');
    for (const changes of [
      { bad: { due: start } },
      { contact: { due: '2029-01-01' } },
      { nearThreshold: { due: start } },
      { contact: { due: start, verified: '2027-01-01' } },
      { hours: { due: start, verified: start } },
    ]) {
      expect(LedgerSchema.safeParse({ ...book, offices: [{ ...row, changes }] }).success).toBe(
        false,
      );
    }
  });
});
