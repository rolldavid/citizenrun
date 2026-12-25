import { describe, it, expect } from 'vitest';
import {
  bit,
  classifyAccess,
  prepare,
  PlanSchema,
  planKey,
  readerRepairEntries,
  statePlan,
  summarizeReaderRepairs,
  summary,
} from './engine.ts';
import type { Plan } from './engine.ts';
import { fixtureContext } from '../../owner-saves/__fixtures__/zz-fixtures.ts';
import { StoredDirectoriesSchema, writeRosterState } from '../../stages/local/state.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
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

describe('field-level recovery', () => {
  it('detects losses canceled by gains and preserves them across replays', () => {
    const offices = (flip: boolean) =>
      new Map(
        Array.from(
          { length: 21 },
          (_, i) =>
            [
              'office-' + String(i).padStart(2, '0'),
              {
                ...sample,
                unit: 'county:' + String(i),
                hits: bit('nonPlaceholder') | (i === (flip ? 19 : 0) ? 0 : bit('paySignal')),
              },
            ] as const,
        ),
      );
    const before = run(first, null, offices(false)).plan;
    const after = run(second, before, offices(true)).plan;
    expect(trend(after)).toMatchObject({
      deficit: 0,
      flat: 0,
      delta: 0,
      change: { gains: 1, losses: 1 },
    });
    expect(after.actions.filter((a) => a.field === 'paySignal')).toMatchObject([
      { office: 'office-19', refreshDays: 1 },
    ]);
    expect(run(second, after, offices(true)).plan).toEqual(after);
    expect(trend(run(third, after, offices(true)).plan)?.change?.losses).toBe(0);
    const different = offices(true);
    const changed = new Map<string, Observation>(different);
    changed.set('office-19', { ...sample, seats: 2 });
    expect(trend(run(second, before, changed).plan)).toMatchObject({
      delta: null,
      change: { losses: 0, gains: 0 },
    });
  });
  it('does not learn from updated field counts with a changed population or an older schema', () => {
    const baseline = run(first).plan;
    for (const m of baseline.metrics) delete m.change;
    expect(trend(run(second, baseline).plan)).toMatchObject({ flat: 0, change: { losses: 0 } });
    const prior = run(first).plan;
    const mask = trend(prior)?.change;
    if (!mask) throw Error('Expected change history');
    mask.present = '/w==';
    expect(() => run(second, prior)).toThrow(/mask/);
  });
  it('keeps link evidence separate from holder identity and other office fields', () => {
    const history = Array.from({ length: 16 }, (_, i) => ({
      ...receipt(i, 'state-directory'),
      field: 'contact' as const,
    }));
    const { plan } = run(first, null, undefined, history);
    expect(plan.actions.find((a) => a.field === 'contact')?.methods[0]).toBe('state-directory');
    expect(plan.actions.find((a) => a.field === 'bodyPage')?.methods[0]).toBe('body-page');
    expect(plan.actions.find((a) => a.field === 'sourcedRoster')?.review).toBe('free');
  });
});

describe('roster sources by recoverable seats', () => {
  it('prefers a larger evidence gap within the same unit and deadline, without moving filing or pay work', () => {
    const assignments = (due: string | null) =>
      new Map<string, Observation>([
        ['a-one', { ...sample, seats: 1, missingEvidence: 1, due }],
        ['b-board', { ...sample, seats: 7, missingEvidence: 6 }],
        ['c-full', { ...sample, seats: 9, missingEvidence: 0 }],
      ]);
    const plan = run(first, null, assignments(null)).plan;
    expect(plan.actions.find((a) => a.field === 'sourcedRoster')?.office).toBe('b-board');
    expect(plan.actions.find((a) => a.field === 'paySignal')?.office).toBe('a-one');
    expect(
      run(first, null, assignments('2026-12-27')).plan.actions.find(
        (a) => a.field === 'sourcedRoster',
      )?.office,
    ).toBe('a-one');
  });
});

describe('reader-repair visibility', () => {
  it('surfaces reader-repair counts, directory keys, and failure reasons in summary()', () => {
    const planWithRepairs = prepare({
      state: 'KY',
      day,
      version: first + 'T000000Z-full',
      previous: null,
      offices: new Map([['clerk', sample]]),
      receipts: [],
      pending: 0,
      access: [
        { source: 'ky-county-clerks', kind: 'reader-repair', reason: 'format' },
        { source: 'ky-municipal-roster', kind: 'reader-repair', reason: 'not_found' },
        { source: 'ky-sheriffs', kind: 'reader-repair', reason: 'format' },
        { source: 'ky-judges', kind: 'reader-repair' },
        { source: 'ky-refused-site', kind: 'owner-review' },
        { source: 'ky-transient', kind: 'retry' },
      ],
    }).plan;
    PlanSchema.parse(planWithRepairs);

    const row = summary(planWithRepairs);
    expect(row[0]).toBe('KY');
    expect(row[7]).toBe(1); // owner-review count
    expect(row[8]).toBe(4); // reader-repair count
    expect(row[9]).toBe('ky-county-clerks (format), ky-judges, ky-municipal-roster (not_found) +1');

    const cleanPlan = run(first).plan;
    const cleanRow = summary(cleanPlan);
    expect(cleanRow[8]).toBe(0);
    expect(cleanRow[9]).toBe('—');

    const otherState = prepare({
      state: 'FL',
      day,
      version: first + 'T000000Z-full',
      previous: null,
      offices: new Map([['clerk', sample]]),
      receipts: [],
      pending: 0,
      access: [{ source: 'fl-fac-commissioners', kind: 'reader-repair', reason: 'not_found' }],
    }).plan;

    const aggregated = summarizeReaderRepairs([planWithRepairs, cleanPlan, otherState], 3);
    expect(aggregated).toEqual({
      reader_repair: 5,
      states: 2,
      byReason: { format: 2, not_found: 2, unknown: 1 },
      byState: [
        { state: 'FL', count: 1, format: 0, not_found: 1, unknown: 0 },
        { state: 'KY', count: 4, format: 2, not_found: 1, unknown: 1 },
      ],
      top: [
        { state: 'FL', source: 'fl-fac-commissioners', reason: 'not_found' },
        { state: 'KY', source: 'ky-county-clerks', reason: 'format' },
        { state: 'KY', source: 'ky-judges', reason: 'unknown' },
      ],
    });
    expect(readerRepairEntries(planWithRepairs)).toHaveLength(4);
  });

  it('records format and not_found directory failure reasons from stored roster outcomes', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket);
    await writeRosterState(
      ctx,
      {
        state: 'KY',
        source: 'directories',
        read_on: ctx.today,
        read_at: ctx.now.toISOString(),
        payload: {
          rows: [],
          outcomes: {
            'ky-county-clerks': 'format',
            'ky-municipal-roster': 'not_found',
            'ky-refused-board': 'refused',
            'ky-ok-source': 'ok',
          },
        },
      },
      StoredDirectoriesSchema,
    );
    const result = await statePlan(
      ctx,
      'KY',
      first + 'T000000Z-full',
      ctx.today,
      new Map([['clerk', sample]]),
      new Set(),
    );
    PlanSchema.parse(result.plan);
    expect(readerRepairEntries(result.plan)).toEqual([
      { state: 'KY', source: 'ky-county-clerks', reason: 'format' },
      { state: 'KY', source: 'ky-municipal-roster', reason: 'not_found' },
    ]);
    const row = summary(result.plan);
    expect(row[7]).toBe(1);
    expect(row[8]).toBe(2);
    expect(row[9]).toBe('ky-county-clerks (format), ky-municipal-roster (not_found)');
  });
});
