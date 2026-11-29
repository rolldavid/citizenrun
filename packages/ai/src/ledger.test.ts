import { describe, expect, it } from 'vitest';
import type { AiUsage } from '../pricing.ts';
import {
  LedgerObjectSchema,
  LedgerSession,
  monthState,
  openReservations,
  shareMicroUsd,
  type LedgerObject,
  type MonthState,
} from './ledger.ts';

const NOW = new Date('2026-11-20T10:00:00.000Z');
const USAGE: AiUsage = {
  inputTokens: 5_000,
  outputTokens: 400,
  cacheWrite5mTokens: 10,
  cacheWrite1hTokens: 20,
  cacheReadTokens: 30,
};
const ZERO_USAGE: AiUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  cacheReadTokens: 0,
};

function ids(start = 0): () => string {
  let n = start;
  return () => {
    n += 1;
    return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  };
}

function session(
  capMicroUsd: number,
  state: MonthState,
  runId = 'fixture-run-1',
  idStart = 0,
): LedgerSession {
  return new LedgerSession({
    runId,
    workflow: 'ai-submit',
    now: NOW,
    capMicroUsd,
    state,
    newId: ids(idStart),
  });
}

const EMPTY: MonthState = { settledMicroUsd: 0, reservedMicroUsd: 0 };

function object(s: LedgerSession): LedgerObject {
  const value = s.toObject();
  if (value === null) throw new Error('expected a ledger object');
  return value;
}

describe('LedgerSession', () => {
  it('reserves the worst case and refuses past the share', () => {
    const s = session(1_000, { settledMicroUsd: 400, reservedMicroUsd: 0 });
    expect(s.reserve('a1', 500).ok).toBe(true);
    expect(s.reserve('a2', 101)).toEqual({ ok: false, reason: 'share_exhausted' });
    expect(s.reserve('a3', 100).ok).toBe(true);
    // The refused reservation is not written.
    const entries = object(s).entries;
    expect(entries.map((e) => (e.kind === 'reserve' ? e.custom_id : null))).toEqual(['a1', 'a3']);
    expect(s.reserve('a4', 1)).toEqual({ ok: false, reason: 'share_exhausted' });
  });

  it('counts the reservations already open in the month', () => {
    const s = session(1_000, { settledMicroUsd: 0, reservedMicroUsd: 950 });
    expect(s.reserve('a1', 51).ok).toBe(false);
    expect(s.reserve('a1', 50).ok).toBe(true);
  });

  it('settle replaces the reservation', () => {
    const s = session(10_000, EMPTY);
    const r = s.reserve('a1', 900);
    if (!r.ok) throw new Error('expected ok');
    s.settle(r.reservationId, { microUsd: 300, usage: USAGE });
    const obj = object(s);
    expect(monthState([obj])).toEqual({ settledMicroUsd: 300, reservedMicroUsd: 0 });
    expect(obj.entries[1]).toEqual({
      kind: 'settle',
      reservation_id: r.reservationId,
      micro_usd: 300,
      input_tokens: 5_000,
      output_tokens: 400,
      cache_read_tokens: 30,
      cache_write_tokens: 30,
    });
    // The released reservation frees the share inside the session too.
    expect(s.reserve('a2', 9_700).ok).toBe(true);
  });

  it('failed items settle at zero', () => {
    const s = session(10_000, EMPTY);
    const r = s.reserve('a1', 900);
    if (!r.ok) throw new Error('expected ok');
    s.settle(r.reservationId, { microUsd: 0, usage: ZERO_USAGE });
    expect(monthState([object(s)])).toEqual({ settledMicroUsd: 0, reservedMicroUsd: 0 });
  });

  it('a reservation is settled once', () => {
    const s = session(10_000, EMPTY);
    const r = s.reserve('a1', 900);
    if (!r.ok) throw new Error('expected ok');
    s.settle(r.reservationId, { microUsd: 10, usage: USAGE });
    expect(() => {
      s.settle(r.reservationId, { microUsd: 10, usage: USAGE });
    }).toThrow();
  });

  it('an unsettled reservation counts as reserved across objects', () => {
    const first = session(10_000, EMPTY, 'fixture-submit');
    const r = first.reserve('a1', 900);
    if (!r.ok) throw new Error('expected ok');
    first.assignBatch([r.reservationId], 'msgbatch_fixture_01');
    const submitObject = object(first);
    expect(submitObject.entries[0]).toMatchObject({ batch_id: 'msgbatch_fixture_01' });

    const unrelated = session(10_000, EMPTY, 'fixture-other', 100);
    unrelated.recordReserve('b1', 'msgbatch_fixture_09', 50);
    const otherObject = object(unrelated);
    expect(monthState([submitObject, otherObject])).toEqual({
      settledMicroUsd: 0,
      reservedMicroUsd: 950,
    });

    const collect = new LedgerSession({
      runId: 'fixture-collect',
      workflow: 'ai-collect',
      now: NOW,
      capMicroUsd: 10_000,
      state: monthState([submitObject]),
      newId: ids(200),
    });
    collect.settle(r.reservationId, { microUsd: 120, usage: USAGE });
    const collectObject = object(collect);
    expect(monthState([submitObject, collectObject])).toEqual({
      settledMicroUsd: 120,
      reservedMicroUsd: 0,
    });
    expect(openReservations([submitObject, collectObject, otherObject]).size).toBe(1);
  });

  it('records a reservation found missing at collect without a cap check', () => {
    const s = session(100, { settledMicroUsd: 100, reservedMicroUsd: 0 });
    const id = s.recordReserve('a1', 'msgbatch_fixture_01', 900);
    expect(object(s).entries[0]).toEqual({
      kind: 'reserve',
      reservation_id: id,
      custom_id: 'a1',
      batch_id: 'msgbatch_fixture_01',
      micro_usd: 900,
    });
  });

  it('dropped reservations are not written', () => {
    const s = session(10_000, EMPTY);
    const a = s.reserve('a1', 900);
    const b = s.reserve('a2', 900);
    if (!a.ok || !b.ok) throw new Error('expected ok');
    s.drop([b.reservationId]);
    const entries = object(s).entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: 'reserve', reservation_id: a.reservationId });
    // The dropped amount is free again.
    expect(s.reserve('a3', 9_100).ok).toBe(true);
  });

  it('an empty session writes nothing', () => {
    const s = session(10_000, EMPTY);
    expect(s.toObject()).toBeNull();
    expect(s.reserve('a1', 20_000).ok).toBe(false);
    expect(s.toObject()).toBeNull();
  });

  it('the objects parse with LedgerObjectSchema', () => {
    const s = session(10_000, EMPTY);
    const r = s.reserve('0123456789abcdef0123456789abcdef01234567A', 900);
    if (!r.ok) throw new Error('expected ok');
    s.assignBatch([r.reservationId], 'msgbatch_fixture_01');
    s.settle(r.reservationId, { microUsd: 450, usage: USAGE });
    const obj = object(s);
    expect(LedgerObjectSchema.parse(JSON.parse(JSON.stringify(obj)))).toEqual(obj);
    expect(obj).toMatchObject({
      run_id: 'fixture-run-1',
      workflow: 'ai-submit',
      created_at: '2026-11-20T10:00:00.000Z',
    });
    expect(LedgerObjectSchema.safeParse({ ...obj, workflow: 'spike-labels' }).success).toBe(false);
  });
});

describe('shareMicroUsd', () => {
  it('turns the dollar budget into micro-USD', () => {
    expect(shareMicroUsd(42)).toBe(42_000_000);
    expect(shareMicroUsd(0.1)).toBe(100_000);
  });
});
