import { describe, expect, it } from 'vitest';
import type { PayRegisterRow } from '../pay/schema.ts';
import {
  countMatchedUnitsByRegister,
  evaluatePayRegisterHealth,
  formatPayHealthDetail,
  payObservationsFromStageRun,
  shouldPreservePreviousPayRows,
} from './pay-health.ts';

function payRow(
  register: string,
  jurisdictionKey: string,
  checkedAt = '2026-12-20T07:00:00.000Z',
): PayRegisterRow {
  return {
    register,
    state: 'IN',
    jurisdiction_key: jurisdictionKey,
    office_type_id: 'city-officer',
    title_contains: 'Clerk',
    year: 2026,
    position: 'Clerk-Treasurer',
    pay: { kind: 'salary', amount_cents: 5_000_000, period: 'year' },
    health: null,
    retirement: null,
    rows_reported: 1,
    source_url: 'https://example.gov/pay',
    quote: 'Clerk-Treasurer, 2026: rate $50,000 per year',
    checked_at: checkedAt,
  };
}

describe('pay register matched-unit health and drift detector', () => {
  it('flags silent_zero_units, matched_unit_drop, unmatched_unit_spike, unmapped_position_drift, and stale_edition', () => {
    const report = evaluatePayRegisterHealth([
      {
        register: 'in-gateway-budgets',
        state: 'IN',
        observedOn: '2026-12-25',
        matchedUnits: 5,
        previousMatchedUnits: 5,
        unmatchedUnits: 235,
        ambiguousUnits: 0,
        unmappedPositions: 0,
        failed: false,
        preservedPrevious: false,
        editionDownloadedOn: '2026-12-20',
      },
      {
        register: 'transparent-utah',
        state: 'UT',
        observedOn: '2026-12-25',
        matchedUnits: 0,
        previousMatchedUnits: 71,
        unmatchedUnits: 0,
        ambiguousUnits: 0,
        unmappedPositions: 0,
        failed: false,
        preservedPrevious: true,
        editionDownloadedOn: '2026-12-01',
      },
      {
        register: 'wa-filing-fee',
        state: 'WA',
        observedOn: '2026-12-25',
        matchedUnits: 120,
        previousMatchedUnits: 200,
        unmatchedUnits: 2,
        ambiguousUnits: 0,
        unmappedPositions: 12,
        failed: false,
        preservedPrevious: false,
        editionDownloadedOn: '2026-12-24',
      },
      {
        register: 'legacy-survey',
        state: 'SC',
        observedOn: '2026-12-25',
        matchedUnits: 95,
        previousMatchedUnits: 95,
        unmatchedUnits: 1,
        ambiguousUnits: 0,
        unmappedPositions: 0,
        failed: false,
        preservedPrevious: false,
        editionDownloadedOn: '2025-05-01',
        ownerSaved: true,
      },
      {
        register: 'healthy-register',
        state: 'CA',
        observedOn: '2026-12-25',
        matchedUnits: 480,
        previousMatchedUnits: 482,
        unmatchedUnits: 1,
        ambiguousUnits: 0,
        unmappedPositions: 0,
        failed: false,
        preservedPrevious: false,
        editionDownloadedOn: '2026-12-20',
      },
    ]);

    expect(report.totalRegisters).toBe(5);
    expect(report.healthyRegisters).toBe(1);
    expect(report.affectedRegisters).toBe(4);
    expect(report.byDriftClass).toEqual({
      silent_zero_units: 1,
      matched_unit_drop: 1,
      unmatched_unit_spike: 1,
      unmapped_position_drift: 1,
      stale_edition: 1,
    });

    const detail = formatPayHealthDetail(report);
    expect(detail).toContain('registers=5 healthy=1 alarms=5');
    expect(detail).toContain('transparent-utah:silent_zero_units(critical)');
    expect(detail).toContain('in-gateway-budgets:unmatched_unit_spike(critical)');
  });

  it('supports strict >5% matched-unit drop thresholds', () => {
    const strict = evaluatePayRegisterHealth(
      [
        {
          register: 'wa-filing-fee',
          state: 'WA',
          observedOn: '2026-12-25',
          matchedUnits: 90,
          previousMatchedUnits: 100,
          unmatchedUnits: 0,
          ambiguousUnits: 0,
          unmappedPositions: 0,
          failed: false,
          preservedPrevious: false,
          editionDownloadedOn: '2026-12-24',
        },
      ],
      { matchedUnitDropRatio: 0.05 },
    );

    expect(strict.alarms).toHaveLength(1);
    expect(strict.alarms[0]?.driftClass).toBe('matched_unit_drop');
    expect(strict.alarms[0]?.dropRatio).toBe(0.1);
  });

  it('computes matched unique units and triggers preservation on silent zero-row collapse', () => {
    const prev = [
      payRow('in-gateway-budgets', 'census:100001'),
      payRow('in-gateway-budgets', 'census:100001'), // same unit, second position -> 1 unique unit
      payRow('in-gateway-budgets', 'census:100002'),
    ];
    expect(countMatchedUnitsByRegister(prev).get('in-gateway-budgets')).toBe(2);
    expect(shouldPreservePreviousPayRows(0, prev.length)).toBe(true);
    expect(shouldPreservePreviousPayRows(1, prev.length)).toBe(false);

    const observations = payObservationsFromStageRun({
      state: 'IN',
      observedOn: '2026-12-25',
      registerIds: ['in-gateway-budgets'],
      currentRows: prev,
      previousRows: prev,
      counts: {
        'register_preserved_on_zero:in-gateway-budgets': 1,
        'units_unmatched:in-gateway-budgets': 0,
        'units_ambiguous:in-gateway-budgets': 0,
        'positions_unmapped:in-gateway-budgets': 0,
        'register_failed:in-gateway-budgets': 0,
      },
      datasets: {},
    });

    expect(observations[0]).toMatchObject({
      register: 'in-gateway-budgets',
      matchedUnits: 0,
      previousMatchedUnits: 2,
      preservedPrevious: true,
    });
  });
});
