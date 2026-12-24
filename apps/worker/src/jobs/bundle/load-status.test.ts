import { describe, expect, it } from 'vitest';
import { buildLoadStatus } from './load-status.ts';

const now = new Date('2026-12-21T00:00:00.000Z');
const row = {
  kind: 'full',
  latest: '20261220T225238Z-full',
  status: 'rejected',
  failed_gate: 'shrink:office_powers',
  active: '20261220T093511Z-full',
  loaded_ms: Date.parse('2026-12-20T11:00:28.699Z'),
  counts: {
    office_powers: { rows: 454268 },
    offices: { rows: -5 },
    people: { rows: 0 },
    other: { rows: 19 },
    results: null,
  },
};
describe('worker load report', () => {
  it('keeps verified zero, distinguishes last acceptance from rejection and filters malformed counts', () => {
    const status = buildLoadStatus([row], now);
    expect(status).toEqual({
      checked_at: now.toISOString(),
      loads: [
        {
          kind: 'full',
          latest: row.latest,
          status: 'rejected',
          failed_gate: 'shrink:office_powers',
          active: {
            version: row.active,
            loaded_at: '2026-12-20T11:00:28.699Z',
            rows: { office_powers: 454268, people: 0 },
          },
        },
      ],
    });
    expect(buildLoadStatus([row], now)).toEqual(status);
  });
  it('never echoes unrecognized failure text, leaked fields or a sample version', () => {
    const input = {
      ...row,
      failed_gate: 'private detail',
      extra: 'hidden',
      active: null,
      loaded_ms: null,
    };
    expect(buildLoadStatus([input], now).loads).toEqual([
      { kind: 'full', latest: row.latest, status: 'rejected', failed_gate: null, active: null },
    ]);
    expect(() => buildLoadStatus([{ ...row, latest: 'sample-' + row.latest }], now)).toThrow();
  });
  it('allows fresh environments, held money and pending records with no active version', () => {
    expect(buildLoadStatus([], now).loads).toEqual([]);
    const pending = { active: null, loaded_ms: null, counts: null, failed_gate: null };
    expect(
      buildLoadStatus(
        [
          { ...pending, kind: 'records', latest: '20261220T225238Z-records', status: 'loading' },
          { ...pending, kind: 'money', latest: '20261220T225238Z-money', status: 'held' },
        ],
        now,
      ).loads.map((r) => r.active),
    ).toEqual([null, null]);
  });

  it('preserves money gate names, load_error, and superseded on rejected loads', () => {
    const base = { active: null, loaded_ms: null, counts: null };
    const status = buildLoadStatus(
      [
        {
          ...base,
          kind: 'money',
          latest: '20261220T225238Z-money',
          status: 'rejected',
          failed_gate: 'money_gate_13',
        },
        {
          ...base,
          kind: 'records',
          latest: '20261220T225238Z-records',
          status: 'rejected',
          failed_gate: 'load_error',
        },
        {
          ...base,
          kind: 'filings',
          latest: '20261220T225238Z-filings',
          status: 'rejected',
          failed_gate: 'superseded',
        },
      ],
      now,
    );
    expect(status.loads.map((load) => [load.kind, load.failed_gate])).toEqual([
      ['money', 'money_gate_13'],
      ['records', 'load_error'],
      ['filings', 'superseded'],
    ]);
  });
});
