import { isAbsolute } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RUNS,
  FAILURE_REASON_MAX,
  LIGHTHOUSE_TARGETS,
  LIGHTHOUSE_THROTTLING,
  MAX_ATTEMPTS,
  TRACE_ERROR_CODES,
  UNNAMED_LCP,
  UsageError,
  buildRecord,
  cdnInputFor,
  cdnShare,
  failureReason,
  isHeroElement,
  isLcpNamed,
  isTraceError,
  lighthouseCliArgs,
  median,
  parseLighthouseArgs,
  readRunMetrics,
  runWithAttempts,
  splitRecord,
  tracePathOf,
} from './lighthouse-record.ts';
import type {
  AttemptOutcome,
  FailedAttempt,
  LighthouseArgs,
  LighthouseRecord,
  RunMetrics,
  RunResult,
} from './lighthouse-record.ts';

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
  serverResponseMs?: number;
  layoutShifts?: readonly unknown[];
  runtimeError?: { code: string; message: string };
  formFactor?: string;
  throttlingMethod?: string;
  rttMs?: number;
};

/** When the largest paint of the fixtures was observed, in the trace's microseconds. */
const LCP_TS = 978_691_446_892;
const HERO_IMAGE = 'http://localhost:8080/og/office/0f5a1e29.webp';

type PaintFixture = {
  ts?: number;
  nodeId?: number;
  nodeName?: string;
  imageUrl?: string;
  frame?: string;
};

/** The events Chrome writes for one paint candidate; an image has a second event with its address. */
function paintEvents(paint: PaintFixture): unknown[] {
  const { ts = LCP_TS, nodeId = 6, nodeName, imageUrl, frame = 'MAIN' } = paint;
  const size = 93_840;
  const candidate = {
    name: 'largestContentfulPaint::Candidate',
    ts,
    args: { frame, data: { nodeId, nodeName, size, isMainFrame: true } },
  };
  return imageUrl === undefined
    ? [candidate]
    : [
        {
          name: 'LargestImagePaint::Candidate',
          ts: ts - 40,
          args: { frame, data: { DOMNodeId: nodeId, imageUrl, size } },
        },
        candidate,
      ];
}

/** A small trace: events that are not paints, and the given candidates. */
function traceFixture(...paints: PaintFixture[]): unknown {
  return {
    traceEvents: [
      { name: 'navigationStart', ts: LCP_TS - 112_891, args: { frame: 'MAIN' } },
      { name: 'RunTask', ts: LCP_TS },
      ...paints.flatMap(paintEvents),
    ],
  };
}

/** A small inline Lighthouse result built for these tests, never a saved report. */
function lighthouseReportFixture(options: FixtureOptions = {}): Record<string, unknown> {
  const audits: Record<string, unknown> = {};
  const lcp = options.lcp === undefined ? 1840.2 : options.lcp;
  const cls = options.cls === undefined ? 0.012 : options.cls;
  if (lcp !== null) {
    audits['largest-contentful-paint'] = { id: 'largest-contentful-paint', numericValue: lcp };
  }
  audits.metrics = {
    id: 'metrics',
    details: {
      type: 'debugdata',
      items: [{ observedLargestContentfulPaintTs: LCP_TS }, { lcpInvalidated: false }],
    },
  };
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
  if (options.serverResponseMs !== undefined) {
    audits['server-response-time'] = {
      id: 'server-response-time',
      numericValue: options.serverResponseMs,
    };
  }
  if (options.layoutShifts !== undefined) {
    audits['layout-shifts'] = {
      id: 'layout-shifts',
      details: { type: 'table', headings: [], items: options.layoutShifts },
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

  it('parses --cls-out', () => {
    const { clsOut } = parseLighthouseArgs([...argv(), '--cls-out', 'c.json']);
    expect(clsOut !== null && isAbsolute(clsOut)).toBe(true);
    expect(clsOut?.endsWith('c.json')).toBe(true);
    expect(parseLighthouseArgs(argv()).clsOut).toBeNull();
    for (const same of ['x.json', './x.json']) {
      expect(usageError([...argv(), '--cls-out', same]).message).toContain('--cls-out');
    }
    expect(usageError([...argv(), '--cls-out=']).message).toContain('--cls-out');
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
    expect(usageError([...argv(), '--lcp-out', 'y.json']).message).toContain('--lcp-out');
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
  it('the trace is beside the report', () => {
    expect(tracePathOf('/tmp/a.b/report.json')).toBe('/tmp/a.b/report-0.trace.json');
  });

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
      '--save-assets',
      '--chrome-flags=--headless --disable-dev-shm-usage',
    ]);
    const sandboxless = lighthouseCliArgs('http://x/office/a', '/tmp/o.json', { noSandbox: true });
    expect(sandboxless).toHaveLength(14);
    expect(sandboxless.at(-1)).toBe(
      '--chrome-flags=--headless --disable-dev-shm-usage --no-sandbox',
    );
  });
});

describe('readRunMetrics', () => {
  it('reads the two metrics and the element', () => {
    const metrics = readRunMetrics(lighthouseReportFixture(), null);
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
    expect(readRunMetrics(report, null).lcpElement).toEqual({
      selector: 'div#os-hero > h1',
      snippet: '<h1 class="os-hero__title">',
    });
  });

  it('reads the server response time and the shifts', () => {
    const metrics = readRunMetrics(
      lighthouseReportFixture({
        serverResponseMs: 120,
        layoutShifts: [{ node: { selector: 'div#os-hero' }, score: 0.04 }, { score: 'x' }],
      }),
      null,
    );
    expect(metrics.serverResponseMs).toBe(120);
    expect(metrics.layoutShifts).toEqual([{ selector: 'div#os-hero', score: 0.04 }]);
    const without = readRunMetrics(lighthouseReportFixture(), null);
    expect(without.serverResponseMs).toBeNull();
    expect(without.layoutShifts).toEqual([]);
  });

  it('a shift whose element is not known keeps its score', () => {
    const layoutShifts = [
      { score: 0.02 },
      { node: { type: 'text', value: 'not found' }, score: 0.01 },
    ];
    expect(readRunMetrics(lighthouseReportFixture({ layoutShifts }), null).layoutShifts).toEqual([
      { selector: null, score: 0.02 },
      { selector: null, score: 0.01 },
    ]);
  });

  it('a report without the element gives a null element', () => {
    expect(readRunMetrics(lighthouseReportFixture({ node: null }), null).lcpElement).toBeNull();
  });

  it('a node without strings gives null parts', () => {
    expect(readRunMetrics(lighthouseReportFixture({ node: {} }), null).lcpElement).toEqual({
      selector: null,
      snippet: null,
    });
  });

  it('refuses a report with a runtime error', () => {
    expect(() =>
      readRunMetrics(
        lighthouseReportFixture({ runtimeError: { code: 'NO_FCP', message: 'no paint' } }),
        null,
      ),
    ).toThrow(/NO_FCP/);
  });

  it('refuses desktop', () => {
    expect(() => readRunMetrics(lighthouseReportFixture({ formFactor: 'desktop' }), null)).toThrow(
      /mobile/,
    );
  });

  it('refuses devtools throttling', () => {
    expect(() =>
      readRunMetrics(lighthouseReportFixture({ throttlingMethod: 'devtools' }), null),
    ).toThrow(/simulated/);
  });

  it('refuses other throttling numbers', () => {
    expect(() => readRunMetrics(lighthouseReportFixture({ rttMs: 40 }), null)).toThrow(
      /throttling/,
    );
  });

  it('refuses a report without a metric', () => {
    expect(() => readRunMetrics(lighthouseReportFixture({ lcp: null }), null)).toThrow(
      /largest-contentful-paint/,
    );
    expect(() => readRunMetrics(lighthouseReportFixture({ cls: null }), null)).toThrow(
      /cumulative-layout-shift/,
    );
  });

  it('refuses something that is not a report', () => {
    expect(() => readRunMetrics({}, null)).toThrow(/not a Lighthouse result/);
  });
});

describe('the largest paint in the trace', () => {
  /** A run whose element Lighthouse could not find after the load. */
  function dropped(trace: unknown): RunMetrics {
    const metrics = readRunMetrics(lighthouseReportFixture({ node: null }), trace);
    expect(metrics.lcpElement).toBeNull();
    return metrics;
  }

  it('names a text element the page has dropped by its class', () => {
    const metrics = dropped(traceFixture({ nodeName: "H1 class='os-hero__title'" }));
    expect(metrics.lcpPaint).toEqual({ nodeName: "H1 class='os-hero__title'", imageUrl: null });
    expect(isLcpNamed(metrics)).toBe(true);
  });

  it('names an image the page has dropped by its address, without the query', () => {
    const metrics = dropped(
      traceFixture({ nodeName: 'IMG', imageUrl: `${HERO_IMAGE}?format=share&v=abc` }),
    );
    expect(metrics.lcpPaint).toEqual({ nodeName: 'IMG', imageUrl: HERO_IMAGE });
    expect(isLcpNamed(metrics)).toBe(true);
  });

  it('is the candidate the report measured, not an earlier, later or other-node one', () => {
    const metrics = dropped(
      traceFixture(
        { ts: LCP_TS - 5000, nodeId: 4, nodeName: 'IMG', imageUrl: 'http://localhost/early.png' },
        { nodeId: 6, nodeName: "P class='app'" },
        { ts: LCP_TS + 5000, nodeId: 9, nodeName: 'IMG', imageUrl: 'http://localhost/late.png' },
        { ts: LCP_TS + 9000, nodeName: 'IMG', imageUrl: HERO_IMAGE, frame: 'OTHER' },
      ),
    );
    expect(metrics.lcpPaint).toEqual({ nodeName: "P class='app'", imageUrl: null });
  });

  it('is null without a trace, a trace of another shape or a candidate at that time', () => {
    for (const trace of [null, [], { traceEvents: {} }, traceFixture()]) {
      expect(dropped(trace).lcpPaint).toBeNull();
    }
    const other = dropped(traceFixture({ ts: LCP_TS + 1, nodeName: "H1 class='os-hero__title'" }));
    expect(other.lcpPaint).toBeNull();
    expect(isLcpNamed(other)).toBe(false);
  });

  it('a tag alone, or an image that is not on http, names no element', () => {
    expect(isLcpNamed(dropped(traceFixture({ nodeName: 'DD' })))).toBe(false);
    const inline = dropped(
      traceFixture({ nodeName: 'IMG', imageUrl: 'data:image/png;base64,AAAA' }),
    );
    expect(inline.lcpPaint).toEqual({ nodeName: 'IMG', imageUrl: null });
    expect(isLcpNamed(inline)).toBe(false);
  });

  it('an element Lighthouse found is named without the trace; one with no text is not', () => {
    expect(isLcpNamed(readRunMetrics(lighthouseReportFixture(), null))).toBe(true);
    expect(isLcpNamed(readRunMetrics(lighthouseReportFixture({ node: {} }), null))).toBe(false);
  });
});

describe('isTraceError', () => {
  function runtimeError(code: string): string {
    return (
      'Runtime error encountered: Something went wrong with recording the trace over your page ' +
      `load. Please run Lighthouse again. (${code})\n`
    );
  }

  it.each(TRACE_ERROR_CODES)('is true for %s, with or without a stack after it', (code) => {
    expect(isTraceError(1, runtimeError(code))).toBe(true);
    expect(
      isTraceError(
        1,
        `${runtimeError(code)}LighthouseError: ${code}\n    at Object.run (x.js:1:1)`,
      ),
    ).toBe(true);
  });

  it.each([
    'NO_FCP',
    'NO_LCP',
    'NO_DCL',
    'ERRORED_DOCUMENT_REQUEST',
    'FAILED_DOCUMENT_REQUEST',
    'PAGE_HUNG',
    'TARGET_CRASHED',
    'PROTOCOL_TIMEOUT',
  ])('is false for %s', (code) => {
    expect(isTraceError(1, runtimeError(code))).toBe(false);
  });

  it('is false for another exit code, no output or a code that is not the error', () => {
    expect(isTraceError(null, runtimeError('NO_NAVSTART'))).toBe(false);
    expect(isTraceError(67, runtimeError('NO_NAVSTART'))).toBe(false);
    expect(isTraceError(1, '')).toBe(false);
    expect(isTraceError(1, 'Unable to connect to Chrome')).toBe(false);
    expect(
      isTraceError(1, 'Runtime error encountered: http://localhost/(NO_NAVSTART) did not load'),
    ).toBe(false);
  });
});

describe('runWithAttempts', () => {
  const named = readRunMetrics(lighthouseReportFixture(), null);
  const unnamed: RunMetrics = { ...named, lcpElement: null, lcpPaint: null };
  const traceError: AttemptOutcome = { kind: 'failed', reason: '(NO_NAVSTART)', repeat: true };
  const pageError: AttemptOutcome = { kind: 'failed', reason: '(NO_FCP)', repeat: false };

  function measured(metrics: RunMetrics): AttemptOutcome {
    return { kind: 'metrics', metrics };
  }

  /** Runs with these outcomes in order; an attempt past the last one throws. */
  async function attempts(...outcomes: AttemptOutcome[]) {
    const seen: number[] = [];
    const result = await runWithAttempts((attempt) => {
      seen.push(attempt);
      const outcome = outcomes[attempt - 1];
      if (outcome === undefined) {
        throw new Error('one attempt too many');
      }
      return Promise.resolve(outcome);
    });
    return { ...result, seen };
  }

  it('a usable first result is the run, however slow, and is not repeated', async () => {
    const slow = { ...named, lcpMs: 9000, cls: 0.4 };
    expect(await attempts(measured(slow))).toEqual({
      metrics: slow,
      failedAttempts: [],
      seen: [1],
    });
  });

  it('repeats a trace error and keeps every failed attempt', async () => {
    const result = await attempts(traceError, traceError, measured(named));
    expect(result.metrics).toBe(named);
    expect(result.failedAttempts).toEqual([
      { attempt: 1, reason: '(NO_NAVSTART)', lcpMs: null, cls: null },
      { attempt: 2, reason: '(NO_NAVSTART)', lcpMs: null, cls: null },
    ]);
  });

  it('gives up after the last attempt', async () => {
    const result = await attempts(traceError, traceError, traceError);
    expect(result.metrics).toBeNull();
    expect(result.seen).toHaveLength(MAX_ATTEMPTS);
    expect(result.failedAttempts).toHaveLength(MAX_ATTEMPTS);
  });

  it('does not repeat any other failure, also after a trace error', async () => {
    expect((await attempts(pageError)).metrics).toBeNull();
    const result = await attempts(traceError, pageError);
    expect(result.metrics).toBeNull();
    expect(result.failedAttempts.map((failed) => failed.reason)).toEqual([
      '(NO_NAVSTART)',
      '(NO_FCP)',
    ]);
  });

  it('repeats a result whose element nothing names, and keeps its numbers', async () => {
    const result = await attempts(measured(unnamed), measured(named));
    expect(result.metrics).toBe(named);
    expect(result.failedAttempts).toEqual([
      { attempt: 1, reason: UNNAMED_LCP, lcpMs: 1840.2, cls: 0.012 },
    ]);
    expect(
      (await attempts(...Array<AttemptOutcome>(3).fill(measured(unnamed)))).metrics,
    ).toBeNull();
  });

  it('a result over a target counts even with no named element', async () => {
    for (const over of [
      { ...unnamed, lcpMs: LIGHTHOUSE_TARGETS.lcpMs },
      { ...unnamed, cls: LIGHTHOUSE_TARGETS.cls },
    ]) {
      expect((await attempts(measured(over))).metrics).toBe(over);
    }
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
    clsOut: null,
    paths: ['/office/a', '/u/test_user'],
    runs: 5,
    environment: 'ci',
  };

  const traceFailure: FailedAttempt = {
    attempt: 1,
    reason: 'exit code 1: (NO_NAVSTART)',
    lcpMs: null,
    cls: null,
  };
  const failedRun: RunResult = {
    metrics: null,
    failedAttempts: [traceFailure, { ...traceFailure, attempt: 2, reason: 'exit code 1' }],
  };

  function run(lcpMs: number, cls: number, failedAttempts: FailedAttempt[] = []): RunResult {
    return {
      metrics: { ...readRunMetrics(lighthouseReportFixture(), null), lcpMs, cls },
      failedAttempts,
    };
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
            run(2100, 0.01, [traceFailure]),
            run(2600, 0.02),
            run(2300, 0.03),
            run(2450, 0.04),
            run(2200, 0.05),
          ],
        },
        {
          path: '/u/test_user',
          runs: [run(3000, 0.1), run(3100, 0.1), failedRun, run(2900, 0.05), run(2800, 0.2)],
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
      'layoutShifts',
      'lcpElement',
      'lcpMs',
      'lcpPaint',
      'serverResponseMs',
    ]);
    // A run a later attempt completed is not a failed run, and its failed attempt is recorded.
    expect(office?.failedRuns).toEqual([]);
    expect(office?.failedAttempts).toEqual([{ run: 1, ...traceFailure }]);

    expect(user?.runs).toHaveLength(4);
    expect(user?.failedRuns).toEqual([{ run: 3, reason: 'exit code 1' }]);
    expect(user?.failedAttempts.map(({ run: of, attempt }) => [of, attempt])).toEqual([
      [3, 1],
      [3, 2],
    ]);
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
      results: [{ path: '/office/a', runs: [failedRun] }],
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

  it('is complete when no page has a failed run, also when an attempt was repeated', () => {
    const record = buildRecord({
      args,
      date: '2027-01-15T15:00:00.000Z',
      gitSha: null,
      hostPlatform: 'linux/x64',
      hostCpu: null,
      results: [{ path: '/office/a', runs: [run(1000, 0, [traceFailure])] }],
    });
    expect(record.complete).toBe(true);
  });
});

describe('the CDN input', () => {
  it('share of the paint', () => {
    expect(cdnShare(300, 2000)).toBe(0.15);
    expect(cdnShare(100, 1500)).toBe(0.067);
    expect(() => cdnShare(300, 0)).toThrow();
  });

  it('hero detection', () => {
    expect(
      isHeroElement({
        selector: 'div#os-hero > picture.os-hero__media > img',
        snippet: null,
      }),
    ).toBe(true);
    expect(isHeroElement({ selector: null, snippet: '<h1 class="os-hero__title">' })).toBe(true);
    expect(isHeroElement({ selector: 'div.css-view-1', snippet: '<div class="css-view-1">' })).toBe(
      false,
    );
    expect(isHeroElement(null)).toBe(false);
  });
});

describe('splitRecord', () => {
  const failedRun: RunResult = {
    metrics: null,
    failedAttempts: [{ attempt: 1, reason: 'exit code 1', lcpMs: null, cls: null }],
  };

  function run(lcpMs: number, overrides: Partial<RunMetrics> = {}): RunResult {
    return {
      metrics: { ...readRunMetrics(lighthouseReportFixture(), null), lcpMs, ...overrides },
      failedAttempts: [],
    };
  }

  function recordOf(pages: Record<string, RunResult[]>): LighthouseRecord {
    const results = Object.entries(pages).map(([path, runs]) => ({ path, runs }));
    return buildRecord({
      args: {
        baseUrl: 'http://localhost:8080',
        out: '/tmp/lcp.json',
        clsOut: '/tmp/cls.json',
        paths: results.map(({ path }) => path),
        runs: 5,
        environment: 'local',
      },
      date: '2027-01-15T15:00:00.000Z',
      gitSha: 'a'.repeat(40),
      hostPlatform: 'linux/x64',
      hostCpu: 'fixture cpu',
      results,
    });
  }

  it('cdn input per page', () => {
    const [page] = recordOf({
      '/office/a': [
        run(1000, { serverResponseMs: 100 }),
        run(2000, { serverResponseMs: null, lcpElement: null }),
        run(1500, { serverResponseMs: 300 }),
      ],
    }).pages;
    if (page === undefined) {
      throw new Error('the record has no page');
    }
    expect(cdnInputFor(page)).toEqual({
      serverResponseMs: [100, null, 300],
      shareOfLcp: [0.1, null, 0.2],
      medianShare: 0.15,
      lcpElementIsHero: [true, false, true],
    });
    expect(cdnInputFor({ ...page, runs: [] }).medianShare).toBeNull();
  });

  it('splits the record', () => {
    const shifts = [{ selector: 'div#os-hero', score: 0.02 }];
    const { lcp, cls } = splitRecord(
      recordOf({
        '/office/a': [2100, 2600, 2300, 2450, 2200].map((lcpMs) =>
          run(lcpMs, { cls: 0.02, layoutShifts: shifts }),
        ),
        '/office/b': [run(1000), run(1100), failedRun, run(1200), run(1300)],
      }),
    );
    expect(lcp.budget).toBe('BUD-public-lcp');
    expect(cls.budget).toBe('BUD-public-cls');
    for (const record of [lcp, cls]) {
      expect(record).toMatchObject({
        date: '2027-01-15T15:00:00.000Z',
        gitSha: 'a'.repeat(40),
        environment: 'local',
        lighthouseVersion: '13.9.1',
        baseUrl: 'http://localhost:8080',
        pages: ['/office/a', '/office/b'],
        sampleSize: 9,
        pass: false,
        failedRuns: [{ path: '/office/b', run: 3, reason: 'exit code 1' }],
      });
      expect(record.method).toBe(
        'Lighthouse mobile preset, simulated throttling (D-165): 150 ms RTT, 1638.4 kbps down, 750 kbps up, 4x CPU; 5 runs per page',
      );
      expect(record.statistic.kind).toBe('median per page');
    }
    expect(lcp.statistic.perPage).toEqual({ '/office/a': 2300, '/office/b': 1150 });
    expect(cls.statistic.perPage).toEqual({ '/office/a': 0.02, '/office/b': 0.012 });
    expect(lcp.target).toEqual({ lt: 2500, unit: 'ms' });
    expect(cls.target).toEqual({ lt: 0.1 });
    expect(lcp.samples[1]).toEqual({ path: '/office/a', run: 2, value: 2600 });
    expect(cls.samples[1]).toEqual({
      path: '/office/a',
      run: 2,
      value: 0.02,
      layoutShifts: shifts,
    });
    // A failed run keeps its number, so the runs after it keep theirs.
    expect(lcp.samples.filter(({ path }) => path === '/office/b').map((s) => s.run)).toEqual([
      1, 2, 4, 5,
    ]);
    expect(Object.keys(lcp.cdnInput ?? {})).toEqual(['/office/a', '/office/b']);
    expect(cls).not.toHaveProperty('cdnInput');
  });

  it('passes when every page is under both targets', () => {
    const { lcp, cls } = splitRecord(recordOf({ '/office/a': [run(1000)] }));
    expect([lcp.pass, cls.pass]).toEqual([true, true]);
  });

  it('a median at the target fails', () => {
    const { lcp, cls } = splitRecord(recordOf({ '/office/a': [run(2500, { cls: 0.1 })] }));
    expect(lcp.failedRuns).toEqual([]);
    expect(lcp.pass).toBe(false);
    expect(cls.pass).toBe(false);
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
