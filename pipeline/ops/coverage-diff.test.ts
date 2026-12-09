import { mkdtempSync, readFileSync } from 'node:fs';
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
  coverageDiff,
  coverageDiffLines,
  loadOfficeTypeLevels,
  runCoverageDiff,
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
