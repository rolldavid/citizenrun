import { describe, expect, it } from 'vitest';
import type { DirectoryReader } from './stages/local/readers/index.ts';
import { DIRECTORY_READERS } from './stages/s09-local.ts';
import {
  DEFAULT_FIXED_DAY_HORIZON_DAYS,
  addIsoDays,
  evaluateFixedDaysGuard,
  findDayFunctionTransitions,
  findStoppingReaders,
  findTypedDateLines,
  formatFixedDaysReport,
  listTrackedSourceFiles,
  loadFixedDaysRegister,
  type FixedDaysRegister,
} from './testing/fixed-days.ts';

function guardToday(): string {
  return new Date().toISOString().slice(0, 10);
}

describe('fixed-days 14-day guard', () => {
  it('lists tracked source files with git ls-files and never touches node_modules', () => {
    const files = listTrackedSourceFiles();
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((f) => f.includes('node_modules'))).toBe(false);
    expect(files.some((f) => f.endsWith('.test.ts'))).toBe(false);
    expect(Object.keys(DIRECTORY_READERS).length).toBe(52);
  });

  it('loads data/fixed-days.json with valid schema and unique entries', () => {
    const register = loadFixedDaysRegister();
    expect(register.schema_version).toBe(1);
    expect(register.horizon_days).toBe(DEFAULT_FIXED_DAY_HORIZON_DAYS);
    expect(register.entries.length).toBeGreaterThan(50);

    const keys = register.entries.map((e) => `${e.finder}|${e.day}|${e.target}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('passes on the repository when every typed date within 14 days is acknowledged', async () => {
    const today = guardToday();
    const result = await evaluateFixedDaysGuard({ today });
    expect(result.unacknowledged, formatFixedDaysReport(result)).toEqual([]);
    // Verify line and function finders actively scan on the late-December baseline (reader
    // stop dates for early January were removed so no live reader goes silent in this window).
    const baseline = await evaluateFixedDaysGuard({ today: '2026-12-27' });
    expect(baseline.unacknowledged, formatFixedDaysReport(baseline)).toEqual([]);
    expect(baseline.acknowledged.some((f) => f.finder === 'line')).toBe(true);
    expect(baseline.acknowledged.some((f) => f.finder === 'function')).toBe(true);
  }, 30_000);

  it('fails 14 days before an unreviewed typed date in source lines, passes at 15 days and once registered', async () => {
    const syntheticFiles = [
      {
        path: 'pipeline/sources/state-local-rosters/zz-sample.ts',
        content: "export const STOP_DATE = '2027-06-15';\n",
      },
    ];
    const emptyRegister: FixedDaysRegister = {
      schema_version: 1,
      horizon_days: 14,
      entries: [],
    };

    // 15 days before: outside the 14-day window -> clean.
    const day15Before = await evaluateFixedDaysGuard({
      today: '2027-05-31',
      register: emptyRegister,
      files: syntheticFiles,
      probes: [],
      includePayWindows: false,
      readers: [],
    });
    expect(day15Before.unacknowledged).toEqual([]);

    // 14 days before: inside the 14-day window -> fails!
    const day14Before = await evaluateFixedDaysGuard({
      today: '2027-06-01',
      register: emptyRegister,
      files: syntheticFiles,
      probes: [],
      includePayWindows: false,
      readers: [],
    });
    expect(day14Before.unacknowledged).toHaveLength(1);
    expect(day14Before.unacknowledged[0]).toMatchObject({
      finder: 'line',
      day: '2027-06-15',
      target: 'pipeline/sources/state-local-rosters/zz-sample.ts',
    });
    expect(formatFixedDaysReport(day14Before)).toContain('2027-06-15');

    // Registered entry acknowledges the finding -> clean.
    const acked = await evaluateFixedDaysGuard({
      today: '2027-06-01',
      register: {
        schema_version: 1,
        horizon_days: 14,
        entries: [
          {
            finder: 'line',
            day: '2027-06-15',
            target: 'pipeline/sources/state-local-rosters/zz-sample.ts',
            state: 'ZZ',
            status: 'review',
            notes: 'Reviewed fixture cutoff date.',
          },
        ],
      },
      files: syntheticFiles,
      probes: [],
      includePayWindows: false,
      readers: [],
    });
    expect(acked.unacknowledged).toEqual([]);
    expect(acked.acknowledged).toHaveLength(1);
  });

  it('fails 14 days before an unreviewed date-function transition and pinpoints the exact day', () => {
    const findings = findDayFunctionTransitions({
      today: '2027-07-01',
      horizonDays: 14,
      includePayWindows: false,
      probes: [
        {
          id: 'zz.inSamplePeriod',
          state: 'ZZ',
          eval: (day) => day < '2027-07-15',
        },
        {
          id: 'zz.unchanged',
          state: 'ZZ',
          eval: () => true,
        },
      ],
    });
    expect(findings).toEqual([
      {
        finder: 'function',
        day: '2027-07-15',
        target: 'zz.inSamplePeriod',
        state: 'ZZ',
        detail: 'true -> false',
      },
    ]);

    const earlier = findDayFunctionTransitions({
      today: '2027-06-30',
      horizonDays: 14,
      includePayWindows: false,
      probes: [
        {
          id: 'zz.inSamplePeriod',
          state: 'ZZ',
          eval: (day) => day < '2027-07-15',
        },
      ],
    });
    expect(earlier).toEqual([]);
  });

  it('fails 14 days before a reader stops hitting a dead network and uses binary search to stay low-step', async () => {
    let calls = 0;
    const stopOn = '2027-08-15';
    const fakeReader: DirectoryReader[1] = async (ctx) => {
      calls += 1;
      if (ctx.today >= stopOn) {
        return {
          kind: 'not_found',
          directory: 'zz-sample-reader',
          url: 'https://example.test',
        };
      }
      await ctx.fetcher.fetch({
        url: 'https://example.test/list',
        class: 'adapter',
        state: 'ZZ',
        maxBytes: 1024,
      });
      return {
        kind: 'fetch_error',
        directory: 'zz-sample-reader',
        url: 'https://example.test',
      };
    };

    const findings = await findStoppingReaders({
      today: '2027-08-01',
      horizonDays: 14,
      readers: [{ state: 'ZZ', key: 'zz-sample-reader', read: fakeReader }],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      finder: 'reader',
      day: stopOn,
      target: 'zz-sample-reader',
      state: 'ZZ',
    });
    // 2 boundary probes + <= 4 binary-search steps = <= 6 calls total.
    expect(calls).toBeLessThanOrEqual(6);

    // 15 days before: does not stop within the 14-day window.
    const earlier = await findStoppingReaders({
      today: '2027-07-31',
      horizonDays: 14,
      readers: [{ state: 'ZZ', key: 'zz-sample-reader', read: fakeReader }],
    });
    expect(earlier).toEqual([]);
  });

  it('ignores comment lines and readOn metadata timestamps in source line scans', () => {
    const findings = findTypedDateLines({
      today: '2027-09-01',
      horizonDays: 14,
      files: [
        {
          path: 'pipeline/sources/state-local-rosters/zz-meta.ts',
          content: [
            "// Review by '2027-09-10' in comment",
            "  readOn: '2027-09-05',",
            "  checked_on: '2027-09-06',",
            "  const realStop = '2027-09-12';",
          ].join('\n'),
        },
      ],
    });
    expect(findings.map((f) => [f.day, f.target])).toEqual([
      ['2027-09-12', 'pipeline/sources/state-local-rosters/zz-meta.ts'],
    ]);
    expect(addIsoDays('2027-09-01', 14)).toBe('2027-09-15');
  });
});
