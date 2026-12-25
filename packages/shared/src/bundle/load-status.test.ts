import { describe, expect, it } from 'vitest';
import { BundleLoadStatusSchema, FailedGateSchema, MONEY_GATES } from './load-status.ts';

describe('FailedGateSchema', () => {
  it('accepts money_gate_01 through money_gate_18, load_error, and superseded', () => {
    expect(MONEY_GATES).toHaveLength(18);
    for (const gate of [...MONEY_GATES, 'load_error', 'superseded', 'load_failed', 'references']) {
      expect(FailedGateSchema.safeParse(gate).success, gate).toBe(true);
    }
  });

  it('rejects arbitrary free text and unknown gate names', () => {
    for (const bad of ['private detail', 'money_gate_00', 'money_gate_19', 'bioguide:H001103']) {
      expect(FailedGateSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('round-trips a rejected money bundle carrying money_gate_13', () => {
    const parsed = BundleLoadStatusSchema.parse({
      checked_at: '2026-12-24T00:00:00.000Z',
      loads: [
        {
          kind: 'money',
          latest: '20261224T000000Z-money',
          status: 'rejected',
          failed_gate: 'money_gate_13',
          active: null,
        },
      ],
    });
    expect(parsed.loads[0]?.failed_gate).toBe('money_gate_13');
  });
});
