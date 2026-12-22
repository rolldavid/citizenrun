import { isAbsolute } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RUNS,
  FAILURE_REASON_MAX,
  LIGHTHOUSE_TARGETS,
  LIGHTHOUSE_THROTTLING,
  UsageError,
  buildRecord,
  failureReason,
  lighthouseCliArgs,
  median,
  parseLighthouseArgs,
  readRunMetrics,
} from './lighthouse-record.ts';
import type { LighthouseArgs, RunMetrics } from './lighthouse-record.ts';

const REQUIRED = {
  '--base-url': 'http://localhost:8080/',
  '--paths': '/office/a,/c/b',
  '--out': 'x.json',
  '--environment': 'ci',
} as const;

function argv(overrides: Partial<Record<string, string | null>> = {}): string[] {
  const merged: Record<string, string | null> = { ...REQUIRED, ...overrides };
  return Object.entries(merged).flatMap(([flag, value]) => (value === null ? [] : [flag, value]));
}

function usageError(args: readonly string[]): UsageError {
  try {
    parseLighthouseArgs(args);
  } catch (error) {
    if (error instanceof UsageError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected a UsageError');
}

type FixtureOptions = {
  lcp?: number | null;
  cls?: number | null;
  node?: { selector?: string; snippet?: string } | null;
  runtimeError?: { code: string; message: string };
  formFactor?: string;
  throttlingMethod?: string;
  rttMs?: number;
};

/** A small inline Lighthouse result built for these tests, never a saved report. */
function lighthouseReportFixture(options: FixtureOptions = {}): Record<string, unknown> {
  const audits: Record<string, unknown> = {};
  const lcp = options.lcp === undefined ? 1840.2 : options.lcp;
  const cls = options.cls === undefined ? 0.012 : options.cls;
  if (lcp !== null) {
    audits['largest-contentful-paint'] = { id: 'largest-contentful-paint', numericValue: lcp };
  }
  if (cls !== null) {
    audits['cumulative-layout-shift'] = { id: 'cumulative-layout-shift', numericValue: cls };
  }
  const node =
    options.node === undefined
      ? { selector: 'div#os-hero > picture.os-hero__media > img', snippet: '<img ...>' }
      : options.node;
  if (node !== null) {
    audits['largest-contentful-paint-element'] = {
      id: 'largest-contentful-paint-element',
      details: {
        type: 'list',
        items: [
          { type: 'table', headings: [], items: [{ node: { type: 'node', ...node } }] },
          { type: 'table', headings: [], items: [{ phase: 'TTFB', timing: 300 }] },
        ],
      },
    };
  }
  return {
    lighthouseVersion: '13.9.1',
    ...(options.runtimeError === undefined ? {} : { runtimeError: options.runtimeError }),
    environment: { benchmarkIndex: 2100, hostUserAgent: 'fixture-agent' },
    configSettings: {
      formFactor: options.formFactor ?? 'mobile',
      throttlingMethod: options.throttlingMethod ?? 'simulate',
      throttling: {
        rttMs: options.rttMs ?? 150,
        throughputKbps: 1638.4,
        uploadThroughputKbps: 750,
        cpuSlowdownMultiplier: 4,
        requestLatencyMs: 562.5,
      },
      screenEmulation: { mobile: true, width: 412, height: 823, deviceScaleFactor: 1.75 },
    },
    audits,
  };
}

describe('parseLighthouseArgs', () => {
  it('parses every flag', () => {
    const args = parseLighthouseArgs([
      '--base-url',
      'http://localhost:8080/',
      '--paths',
      '/office/a,/c/b',
      '--out',
      'x.json',
      '--environment',
      'ci',
    ]);
    expect(args.baseUrl).toBe('http://localhost:8080');
    expect(args.paths).toEqual(['/office/a', '/c/b']);
    expect(args.runs).toBe(DEFAULT_RUNS);
    expect(args.runs).toBe(5);
    expect(isAbsolute(args.out)).toBe(true);
    expect(args.out.endsWith('x.json')).toBe(true);
    expect(args.environment).toBe('ci');
  });

  it('accepts flag=value', () => {
    expect(parseLighthouseArgs([...argv(), '--runs=3']).runs).toBe(3);
    expect(
      parseLighthouseArgs(argv({ '--environment': null }).concat('--environment=staging'))
        .environment,
    ).toBe('staging');
  });

  it.each(['--base-url', '--paths', '--out', '--environment'])(
    'rejects a missing required flag: %s',
    (flag) => {
      const error = usageError(argv({ [flag]: null }));
      expect(error.message).toContain(flag);
    },
  );

  it('rejects a path outside the four public routes', () => {
    for (const path of [
      '/settings',
      '/office/a/run',
      '/office/../x',
      '/office/a?b=1',
      'office/a',
      '/u/..',
    ]) {
      expect(usageError(argv({ '--paths': path })).message).toContain('--paths');
    }
    expect(parseLighthouseArgs(argv({ '--paths': '/u/test_user.one' })).paths).toEqual([
      '/u/test_user.one',
    ]);
    expect(
      parseLighthouseArgs(argv({ '--paths': '/p/0f5a1e29-0000-4000-8000-000000000001' })).paths,
    ).toHaveLength(1);
  });

  it('rejects more than ten paths and duplicates', () => {
    const eleven = Array.from({ length: 11 }, (_, i) => `/office/o${String(i)}`).join(',');
    expect(usageError(argv({ '--paths': eleven })).message).toContain('--paths');
    const ten = Array.from({ length: 10 }, (_, i) => `/office/o${String(i)}`).join(',');
    expect(parseLighthouseArgs(argv({ '--paths': ten })).paths).toHaveLength(10);
    expect(usageError(argv({ '--paths': '/office/a,/office/a' })).message).toContain('--paths');
  });

  it('rejects runs outside 1 to 10', () => {
    for (const runs of ['0', '11', '2.5', 'x']) {
      expect(usageError([...argv(), '--runs', runs]).message).toContain('--runs');
    }
    expect(parseLighthouseArgs([...argv(), '--runs', '1']).runs).toBe(1);
    expect(parseLighthouseArgs([...argv(), '--runs', '10']).runs).toBe(10);
  });

  it('rejects an unknown or repeated flag', () => {
    expect(usageError([...argv(), '--cls-out', 'y.json']).message).toContain('--cls-out');
    expect(usageError([...argv(), 'stray']).message).toContain('not a flag');
    expect(usageError([...argv(), '--out', 'y.json']).message).toContain('--out');
    expect(usageError([...argv(), '--runs', '2', '--runs=3']).message).toContain('--runs');
  });

  it('rejects a missing value', () => {
    expect(usageError(['--base-url']).message).toContain('--base-url');
    expect(usageError(['--base-url', '--out', 'x.json']).message).toContain('--base-url');
    expect(usageError([...argv(), '--runs=']).message).toContain('--runs');
  });

  it('rejects a bad environment', () => {
    expect(usageError(argv({ '--environment': 'production' })).message).toContain('--environment');
  });

  it('rejects a base URL with a path, query, credentials or another protocol', () => {
    for (const url of ['http://x/y', 'http://x/?q=1', 'http://u:p@x', 'ftp://x', 'not a url']) {
      expect(usageError(argv({ '--base-url': url })).message).toContain('--base-url');
    }
    expect(parseLighthouseArgs(argv({ '--base-url': 'https://example.test' })).baseUrl).toBe(
      'https://example.test',
    );
  });

  it('the error never repeats the value', () => {
    const value = 'http://secret.example.test/y';
    const error = usageError(argv({ '--base-url': value }));
    expect(error.message).toContain('--base-url');
    expect(error.message).not.toContain(value);
    expect(error.message).not.toContain('secret.example.test');
    const path = '/office/a?private=1';
    expect(usageError(argv({ '--paths': path })).message).not.toContain('private');
  });
});

describe('lighthouseCliArgs', () => {
  it('builds the CLI arguments in order', () => {
    expect(
      lighthouseCliArgs('http://localhost:8080/office/a', '/tmp/0-1.json', { noSandbox: false }),
    ).toEqual([
      'http://localhost:8080/office/a',
      '--output=json',
      '--output-path=/tmp/0-1.json',
      '--only-categories=performance',
      '--form-factor=mobile',
      '--throttling-method=simulate',
      '--throttling.rttMs=150',
      '--throttling.throughputKbps=1638.4',
      '--throttling.uploadThroughputKbps=750',
      '--throttling.cpuSlowdownMultiplier=4',
      '--no-enable-error-reporting',
      '--quiet',
      '--chrome-flags=--headless --disable-dev-shm-usage',
    ]);
    const sandboxless = lighthouseCliArgs('http://x/office/a', '/tmp/o.json', { noSandbox: true });
    expect(sandboxless).toHaveLength(13);
    expect(sandboxless.at(-1)).toBe(
      '--chrome-flags=--headless --disable-dev-shm-usage --no-sandbox',
    );
  });
});

describe('readRunMetrics', () => {
  it('reads the two metrics and the element', () => {
    const metrics = readRunMetrics(lighthouseReportFixture());
    expect(metrics.lcpMs).toBe(1840.2);
    expect(metrics.cls).toBe(0.012);
    expect(metrics.lcpElement).toEqual({
      selector: 'div#os-hero > picture.os-hero__media > img',
      snippet: '<img ...>',
    });
    expect(metrics.benchmarkIndex).toBe(2100);
    expect(metrics.lighthouseVersion).toBe('13.9.1');
    expect(metrics.hostUserAgent).toBe('fixture-agent');
    expect(metrics.screenEmulation).toEqual({
      mobile: true,
      width: 412,
      height: 823,
      deviceScaleFactor: 1.75,
    });
  });

  it('reads the element from the LCP breakdown insight of Lighthouse 13', () => {
    const report = lighthouseReportFixture({ node: null });
    (report.audits as Record<string, unknown>)['lcp-breakdown-insight'] = {
      id: 'lcp-breakdown-insight',
      details: {
        type: 'list',
        items: [
          { type: 'table', headings: [], items: [{ subpart: 'timeToFirstByte', duration: 600 }] },
          { type: 'node', selector: 'div#os-hero > h1', snippet: '<h1 class="os-hero__title">' },
        ],
      },
    };
    expect(readRunMetrics(report).lcpElement).toEqual({
      selector: 'div#os-hero > h1',
      snippet: '<h1 class="os-hero__title">',
    });
  });

  it('a report without the element gives a null element', () => {
    expect(readRunMetrics(lighthouseReportFixture({ node: null })).lcpElement).toBeNull();
  });

  it('a node without strings gives null parts', () => {
    expect(readRunMetrics(lighthouseReportFixture({ node: {} })).lcpElement).toEqual({
      selector: null,
      snippet: null,
    });
  });

  it('refuses a report with a runtime error', () => {
    expect(() =>
      readRunMetrics(
        lighthouseReportFixture({ runtimeError: { code: 'NO_FCP', message: 'no paint' } }),
      ),
    ).toThrow(/NO_FCP/);
  });

  it('refuses desktop', () => {
    expect(() => readRunMetrics(lighthouseReportFixture({ formFactor: 'desktop' }))).toThrow(
      /mobile/,
    );
  });

  it('refuses devtools throttling', () => {
    expect(() => readRunMetrics(lighthouseReportFixture({ throttlingMethod: 'devtools' }))).toThrow(
      /simulated/,
    );
  });

  it('refuses other throttling numbers', () => {
    expect(() => readRunMetrics(lighthouseReportFixture({ rttMs: 40 }))).toThrow(/throttling/);
  });

  it('refuses a report without a metric', () => {
    expect(() => readRunMetrics(lighthouseReportFixture({ lcp: null }))).toThrow(
      /largest-contentful-paint/,
    );
    expect(() => readRunMetrics(lighthouseReportFixture({ cls: null }))).toThrow(
      /cumulative-layout-shift/,
    );
  });

  it('refuses something that is not a report', () => {
    expect(() => readRunMetrics({})).toThrow(/not a Lighthouse result/);
  });
});

describe('median', () => {
  it('median of odd and even counts', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(() => median([])).toThrow();
  });

  it('does not reorder its input', () => {
    const values = [3, 1, 2];
    median(values);
    expect(values).toEqual([3, 1, 2]);
  });
});

describe('buildRecord', () => {
  const args: LighthouseArgs = {
    baseUrl: 'http://localhost:8080',
    out: '/tmp/lh.json',
    paths: ['/office/a', '/u/test_user'],
    runs: 5,
    environment: 'ci',
  };

  function run(lcpMs: number, cls: number): RunMetrics {
    return { ...readRunMetrics(lighthouseReportFixture()), lcpMs, cls };
  }

  it('builds the record', () => {
    const record = buildRecord({
      args,
      date: '2027-01-15T15:00:00.000Z',
      gitSha: 'a'.repeat(40),
      hostPlatform: 'linux/x64',
      hostCpu: 'fixture cpu',
      results: [
        {
          path: '/office/a',
          runs: [
            run(2100, 0.01),
            run(2600, 0.02),
            run(2300, 0.03),
            run(2450, 0.04),
            run(2200, 0.05),
          ],
          failedRuns: [],
        },
        {
          path: '/u/test_user',
          runs: [run(3000, 0.1), run(3100, 0.1), run(2900, 0.05), run(2800, 0.2)],
          failedRuns: [{ run: 3, reason: 'exit code 1' }],
        },
      ],
    });
    expect(record.kind).toBe('lighthouse');
    expect(record.budgets).toEqual(['BUD-public-lcp', 'BUD-public-cls']);
    expect(record.targets).toEqual(LIGHTHOUSE_TARGETS);
    expect(record.targets).toEqual({ lcpMs: 2500, cls: 0.1 });
    expect(record.settings).toEqual({
      formFactor: 'mobile',
      throttlingMethod: 'simulate',
      throttling: LIGHTHOUSE_THROTTLING,
    });
    expect(record.statistic).toBe('median');
    expect(record.runsPerPage).toBe(5);
    expect(record.environment).toBe('ci');
    expect(record.baseUrl).toBe('http://localhost:8080');
    expect(record.device).toEqual({
      kind: 'lighthouse-simulated-mobile',
      screenEmulation: { mobile: true, width: 412, height: 823, deviceScaleFactor: 1.75 },
      hostPlatform: 'linux/x64',
      hostCpu: 'fixture cpu',
    });
    expect(record.tool).toEqual({
      name: 'lighthouse',
      version: '13.9.1',
      hostUserAgent: 'fixture-agent',
    });

    const [office, user] = record.pages;
    expect(office?.medianLcpMs).toBe(2300);
    expect(office?.lcpUnderTarget).toBe(true);
    expect(office?.medianCls).toBe(0.03);
    expect(office?.clsUnderTarget).toBe(true);
    expect(office?.runs).toHaveLength(5);
    expect(Object.keys(office?.runs[0] ?? {}).sort()).toEqual([
      'benchmarkIndex',
      'cls',
      'lcpElement',
      'lcpMs',
    ]);

    expect(user?.runs).toHaveLength(4);
    expect(user?.failedRuns).toEqual([{ run: 3, reason: 'exit code 1' }]);
    expect(user?.medianLcpMs).toBe(2950);
    expect(user?.lcpUnderTarget).toBe(false);
    // Exactly 0.1 is not under 0.1.
    expect(user?.medianCls).toBe(0.1);
    expect(user?.clsUnderTarget).toBe(false);
    expect(record.complete).toBe(false);
  });

  it('a page with no successful run has null medians, and no run gives null tool facts', () => {
    const record = buildRecord({
      args,
      date: '2027-01-15T15:00:00.000Z',
      gitSha: null,
      hostPlatform: 'darwin/arm64',
      hostCpu: null,
      results: [{ path: '/office/a', runs: [], failedRuns: [{ run: 1, reason: 'exit code 1' }] }],
    });
    expect(record.pages[0]).toMatchObject({
      medianLcpMs: null,
      medianCls: null,
      lcpUnderTarget: null,
      clsUnderTarget: null,
    });
    expect(record.tool.version).toBeNull();
    expect(record.tool.hostUserAgent).toBeNull();
    expect(record.device.screenEmulation).toBeNull();
    expect(record.complete).toBe(false);
  });

  it('is complete when no page has a failed run', () => {
    const record = buildRecord({
      args,
      date: '2027-01-15T15:00:00.000Z',
      gitSha: null,
      hostPlatform: 'linux/x64',
      hostCpu: null,
      results: [{ path: '/office/a', runs: [run(1000, 0)], failedRuns: [] }],
    });
    expect(record.complete).toBe(true);
  });
});

describe('failureReason', () => {
  const ESC = String.fromCharCode(27);

  it('is what failed alone when Lighthouse wrote nothing', () => {
    expect(failureReason('exit code 1', '')).toBe('exit code 1');
    expect(failureReason('exit code 1', ' \n ')).toBe('exit code 1');
  });

  it('keeps the end of the error output, without colors, directories or line breaks', () => {
    const output =
      `${ESC}[31mRuntime error encountered:${ESC}[39m The page did not paint any content.\n` +
      '    at Object.run (/home/runner/work/app/node_modules/lighthouse/core/runner.js:120:11)\n' +
      '    at file:///Users/someone/project/node_modules/lighthouse/cli/bin.js:9:3\n' +
      '    while loading http://localhost:8080/office/x-y\n';
    expect(failureReason('exit code 1', output)).toBe(
      'exit code 1: Runtime error encountered: The page did not paint any content. ' +
        'at Object.run (runner.js:120:11) at bin.js:9:3 while loading http://localhost:8080/office/x-y',
    );
  });

  it('is cut to its limit from the end of the output', () => {
    const reason = failureReason('exit code 1', `${'a'.repeat(1000)} the last words`);
    expect(reason).toHaveLength(FAILURE_REASON_MAX);
    expect(reason.startsWith('exit code 1: ')).toBe(true);
    expect(reason.endsWith('the last words')).toBe(true);
  });
});
