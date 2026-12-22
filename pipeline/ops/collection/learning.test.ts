import { describe, expect, it } from 'vitest';
import {
  chronicZeroYieldUnits,
  demotedMethods,
  learn,
  learner,
  methodTrend,
  recoveryProbeCandidates,
  yieldDiagnostics,
} from './learning.ts';
import type { Outcome } from './learning.ts';

const query = {
  state: 'KY',
  unit: 'district:one',
  district: 'A',
  type: 'school-board',
  field: 'holder',
};
const methods = ['page', 'directory'] as const;
const reverse = ['directory', 'page'];
function outcome(method: string, verified: number, change: Partial<Outcome> = {}): Outcome {
  return {
    ...query,
    edition: 'first',
    method,
    attempted: 100,
    verified,
    rejected: 0,
    cost: 0,
    ...change,
  };
}

describe('collection method ranking', () => {
  it('retains preference without matching evidence and cannot authorize a method', () => {
    expect(learn([], query, methods)).toEqual(methods);
    expect(learn([outcome('page', 0)], query, [])).toEqual([]);
    expect(
      learn(
        [
          outcome('other', 100),
          outcome('directory', 100, { state: 'WA' }),
          outcome('directory', 100, { type: 'sheriff' }),
          outcome('directory', 100, { field: 'pay' }),
        ],
        query,
        methods,
      ),
    ).toEqual(methods);
    expect(learn([outcome('other', 100), outcome('directory', 90)], query, methods)).toEqual(
      reverse,
    );
  });
  it('uses verified yield per attempt and penalizes rejections and measured cost', () => {
    expect(
      learn([outcome('page', 60), outcome('directory', 18, { attempted: 20 })], query, methods),
    ).toEqual(reverse);
    const alternative = outcome('directory', 70);
    for (const row of [outcome('page', 70, { cost: 100 }), outcome('page', 70, { rejected: 10 })]) {
      expect(learn([row, alternative], query, methods)).toEqual(reverse);
    }
    expect(learn([outcome('page', 95, { cost: 10000 }), alternative], query, methods)).toEqual(
      methods,
    );
  });
  it('learns across the state, then shrinks sparse district results to unit evidence', () => {
    const state = [
      outcome('page', 90, { unit: 'district:two' }),
      outcome('directory', 10, { unit: 'district:two' }),
    ];
    const unit = [
      outcome('page', 20, { district: 'B' }),
      outcome('directory', 80, { district: 'B' }),
    ];
    const history = [...state, ...unit];
    expect(learn(state, query, reverse)).toEqual(methods);
    expect(learn(history, query, methods)).toEqual(reverse);
    expect(learn(history, { ...query, district: null }, methods)).toEqual(reverse);
    expect(
      learn(
        [
          ...history,
          outcome('page', 1, { attempted: 1 }),
          outcome('directory', 0, { attempted: 1 }),
        ],
        query,
        methods,
      ),
    ).toEqual(reverse);
    const local = [...history, outcome('page', 90), outcome('directory', 10)];
    expect(learn(local, query, reverse)).toEqual(methods);
    expect(learn(local, { ...query, district: 'B' }, methods)).toEqual(reverse);
  });
  it('counts an identical receipt once and discards all conflicting copies in either order', () => {
    const sparse = outcome('directory', 1, { attempted: 1 });
    const tested = outcome('page', 75);
    expect(learn([tested, ...Array<Outcome>(40).fill(sparse)], query, methods)).toEqual(methods);
    const win = outcome('directory', 95);
    const other = outcome('directory', 95, { cost: 1 });
    const entries = [tested, win, other, win];
    expect(learn(entries, query, methods)).toEqual(methods);
    expect(learn([...entries].reverse(), query, methods)).toEqual(methods);
    expect(learn([...entries, { ...win, edition: 'second' }], query, methods)).toEqual(reverse);
  });
  it('pools attempts across editions rather than averaging the success rates', () => {
    const sample = [
      outcome('page', 75),
      outcome('directory', 0, { attempted: 1 }),
      outcome('directory', 90, { edition: 'second' }),
    ];
    expect(learn(sample, query, methods)).toEqual(reverse);
    expect(learn([...sample].reverse(), query, methods)).toEqual(reverse);
  });

  it('rejects empty, impossible, non-integral or nonfinite measurements', () => {
    const invalid: Partial<Outcome>[] = [
      { attempted: 0 },
      { attempted: -1 },
      { attempted: 100.5 },
      { attempted: Infinity },
      { verified: 101 },
      { verified: -1 },
      { verified: 1.1 },
      { verified: NaN },
      { rejected: -1 },
      { rejected: 11 },
      { rejected: 0.5 },
      { cost: -1 },
      { cost: Infinity },
      { cost: NaN },
      { edition: ' ' },
    ];
    for (const change of invalid) {
      const history = [outcome('directory', 90, change)];
      expect(learn(history, query, methods)).toEqual(methods);
      expect(learn(history, query, reverse)).toEqual(reverse);
    }
  });
  it('explores a near tie deterministically without displacing a clear winner', () => {
    expect(learn([outcome('page', 52)], query, methods)).toEqual(reverse);
    expect(learn([outcome('page', 55)], query, methods)).toEqual(methods);
    expect(learn([outcome('page', 80), outcome('directory', 80)], query, methods)).toEqual(methods);
  });
});

describe('batched collection method ranking', () => {
  it('pools each measurement once at its most specific active scope', () => {
    const rejected = outcome('page', 0, { rejected: 100, district: 'B' });
    const conflict = outcome('directory', 100);
    const history = [
      outcome('directory', 0, { unit: 'district:two' }),
      outcome('page', 80, { unit: 'district:two' }),
      rejected,
      rejected,
      outcome('directory', 80, { district: 'B' }),
      outcome('page', 98),
      conflict,
      { ...conflict, verified: 1 },
      conflict,
      outcome('directory', 90, { state: 'WA' }),
      outcome('page', 0, { field: 'pay' }),
    ];
    const rank = learner(history);
    const queries = [
      { scope: query, expected: methods },
      { scope: { ...query, district: 'B' }, expected: reverse },
      { scope: { ...query, district: 'C' }, expected: reverse },
      { scope: { ...query, district: null }, expected: reverse },
      { scope: { ...query, unit: 'district:three' }, expected: methods },
      { scope: { ...query, state: 'WA' }, expected: reverse },
      { scope: { ...query, field: 'pay' }, expected: reverse },
      { scope: { ...query, type: 'sheriff' }, expected: methods },
    ];
    for (const { scope, expected } of queries) {
      expect(rank(scope, methods)).toEqual(expected);
      expect(rank(scope, reverse)).toEqual(learn(history, scope, reverse));
      expect(rank(scope, ['page'])).toEqual(['page']);
      expect(rank(scope, [])).toEqual([]);
    }
  });

  it('does not revisit receipts when ranking further actions', () => {
    const rows = [outcome('directory', 99)];
    const rank = learner(rows);
    rows.length = 0;
    expect(rank(query, methods)).toEqual(reverse);
    expect(rank({ ...query, district: null }, methods)).toEqual(reverse);
    expect(rank({ ...query, state: 'CA' }, methods)).toEqual(methods);
  });
});

describe('office-specific ranking', () => {
  it.each(['A', null])('distinguishes sibling offices within district %s', (district) => {
    const one = { ...query, district, office: 'one', seats: 1 };
    const two = { ...one, office: 'two' };
    const rank = learner([
      outcome('page', 95, one),
      outcome('directory', 5, one),
      outcome('page', 5, two),
      outcome('directory', 95, two),
    ]);
    expect(rank(one, reverse)).toEqual(methods);
    expect(rank(two, methods)).toEqual(reverse);
    expect(rank({ ...one, office: 'other' }, methods)).toEqual(methods);
    expect(rank({ ...one, office: 'other' }, reverse)).toEqual(reverse);
  });

  it.each(['A', null])(
    'forgets changed seat counts and retains broad evidence in district %s',
    (district) => {
      const scope = { ...query, district, office: 'one' };
      const previous = { ...scope, seats: 1 };
      const current = { ...scope, seats: 2 };
      const past = outcome('directory', 100, previous);
      const rank = learner([past, past]);
      expect(rank(previous, methods)).toEqual(reverse);
      expect(rank(current, methods)).toEqual(methods);
      expect(rank(scope, methods)).toEqual(methods);
      expect(rank({ ...current, office: 'two' }, methods)).toEqual(reverse);
      expect(learn([past, outcome('page', 70, { district })], current, reverse)).toEqual(methods);
      expect(learn([outcome('directory', 100, scope)], scope, methods)).toEqual(reverse);
    },
  );

  it('counts exact evidence once and shrinks a single success toward the wider prior', () => {
    const one = { ...query, office: 'one' };
    const first = outcome('directory', 1, { ...one, attempted: 1 });
    const tested = outcome('page', 58, { ...one, office: 'two' });
    expect(learn([tested, first, first], one, reverse)).toEqual(methods);
    expect(learn([tested, first, { ...first, edition: 'second' }], one, methods)).toEqual(reverse);
    expect(learn([tested, first, { ...first, verified: 0 }], one, reverse)).toEqual(methods);
  });
});

describe('per-method yield efficiency and zero-yield hotspot diagnostics (ENG-08)', () => {
  it('summarizes method yield/cost and surfaces top (state, method) zero-yield repair targets', () => {
    const conflict = outcome('body-page', 5, {
      state: 'TX',
      edition: 'dup',
      attempted: 10,
      cost: 10,
    });
    const history: Outcome[] = [
      outcome('body-page', 2, { state: 'TX', edition: 'e1', attempted: 10, rejected: 1, cost: 8 }),
      outcome('body-page', 0, { state: 'CA', edition: 'e1', attempted: 6, rejected: 0, cost: 6 }),
      outcome('state-directory', 12, {
        state: 'TX',
        edition: 'e1',
        attempted: 15,
        rejected: 0,
        cost: 3,
      }),
      outcome('roster-page', 0, {
        state: 'IA',
        edition: 'e1',
        attempted: 4,
        rejected: 0,
        cost: 0,
      }),
      // Duplicate receipt counted once; conflicting receipt quarantined.
      outcome('roster-page', 0, {
        state: 'IA',
        edition: 'e1',
        attempted: 4,
        rejected: 0,
        cost: 0,
      }),
      conflict,
      { ...conflict, verified: 1 },
    ];
    const report = yieldDiagnostics(history, { topHotspots: 2 });
    expect(report.byMethod).toEqual([
      {
        method: 'body-page',
        attempted: 16,
        verified: 2,
        zeroYield: 13,
        rejected: 1,
        totalCost: 14,
        yieldPerCost: 0.1429,
      },
      {
        method: 'state-directory',
        attempted: 15,
        verified: 12,
        zeroYield: 3,
        rejected: 0,
        totalCost: 3,
        yieldPerCost: 4,
      },
      {
        method: 'roster-page',
        attempted: 4,
        verified: 0,
        zeroYield: 4,
        rejected: 0,
        totalCost: 0,
        yieldPerCost: null,
      },
    ]);
    expect(report.topZeroYieldHotspots).toEqual([
      {
        state: 'TX',
        method: 'body-page',
        attempted: 10,
        verified: 2,
        zeroYield: 7,
        rejected: 1,
        totalCost: 8,
        zeroYieldRate: 0.7,
      },
      {
        state: 'CA',
        method: 'body-page',
        attempted: 6,
        verified: 0,
        zeroYield: 6,
        rejected: 0,
        totalCost: 6,
        zeroYieldRate: 1,
      },
    ]);
    // Privacy check (D-116): no unit keys, districts, or URLs in diagnostics.
    expect(JSON.stringify(report)).not.toMatch(/district:one|https?:/u);
  });

  it('tracks rolling yield-per-cost trends, flags demoted/repair_needed methods, and recovers cleanly (ENG-08)', () => {
    const history: Outcome[] = [
      // Consecutive zero-yield across two trailing editions (6 + 5 = 11 >= 10) -> demoted.
      outcome('body-page', 4, { state: 'TX', edition: '2027-04-01', attempted: 5, cost: 5 }),
      outcome('body-page', 0, { state: 'TX', edition: '2027-04-02', attempted: 6, cost: 6 }),
      outcome('body-page', 0, { state: 'TX', edition: '2027-04-03', attempted: 5, cost: 5 }),
      // Severe low yield-per-cost (1 verified / 25 cost = 0.04 < 0.1) -> demoted.
      outcome('roster-page', 1, { state: 'CA', edition: '2027-04-03', attempted: 8, cost: 25 }),
      // Rolling efficiency drop (prior 1.0 -> recent 0.25, ratio 0.25 <= 0.5) -> repair_needed.
      outcome('state-directory', 10, {
        state: 'OH',
        edition: '2027-04-01',
        attempted: 10,
        cost: 10,
      }),
      outcome('state-directory', 10, {
        state: 'OH',
        edition: '2027-04-02',
        attempted: 10,
        cost: 10,
      }),
      outcome('state-directory', 2, {
        state: 'OH',
        edition: '2027-04-03',
        attempted: 8,
        cost: 8,
      }),
      outcome('state-directory', 2, {
        state: 'OH',
        edition: '2027-04-04',
        attempted: 8,
        cost: 8,
      }),
      // Recovered method: old zero-yield burst followed by healthy recent edition -> healthy.
      outcome('body-page', 0, { state: 'WA', edition: '2027-04-01', attempted: 12, cost: 12 }),
      outcome('body-page', 8, { state: 'WA', edition: '2027-04-02', attempted: 10, cost: 8 }),
    ];

    const trends = methodTrend(history);
    expect(trends.map((t) => [t.state, t.method, t.status, t.reason])).toEqual([
      ['TX', 'body-page', 'demoted', 'consecutive_zero_yield'],
      ['CA', 'roster-page', 'demoted', 'low_yield_per_cost'],
      ['OH', 'state-directory', 'repair_needed', 'yield_drop'],
      ['WA', 'body-page', 'healthy', null],
    ]);

    const tx = trends.find((t) => t.state === 'TX');
    expect(tx?.consecutiveZeroYield).toBe(11);
    const oh = trends.find((t) => t.state === 'OH');
    expect(oh?.priorYieldPerCost).toBe(1);
    expect(oh?.recentYieldPerCost).toBe(0.25);
    expect(oh?.yieldPerCostRatio).toBe(0.25);
    const wa = trends.find((t) => t.state === 'WA');
    expect(wa?.consecutiveZeroYield).toBe(0);

    const flagged = demotedMethods(history);
    expect(flagged).toHaveLength(3);
    expect(flagged.map((f) => [f.state, f.method, f.status, f.reason])).toEqual([
      ['TX', 'body-page', 'demoted', 'consecutive_zero_yield'],
      ['CA', 'roster-page', 'demoted', 'low_yield_per_cost'],
      ['OH', 'state-directory', 'repair_needed', 'yield_drop'],
    ]);

    // yieldDiagnostics surfaces the exact same demotedMethods deterministically in any order.
    const diagA = yieldDiagnostics(history);
    const diagB = yieldDiagnostics([...history].reverse());
    expect(diagA.demotedMethods).toEqual(flagged);
    expect(diagA).toEqual(diagB);
    expect(JSON.stringify(diagA.demotedMethods)).not.toMatch(/district:one|https?:/u);
  });

  it('automatically demotes a decaying zero-yield method behind healthier or untried alternatives in learner()', () => {
    const history: Outcome[] = [
      outcome('body-page', 0, { state: 'KY', edition: '2027-04-01', attempted: 6, cost: 12 }),
      outcome('body-page', 0, { state: 'KY', edition: '2027-04-02', attempted: 6, cost: 12 }),
      outcome('state-directory', 5, {
        state: 'KY',
        edition: '2027-04-02',
        attempted: 6,
        cost: 3,
      }),
    ];
    // Flagged as demoted by diagnostics AND automatically ranked last by learner().
    expect(demotedMethods(history)).toEqual([
      expect.objectContaining({
        state: 'KY',
        method: 'body-page',
        status: 'demoted',
        reason: 'consecutive_zero_yield',
      }),
    ]);
    const rank = learner(history);
    expect(rank(query, ['body-page', 'state-directory', 'roster-page'])).toEqual([
      'state-directory',
      'roster-page',
      'body-page',
    ]);
  });

  it('computes bounded parser-upgrade recovery probes while respecting demotedMethods cooldowns', () => {
    const history: Outcome[] = [
      // 1. Demoted method still inside 14-day cooldown (last attempt 2027-04-25, day 2027-05-01 = 6d).
      outcome('body-page', 0, { state: 'TX', edition: '2027-04-24', attempted: 6, cost: 6 }),
      outcome('body-page', 0, { state: 'TX', edition: '2027-04-25', attempted: 5, cost: 5 }),
      // 2. Demoted method whose 14-day cooldown expired (last attempt 2027-04-10, 21d ago) + parser upgrade on 2027-04-28.
      outcome('body-page', 0, { state: 'CA', edition: '2027-04-09', attempted: 6, cost: 6 }),
      outcome('body-page', 0, { state: 'CA', edition: '2027-04-10', attempted: 5, cost: 5 }),
      // 3. Non-demoted zero-yield cohort predating parser upgrade on 2027-04-28 -> immediate bounded parser-upgrade probe.
      outcome('roster-page', 0, { state: 'NY', edition: '2027-04-26', attempted: 4, cost: 4 }),
      // 4. Non-demoted zero-yield cohort without parser upgrade whose 7-day cooldown expired (last attempt 2027-04-20, 11d ago).
      outcome('state-directory', 0, { state: 'OH', edition: '2027-04-20', attempted: 3, cost: 3 }),
      // 5. Already recovered cohort -> not probed.
      outcome('body-page', 0, { state: 'WA', edition: '2027-04-10', attempted: 6, cost: 6 }),
      outcome('body-page', 5, { state: 'WA', edition: '2027-04-29', attempted: 6, cost: 6 }),
    ];

    const report = recoveryProbeCandidates(history, {
      day: '2027-05-01',
      parserUpdatedOn: { 'body-page': '2027-04-28', 'roster-page': '2027-04-28' },
      demotedCooldownDays: 14,
      recoveryCooldownDays: 7,
      maxProbeUnits: 3,
      demotedProbeUnits: 1,
    });

    // TX body-page is demoted & inside cooldown -> suppressed even though parserUpdatedOn is set.
    expect(report.coolingDown).toEqual([
      {
        state: 'TX',
        method: 'body-page',
        status: 'demoted',
        reason: 'consecutive_zero_yield',
        lastAttemptDate: '2027-04-25',
        daysSinceLastAttempt: 6,
        cooldownRemainingDays: 8,
      },
    ]);

    // CA (cooldown expired + parser upgrade), NY (parser upgrade), OH (cooldown expired) get bounded probes; WA omitted.
    expect(report.candidates).toEqual([
      {
        state: 'CA',
        method: 'body-page',
        status: 'demoted',
        lastZeroYieldDate: '2027-04-10',
        daysSinceLastAttempt: 21,
        zeroYield: 11,
        consecutiveZeroYield: 11,
        reason: 'parser-upgrade',
        probeUnits: 3,
      },
      {
        state: 'NY',
        method: 'roster-page',
        status: 'healthy',
        lastZeroYieldDate: '2027-04-26',
        daysSinceLastAttempt: 5,
        zeroYield: 4,
        consecutiveZeroYield: 4,
        reason: 'parser-upgrade',
        probeUnits: 3,
      },
      {
        state: 'OH',
        method: 'state-directory',
        status: 'healthy',
        lastZeroYieldDate: '2027-04-20',
        daysSinceLastAttempt: 11,
        zeroYield: 3,
        consecutiveZeroYield: 3,
        reason: 'cooldown-expired',
        probeUnits: 1,
      },
    ]);

    // Deterministic under reversed input order and zero PII/unit keys.
    expect(
      recoveryProbeCandidates([...history].reverse(), {
        day: '2027-05-01',
        parserUpdatedOn: { 'body-page': '2027-04-28', 'roster-page': '2027-04-28' },
      }),
    ).toEqual(report);
    expect(JSON.stringify(report)).not.toMatch(/district:one|https?:/u);
  });

  it('does not demote a healthy high-yield method on a single 1-attempt zero-yield edition', () => {
    const history: Outcome[] = [
      // Healthy historical performance (39 verified across 40 attempts at cost 10 -> 3.9 yield/cost).
      outcome('roster-page', 39, { state: 'OR', edition: '2027-04-28', attempted: 40, cost: 10 }),
      // One small 1-attempt zero-yield edition -> recentAttempted = 1 < 5 and overall yieldPerCost = 3.55 >= 0.1.
      outcome('roster-page', 0, { state: 'OR', edition: '2027-04-29', attempted: 1, cost: 1 }),
      // Contrast: sustained recent collapse (>= 5 recent attempts at 0 yield) MUST still demote.
      outcome('roster-page', 20, { state: 'NV', edition: '2027-04-28', attempted: 20, cost: 10 }),
      outcome('roster-page', 0, { state: 'NV', edition: '2027-04-29', attempted: 5, cost: 5 }),
    ];

    const trends = methodTrend(history);
    const orTrend = trends.find((t) => t.state === 'OR');
    expect(orTrend).toMatchObject({
      state: 'OR',
      method: 'roster-page',
      consecutiveZeroYield: 1,
      status: 'healthy',
      reason: null,
    });
    expect(orTrend?.yieldPerCost).toBeGreaterThan(3);

    const nvTrend = trends.find((t) => t.state === 'NV');
    expect(nvTrend).toMatchObject({
      state: 'NV',
      method: 'roster-page',
      status: 'demoted',
      reason: 'low_yield_per_cost',
    });
    expect(demotedMethods(history).map((d) => d.state)).toEqual(['NV']);
  });

  it('identifies chronically zero-yield units within cooldown, lifts cooldown on parser upgrades, and keeps summaries privacy-safe', () => {
    const history: Outcome[] = [
      // LA unit A: 4 consecutive zero-yield attempts on roster-page within cooldown -> cooled.
      outcome('roster-page', 0, {
        state: 'LA',
        unit: 'census:220001',
        edition: '2027-04-20',
        attempted: 2,
      }),
      outcome('roster-page', 0, {
        state: 'LA',
        unit: 'census:220001',
        edition: '2027-04-25',
        attempted: 2,
      }),
      // LA unit B: verified once on 2027-04-24, only 1 zero-yield after -> NOT cooled.
      outcome('roster-page', 1, {
        state: 'LA',
        unit: 'census:220002',
        edition: '2027-04-24',
        attempted: 1,
      }),
      outcome('roster-page', 0, {
        state: 'LA',
        unit: 'census:220002',
        edition: '2027-04-26',
        attempted: 1,
      }),
      // NY unit C: 3 consecutive zero-yield attempts on body-page, older than 14 days -> cooldown expired.
      outcome('body-page', 0, {
        state: 'NY',
        unit: 'census:360001',
        edition: '2027-04-10',
        attempted: 3,
      }),
      // AR unit D: 5 consecutive zero-yield attempts on body-page on 2027-04-26 -> cooled unless body-page parser updated after.
      outcome('body-page', 0, {
        state: 'AR',
        unit: 'census:050001',
        edition: '2027-04-26',
        attempted: 5,
      }),
    ];

    const report = chronicZeroYieldUnits(history, { day: '2027-05-01' });
    expect([...report.cooledUnits].sort()).toEqual(['census:050001', 'census:220001']);
    expect([...(report.cooledByStateMethod.get('LA|roster-page') ?? [])]).toEqual([
      'census:220001',
    ]);
    expect(report.summary).toEqual({
      totalCooledUnits: 2,
      totalSuppressedZeroYieldAttempts: 9,
      byStateMethod: [
        { state: 'AR', method: 'body-page', cooledUnits: 1, zeroYieldAttempts: 5 },
        { state: 'LA', method: 'roster-page', cooledUnits: 1, zeroYieldAttempts: 4 },
      ],
    });
    // Privacy check: summary never contains unit keys or URLs.
    expect(JSON.stringify(report.summary)).not.toMatch(/census:|https?:/u);

    // A body-page parser upgrade on 2027-04-28 lifts AR's unit cooldown while keeping LA's roster-page cooled.
    const upgraded = chronicZeroYieldUnits(history, {
      day: '2027-05-01',
      parserUpdatedOn: { 'body-page': '2027-04-28' },
    });
    expect([...upgraded.cooledUnits]).toEqual(['census:220001']);
    expect(upgraded.summary.totalCooledUnits).toBe(1);
  });
});
