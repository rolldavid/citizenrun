import { describe, expect, it } from 'vitest';
import type { MoneyRows } from './bundle-rows.ts';
import { stateReportPaths, withStateTotalsCheck } from './bundle-state.ts';
import type { GateResult } from './gates.ts';

type PersonCycle = MoneyRows['money_person_cycles'][number];

/** The fields the totals-check clause reads; every other field of a person cycle is irrelevant here. */
function cycle(
  key: string,
  scope: string,
  totals: {
    rows: number | null;
    second: number | null;
    stored: 'agrees' | 'conflict' | 'no_second_source' | null;
  },
): PersonCycle {
  return {
    source_key: key,
    scope,
    total_receipts_cents: totals.rows,
    second_source_cents: totals.second,
    second_source_url: totals.second === null ? null : 'https://fixture.example/report/R1',
    totals_agreement: totals.stored,
  } as unknown as PersonCycle; // a partial row: the clause reads these six fields only
}

const GATES: GateResult[] = [
  { name: 'money_gate_02', passed: true, detail: 'checked 4 rows' },
  { name: 'money_gate_03', passed: true, detail: 'checked 2 rows' },
  { name: 'money_gate_04', passed: true, detail: 'checked 4 rows' },
];

describe("money_gate_03's state totals-check clause (D-944)", () => {
  it('passes a state person cycle whose stored agreement is what L-money-agreement gives', () => {
    const checks = withStateTotalsCheck(GATES, [
      cycle('US|a', 'federal', { rows: 100, second: null, stored: null }),
      cycle('ZZ|a', 'ZZ', { rows: 100_000, second: 100_050, stored: 'agrees' }),
      cycle('ZZ|b', 'ZZ', { rows: 100_000, second: 101_000, stored: 'conflict' }),
      cycle('ZZ|c', 'ZZ', { rows: null, second: null, stored: 'no_second_source' }),
      cycle('ZZ|d', 'ZZ', { rows: 5_000, second: null, stored: 'no_second_source' }),
    ]);
    expect(checks.map((c) => [c.name, c.passed])).toEqual([
      ['money_gate_02', true],
      ['money_gate_03', true],
      ['money_gate_04', true],
    ]);
    expect(checks[1]?.detail).toBe('checked 2 rows; totals check: checked 4 state person cycles');
    expect(checks[0]).toBe(GATES[0]);
  });

  it('fails money_gate_03 for a stored agreement that is not the computed one, or none, naming keys only', () => {
    const checks = withStateTotalsCheck(GATES, [
      cycle('ZZ|a', 'ZZ', { rows: 100_000, second: 101_000, stored: 'agrees' }),
      cycle('ZZ|b', 'ZZ', { rows: 100_000, second: 100_000, stored: 'conflict' }),
      cycle('ZZ|c', 'ZZ', { rows: 100_000, second: null, stored: null }),
      cycle('ZZ|d', 'ZZ', { rows: 100_000, second: 100_000, stored: 'agrees' }),
    ]);
    const gate = checks.find((c) => c.name === 'money_gate_03');
    expect(gate?.passed).toBe(false);
    expect(gate?.detail).toBe('checked 2 rows; totals check: 3 failing of 4: ZZ|a, ZZ|b, ZZ|c');
    expect(gate?.detail).not.toContain('100000');
    // A gate that already failed stays failed.
    const failedBefore = withStateTotalsCheck(
      [{ name: 'money_gate_03', passed: false, detail: '1 failing of 2: C1|2026' }],
      [cycle('ZZ|d', 'ZZ', { rows: 1, second: 1, stored: 'agrees' })],
    );
    expect(failedBefore[0]?.passed).toBe(false);
  });

  it('leaves a bundle with no state person cycle as checkMoneyGates wrote it', () => {
    const checks = withStateTotalsCheck(GATES, [
      cycle('US|a', 'federal', { rows: 100, second: null, stored: null }),
    ]);
    expect(checks).toEqual(GATES);
  });

  it("copies a state's agreement queue to queues/state-<ST>-agreement.json", () => {
    expect(stateReportPaths('ZZ')).toEqual({
      queue: 'queues/state-links-ZZ.json',
      report: 'state-ZZ.json',
      agreement: 'queues/state-ZZ-agreement.json',
    });
  });
});
