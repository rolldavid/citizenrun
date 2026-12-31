import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CoverageStatsSchema } from '../bundle/coverage.ts';
import type { CoverageStats } from '../bundle/coverage.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { dataDir } from '../lib/paths.ts';
import { fixtureContext } from '../owner-saves/__fixtures__/zz-fixtures.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  CoverageDiffReportSchema,
  CoverageReportMissing,
  compareCoverageWithScorecard,
  coverageDiff,
  coverageDiffLines,
  loadOfficeTypeLevels,
  parseScorecardArg,
  runCoverageDiff,
  seatCoverageDiff,
} from './coverage-diff.ts';
import type { CoverageDiffRow } from './coverage-diff.ts';
import { NOW } from './__fixtures__/zz-inputs.ts';

function fixtureReport(name: 'before' | 'after'): CoverageStats {
  const path = join(import.meta.dirname, '__fixtures__', 'coverage-diff', `zz-${name}.json`);
  return CoverageStatsSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

const BEFORE = fixtureReport('before');
const AFTER = fixtureReport('after');
const levels = await loadOfficeTypeLevels(dataDir());

function row(rows: readonly CoverageDiffRow[], state: string, level: string, field: string) {
  return rows.find((r) => r.state === state && r.level === level && r.field === field);
}

describe('coverageDiff', () => {
  const rows = coverageDiff(BEFORE, AFTER, levels);

  it('sums each office type counter by its level', () => {
    expect(levels.get('county-commission')).toBe('county');
    expect(levels.get('sheriff')).toBe('county');
    // county-commission 2 + sheriff 1, then 6 + 3.
    expect(row(rows, 'TN', 'county', 'pay_known')).toEqual({
      state: 'TN',
      level: 'county',
      field: 'pay_known',
      before: 3,
      after: 9,
      delta: 6,
      new_counter: false,
    });
    expect(row(rows, 'TN', 'county', 'deadline_known')).toMatchObject({ before: 3, after: 5 });
    expect(row(rows, 'TN', 'county', 'confidence.medium')).toMatchObject({ before: 15, after: 15 });
    expect(row(rows, 'TN', 'federal', 'pay_known')).toMatchObject({
      before: 9,
      after: 9,
      delta: 0,
    });
    expect(row(rows, 'TN', 'local', 'pay_known')).toMatchObject({ before: 0, after: 1, delta: 1 });
    expect(row(rows, 'TN', 'state', 'deadline_known')).toMatchObject({ before: 0, after: 1 });
    expect(row(rows, 'VT', 'state', 'pay_known')).toMatchObject({ before: 0, after: 1, delta: 1 });
  });

  it('the state-wide counters are level state', () => {
    expect(row(rows, 'TN', 'state', 'offices.total')).toMatchObject({
      before: 29,
      after: 31,
      delta: 2,
      new_counter: false,
    });
    expect(row(rows, 'TN', 'state', 'units.county')).toMatchObject({
      before: 2,
      after: 2,
      delta: 0,
    });
    expect(row(rows, 'TN', 'state', 'freshness.money.past_target')).toMatchObject({ delta: 0 });
    // Text, flags and lists are not counters.
    for (const field of ['template', 'rules.passing', 'results_source', 'blocked_hosts']) {
      expect(
        rows.some((r) => r.field === field),
        field,
      ).toBe(false);
    }
  });

  it('a counter present only after is a new counter read as 0 before', () => {
    expect(row(rows, 'TN', 'county', 'pay_max_known')).toEqual({
      state: 'TN',
      level: 'county',
      field: 'pay_max_known',
      before: 0,
      after: 4,
      delta: 4,
      new_counter: true,
    });
    expect(row(rows, 'TN', 'state', 'budgets.units')).toMatchObject({
      before: 0,
      after: 5,
      new_counter: true,
    });
    // A type data/office-types.yaml does not list is summed under `unknown`.
    expect(row(rows, 'TN', 'unknown', 'offices')).toMatchObject({
      before: 0,
      after: 2,
      new_counter: true,
    });
    expect(rows.filter((r) => r.state === 'VT').every((r) => !r.new_counter)).toBe(true);
  });

  it('a counter present only before is flagged too, and a state missing on one side reads 0', () => {
    const back = coverageDiff(AFTER, BEFORE, levels);
    expect(row(back, 'TN', 'county', 'pay_max_known')).toMatchObject({
      before: 4,
      after: 0,
      delta: -4,
      new_counter: true,
    });
    const onlyTn = Object.fromEntries(
      Object.entries(AFTER.states).filter(([state]) => state !== 'VT'),
    );
    const dropped = coverageDiff(BEFORE, { ...AFTER, states: onlyTn }, levels);
    expect(row(dropped, 'VT', 'state', 'pay_known')).toMatchObject({
      before: 0,
      after: 0,
      new_counter: true,
    });
    expect(row(dropped, 'VT', 'state', 'offices.total')).toMatchObject({
      before: 1,
      after: 0,
      delta: -1,
    });
  });

  it('rows are in state, level, then field order', () => {
    const order = ['federal', 'state', 'county', 'local', 'special', 'unknown'];
    const keys = rows.map((r) => [r.state, order.indexOf(r.level), r.field] as const);
    const sorted = [...keys].sort(
      (a, b) => a[0].localeCompare(b[0]) || a[1] - b[1] || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0),
    );
    expect(keys).toEqual(sorted);
  });
});

describe('runCoverageDiff', () => {
  it('writes the report under both versions and logs the changed rows, counts only', async () => {
    const bucket = createMemoryBucket();
    await bucket.putJson(bucketKeys.coverage(BEFORE.version), BEFORE, CoverageStatsSchema);
    await bucket.putJson(bucketKeys.coverage(AFTER.version), AFTER, CoverageStatsSchema);
    const { log, lines } = captureLogger();
    const out = join(mkdtempSync(join(tmpdir(), 'coverage-diff-')), 'nested', 'diff.json');
    const result = await runCoverageDiff(fixtureContext(bucket, { now: NOW, log }), {
      before: BEFORE.version,
      after: AFTER.version,
      out,
    });
    expect(result.key).toBe(
      'reports/coverage-diff/20261201T090700Z-full..20261208T090700Z-full.json',
    );
    const stored = await bucket.getJson(result.key, CoverageDiffReportSchema);
    expect(stored).toEqual(result.report);
    expect(stored?.generated_at).toBe(NOW.toISOString());
    expect(CoverageDiffReportSchema.parse(JSON.parse(readFileSync(out, 'utf8')))).toEqual(
      result.report,
    );
    const changed = result.report.rows.filter((r) => r.delta !== 0);
    expect(result.changed).toBe(changed.length);
    const rowLines = lines.filter((line) => line.parsed.event === 'coverage_diff.row');
    expect(rowLines).toHaveLength(changed.length);
    expect(rowLines.map((line) => line.parsed.delta)).not.toContain(0);
    expect(rowLines[0]?.parsed).toMatchObject({
      state: changed[0]?.state,
      officeLevel: changed[0]?.level,
      field: changed[0]?.field,
      before: changed[0]?.before,
      after: changed[0]?.after,
    });
    for (const line of lines) expect(line.raw).not.toMatch(/https?:/);
    expect(coverageDiffLines(result)[1]).toBe(
      `rows: ${String(result.report.rows.length)} in 2 states, ${String(changed.length)} changed, ${String(result.report.rows.filter((r) => r.new_counter).length)} new counters`,
    );
  });

  it('a report the home does not hold stops the run before anything is written', async () => {
    const bucket = createMemoryBucket();
    await bucket.putJson(bucketKeys.coverage(BEFORE.version), BEFORE, CoverageStatsSchema);
    await expect(
      runCoverageDiff(fixtureContext(bucket, { now: NOW }), {
        before: BEFORE.version,
        after: AFTER.version,
      }),
    ).rejects.toBeInstanceOf(CoverageReportMissing);
    const written: string[] = [];
    for await (const info of bucket.list('reports/coverage-diff/')) written.push(info.key);
    expect(written).toEqual([]);
  });

  it('a version that is not a bundle version is refused', async () => {
    const bucket = createMemoryBucket();
    await expect(
      runCoverageDiff(fixtureContext(bucket, { now: NOW }), {
        before: '../latest',
        after: AFTER.version,
      }),
    ).rejects.toThrow();
  });
});

describe('3-way seat diffs and scorecard comparison', () => {
  it('computes per-state and per-office-kind seat deltas and compares against states.csv without requiring plans/', async () => {
    const beforeTn = BEFORE.states.TN;
    const afterTn = AFTER.states.TN;
    const beforeCc = beforeTn?.by_office_type['county-commission'];
    const afterCc = afterTn?.by_office_type['county-commission'];
    if (
      beforeTn === undefined ||
      afterTn === undefined ||
      beforeCc === undefined ||
      afterCc === undefined
    ) {
      throw new Error('missing TN county-commission fixture');
    }
    const beforeWithSeats: CoverageStats = {
      ...BEFORE,
      states: {
        ...BEFORE.states,
        TN: {
          ...beforeTn,
          by_office_type: {
            ...beforeTn.by_office_type,
            'county-commission': {
              ...beforeCc,
              seats_with_person: 10,
              seats_with_address: 5,
              seats_with_neither: 2,
              seats_on_hold: 0,
            },
            'water-district-board': {
              ...beforeCc,
              seats_with_person: 0,
              seats_with_address: 0,
              seats_with_neither: 0,
              seats_on_hold: 4,
            },
          },
        },
      },
    };
    const afterWithSeats: CoverageStats = {
      ...AFTER,
      states: {
        ...AFTER.states,
        TN: {
          ...afterTn,
          by_office_type: {
            ...afterTn.by_office_type,
            'county-commission': {
              ...afterCc,
              seats_with_person: 14,
              seats_with_address: 2,
              seats_with_neither: 1,
              seats_on_hold: 0,
            },
            'water-district-board': {
              ...afterCc,
              seats_with_person: 0,
              seats_with_address: 0,
              seats_with_neither: 0,
              seats_on_hold: 4,
            },
            'party-precinct-committee': {
              ...afterCc,
              seats_with_person: 50,
              seats_with_address: 0,
              seats_with_neither: 0,
              seats_on_hold: 0,
            },
          },
        },
      },
    };

    const seatDiff = seatCoverageDiff(beforeWithSeats, afterWithSeats);
    expect(seatDiff.hasSeatCounts).toBe(true);
    // Party committee (50) is excluded from public state totals; water-district-board (4) stays on hold.
    expect(seatDiff.byState.find((row) => row.state === 'TN')).toEqual({
      state: 'TN',
      seats_with_person: { before: 10, after: 14, delta: 4 },
      seats_with_address: { before: 5, after: 2, delta: -3 },
      seats_with_neither: { before: 2, after: 1, delta: -1 },
      seats_on_hold: { before: 4, after: 4, delta: 0 },
    });

    const csv = [
      'state,seats_that_count,names_on_main_today_estimated,named_after_the_plan,notes',
      'TN,20,12,18,sample',
      'VT,5,1,4,sample',
    ].join('\n');
    const gaps = compareCoverageWithScorecard(afterWithSeats, csv);
    expect(gaps).toEqual([
      {
        state: 'TN',
        seats_that_count: 20,
        names_on_main_today_estimated: 12,
        named_after_the_plan: 18,
        actual_seats_with_person: 14,
        actual_seats_with_address: 2,
        actual_seats_with_neither: 1,
        actual_seats_on_hold: 4,
        gap_vs_main_today: 2,
        gap_vs_plan_target: -4,
        remaining_to_plan_target: 4,
        remaining_to_full_count: 6,
      },
      {
        state: 'VT',
        seats_that_count: 5,
        names_on_main_today_estimated: 1,
        named_after_the_plan: 4,
        actual_seats_with_person: 0,
        actual_seats_with_address: 0,
        actual_seats_with_neither: 0,
        actual_seats_on_hold: 0,
        gap_vs_main_today: -1,
        gap_vs_plan_target: -4,
        remaining_to_plan_target: 4,
        remaining_to_full_count: 5,
      },
    ]);

    expect(parseScorecardArg(['--before', 'a', '--scorecard', '/tmp/states.csv'])).toBe(
      '/tmp/states.csv',
    );
    expect(parseScorecardArg(['--scorecard=/tmp/other.csv'])).toBe('/tmp/other.csv');

    const bucket = createMemoryBucket();
    await bucket.putJson(
      bucketKeys.coverage(beforeWithSeats.version),
      beforeWithSeats,
      CoverageStatsSchema,
    );
    await bucket.putJson(
      bucketKeys.coverage(afterWithSeats.version),
      afterWithSeats,
      CoverageStatsSchema,
    );
    const scorecardPath = join(mkdtempSync(join(tmpdir(), 'scorecard-')), 'states.csv');
    writeFileSync(scorecardPath, csv, 'utf8');
    const result = await runCoverageDiff(fixtureContext(bucket, { now: NOW }), {
      before: beforeWithSeats.version,
      after: afterWithSeats.version,
      scorecard: scorecardPath,
    });
    const printed = coverageDiffLines(result);
    expect(printed.some((line) => line.startsWith('seats TN: with_person=14 (+4)'))).toBe(true);
    expect(
      printed.some((line) =>
        line.startsWith('office-kind TN/county-commission: with_person=14 (+4)'),
      ),
    ).toBe(true);
    expect(
      printed.some((line) =>
        line.startsWith('scorecard TN: actual=14 vs main_est=12 (+2) vs plan=18 (-4)'),
      ),
    ).toBe(true);
  });
});
