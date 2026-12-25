// The record of TEST-perf-lighthouse: the runner's arguments, the Lighthouse command line of D-165's
// preset, the two metrics read from one report, the largest paint read from its trace, the rule for
// repeating a run, the combined record of BUD-public-lcp and BUD-public-cls, and that record split
// into one per budget. Pure: no I/O and no clock; scripts/perf/lighthouse.ts does the running.
import { resolve } from 'node:path';
import { z } from 'zod';

/** BUD-public-lcp and BUD-public-cls: under 2.5 s and under 0.1, each on the median of a page's runs. */
export const LIGHTHOUSE_TARGETS = { lcpMs: 2500, cls: 0.1 } as const;
/** D-165: Lighthouse's mobile preset with simulated throttling. 1.6 Mbps down is Lighthouse's own 1.6 × 1024 Kbps. */
export const LIGHTHOUSE_THROTTLING = {
  rttMs: 150,
  throughputKbps: 1638.4,
  uploadThroughputKbps: 750,
  cpuSlowdownMultiplier: 4,
} as const;
export const DEFAULT_RUNS = 5;
/** The most times one run is attempted. */
export const MAX_ATTEMPTS = 3;
export type PerfEnvironment = 'local' | 'staging' | 'ci';
export type LighthouseArgs = {
  baseUrl: string;
  out: string;
  /** Where BUD-public-cls's own record goes; null writes one combined record to `out`. */
  clsOut: string | null;
  paths: readonly string[];
  runs: number;
  environment: PerfEnvironment;
};

/** A bad argument; its message names the flag and never repeats a value. */
export class UsageError extends Error {}

const FLAGS = ['--base-url', '--out', '--cls-out', '--paths', '--runs', '--environment'] as const;
type Flag = (typeof FLAGS)[number];
const REQUIRED: readonly Flag[] = ['--base-url', '--out', '--paths', '--environment'];
const ENVIRONMENTS: readonly PerfEnvironment[] = ['local', 'staging', 'ci'];
/** The four public routes a path may name (03e L-route-classes). */
const PUBLIC_PATHS: readonly RegExp[] = [
  /^\/(office|c)\/[a-z0-9-]{1,120}$/,
  /^\/u\/[a-z0-9_.]{3,20}$/,
  /^\/p\/[0-9a-f-]{36}$/,
];
const MAX_PATHS = 10;
const MAX_RUNS = 10;

function isFlag(value: string): value is Flag {
  return (FLAGS as readonly string[]).includes(value);
}

function isEnvironment(value: string): value is PerfEnvironment {
  return (ENVIRONMENTS as readonly string[]).includes(value);
}

function parseBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new UsageError('--base-url is not a URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UsageError('--base-url must be an http: or https: URL');
  }
  if (url.username !== '' || url.password !== '') {
    throw new UsageError('--base-url must carry no credentials');
  }
  if (url.search !== '' || url.hash !== '' || value.includes('?') || value.includes('#')) {
    throw new UsageError('--base-url must carry no query or fragment');
  }
  if (url.pathname !== '/' && url.pathname !== '') {
    throw new UsageError('--base-url must be an origin with no path');
  }
  return url.origin;
}

function parsePaths(value: string): string[] {
  const paths = value.split(',');
  if (paths.length > MAX_PATHS) {
    throw new UsageError(`--paths takes at most ${String(MAX_PATHS)} paths`);
  }
  for (const path of paths) {
    if (!PUBLIC_PATHS.some((pattern) => pattern.test(path))) {
      throw new UsageError(
        '--paths holds a path that is not a public office, person, user or post page',
      );
    }
  }
  if (new Set(paths).size !== paths.length) {
    throw new UsageError('--paths holds a path twice');
  }
  return paths;
}

function parseRuns(value: string): number {
  if (!/^[0-9]+$/.test(value)) {
    throw new UsageError(`--runs must be a whole number from 1 to ${String(MAX_RUNS)}`);
  }
  const runs = Number(value);
  if (runs < 1 || runs > MAX_RUNS) {
    throw new UsageError(`--runs must be a whole number from 1 to ${String(MAX_RUNS)}`);
  }
  return runs;
}

/**
 * Parses the runner's arguments. Each flag takes its value as the next argument or after `=`;
 * --base-url, --out, --paths and --environment are required, --runs and --cls-out are optional.
 */
export function parseLighthouseArgs(argv: readonly string[]): LighthouseArgs {
  const values = new Map<Flag, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    const equals = arg.indexOf('=');
    const name = equals === -1 ? arg : arg.slice(0, equals);
    if (!isFlag(name)) {
      throw new UsageError(
        name.startsWith('--')
          ? `unknown flag: ${name}`
          : 'unknown argument: an argument that is not a flag',
      );
    }
    if (values.has(name)) {
      throw new UsageError(`${name} is given twice`);
    }
    let value: string | undefined;
    if (equals === -1) {
      value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new UsageError(`${name} needs a value`);
      }
      i += 1;
    } else {
      value = arg.slice(equals + 1);
    }
    if (value === '') {
      throw new UsageError(`${name} needs a value`);
    }
    values.set(name, value);
  }
  for (const flag of REQUIRED) {
    if (!values.has(flag)) {
      throw new UsageError(`${flag} is required`);
    }
  }
  const environment = values.get('--environment') ?? '';
  if (!isEnvironment(environment)) {
    throw new UsageError('--environment must be local, staging or ci');
  }
  const runs = values.get('--runs');
  const out = resolve(values.get('--out') ?? '');
  const clsValue = values.get('--cls-out');
  const clsOut = clsValue === undefined ? null : resolve(clsValue);
  if (clsOut === out) {
    throw new UsageError('--cls-out must name another file than --out');
  }
  return {
    baseUrl: parseBaseUrl(values.get('--base-url') ?? ''),
    out,
    clsOut,
    paths: parsePaths(values.get('--paths') ?? ''),
    runs: runs === undefined ? DEFAULT_RUNS : parseRuns(runs),
    environment,
  };
}

/**
 * The Lighthouse command line of D-165's preset for one run; screen emulation is the mobile default.
 * The trace is saved beside the report (tracePathOf) once the measurement is over.
 */
export function lighthouseCliArgs(
  url: string,
  outputPath: string,
  options: { noSandbox: boolean },
): string[] {
  const t = LIGHTHOUSE_THROTTLING;
  return [
    url,
    '--output=json',
    '--output-path=' + outputPath,
    '--only-categories=performance',
    '--form-factor=mobile',
    '--throttling-method=simulate',
    `--throttling.rttMs=${String(t.rttMs)}`,
    `--throttling.throughputKbps=${String(t.throughputKbps)}`,
    `--throttling.uploadThroughputKbps=${String(t.uploadThroughputKbps)}`,
    `--throttling.cpuSlowdownMultiplier=${String(t.cpuSlowdownMultiplier)}`,
    '--no-enable-error-reporting',
    '--quiet',
    '--save-assets',
    '--chrome-flags=--headless --disable-dev-shm-usage' +
      (options.noSandbox ? ' --no-sandbox' : ''),
  ];
}

/** Where Lighthouse's `--save-assets` writes the trace of the report at `outputPath`. */
export function tracePathOf(outputPath: string): string {
  return `${outputPath.replace(/\.json$/, '')}-0.trace.json`;
}

/**
 * The largest paint as Chrome's trace names it at the moment of the paint: the node's tag, id and
 * class, and the image it drew, without the query.
 */
export type LcpPaint = { nodeName: string | null; imageUrl: string | null };

export type RunMetrics = {
  lcpMs: number;
  cls: number;
  /** The element as Lighthouse finds it after the load; null when the page has dropped it by then. */
  lcpElement: { selector: string | null; snippet: string | null } | null;
  lcpPaint: LcpPaint | null;
  /** The observed time of the document request's response; null when the report does not give it. */
  serverResponseMs: number | null;
  /** The layout shifts Lighthouse lists, each with the element it moved the most. */
  layoutShifts: { selector: string | null; score: number }[];
  benchmarkIndex: number | null;
  lighthouseVersion: string;
  hostUserAgent: string | null;
  screenEmulation: { mobile: boolean; width: number; height: number; deviceScaleFactor: number };
};

const AuditSchema = z.looseObject({
  numericValue: z.number().optional(),
  details: z.unknown().optional(),
});
const ReportSchema = z.looseObject({
  lighthouseVersion: z.string(),
  runtimeError: z.looseObject({ code: z.string(), message: z.string() }).optional(),
  environment: z.looseObject({
    benchmarkIndex: z.number().optional(),
    hostUserAgent: z.string().optional(),
  }),
  configSettings: z.looseObject({
    formFactor: z.string(),
    throttlingMethod: z.string(),
    throttling: z.looseObject({
      rttMs: z.number(),
      throughputKbps: z.number(),
      cpuSlowdownMultiplier: z.number(),
    }),
    screenEmulation: z.looseObject({
      mobile: z.boolean(),
      width: z.number(),
      height: z.number(),
      deviceScaleFactor: z.number(),
    }),
  }),
  audits: z.record(z.string(), AuditSchema),
});

const NodeSchema = z.looseObject({
  selector: z.unknown().optional(),
  snippet: z.unknown().optional(),
});
const ElementDetailsSchema = z.looseObject({ items: z.array(z.unknown()) });
const TableSchema = z.looseObject({ items: z.array(z.unknown()) });
const NodeItemSchema = z.looseObject({ node: NodeSchema });

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** The node of the largest paint: the first table of the audit's details whose first row has a node. */
function lcpElementOf(details: unknown): RunMetrics['lcpElement'] {
  const list = ElementDetailsSchema.safeParse(details);
  if (!list.success) {
    return null;
  }
  const table = list.data.items
    .map((item) => TableSchema.safeParse(item))
    .find((parsed) => parsed.success);
  if (table?.data === undefined) {
    return null;
  }
  const row = NodeItemSchema.safeParse(table.data.items[0]);
  if (!row.success) {
    return null;
  }
  return {
    selector: stringOrNull(row.data.node.selector),
    snippet: stringOrNull(row.data.node.snippet),
  };
}

const ShiftItemSchema = z.looseObject({ node: z.unknown().optional(), score: z.number() });

/** The items of the `layout-shifts` audit that have a score. */
function layoutShiftsOf(details: unknown): RunMetrics['layoutShifts'] {
  const table = TableSchema.safeParse(details);
  if (!table.success) {
    return [];
  }
  return table.data.items.flatMap((item) => {
    const shift = ShiftItemSchema.safeParse(item);
    if (!shift.success) {
      return [];
    }
    const node = NodeSchema.safeParse(shift.data.node);
    return [
      {
        selector: node.success ? stringOrNull(node.data.selector) : null,
        score: shift.data.score,
      },
    ];
  });
}

const InsightNodeSchema = z.looseObject({
  type: z.literal('node'),
  selector: z.unknown().optional(),
  snippet: z.unknown().optional(),
});

/**
 * The node of the largest paint in Lighthouse 13, whose `lcp-breakdown-insight` replaces the
 * `largest-contentful-paint-element` audit: the first entry of its list details that is a node.
 */
function lcpInsightElementOf(details: unknown): RunMetrics['lcpElement'] {
  const list = ElementDetailsSchema.safeParse(details);
  if (!list.success) {
    return null;
  }
  for (const item of list.data.items) {
    const node = InsightNodeSchema.safeParse(item);
    if (node.success) {
      return {
        selector: stringOrNull(node.data.selector),
        snippet: stringOrNull(node.data.snippet),
      };
    }
  }
  return null;
}

const MetricsDetailsSchema = z.looseObject({
  items: z.tuple([z.looseObject({ observedLargestContentfulPaintTs: z.number() })], z.unknown()),
});
const TraceSchema = z.looseObject({ traceEvents: z.array(z.unknown()) });
const LcpCandidateSchema = z.looseObject({
  name: z.literal('largestContentfulPaint::Candidate'),
  ts: z.number(),
  args: z.looseObject({
    frame: z.string(),
    data: z.looseObject({
      nodeId: z.number().optional(),
      nodeName: z.string().optional(),
      size: z.number().optional(),
    }),
  }),
});
const ImageCandidateSchema = z.looseObject({
  name: z.literal('LargestImagePaint::Candidate'),
  ts: z.number(),
  args: z.looseObject({
    frame: z.string(),
    data: z.looseObject({
      DOMNodeId: z.number(),
      imageUrl: z.string(),
      size: z.number().optional(),
    }),
  }),
});

/** An http(s) image's address without its query, which may sign the request; null for any other. */
function imageAddress(value: string): string | null {
  if (!URL.canParse(value)) {
    return null;
  }
  const url = new URL(value);
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin + url.pathname : null;
}

/**
 * The largest paint in the trace: the candidate at the time the report says the largest paint was
 * observed, and the image painted for the same node, matched as Lighthouse matches it. Null when
 * the trace holds no such candidate.
 */
function lcpPaintOf(metricsDetails: unknown, trace: unknown): LcpPaint | null {
  const details = MetricsDetailsSchema.safeParse(metricsDetails);
  const parsed = TraceSchema.safeParse(trace);
  if (!details.success || !parsed.success) {
    return null;
  }
  const observedTs = details.data.items[0].observedLargestContentfulPaintTs;
  const { traceEvents } = parsed.data;
  const paint = traceEvents
    .map((event) => LcpCandidateSchema.safeParse(event).data)
    .find((event) => event?.ts === observedTs);
  if (paint === undefined) {
    return null;
  }
  const { frame, data } = paint.args;
  const image = traceEvents
    .flatMap((event) => ImageCandidateSchema.safeParse(event).data ?? [])
    .filter(
      ({ args }) =>
        args.frame === frame &&
        args.data.DOMNodeId === data.nodeId &&
        (data.size === undefined || args.data.size === data.size),
    )
    .sort((a, b) => b.ts - a.ts)[0];
  return {
    nodeName: data.nodeName ?? null,
    imageUrl: image === undefined ? null : imageAddress(image.args.data.imageUrl),
  };
}

/**
 * Whether a result says which element the largest paint was: Lighthouse found it, or the trace
 * gives its image, id or class. A tag alone (`DD`) names no one element.
 */
export function isLcpNamed({
  lcpElement,
  lcpPaint,
}: Pick<RunMetrics, 'lcpElement' | 'lcpPaint'>): boolean {
  return (
    (lcpElement?.selector ?? '') !== '' ||
    (lcpElement?.snippet ?? '') !== '' ||
    (lcpPaint?.imageUrl ?? null) !== null ||
    / (?:id|class)='[^']/.test(lcpPaint?.nodeName ?? '')
  );
}

/**
 * Reads one report's two metrics, and the largest paint from the trace of the same run; throws,
 * naming the reason, when the report is not D-165's preset.
 */
export function readRunMetrics(report: unknown, trace: unknown): RunMetrics {
  const parsed = ReportSchema.safeParse(report);
  if (!parsed.success) {
    throw new Error('the report is not a Lighthouse result');
  }
  const { data } = parsed;
  if (data.runtimeError !== undefined) {
    throw new Error(`the run failed: ${data.runtimeError.code}`);
  }
  const settings = data.configSettings;
  if (settings.formFactor !== 'mobile') {
    throw new Error('the report was not run with the mobile form factor');
  }
  if (settings.throttlingMethod !== 'simulate') {
    throw new Error('the report was not run with simulated throttling');
  }
  const { rttMs, throughputKbps, cpuSlowdownMultiplier } = settings.throttling;
  if (
    rttMs !== LIGHTHOUSE_THROTTLING.rttMs ||
    throughputKbps !== LIGHTHOUSE_THROTTLING.throughputKbps ||
    cpuSlowdownMultiplier !== LIGHTHOUSE_THROTTLING.cpuSlowdownMultiplier
  ) {
    throw new Error('the report was run with other throttling numbers');
  }
  const lcpMs = data.audits['largest-contentful-paint']?.numericValue;
  if (lcpMs === undefined) {
    throw new Error('the report has no largest-contentful-paint value');
  }
  const cls = data.audits['cumulative-layout-shift']?.numericValue;
  if (cls === undefined) {
    throw new Error('the report has no cumulative-layout-shift value');
  }
  const { mobile, width, height, deviceScaleFactor } = settings.screenEmulation;
  return {
    lcpMs,
    cls,
    lcpElement:
      lcpElementOf(data.audits['largest-contentful-paint-element']?.details) ??
      lcpInsightElementOf(data.audits['lcp-breakdown-insight']?.details),
    lcpPaint: lcpPaintOf(data.audits.metrics?.details, trace),
    serverResponseMs: data.audits['server-response-time']?.numericValue ?? null,
    layoutShifts: layoutShiftsOf(data.audits['layout-shifts']?.details),
    benchmarkIndex: data.environment.benchmarkIndex ?? null,
    lighthouseVersion: data.lighthouseVersion,
    hostUserAgent: data.environment.hostUserAgent ?? null,
    screenEmulation: { mobile, width, height, deviceScaleFactor },
  };
}

/** The longest reason a failed run's entry holds. */
export const FAILURE_REASON_MAX = 300;
/** The most of the Lighthouse CLI's error output a run keeps for its reason. */
export const ERROR_OUTPUT_KEEP = 4_000;

/** A terminal color code: the escape character, then `[`, digits and semicolons, then `m`. */
const COLOR_CODE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
/**
 * The directories of an absolute file path, which name the machine; the file name stays. A URL's
 * path follows a host or a scheme, and is kept.
 */
const DIRECTORIES = /(?<![\w:/])(?:[A-Za-z]:)?(?:[/\\][\w.@+~-]+)+[/\\]/g;
const FILE_SCHEME = /file:\/\//g;

/**
 * A failed run's reason: what failed, then the end of the Lighthouse CLI's error output when it
 * wrote any, with color codes and directories removed and white space collapsed, cut to
 * FAILURE_REASON_MAX characters by keeping the end of the output.
 */
export function failureReason(failure: string, errorOutput: string): string {
  const tail = errorOutput
    .replace(COLOR_CODE, '')
    .replace(FILE_SCHEME, '')
    .replace(DIRECTORIES, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (tail === '') {
    return failure.slice(0, FAILURE_REASON_MAX);
  }
  const head = `${failure}: `;
  const room = FAILURE_REASON_MAX - head.length;
  return room <= 0 ? head.slice(0, FAILURE_REASON_MAX) : head + tail.slice(-room);
}

/**
 * The Lighthouse errors that mean the trace itself was not recorded: the ones its trace processor
 * throws when the trace lacks the tracing start, the navigation start or the first request. Its
 * other errors, NO_FCP among them, can be the page's own fault.
 */
export const TRACE_ERROR_CODES = [
  'NO_TRACING_STARTED',
  'NO_NAVSTART',
  'NO_RESOURCE_REQUEST',
] as const;
const TRACE_ERROR = new RegExp(
  `^Runtime error encountered: .*\\((?:${TRACE_ERROR_CODES.join('|')})\\)\\s*$`,
  'm',
);

/** Whether the Lighthouse CLI stopped on a trace it could not record, by its exit code and error output. */
export function isTraceError(exitCode: number | null, errorOutput: string): boolean {
  return exitCode === 1 && TRACE_ERROR.test(errorOutput.replace(COLOR_CODE, ''));
}

/** What one attempt at a run gave: its metrics, or why it failed and whether to repeat it. */
export type AttemptOutcome =
  { kind: 'metrics'; metrics: RunMetrics } | { kind: 'failed'; reason: string; repeat: boolean };
/** An attempt that gave no usable result, with the numbers it measured, if it did. */
export type FailedAttempt = {
  attempt: number;
  reason: string;
  lcpMs: number | null;
  cls: number | null;
};
/** One run: the first usable result, or null with the last attempt's reason. */
export type RunResult = { metrics: RunMetrics | null; failedAttempts: FailedAttempt[] };

export const UNNAMED_LCP = 'neither the report nor the trace names the largest paint element';

/**
 * Makes one run, at most MAX_ATTEMPTS times. The first usable result counts, whatever its numbers.
 * An attempt is repeated only when the trace was not recorded, or when nothing names the largest
 * paint's element and both numbers are under their targets: a result over a target always counts,
 * so repeating never replaces a slow result with a faster one.
 */
export async function runWithAttempts(
  attemptOnce: (attempt: number) => Promise<AttemptOutcome>,
): Promise<RunResult> {
  const failedAttempts: FailedAttempt[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const outcome = await attemptOnce(attempt);
    if (outcome.kind === 'failed') {
      failedAttempts.push({ attempt, reason: outcome.reason, lcpMs: null, cls: null });
      if (!outcome.repeat) {
        break;
      }
      continue;
    }
    const { metrics } = outcome;
    const { lcpMs, cls } = metrics;
    if (isLcpNamed(metrics) || lcpMs >= LIGHTHOUSE_TARGETS.lcpMs || cls >= LIGHTHOUSE_TARGETS.cls) {
      return { metrics, failedAttempts };
    }
    failedAttempts.push({ attempt, reason: UNNAMED_LCP, lcpMs, cls });
  }
  return { metrics: null, failedAttempts };
}

/** The median of a list: the middle value, or the mean of the two middle values. */
export function median(values: readonly number[]): number {
  if (values.length === 0) {
    throw new RangeError('the median of an empty list');
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? 0) + upper) / 2;
}

export type PageResult = {
  path: string;
  runs: readonly Omit<RunMetrics, 'lighthouseVersion' | 'hostUserAgent' | 'screenEmulation'>[];
  /** The runs that gave no result. */
  failedRuns: readonly { run: number; reason: string }[];
  /** Every attempt that gave no usable result, also of a run that a later attempt completed. */
  failedAttempts: readonly ({ run: number } & FailedAttempt)[];
  medianLcpMs: number | null;
  medianCls: number | null;
  lcpUnderTarget: boolean | null;
  clsUnderTarget: boolean | null;
};

export type LighthouseRecord = {
  kind: 'lighthouse';
  budgets: readonly ['BUD-public-lcp', 'BUD-public-cls'];
  date: string;
  gitSha: string | null;
  environment: PerfEnvironment;
  device: {
    kind: 'lighthouse-simulated-mobile';
    screenEmulation: RunMetrics['screenEmulation'] | null;
    hostPlatform: string;
    hostCpu: string | null;
  };
  tool: { name: 'lighthouse'; version: string | null; hostUserAgent: string | null };
  settings: {
    formFactor: 'mobile';
    throttlingMethod: 'simulate';
    throttling: typeof LIGHTHOUSE_THROTTLING;
  };
  baseUrl: string;
  runsPerPage: number;
  statistic: 'median';
  targets: typeof LIGHTHOUSE_TARGETS;
  pages: readonly PageResult[];
  /** Every run of every page produced metrics. */
  complete: boolean;
};

/** The combined record of one run of the runner. */
export function buildRecord(input: {
  args: LighthouseArgs;
  date: string;
  gitSha: string | null;
  hostPlatform: string;
  hostCpu: string | null;
  results: readonly {
    path: string;
    /** The page's runs, in order. */
    runs: readonly RunResult[];
  }[];
}): LighthouseRecord {
  const results = input.results.map(({ path, runs }) => ({
    path,
    runs: runs.flatMap(({ metrics }) => metrics ?? []),
    failedRuns: runs.flatMap(({ metrics, failedAttempts }, index) =>
      metrics === null
        ? { run: index + 1, reason: failedAttempts.at(-1)?.reason ?? 'no attempt was made' }
        : [],
    ),
    failedAttempts: runs.flatMap(({ failedAttempts }, index) =>
      failedAttempts.map((failed) => ({ run: index + 1, ...failed })),
    ),
  }));
  const pages = results.map((result): PageResult => {
    const medianLcpMs = result.runs.length === 0 ? null : median(result.runs.map((r) => r.lcpMs));
    const medianCls = result.runs.length === 0 ? null : median(result.runs.map((r) => r.cls));
    return {
      path: result.path,
      runs: result.runs.map((run) => ({
        lcpMs: run.lcpMs,
        cls: run.cls,
        lcpElement: run.lcpElement,
        lcpPaint: run.lcpPaint,
        serverResponseMs: run.serverResponseMs,
        layoutShifts: run.layoutShifts,
        benchmarkIndex: run.benchmarkIndex,
      })),
      failedRuns: result.failedRuns,
      failedAttempts: result.failedAttempts,
      medianLcpMs,
      medianCls,
      lcpUnderTarget: medianLcpMs === null ? null : medianLcpMs < LIGHTHOUSE_TARGETS.lcpMs,
      clsUnderTarget: medianCls === null ? null : medianCls < LIGHTHOUSE_TARGETS.cls,
    };
  });
  const first = results.flatMap((result) => result.runs)[0];
  return {
    kind: 'lighthouse',
    budgets: ['BUD-public-lcp', 'BUD-public-cls'],
    date: input.date,
    gitSha: input.gitSha,
    environment: input.args.environment,
    device: {
      kind: 'lighthouse-simulated-mobile',
      screenEmulation: first?.screenEmulation ?? null,
      hostPlatform: input.hostPlatform,
      hostCpu: input.hostCpu,
    },
    tool: {
      name: 'lighthouse',
      version: first?.lighthouseVersion ?? null,
      hostUserAgent: first?.hostUserAgent ?? null,
    },
    settings: {
      formFactor: 'mobile',
      throttlingMethod: 'simulate',
      throttling: LIGHTHOUSE_THROTTLING,
    },
    baseUrl: input.args.baseUrl,
    runsPerPage: input.args.runs,
    statistic: 'median',
    targets: LIGHTHOUSE_TARGETS,
    pages,
    complete: results.every((result) => result.failedRuns.length === 0),
  };
}

function toThreeDecimals(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** serverResponseMs / lcpMs, rounded to three decimals; throws when lcpMs is not greater than 0. */
export function cdnShare(serverResponseMs: number, lcpMs: number): number {
  if (!(lcpMs > 0)) {
    throw new RangeError('the largest paint must be later than 0 ms');
  }
  return toThreeDecimals(serverResponseMs / lcpMs);
}

/** True when the element's selector or snippet contains 'os-hero' (03e section 9.5; TEST-public-pages). */
export function isHeroElement(element: RunMetrics['lcpElement']): boolean {
  return [element?.selector, element?.snippet].some((text) => text?.includes('os-hero') === true);
}

/**
 * What the CDN decision reads of one page (D-146): how much of each run's largest paint was spent
 * waiting for the API's response. Each list has one entry per successful run, in run order.
 */
export type CdnInput = {
  serverResponseMs: (number | null)[];
  /** Null where the run has no server response time. */
  shareOfLcp: (number | null)[];
  /** The median of the shares that are not null; null when there is none. */
  medianShare: number | null;
  /** False also when the page had dropped the element before Lighthouse looked for it. */
  lcpElementIsHero: boolean[];
};

export function cdnInputFor(page: PageResult): CdnInput {
  const shareOfLcp = page.runs.map(({ serverResponseMs, lcpMs }) =>
    serverResponseMs === null ? null : cdnShare(serverResponseMs, lcpMs),
  );
  const known = shareOfLcp.filter((share) => share !== null);
  return {
    serverResponseMs: page.runs.map((run) => run.serverResponseMs),
    shareOfLcp,
    medianShare: known.length === 0 ? null : toThreeDecimals(median(known)),
    lcpElementIsHero: page.runs.map((run) => isHeroElement(run.lcpElement)),
  };
}

/** One budget's own record, with the keys every budget record has. */
export type BudgetRecord = {
  budget: 'BUD-public-lcp' | 'BUD-public-cls';
  date: string;
  gitSha: string | null;
  environment: PerfEnvironment;
  device: LighthouseRecord['device'];
  lighthouseVersion: string | null;
  settings: LighthouseRecord['settings'];
  method: string;
  baseUrl: string;
  pages: string[];
  /** The successful runs over all pages. */
  sampleSize: number;
  /** The largest paint in ms, or the layout shift with the shifts that made it. */
  samples: {
    path: string;
    run: number;
    value: number;
    layoutShifts?: RunMetrics['layoutShifts'];
  }[];
  statistic: { kind: 'median per page'; perPage: Record<string, number | null> };
  target:
    { lt: typeof LIGHTHOUSE_TARGETS.lcpMs; unit: 'ms' } | { lt: typeof LIGHTHOUSE_TARGETS.cls };
  /** Every run gave metrics, and every page's median is under the target. */
  pass: boolean;
  failedRuns: { path: string; run: number; reason: string }[];
  /** BUD-public-lcp only, by path. */
  cdnInput?: Record<string, CdnInput>;
};

/** A page's successful runs, each with its number among all the runs that were made. */
function numberedRuns(page: PageResult): { run: number; metrics: PageResult['runs'][number] }[] {
  const failed = new Set(page.failedRuns.map(({ run }) => run));
  let run = 0;
  return page.runs.map((metrics) => {
    do {
      run += 1;
    } while (failed.has(run));
    return { run, metrics };
  });
}

/** The combined record as one record per budget. */
export function splitRecord(record: LighthouseRecord): { lcp: BudgetRecord; cls: BudgetRecord } {
  const t = LIGHTHOUSE_THROTTLING;
  const { pages } = record;
  const runs = pages.flatMap((page) =>
    numberedRuns(page).map(({ run, metrics }) => ({ path: page.path, run, metrics })),
  );
  const shared = {
    date: record.date,
    gitSha: record.gitSha,
    environment: record.environment,
    device: record.device,
    lighthouseVersion: record.tool.version,
    settings: record.settings,
    method:
      `Lighthouse mobile preset, simulated throttling (D-165): ${String(t.rttMs)} ms RTT, ` +
      `${String(t.throughputKbps)} kbps down, ${String(t.uploadThroughputKbps)} kbps up, ` +
      `${String(t.cpuSlowdownMultiplier)}x CPU; ${String(record.runsPerPage)} runs per page`,
    baseUrl: record.baseUrl,
    pages: pages.map((page) => page.path),
    sampleSize: runs.length,
    failedRuns: pages.flatMap((page) =>
      page.failedRuns.map((failed) => ({ path: page.path, ...failed })),
    ),
  };
  const perPage = (valueOf: (page: PageResult) => number | null): BudgetRecord['statistic'] => ({
    kind: 'median per page',
    perPage: Object.fromEntries(pages.map((page) => [page.path, valueOf(page)])),
  });
  return {
    lcp: {
      budget: 'BUD-public-lcp',
      ...shared,
      samples: runs.map(({ path, run, metrics }) => ({ path, run, value: metrics.lcpMs })),
      statistic: perPage((page) => page.medianLcpMs),
      target: { lt: LIGHTHOUSE_TARGETS.lcpMs, unit: 'ms' },
      pass: record.complete && pages.every((page) => page.lcpUnderTarget === true),
      cdnInput: Object.fromEntries(pages.map((page) => [page.path, cdnInputFor(page)])),
    },
    cls: {
      budget: 'BUD-public-cls',
      ...shared,
      samples: runs.map(({ path, run, metrics }) => ({
        path,
        run,
        value: metrics.cls,
        layoutShifts: metrics.layoutShifts,
      })),
      statistic: perPage((page) => page.medianCls),
      target: { lt: LIGHTHOUSE_TARGETS.cls },
      pass: record.complete && pages.every((page) => page.clsUnderTarget === true),
    },
  };
}
