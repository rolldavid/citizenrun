import { describe, it, expect } from 'vitest';
import { bit, classifyAccess, prepare, PlanSchema, planKey } from './engine.ts';
import type { Plan } from './engine.ts';
import { rankUnits } from '../office-scan.ts';
import type { Observation, Receipt } from './feedback.ts';

const state = 'KY',
  day = '2026-12-18';
const sample: Observation = {
  unit: 'census:211111',
  district: 'district:one',
  type: 'county-clerk',
  due: null,
  page: true,
  hits: bit('nonPlaceholder'),
};
function run(
  version: string,
  previous: Plan | null = null,
  offices = new Map([['clerk', sample]]),
  receipts: Receipt[] = [],
) {
  const result = prepare({
    state,
    day,
    version: version + 'T000000Z-full',
    previous,
    offices,
    receipts,
    pending: 0,
    access: [],
  });
  PlanSchema.parse(result.plan);
  return result;
}
const first = '20261215',
  second = '20261216',
  third = '20261217';
const trend = (plan: Plan) => plan.metrics.find((m) => m.field === 'paySignal');
function receipt(i: number, method: Receipt['method'] = 'roster-page', rejected = false): Receipt {
  const { type, unit, district } = sample;
  return {
    date: day,
    unit,
    district,
    type,
    digest: i.toString(16).padStart(64, '0'),
    method,
    rejected,
  };
}

describe('collection decisions', () => {
  it('compares only stable cohorts and does not advance history on replays', () => {
    const baseline = run(first).plan;
    const next = run(second, baseline).plan;
    expect(trend(next)).toMatchObject({ flat: 1, delta: 0, deficit: 1 });
    expect(run(second, next).plan).toEqual(next);
    const flat = run(third, next).plan;
    expect(trend(flat)?.flat).toBe(2);
    const changed = run(
      third,
      next,
      new Map([['clerk', { ...sample, district: 'district:two' }]]),
    ).plan;
    expect(trend(changed)).toMatchObject({ flat: 0, delta: null });
    const up = run(
      second,
      baseline,
      new Map([['clerk', { ...sample, hits: sample.hits | bit('paySignal') }]]),
    ).plan;
    expect(trend(up)).toMatchObject({ delta: 1, deficit: 0 });
    expect(trend(run(third, up).plan)?.delta).toBe(-1);
    expect(() => run(first, up)).toThrow(/Stale/);
    expect(() => run(second, { ...baseline, state: 'OH' })).toThrow(/mismatched/);
  });
  it('routes by eligibility and gives current local proof a real effect on crawl ties', () => {
    const history = Array.from({ length: 16 }, (_, i) => receipt(i));
    const { plan, scores } = run(first, null, undefined, history);
    expect(plan.actions.find((a) => a.field === 'sourcedRoster')?.methods[0]).toBe('roster-page');
    expect(scores.get(sample.unit)).toBeGreaterThan(0);
    const gap = { page: true, missing: 1, closing: null };
    const list = [
      { ...gap, unit: 'a' },
      { ...gap, unit: sample.unit },
      { ...gap, unit: 'urgent', closing: day },
    ];
    expect(rankUnits(list, scores)).toEqual(['urgent', sample.unit, 'a']);
    expect(plan.actions.some((a) => a.field === 'nearBasics')).toBe(false);
  });
  it('distinguishes access, terms, reader changes, transient failure and search review', () => {
    expect(['refused', 'terms_refused', 'format', 'deferred', 'ok'].map(classifyAccess)).toEqual([
      'owner-review',
      'terms-stop',
      'reader-repair',
      'retry',
      null,
    ]);
    const { plan } = run(first, null, undefined, [
      receipt(1, 'roster-page', true),
      receipt(2, 'body-page', true),
    ]);
    expect(plan.actions.filter((a) => a.review === 'search-review').map((a) => a.field)).toEqual([
      'sourcedRoster',
    ]);
    expect(() => planKey('../')).toThrow();
  });
  it('covers each open field before rotating capped examples and preserves imminent deadlines', () => {
    const offices = new Map<string, Observation>();
    for (let i = 0; i < 2120; i++)
      offices.set('office-' + String(i), { ...sample, unit: 'u:' + String(i) });
    offices.set('z-last', { ...sample, due: day });
    const a = run(first, null, offices).plan;
    const b = run(second, a, offices).plan;
    expect(a.actions.length).toBe(2000);
    expect(a.actions.find((x) => x.field === 'nearThreshold')?.office).toBe('z-last');
    expect(a.actions.find((x) => x.field === 'sourcedRoster')?.office).toBe('z-last');
    const names = new Set(a.actions.map((x) => x.office));
    expect(b.actions.some((x) => !names.has(x.office))).toBe(true);
  });
  it('does not let an unrelated method suppress rotation or old credits hide new conflicts', () => {
    const prev = run(second, run(first).plan).plan;
    const irrelevant = run(third, prev, undefined, [receipt(1, 'district-roster')]).plan;
    const method = (p: Plan) => p.actions.find((a) => a.field === 'sourcedRoster');
    expect(method(irrelevant)?.methods[0]).toBe('roster-page');
    const records = [
      { ...receipt(1, 'body-page'), date: '2026-12-16' },
      receipt(2, 'body-page', true),
    ];
    expect(method(run(third, prev, undefined, records).plan)?.review).toBe('identity');
    const changed = run(third, prev, new Map([['clerk', { ...sample, seats: 3 }]]));
    expect(trend(changed.plan)?.delta).toBeNull();
  });
});
