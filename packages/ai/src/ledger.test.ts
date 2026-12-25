import { describe, expect, it } from 'vitest';
import type { AiUsage } from '../pricing.ts';
import {
  LEDGER_LINES,
  LEDGER_WORKFLOWS,
  LedgerObjectSchema,
  LedgerSession,
  dayState,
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
  labels: { readonly cap: number | null; readonly state: MonthState } = {
    cap: null,
    state: { settledMicroUsd: 0, reservedMicroUsd: 0 },
  },
): LedgerSession {
  return new LedgerSession({
    runId,
    workflow: 'ai-submit',
    now: NOW,
    capMicroUsd,
    state,
    labelsCapMicroUsd: labels.cap,
    labelsState: labels.state,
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
      line: 'pages',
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
      labelsCapMicroUsd: null,
      labelsState: monthState([submitObject], 'labels'),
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
      line: 'pages',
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
    expect(LedgerObjectSchema.safeParse({ ...obj, workflow: 'spike-run' }).success).toBe(false);
  });

  it('spike-labels is a workflow', () => {
    const s = session(10_000, EMPTY);
    s.recordReserve('a1', 'msgbatch_fixture_01', 10);
    const obj = { ...object(s), workflow: 'spike-labels' };
    expect(LedgerObjectSchema.safeParse(obj).success).toBe(true);
  });

  it('spike-donors is a ledger workflow', () => {
    const s = session(10_000, EMPTY);
    s.recordReserve('a1', 'msgbatch_fixture_01', 10);
    const obj = { ...object(s), workflow: 'spike-donors' };
    expect(LEDGER_WORKFLOWS).toContain('spike-donors');
    expect(LedgerObjectSchema.safeParse(obj).success).toBe(true);
  });
});

describe('the labels line', () => {
  const LABELS_ID = 'L0123456789abcdef0123456789abcdef01234567A';

  it('a labels reservation past the sub-cap is refused with labels_exhausted', () => {
    const s = session(1_000_000, EMPTY, 'fixture-run-1', 0, {
      cap: 1_000,
      state: { settledMicroUsd: 900, reservedMicroUsd: 0 },
    });
    expect(s.reserve(LABELS_ID, 101, 'labels')).toEqual({
      ok: false,
      reason: 'labels_exhausted',
    });
    expect(s.reserve(LABELS_ID, 100, 'labels').ok).toBe(true);
    expect(s.reserve('a2', 1, 'labels')).toEqual({ ok: false, reason: 'labels_exhausted' });
  });

  it('the pipeline share is checked first', () => {
    const s = session(1_000, { settledMicroUsd: 1_000, reservedMicroUsd: 0 }, 'fixture-run-1', 0, {
      cap: 1_000,
      state: EMPTY,
    });
    expect(s.reserve(LABELS_ID, 1, 'labels')).toEqual({ ok: false, reason: 'share_exhausted' });
  });

  it('a pages reservation ignores the labels cap', () => {
    const s = session(10_000, EMPTY, 'fixture-run-1', 0, {
      cap: 100,
      state: { settledMicroUsd: 100, reservedMicroUsd: 0 },
    });
    expect(s.reserve('a1', 5_000).ok).toBe(true);
    expect(s.reserve('a2', 5_000, 'pages').ok).toBe(true);
  });

  it('a null labels cap refuses every labels reservation', () => {
    const s = session(10_000, EMPTY);
    expect(s.reserve(LABELS_ID, 0, 'labels')).toEqual({ ok: false, reason: 'labels_exhausted' });
    expect(s.reserve('a1', 10).ok).toBe(true);
  });

  it('monthState by line', () => {
    const s = session(100_000, EMPTY, 'fixture-run-1', 0, { cap: 100_000, state: EMPTY });
    const page = s.reserve('a1', 300);
    const label = s.reserve(LABELS_ID, 500, 'labels');
    if (!page.ok || !label.ok) throw new Error('expected ok');
    s.reserve('a2', 70);
    s.settle(label.reservationId, { microUsd: 200, usage: USAGE });
    s.settle(page.reservationId, { microUsd: 100, usage: USAGE });
    const obj = object(s);
    expect(monthState([obj])).toEqual({ settledMicroUsd: 300, reservedMicroUsd: 70 });
    expect(monthState([obj], 'pages')).toEqual({ settledMicroUsd: 100, reservedMicroUsd: 70 });
    expect(monthState([obj], 'labels')).toEqual({ settledMicroUsd: 200, reservedMicroUsd: 0 });
  });

  it('an object without line reads as pages', () => {
    const written = {
      run_id: 'fixture-old',
      workflow: 'ai-submit',
      created_at: '2026-11-01T00:00:00.000Z',
      entries: [
        {
          kind: 'reserve',
          reservation_id: '00000000-0000-4000-8000-000000000001',
          custom_id: 'a1',
          batch_id: 'msgbatch_fixture_01',
          micro_usd: 400,
        },
        {
          kind: 'settle',
          reservation_id: '00000000-0000-4000-8000-000000000002',
          micro_usd: 50,
          input_tokens: 1,
          output_tokens: 1,
          cache_read_tokens: 0,
          cache_write_tokens: 0,
        },
      ],
    };
    const parsed = LedgerObjectSchema.parse(written);
    expect(parsed.entries.map((e) => e.line)).toEqual(['pages', 'pages']);
    expect(monthState([parsed], 'pages')).toEqual({ settledMicroUsd: 50, reservedMicroUsd: 400 });
    expect(monthState([parsed], 'labels')).toEqual(EMPTY);
  });

  it("settle copies the reservation's line", () => {
    const s = session(100_000, EMPTY, 'fixture-run-1', 0, { cap: 100_000, state: EMPTY });
    const label = s.reserve(LABELS_ID, 500, 'labels');
    if (!label.ok) throw new Error('expected ok');
    s.settle(label.reservationId, { microUsd: 200, usage: USAGE }, 'pages');
    const settle = object(s).entries.find((e) => e.kind === 'settle');
    expect(settle?.line).toBe('labels');

    // A reservation of an earlier run settles on the line its caller read from it.
    const collect = session(100_000, EMPTY, 'fixture-collect', 50, { cap: null, state: EMPTY });
    collect.settle('00000000-0000-4000-8000-000000000099', { microUsd: 7, usage: USAGE }, 'labels');
    expect(object(collect).entries[0]).toMatchObject({ kind: 'settle', line: 'labels' });
  });
});

describe('the minutes line', () => {
  const MINUTES_ID = 'M0123456789abcdef0123456789abcdef01234567A';

  function minutesSession(
    cap: number,
    minutes: { readonly cap: number | null; readonly state: MonthState } | null,
    labels: { readonly cap: number | null; readonly state: MonthState } = {
      cap: 100_000,
      state: EMPTY,
    },
  ): LedgerSession {
    return new LedgerSession({
      runId: 'fixture-run-1',
      workflow: 'ai-submit',
      now: NOW,
      capMicroUsd: cap,
      state: EMPTY,
      labelsCapMicroUsd: labels.cap,
      labelsState: labels.state,
      ...(minutes === null ? {} : { minutesCapMicroUsd: minutes.cap, minutesState: minutes.state }),
      newId: ids(),
    });
  }

  it('a minutes reservation past the sub-cap is refused with minutes_exhausted', () => {
    const s = minutesSession(1_000_000, {
      cap: 1_000,
      state: { settledMicroUsd: 600, reservedMicroUsd: 300 },
    });
    expect(s.reserve(MINUTES_ID, 101, 'minutes')).toEqual({
      ok: false,
      reason: 'minutes_exhausted',
    });
    expect(s.reserve(MINUTES_ID, 100, 'minutes').ok).toBe(true);
    expect(s.reserve('M2', 1, 'minutes')).toEqual({ ok: false, reason: 'minutes_exhausted' });
  });

  it('a full minutes line leaves labels and pages reserving', () => {
    const s = minutesSession(1_000_000, {
      cap: 100,
      state: { settledMicroUsd: 100, reservedMicroUsd: 0 },
    });
    expect(s.reserve(MINUTES_ID, 1, 'minutes')).toEqual({
      ok: false,
      reason: 'minutes_exhausted',
    });
    expect(s.reserve('L1', 500, 'labels').ok).toBe(true);
    expect(s.reserve('a1', 500).ok).toBe(true);
  });

  it('a full labels line leaves the minutes line reserving', () => {
    const s = minutesSession(
      1_000_000,
      { cap: 1_000, state: EMPTY },
      { cap: 100, state: { settledMicroUsd: 100, reservedMicroUsd: 0 } },
    );
    expect(s.reserve('L1', 1, 'labels')).toEqual({ ok: false, reason: 'labels_exhausted' });
    expect(s.reserve(MINUTES_ID, 900, 'minutes').ok).toBe(true);
  });

  it('the pipeline share is checked first and counts the minutes line', () => {
    const s = minutesSession(1_000, { cap: 10_000, state: EMPTY });
    expect(s.reserve(MINUTES_ID, 800, 'minutes').ok).toBe(true);
    expect(s.reserve('a1', 201)).toEqual({ ok: false, reason: 'share_exhausted' });
    expect(s.reserve('M2', 201, 'minutes')).toEqual({ ok: false, reason: 'share_exhausted' });
  });

  it('an absent or null minutes cap refuses every minutes reservation', () => {
    expect(minutesSession(10_000, null).reserve(MINUTES_ID, 0, 'minutes')).toEqual({
      ok: false,
      reason: 'minutes_exhausted',
    });
    expect(
      minutesSession(10_000, { cap: null, state: EMPTY }).reserve(MINUTES_ID, 0, 'minutes'),
    ).toEqual({ ok: false, reason: 'minutes_exhausted' });
  });

  it('drop and settle move the minutes tally, and monthState reads the line', () => {
    const s = minutesSession(100_000, { cap: 1_000, state: EMPTY });
    const a = s.reserve(MINUTES_ID, 600, 'minutes');
    const b = s.reserve('M2', 300, 'minutes');
    if (!a.ok || !b.ok) throw new Error('expected ok');
    s.drop([b.reservationId]);
    s.settle(a.reservationId, { microUsd: 250, usage: USAGE });
    // 250 settled: 750 left on the line.
    expect(s.reserve('M3', 751, 'minutes')).toEqual({ ok: false, reason: 'minutes_exhausted' });
    expect(s.reserve('M3', 750, 'minutes').ok).toBe(true);
    const obj = object(s);
    expect(obj.entries.filter((e) => e.kind === 'settle').map((e) => e.line)).toEqual(['minutes']);
    expect(monthState([obj], 'minutes')).toEqual({ settledMicroUsd: 250, reservedMicroUsd: 750 });
    expect(monthState([obj], 'labels')).toEqual(EMPTY);
    expect(LedgerObjectSchema.safeParse(obj).success).toBe(true);
  });
});

describe('the donors line', () => {
  const DONORS_ID = 'D0123456789abcdef0123456789abcdef01234567';
  const LABELS_OPEN = { cap: 100_000, state: EMPTY } as const;

  function donorsSession(
    capMicroUsd: number,
    state: MonthState,
    donors: { readonly cap: number | null; readonly state: MonthState } | null,
  ): LedgerSession {
    return new LedgerSession({
      runId: 'fixture-donors',
      workflow: 'ai-submit',
      now: NOW,
      capMicroUsd,
      state,
      labelsCapMicroUsd: LABELS_OPEN.cap,
      labelsState: LABELS_OPEN.state,
      ...(donors === null ? {} : { donorsCapMicroUsd: donors.cap, donorsState: donors.state }),
      newId: ids(300),
    });
  }

  it('donors is a ledger line', () => {
    expect(LEDGER_LINES).toEqual([
      'pages',
      'labels',
      'donors',
      'minutes',
      'summaries',
      'escalation',
    ]);
  });

  it('a donors reservation over the sub-cap is refused with donors_exhausted while pages go on', () => {
    const s = donorsSession(1_000_000, EMPTY, {
      cap: 1_000,
      state: { settledMicroUsd: 600, reservedMicroUsd: 300 },
    });
    expect(s.reserve(DONORS_ID, 101, 'donors')).toEqual({ ok: false, reason: 'donors_exhausted' });
    expect(s.reserve(DONORS_ID, 100, 'donors').ok).toBe(true);
    expect(s.reserve('a2', 1, 'donors')).toEqual({ ok: false, reason: 'donors_exhausted' });
    // Pages and labels go on, and do not count against the donors sub-cap.
    expect(s.reserve('a3', 50_000).ok).toBe(true);
    expect(s.reserve('a4', 50_000, 'pages').ok).toBe(true);
    expect(s.reserve('L0123456789abcdef0123456789abcdef01234567A', 500, 'labels').ok).toBe(true);
    const reserves = object(s).entries.filter((e) => e.kind === 'reserve');
    expect(reserves.map((e) => [e.custom_id, e.line])).toEqual([
      [DONORS_ID, 'donors'],
      ['a3', 'pages'],
      ['a4', 'pages'],
      ['L0123456789abcdef0123456789abcdef01234567A', 'labels'],
    ]);
  });

  it('the labels sub-cap does not limit donors, nor donors labels', () => {
    const s = new LedgerSession({
      runId: 'fixture-donors',
      workflow: 'ai-submit',
      now: NOW,
      capMicroUsd: 1_000_000,
      state: EMPTY,
      labelsCapMicroUsd: 100,
      labelsState: { settledMicroUsd: 100, reservedMicroUsd: 0 },
      donorsCapMicroUsd: 100,
      donorsState: EMPTY,
      newId: ids(400),
    });
    expect(s.reserve(DONORS_ID, 100, 'donors').ok).toBe(true);
    expect(s.reserve('L0123456789abcdef0123456789abcdef01234567A', 1, 'labels')).toEqual({
      ok: false,
      reason: 'labels_exhausted',
    });
  });

  it('the pipeline share is checked first', () => {
    // Both the share and the donors sub-cap are spent: the share's refusal is the one returned.
    const s = donorsSession(
      1_000,
      { settledMicroUsd: 1_000, reservedMicroUsd: 0 },
      {
        cap: 1_000,
        state: { settledMicroUsd: 1_000, reservedMicroUsd: 0 },
      },
    );
    expect(s.reserve(DONORS_ID, 1, 'donors')).toEqual({ ok: false, reason: 'share_exhausted' });
    // Donor reservations count against the share like any other line.
    const t = donorsSession(1_000, EMPTY, { cap: 10_000, state: EMPTY });
    expect(t.reserve(DONORS_ID, 800, 'donors').ok).toBe(true);
    expect(t.reserve('a1', 201)).toEqual({ ok: false, reason: 'share_exhausted' });
    expect(t.reserve('a1', 200).ok).toBe(true);
  });

  it('a null or absent donors cap refuses every donors reservation', () => {
    for (const s of [
      donorsSession(10_000, EMPTY, null),
      donorsSession(10_000, EMPTY, { cap: null, state: EMPTY }),
    ]) {
      expect(s.reserve(DONORS_ID, 0, 'donors')).toEqual({ ok: false, reason: 'donors_exhausted' });
      expect(s.reserve('a1', 10).ok).toBe(true);
    }
  });

  it('settle, drop and a recorded reservation keep the donors line', () => {
    const s = donorsSession(100_000, EMPTY, { cap: 1_000, state: EMPTY });
    const a = s.reserve(DONORS_ID, 600, 'donors');
    const b = s.reserve('D1123456789abcdef0123456789abcdef01234567', 400, 'donors');
    if (!a.ok || !b.ok) throw new Error('expected ok');
    expect(s.reserve('D2', 1, 'donors').ok).toBe(false);
    // A settle below the reservation frees the difference on the line.
    s.settle(a.reservationId, { microUsd: 250, usage: USAGE }, 'pages');
    expect(s.reserve('D3', 351, 'donors').ok).toBe(false);
    // A dropped reservation frees its amount on the line.
    s.drop([b.reservationId]);
    const c = s.reserve('D3', 750, 'donors');
    expect(c.ok).toBe(true);
    s.recordReserve('D4', 'msgbatch_fixture_03', 5, 'donors');
    const obj = object(s);
    expect(obj.entries.find((e) => e.kind === 'settle')).toMatchObject({
      reservation_id: a.reservationId,
      micro_usd: 250,
      line: 'donors',
    });
    expect(monthState([obj], 'donors')).toEqual({ settledMicroUsd: 250, reservedMicroUsd: 755 });
    expect(monthState([obj], 'pages')).toEqual(EMPTY);
    expect(monthState([obj])).toEqual({ settledMicroUsd: 250, reservedMicroUsd: 755 });
    expect(LedgerObjectSchema.parse(JSON.parse(JSON.stringify(obj)))).toEqual(obj);

    // A reservation of an earlier run settles on the line its caller read from it.
    const collect = donorsSession(100_000, EMPTY, null);
    collect.settle('00000000-0000-4000-8000-000000000099', { microUsd: 7, usage: USAGE }, 'donors');
    expect(object(collect).entries[0]).toMatchObject({ kind: 'settle', line: 'donors' });
  });

  it("the month's donors state carries into a later run", () => {
    const first = donorsSession(100_000, EMPTY, { cap: 1_000, state: EMPTY });
    const r = first.reserve(DONORS_ID, 700, 'donors');
    if (!r.ok) throw new Error('expected ok');
    first.settle(r.reservationId, { microUsd: 500, usage: USAGE });
    const written = [object(first)];
    const second = donorsSession(100_000, monthState(written), {
      cap: 1_000,
      state: monthState(written, 'donors'),
    });
    expect(second.reserve('D1', 501, 'donors')).toEqual({ ok: false, reason: 'donors_exhausted' });
    expect(second.reserve('D1', 500, 'donors').ok).toBe(true);
  });

  it('old entries read as pages', () => {
    const written = {
      run_id: 'fixture-old',
      workflow: 'ai-submit',
      created_at: '2026-10-01T00:00:00.000Z',
      entries: [
        {
          kind: 'reserve',
          reservation_id: '00000000-0000-4000-8000-000000000011',
          custom_id: 'a1',
          batch_id: 'msgbatch_fixture_01',
          micro_usd: 300,
        },
        {
          kind: 'settle',
          reservation_id: '00000000-0000-4000-8000-000000000012',
          micro_usd: 20,
          input_tokens: 1,
          output_tokens: 1,
          cache_read_tokens: 0,
          cache_write_tokens: 0,
        },
      ],
    };
    const parsed = LedgerObjectSchema.parse(written);
    expect(parsed.entries.map((e) => e.line)).toEqual(['pages', 'pages']);
    expect(monthState([parsed], 'donors')).toEqual(EMPTY);
    expect(monthState([parsed], 'pages')).toEqual({ settledMicroUsd: 20, reservedMicroUsd: 300 });
    // An unknown line is refused, not read as pages.
    const unknown = {
      ...written,
      entries: [{ ...written.entries[0], line: 'entities' }],
    };
    expect(LedgerObjectSchema.safeParse(unknown).success).toBe(false);
  });
});

describe('the summaries line', () => {
  const SUMMARY_ID = `P${'c'.repeat(40)}`;

  function summariesSession(
    capMicroUsd: number,
    summaries: { readonly cap: number | null; readonly state: MonthState } | null,
    state: MonthState = EMPTY,
  ): LedgerSession {
    return new LedgerSession({
      runId: 'fixture-summaries',
      workflow: 'summary-measure',
      now: NOW,
      capMicroUsd,
      state,
      labelsCapMicroUsd: 100_000,
      labelsState: EMPTY,
      minutesCapMicroUsd: 100_000,
      minutesState: EMPTY,
      ...(summaries === null
        ? {}
        : { summariesCapMicroUsd: summaries.cap, summariesState: summaries.state }),
      newId: ids(500),
    });
  }

  it('summary-measure is a ledger workflow', () => {
    expect(LEDGER_WORKFLOWS).toContain('summary-measure');
    expect(LEDGER_LINES).toContain('summaries');
  });

  it('a summaries reservation over its cap is refused and pages still reserve', () => {
    const s = summariesSession(1_000_000, {
      cap: 3_000,
      state: { settledMicroUsd: 2_000, reservedMicroUsd: 500 },
    });
    expect(s.reserve(SUMMARY_ID, 501, 'summaries')).toEqual({
      ok: false,
      reason: 'summaries_exhausted',
    });
    expect(s.reserve(SUMMARY_ID, 500, 'summaries').ok).toBe(true);
    expect(s.reserve('P2', 1, 'summaries')).toEqual({ ok: false, reason: 'summaries_exhausted' });
    // Pages, labels and minutes go on, and do not count against the summaries sub-cap.
    expect(s.reserve('a1', 50_000).ok).toBe(true);
    expect(s.reserve('L1', 500, 'labels').ok).toBe(true);
    expect(s.reserve('M1', 500, 'minutes').ok).toBe(true);
  });

  it('an absent or null summaries cap refuses every summaries reservation', () => {
    for (const s of [
      summariesSession(10_000, null),
      summariesSession(10_000, { cap: null, state: EMPTY }),
    ]) {
      expect(s.reserve(SUMMARY_ID, 0, 'summaries')).toEqual({
        ok: false,
        reason: 'summaries_exhausted',
      });
      expect(s.reserve('a1', 10).ok).toBe(true);
    }
  });

  it('the pipeline share is checked first and counts the summaries line', () => {
    const s = summariesSession(1_000, { cap: 10_000, state: EMPTY });
    expect(s.reserve(SUMMARY_ID, 800, 'summaries').ok).toBe(true);
    expect(s.reserve('a1', 201)).toEqual({ ok: false, reason: 'share_exhausted' });
    expect(s.reserve('P2', 201, 'summaries')).toEqual({ ok: false, reason: 'share_exhausted' });
  });

  it('the three lines add up in the month state', () => {
    const s = summariesSession(1_000_000, { cap: 100_000, state: EMPTY });
    const page = s.reserve('a1', 300);
    const label = s.reserve('L1', 500, 'labels');
    const summary = s.reserve(SUMMARY_ID, 700, 'summaries');
    if (!page.ok || !label.ok || !summary.ok) throw new Error('expected ok');
    s.settle(page.reservationId, { microUsd: 100, usage: USAGE });
    s.settle(label.reservationId, { microUsd: 200, usage: USAGE });
    s.settle(summary.reservationId, { microUsd: 400, usage: USAGE }, 'pages');
    s.reserve('P2', 50, 'summaries');
    const obj = object(s);
    const pages = monthState([obj], 'pages');
    const labels = monthState([obj], 'labels');
    const summaries = monthState([obj], 'summaries');
    expect(pages).toEqual({ settledMicroUsd: 100, reservedMicroUsd: 0 });
    expect(labels).toEqual({ settledMicroUsd: 200, reservedMicroUsd: 0 });
    expect(summaries).toEqual({ settledMicroUsd: 400, reservedMicroUsd: 50 });
    expect(monthState([obj])).toEqual({
      settledMicroUsd: pages.settledMicroUsd + labels.settledMicroUsd + summaries.settledMicroUsd,
      reservedMicroUsd:
        pages.reservedMicroUsd + labels.reservedMicroUsd + summaries.reservedMicroUsd,
    });
    expect(LedgerObjectSchema.parse(JSON.parse(JSON.stringify(obj)))).toEqual(obj);
    expect(obj.workflow).toBe('summary-measure');
  });

  it("the month's summaries state carries into a later run, and a drop frees the line", () => {
    const first = summariesSession(100_000, { cap: 1_000, state: EMPTY });
    const a = first.reserve(SUMMARY_ID, 700, 'summaries');
    const b = first.reserve('P2', 300, 'summaries');
    if (!a.ok || !b.ok) throw new Error('expected ok');
    first.drop([b.reservationId]);
    first.settle(a.reservationId, { microUsd: 600, usage: USAGE });
    const written = [object(first)];
    const second = summariesSession(100_000, {
      cap: 1_000,
      state: monthState(written, 'summaries'),
    });
    expect(second.reserve('P3', 401, 'summaries')).toEqual({
      ok: false,
      reason: 'summaries_exhausted',
    });
    expect(second.reserve('P3', 400, 'summaries').ok).toBe(true);
  });
});

describe('the escalation line, daily ceiling, and model recording', () => {
  it('enforces both daily and monthly ceilings on escalation while allowing standard pages', () => {
    const s = new LedgerSession({
      runId: 'esc-1',
      workflow: 'ai-submit',
      now: NOW,
      capMicroUsd: shareMicroUsd(500),
      state: EMPTY,
      labelsCapMicroUsd: null,
      labelsState: EMPTY,
      escalationCapMicroUsd: shareMicroUsd(150),
      escalationState: { settledMicroUsd: shareMicroUsd(148), reservedMicroUsd: 0 },
      escalationDailyCapMicroUsd: shareMicroUsd(5),
      escalationDailyState: { settledMicroUsd: shareMicroUsd(1), reservedMicroUsd: 0 },
      newId: ids(500),
    });
    // Remaining monthly is $2, remaining daily is $4: $2 fits, $2.01 hits monthly cap first.
    expect(s.reserve('e1', shareMicroUsd(2.01), 'escalation', 'claude-opus-5-6')).toEqual({
      ok: false,
      reason: 'escalation_exhausted',
    });
    const ok = s.reserve('e1', shareMicroUsd(2), 'escalation', 'claude-opus-5-6');
    expect(ok.ok).toBe(true);
    // Standard pages continue unaffected.
    expect(s.reserve('p1', 900, 'pages', 'claude-haiku-5-5').ok).toBe(true);
    const obj = object(s);
    expect(obj.entries).toEqual([
      expect.objectContaining({
        kind: 'reserve',
        custom_id: 'e1',
        line: 'escalation',
        model: 'claude-opus-5-6',
      }),
      expect.objectContaining({
        kind: 'reserve',
        custom_id: 'p1',
        line: 'pages',
        model: 'claude-haiku-5-5',
      }),
    ]);
  });

  it('refuses when the daily escalation cap is reached even if monthly headroom remains', () => {
    const s = new LedgerSession({
      runId: 'esc-daily',
      workflow: 'ai-submit',
      now: NOW,
      capMicroUsd: shareMicroUsd(500),
      state: EMPTY,
      labelsCapMicroUsd: null,
      labelsState: EMPTY,
      escalationCapMicroUsd: shareMicroUsd(150),
      escalationState: { settledMicroUsd: shareMicroUsd(10), reservedMicroUsd: 0 },
      escalationDailyCapMicroUsd: shareMicroUsd(5),
      escalationDailyState: { settledMicroUsd: shareMicroUsd(4), reservedMicroUsd: 0 },
      newId: ids(600),
    });
    expect(s.reserve('e1', shareMicroUsd(1.5), 'escalation', 'claude-opus-5-6')).toEqual({
      ok: false,
      reason: 'escalation_daily_exhausted',
    });
    const ok = s.reserve('e1', shareMicroUsd(1), 'escalation', 'claude-opus-5-6');
    expect(ok.ok).toBe(true);
    expect(s.reserve('e2', 1, 'escalation', 'claude-opus-5-6')).toEqual({
      ok: false,
      reason: 'escalation_daily_exhausted',
    });
    // Dropping frees daily headroom again.
    if (!ok.ok) throw new Error('expected ok');
    s.drop([ok.reservationId]);
    expect(s.reserve('e2', shareMicroUsd(1), 'escalation', 'claude-opus-5-6').ok).toBe(true);
  });

  it('dayState attributes settled spend to the reservation UTC day and records model on settle', () => {
    const day1 = new Date('2026-11-20T22:00:00.000Z');
    const day2 = new Date('2026-11-21T02:00:00.000Z');
    const submit1 = new LedgerSession({
      runId: 'sub-day1',
      workflow: 'ai-submit',
      now: day1,
      capMicroUsd: shareMicroUsd(500),
      state: EMPTY,
      labelsCapMicroUsd: null,
      labelsState: EMPTY,
      escalationCapMicroUsd: shareMicroUsd(150),
      escalationState: EMPTY,
      escalationDailyCapMicroUsd: shareMicroUsd(5),
      escalationDailyState: EMPTY,
      newId: ids(700),
    });
    const r1 = submit1.reserve('e1', 50_000, 'escalation', 'claude-opus-5-6');
    const r2 = submit1.reserve('e2', 40_000, 'escalation', 'claude-opus-5-6');
    if (!r1.ok || !r2.ok) throw new Error('expected ok');
    const obj1 = object(submit1);

    const collect2 = new LedgerSession({
      runId: 'col-day2',
      workflow: 'ai-collect',
      now: day2,
      capMicroUsd: shareMicroUsd(500),
      state: monthState([obj1]),
      labelsCapMicroUsd: null,
      labelsState: EMPTY,
      newId: ids(800),
    });
    collect2.settle(
      r1.reservationId,
      { microUsd: 25_000, usage: USAGE },
      'escalation',
      'claude-opus-5-6',
    );
    const obj2 = object(collect2);
    expect(obj2.entries[0]).toMatchObject({
      kind: 'settle',
      line: 'escalation',
      model: 'claude-opus-5-6',
      micro_usd: 25_000,
    });

    // Both r1 (settled) and r2 (open) belong to 2026-11-20, leaving 2026-11-21 fresh.
    expect(dayState([obj1, obj2], '2026-11-20', 'escalation')).toEqual({
      settledMicroUsd: 25_000,
      reservedMicroUsd: 40_000,
    });
    expect(dayState([obj1, obj2], '2026-11-21', 'escalation')).toEqual({
      settledMicroUsd: 0,
      reservedMicroUsd: 0,
    });
    expect(monthState([obj1, obj2], 'escalation')).toEqual({
      settledMicroUsd: 25_000,
      reservedMicroUsd: 40_000,
    });
  });
});

describe('shareMicroUsd', () => {
  it('turns the dollar budget into micro-USD', () => {
    expect(shareMicroUsd(42)).toBe(42_000_000);
    expect(shareMicroUsd(0.1)).toBe(100_000);
  });
});
