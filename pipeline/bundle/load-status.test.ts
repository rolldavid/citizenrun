import { BundleLoadStatusSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { shrinkWarnings } from './load-status.ts';

describe('advisory comparison against the last accepted edition', () => {
  it('detects a rejected decline, handles partitions and ignores omitted tables', () => {
    const before = { office_powers: 454268, offices: 100, filing_tracks: 200 };
    expect(
      shrinkWarnings(before, [
        { name: 'office_powers', rows: 425844 },
        { name: 'offices', rows: 20 },
        { name: 'offices', rows: 75 },
      ]),
    ).toEqual([{ table: 'office_powers', before: 454268, rows: 425844, shortfall: 5711 }]);
    expect(shrinkWarnings(before, [{ name: 'office_powers', rows: 454592 }])).toEqual([]);
    expect(shrinkWarnings(before, [{ name: 'offices', rows: 0 }])).toEqual([
      { table: 'offices', before: 100, rows: 0, shortfall: 95 },
    ]);
  });
  it('rejects mixed versions, unknown gates, unexpected fields, duplicate kinds and impossible totals', () => {
    const row = {
      kind: 'full',
      latest: '20261220T225238Z-full',
      status: 'rejected',
      failed_gate: 'shrink:office_powers',
      active: {
        version: '20261220T093511Z-full',
        loaded_at: '2026-12-20T11:00:00.000Z',
        rows: { offices: 100 },
      },
    };
    const check = (...loads: unknown[]) =>
      BundleLoadStatusSchema.safeParse({ checked_at: '2026-12-21T00:00:00.000Z', loads }).success;
    expect(check(row)).toBe(true);
    expect(check(row, row)).toBe(false);
    for (const change of [
      { kind: 'records' },
      { failed_gate: 'private' },
      { detail: 'private' },
      { status: 'loaded' },
      { active: { ...row.active, version: row.latest } },
      { active: { ...row.active, rows: { offices: -1 } } },
      { active: { ...row.active, rows: { private: 9 } } },
    ])
      expect(check({ ...row, ...change })).toBe(false);
  });
});
