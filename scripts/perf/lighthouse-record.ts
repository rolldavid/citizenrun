// The record of TEST-perf-lighthouse: the runner's arguments, the Lighthouse command line of D-165's
// preset, the two metrics read from one report and the combined record of BUD-public-lcp and
// BUD-public-cls. Pure: no I/O and no clock; scripts/perf/lighthouse.ts does the running.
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
export type PerfEnvironment = 'local' | 'staging' | 'ci';
export type LighthouseArgs = {
  baseUrl: string;
  out: string;
  paths: readonly string[];
  runs: number;
  environment: PerfEnvironment;
};

/** A bad argument; its message names the flag and never repeats a value. */
export class UsageError extends Error {}

const FLAGS = ['--base-url', '--out', '--paths', '--runs', '--environment'] as const;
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
 * --base-url, --out, --paths and --environment are required, --runs is optional.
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
  const out = values.get('--out') ?? '';
  return {
    baseUrl: parseBaseUrl(values.get('--base-url') ?? ''),
    out: resolve(out),
    paths: parsePaths(values.get('--paths') ?? ''),
    runs: runs === undefined ? DEFAULT_RUNS : parseRuns(runs),
    environment,
  };
}

/** The Lighthouse command line of D-165's preset for one run; screen emulation is the mobile default. */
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
    '--chrome-flags=--headless --disable-dev-shm-usage' +
      (options.noSandbox ? ' --no-sandbox' : ''),
  ];
}

export type RunMetrics = {
  lcpMs: number;
  cls: number;
  lcpElement: { selector: string | null; snippet: string | null } | null;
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

/** Reads one report's two metrics; throws, naming the reason, when the report is not D-165's preset. */
export function readRunMetrics(report: unknown): RunMetrics {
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
  failedRuns: readonly { run: number; reason: string }[];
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
    runs: readonly RunMetrics[];
    failedRuns: readonly { run: number; reason: string }[];
  }[];
}): LighthouseRecord {
  const pages = input.results.map((result): PageResult => {
    const medianLcpMs = result.runs.length === 0 ? null : median(result.runs.map((r) => r.lcpMs));
    const medianCls = result.runs.length === 0 ? null : median(result.runs.map((r) => r.cls));
    return {
      path: result.path,
      runs: result.runs.map(({ lcpMs, cls, lcpElement, benchmarkIndex }) => ({
        lcpMs,
        cls,
        lcpElement,
        benchmarkIndex,
      })),
      failedRuns: result.failedRuns,
      medianLcpMs,
      medianCls,
      lcpUnderTarget: medianLcpMs === null ? null : medianLcpMs < LIGHTHOUSE_TARGETS.lcpMs,
      clsUnderTarget: medianCls === null ? null : medianCls < LIGHTHOUSE_TARGETS.cls,
    };
  });
  const first = input.results.flatMap((result) => result.runs)[0];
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
    complete: input.results.every((result) => result.failedRuns.length === 0),
  };
}
