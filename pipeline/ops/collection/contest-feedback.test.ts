import { describe, expect, it } from 'vitest';
import type { StageMeta } from '../../lib/runner.ts';
import { resultRoutes } from './contest-feedback.ts';
const source = 'ct-sots-results';
const time = '2026-12-18T01:00:00Z';
function sample(mapped: number, contests = 28, status = 'loaded', dates = 4) {
  const detail = JSON.stringify({
    source,
    status,
    dates,
    contests,
    mapped,
    unmapped: contests - mapped,
    skipped: { tie: 0, too_many_candidates: 0 },
  });
  return {
    stage: 's07-results',
    state: 'CT',
    run_id: 'fixture',
    started_at: time,
    finished_at: time,
    git_sha: null,
    files: [],
    datasets: {},
    checks: [
      { name: 'results_export:CT', passed: true, detail },
      { name: 'results_export:CT:2022', passed: true, detail: '{}' },
      { name: 'results_export:CT:' + source, passed: true, detail },
    ],
  } satisfies StageMeta;
}
describe('export placement decisions', () => {
  it('distinguishes a working source with no matches, a reader error and a source that cannot be opened', () => {
    expect(resultRoutes('CT', null, [])).toEqual([]);
    expect(resultRoutes('CT', sample(0), [])).toMatchObject([
      { source, next: 'inspect-map', unmapped: 28 },
    ]);
    expect(resultRoutes('CT', sample(0, 0, 'robots', 0), [])[0]?.next).toBe('access-review');
    expect(resultRoutes('CT', sample(0, 0, 'none', 0), [])[0]?.next).toBe('find-export');
    expect(resultRoutes('CT', sample(28), [])[0]?.next).toBe('monitor');
    const meta: StageMeta = sample(2);
    for (const c of meta.checks) c.passed = false;
    expect(resultRoutes('CT', meta, [])[0]?.next).toBe('inspect-read');
  });
  it('reports movement without attributing coverage or counting repeated scans', () => {
    const previous = resultRoutes('CT', sample(0), []);
    const current = { ...sample(9), finished_at: '2026-12-18T02:00:00Z' };
    const rows = resultRoutes('CT', current, previous);
    expect(rows[0]?.movement).toBe('more-mapped');
    expect(resultRoutes('CT', current, rows)).toEqual(rows);
    expect(
      resultRoutes('CT', { ...sample(0), finished_at: '2026-12-18T03:00:00Z' }, rows)[0]?.movement,
    ).toBe('fewer-mapped');
    expect(
      resultRoutes('CT', { ...sample(7, 20), finished_at: '2026-12-18T04:00:00Z' }, rows)[0]
        ?.movement,
    ).toBe('changed-input');
    expect(() => resultRoutes('CT', sample(0), rows)).toThrow(/Older/);
  });
  it('rejects the wrong scope, duplicate counters and inconsistent totals', () => {
    const meta = sample(0);
    expect(() => resultRoutes('RI', meta, [])).toThrow(/scope/);
    expect(() =>
      resultRoutes('CT', { ...meta, checks: [...meta.checks, ...meta.checks] }, []),
    ).toThrow(/Inconsistent/);
    expect(() =>
      resultRoutes(
        'CT',
        {
          ...meta,
          checks: meta.checks.map((c) => ({
            ...c,
            detail: c.detail.replace('"unmapped":28', '"unmapped":3'),
          })),
        },
        [],
      ),
    ).toThrow(/Inconsistent/);
  });
});

it('keeps older checks readable and diagnoses only reconciled counts', () => {
  const meta = sample(5);
  const count = {
    empty: 5,
    writeInOnly: 18,
    unresolved: 0,
    magnitude: 0,
    turnout: 0,
    sharedKey: 0,
  };
  function diagnose(reasons: typeof count) {
    const checks = meta.checks.map((c) => ({
      ...c,
      detail: c.detail.replace('{"source"', '{"reasons":' + JSON.stringify(reasons) + ',"source"'),
    }));
    return resultRoutes('CT', { ...meta, checks }, [])[0];
  }
  expect(resultRoutes('CT', meta, [])[0]?.next).toBe('inspect-map');
  expect(diagnose(count)).toMatchObject({ next: 'check-candidate-evidence', reasons: count });
  expect(diagnose({ ...count, empty: 0, magnitude: 5 })?.next).toBe('verify-seats');
  expect(diagnose({ ...count, empty: 0, turnout: 5 })?.next).toBe('verify-turnout');
  expect(diagnose({ ...count, empty: 0, sharedKey: 5 })?.next).toBe('separate-contests');
  expect(diagnose({ ...count, empty: 0, unresolved: 5 })?.next).toBe('inspect-map');
  expect(() => diagnose({ ...count, empty: 4 })).toThrow(/Inconsistent/);
});
