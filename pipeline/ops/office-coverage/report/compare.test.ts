import { describe, expect, it } from 'vitest';
import { compareReports, incomparable, seatChange } from './compare.ts';
import type { StateReport, Summary } from './schema.ts';

const BEFORE_ID = '20270301T120000Z-aaaaaaaaaaaa';
const AFTER_ID = '20270308T120000Z-bbbbbbbbbbbb';

function summary(id: string, overrides: Partial<Summary['edition']> = {}): Summary {
  return {
    version: 1,
    report_id: id,
    status: 'complete',
    incomplete: [],
    edition: {
      reader_version: 1,
      catalog_revision: 1,
      catalog_sha256: 'a'.repeat(64),
      requirements: ['run.seat'],
      app_sha: null,
      as_of: '2027-03-01T12:00:00.000Z',
      horizon_days: 730,
      scope: { states: ['ZZ'], jurisdictions: null },
      kinds: {
        full: { status: 'absent' },
        filings: { status: 'absent' },
        records: { status: 'absent' },
        money: { status: 'absent' },
      },
      boundary_vintage: null,
      datasets: {},
      review_versions: { records_rule: null, records_rubric: null },
      ...overrides,
    },
    states: [],
    unsupported_joins: [],
    deferred: [],
  };
}

function state(
  id: string,
  seats: StateReport['seats'],
  status: StateReport['status'] = 'complete',
): StateReport {
  return {
    version: 1,
    report_id: id,
    state: 'ZZ',
    status,
    incomplete: status === 'complete' ? [] : [{ input: 'full:offices', code: 'file_missing' }],
    ledger: null,
    seats,
    gaps: null,
  };
}

describe('seatChange', () => {
  it('tells a lost seat from one that left the horizon, and a gain from a new opportunity', () => {
    expect(seatChange('supported', 'unsupported')).toBe('lost');
    expect(seatChange('supported', 'no_route')).toBe('lost');
    expect(seatChange('supported', 'no_election')).toBe('no_longer_applicable');
    expect(seatChange('unsupported', 'supported')).toBe('gained');
    expect(seatChange('no_election', 'supported')).toBe('newly_applicable');
    expect(seatChange('due_without_election', 'unsupported')).toBe('newly_applicable');
    expect(seatChange('unsupported', 'no_election')).toBe('no_longer_applicable');
    expect(seatChange('unsupported', 'no_route')).toBe('unchanged');
    expect(seatChange('placeholder', 'placeholder')).toBe('unchanged');
    expect(seatChange(undefined, 'supported')).toBe('added');
    expect(seatChange('supported', undefined)).toBe('retired');
  });
});

describe('compareReports', () => {
  it('compares only the same reader, catalog, horizon and scope', () => {
    expect(incomparable(summary(BEFORE_ID), summary(AFTER_ID))).toEqual([]);
    expect(
      incomparable(
        summary(BEFORE_ID),
        summary(AFTER_ID, {
          reader_version: 2,
          horizon_days: 365,
          scope: { states: ['ZZ'], jurisdictions: ['fixture:city:zz-1'] },
        }),
      ),
    ).toEqual(['reader_version', 'horizon_days', 'scope']);
  });

  it('reads an incomplete side as unmeasured, never as every seat lost', () => {
    const result = compareReports(
      {
        summary: summary(BEFORE_ID),
        states: new Map([['ZZ', state(BEFORE_ID, { 'zz-a': 'supported' })]]),
      },
      {
        summary: summary(AFTER_ID),
        states: new Map([['ZZ', state(AFTER_ID, null, 'incomplete')]]),
      },
    );
    expect(result.states[0]).toMatchObject({ status: 'unmeasured', lost: [] });
    expect(result.states[0]?.seats).toMatchObject({ unmeasured: 1, lost: 0, retired: 0 });
  });

  it('gives no seat change when the two do not compare', () => {
    const result = compareReports(
      {
        summary: summary(BEFORE_ID),
        states: new Map([['ZZ', state(BEFORE_ID, { 'zz-a': 'supported' })]]),
      },
      {
        summary: summary(AFTER_ID, { catalog_revision: 2 }),
        states: new Map([['ZZ', state(AFTER_ID, { 'zz-a': 'unsupported' })]]),
      },
    );
    expect(result.comparable).toBe(false);
    expect(result.reasons).toEqual(['catalog']);
    expect(result.states[0]?.status).toBe('unmeasured');
    expect(result.states[0]?.lost).toEqual([]);
  });
});
