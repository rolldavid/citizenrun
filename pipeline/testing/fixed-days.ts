// Guard against hardcoded dates and silent reader cutoffs approaching within 14 days.
// Three finders scan (1) tracked source lines listed via `git ls-files`, (2) date-dependent
// functions and pay review schedules, and (3) local directory readers run against a dead network.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Fetcher } from '../lib/fetch/types.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { payWindowLines } from '../pay/appropriations.ts';
import { miStateBoardPeriod } from '../pay/michigan-service.ts';
import { inManualPeriod } from '../sources/state-local-rosters/mo.ts';
import { inSouthDakotaManualPeriod } from '../sources/state-local-rosters/sd.ts';
import { inWisconsinCircuitPeriod } from '../sources/state-local-rosters/wi-circuit.ts';
import { inIllinoisPeriod } from '../stages/local/illinois.ts';
import {
  DIRECTORY_READERS,
  type DirectoryReader,
  type LocalBrowser,
} from '../stages/local/readers/index.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from './memory-bucket.ts';

export const DEFAULT_FIXED_DAY_HORIZON_DAYS = 14;
export const FIXED_DAYS_REGISTER_PATH = 'data/fixed-days.json';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const QUOTED_ISO_DATE_RE = /['"](\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))['"]/gu;

export type FixedDayFinder = 'line' | 'function' | 'reader';

export type FixedDayFinding = {
  readonly finder: FixedDayFinder;
  readonly day: string;
  readonly target: string;
  readonly state: string;
  readonly detail: string;
};

export const FixedDayEntrySchema = z.strictObject({
  finder: z.enum(['line', 'function', 'reader']),
  day: z.string().regex(ISO_DATE_RE),
  target: z.string().min(1).max(1000),
  state: z.string().min(2).max(20),
  status: z.enum(['law', 'repaired', 'review', 'expected']),
  notes: z.string().min(1).max(600),
});

export type FixedDayEntry = z.infer<typeof FixedDayEntrySchema>;

export const FixedDaysRegisterSchema = z.strictObject({
  schema_version: z.literal(1),
  horizon_days: z.number().int().min(1).max(365),
  entries: z.array(FixedDayEntrySchema),
});

export type FixedDaysRegister = z.infer<typeof FixedDaysRegisterSchema>;

export type DateFunctionProbe = {
  readonly id: string;
  readonly state: string;
  readonly eval: (day: string) => unknown;
};

export type ReaderTarget = {
  readonly state: string;
  readonly key: string;
  readonly read: DirectoryReader[1];
};

export type FixedDaysGuardResult = {
  readonly today: string;
  readonly horizonDay: string;
  readonly findings: readonly FixedDayFinding[];
  readonly acknowledged: readonly FixedDayFinding[];
  readonly unacknowledged: readonly FixedDayFinding[];
};

const MS_PER_DAY = 86_400_000;

/** Shifts a YYYY-MM-DD date in UTC without local-timezone drift. */
export function addIsoDays(day: string, deltaDays: number): string {
  if (!ISO_DATE_RE.test(day)) {
    throw new RangeError(`fixed-days: expected YYYY-MM-DD, got ${day}`);
  }
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) {
    throw new RangeError(`fixed-days: invalid ISO date ${day}`);
  }
  return new Date(ms + deltaDays * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Whole UTC calendar days between two YYYY-MM-DD strings (`b - a`). */
export function diffIsoDays(a: string, b: string): number {
  return Math.round(
    (Date.parse(`${b}T00:00:00.000Z`) - Date.parse(`${a}T00:00:00.000Z`)) / MS_PER_DAY,
  );
}

/** Loads and validates `data/fixed-days.json` from the repository root. */
export function loadFixedDaysRegister(root: string = repoRoot()): FixedDaysRegister {
  const raw = readFileSync(join(root, FIXED_DAYS_REGISTER_PATH), 'utf8');
  return FixedDaysRegisterSchema.parse(JSON.parse(raw) as unknown);
}

function isTrackedGuardSource(filePath: string): boolean {
  if (!filePath.endsWith('.ts')) return false;
  if (
    filePath.endsWith('.test.ts') ||
    filePath.endsWith('.fixtures.ts') ||
    filePath.endsWith('-cases.ts')
  ) {
    return false;
  }
  if (filePath.includes('/__fixtures__/')) return false;
  if (filePath.includes('/testing/')) return false;
  if (filePath === 'pipeline/fixed-days.guard.test.ts') return false;
  return true;
}

/** Lists tracked source files via `git ls-files` (never walks directories or `node_modules`). */
export function listTrackedSourceFiles(root: string = repoRoot()): readonly string[] {
  const output = execFileSync('git', ['ls-files', '--', 'pipeline', 'packages'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && isTrackedGuardSource(line));
}

function inferStateFromPath(filePath: string): string {
  const rulesMatch = /packages\/rules\/src\/(?:finance\/)?states\/([a-z]{2})\//u.exec(filePath);
  if (rulesMatch?.[1]) return rulesMatch[1].toUpperCase();
  const rosterMatch =
    /pipeline\/sources\/(?:state-local-rosters|state-results)\/([a-z]{2})(?:[-.]|$)/u.exec(
      filePath,
    );
  if (rosterMatch?.[1]) return rosterMatch[1].toUpperCase();
  return 'US';
}

const METADATA_TIMESTAMP_LINE_RE =
  /^\s*(?:readOn|checked_on|checkedAt|terms_read_on|robots_checked_on)\s*:/u;

function isCommentLine(trimmed: string): boolean {
  return trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*');
}

/**
 * Finder 1: scans tracked source files for quoted ISO date literals falling within
 * `[today, today + horizonDays]`.
 */
export function findTypedDateLines(opts: {
  readonly today: string;
  readonly horizonDays?: number;
  readonly root?: string;
  readonly files?: readonly { readonly path: string; readonly content: string }[];
}): readonly FixedDayFinding[] {
  const horizonDays = opts.horizonDays ?? DEFAULT_FIXED_DAY_HORIZON_DAYS;
  const horizonDay = addIsoDays(opts.today, horizonDays);
  const root = opts.root ?? repoRoot();
  const sources =
    opts.files ??
    listTrackedSourceFiles(root).map((path) => ({
      path,
      content: readFileSync(join(root, path), 'utf8'),
    }));

  const seen = new Set<string>();
  const findings: FixedDayFinding[] = [];
  for (const file of sources) {
    const lines = file.content.split('\n');
    for (let idx = 0; idx < lines.length; idx++) {
      const rawLine = lines[idx] ?? '';
      const trimmed = rawLine.trim();
      if (trimmed === '' || isCommentLine(trimmed) || METADATA_TIMESTAMP_LINE_RE.test(rawLine)) {
        continue;
      }
      QUOTED_ISO_DATE_RE.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = QUOTED_ISO_DATE_RE.exec(rawLine)) !== null) {
        const day = match[1];
        if (!day || day < opts.today || day > horizonDay) continue;
        const dedupeKey = `${file.path}|${day}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        findings.push({
          finder: 'line',
          day,
          target: file.path,
          state: inferStateFromPath(file.path),
          detail: `line ${String(idx + 1)}: ${trimmed.slice(0, 120)}`,
        });
      }
    }
  }
  findings.sort((a, b) => a.day.localeCompare(b.day) || a.target.localeCompare(b.target));
  return findings;
}

/** Default date-dependent functions checked by Finder 2. */
export const DEFAULT_DATE_FUNCTION_PROBES: readonly DateFunctionProbe[] = [
  {
    id: 'sd.inSouthDakotaManualPeriod:default',
    state: 'SD',
    eval: (day) => inSouthDakotaManualPeriod(day),
  },
  {
    id: 'sd.inSouthDakotaManualPeriod:Sheriff',
    state: 'SD',
    eval: (day) => inSouthDakotaManualPeriod(day, 'Sheriff'),
  },
  {
    id: 'sd.inSouthDakotaManualPeriod:RegisterOfDeeds',
    state: 'SD',
    eval: (day) => inSouthDakotaManualPeriod(day, 'Register of Deeds'),
  },
  {
    id: 'sd.inSouthDakotaManualPeriod:Auditor',
    state: 'SD',
    eval: (day) => inSouthDakotaManualPeriod(day, 'Auditor'),
  },
  {
    id: 'mo.inManualPeriod:default',
    state: 'MO',
    eval: (day) => inManualPeriod(day),
  },
  {
    id: 'mo.inManualPeriod:auditor',
    state: 'MO',
    eval: (day) => inManualPeriod(day, 'County Auditor'),
  },
  {
    id: 'mo.inManualPeriod:collector',
    state: 'MO',
    eval: (day) => inManualPeriod(day, 'County Collector'),
  },
  {
    id: 'wi.inWisconsinCircuitPeriod',
    state: 'WI',
    eval: (day) => inWisconsinCircuitPeriod(day),
  },
  {
    id: 'il.inIllinoisPeriod',
    state: 'IL',
    eval: (day) => inIllinoisPeriod(day),
  },
  {
    id: 'mi.miStateBoardPeriod',
    state: 'MI',
    eval: (day) => miStateBoardPeriod(day),
  },
];

function serializeOutcome(value: unknown): string {
  return JSON.stringify(value);
}

/** Binary-searches the first day in `(today, horizonDay]` where `fn(day)` differs from `startKey`. */
function findFirstTransitionDay(
  today: string,
  horizonDays: number,
  startKey: string,
  fn: (day: string) => unknown,
): string {
  let lo = 1;
  let hi = horizonDays;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const key = serializeOutcome(fn(addIsoDays(today, mid)));
    if (key !== startKey) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  return addIsoDays(today, lo);
}

function parsePayWindowFindings(today: string, horizonDays: number): readonly FixedDayFinding[] {
  const horizonDay = addIsoDays(today, horizonDays);
  const lines = payWindowLines(today, horizonDays);
  const findings: FixedDayFinding[] = [];
  for (const line of lines) {
    const match =
      /^\|\s*(\d{4}-\d{2}-\d{2})\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|$/u.exec(
        line.trim(),
      );
    if (!match?.[1] || !match[4]) continue;
    const lookOn = match[1];
    const through = (match[2] ?? '').trim();
    const url = match[4].trim();
    if (lookOn < today || lookOn > horizonDay) continue;
    findings.push({
      finder: 'function',
      day: lookOn,
      target: `pay.payWindowLines:${url}`,
      state: 'US',
      detail: `pay review due (through ${through})`,
    });
  }
  return findings;
}

/**
 * Finder 2: detects date-dependent functions whose return value changes within
 * `(today, today + horizonDays]`, plus pay review dates from `payWindowLines`.
 */
export function findDayFunctionTransitions(opts: {
  readonly today: string;
  readonly horizonDays?: number;
  readonly probes?: readonly DateFunctionProbe[];
  readonly includePayWindows?: boolean;
}): readonly FixedDayFinding[] {
  const horizonDays = opts.horizonDays ?? DEFAULT_FIXED_DAY_HORIZON_DAYS;
  const horizonDay = addIsoDays(opts.today, horizonDays);
  const probes = opts.probes ?? DEFAULT_DATE_FUNCTION_PROBES;
  const findings: FixedDayFinding[] = [];

  for (const probe of probes) {
    const startVal = probe.eval(opts.today);
    const endVal = probe.eval(horizonDay);
    const startKey = serializeOutcome(startVal);
    const endKey = serializeOutcome(endVal);
    if (startKey === endKey) continue;
    const transitionDay = findFirstTransitionDay(opts.today, horizonDays, startKey, probe.eval);
    findings.push({
      finder: 'function',
      day: transitionDay,
      target: probe.id,
      state: probe.state,
      detail: `${startKey} -> ${endKey}`,
    });
  }

  if (opts.includePayWindows !== false) {
    findings.push(...parsePayWindowFindings(opts.today, horizonDays));
  }

  findings.sort((a, b) => a.day.localeCompare(b.day) || a.target.localeCompare(b.target));
  return findings;
}

function deadNetworkProbe(day: string): {
  readonly ctx: RunContext;
  readonly browser: LocalBrowser;
  readonly attemptedNetwork: () => boolean;
} {
  let touched = false;
  const bucket = createMemoryBucket();
  const fetcher: Fetcher = {
    fetch() {
      touched = true;
      return Promise.resolve({ kind: 'error', status: null, reason: 'network' });
    },
    download() {
      touched = true;
      return Promise.resolve({ kind: 'error', status: null, reason: 'network' });
    },
    stream() {
      touched = true;
      return Promise.resolve({ kind: 'error', status: null, reason: 'network' });
    },
  };
  const browser: LocalBrowser = () => {
    touched = true;
    return Promise.reject(new Error('dead network'));
  };
  const ctx = fixtureContext({
    bucket,
    fetcher,
    now: new Date(`${day}T12:00:00.000Z`),
  });
  return { ctx, browser, attemptedNetwork: () => touched };
}

type ReaderProbeOutcome = {
  readonly attemptedNetwork: boolean;
  readonly kind: string;
};

async function probeReaderOnDay(
  read: DirectoryReader[1],
  day: string,
): Promise<ReaderProbeOutcome> {
  const probe = deadNetworkProbe(day);
  try {
    const result = await read(probe.ctx, probe.browser);
    return { attemptedNetwork: probe.attemptedNetwork(), kind: result.kind };
  } catch {
    return { attemptedNetwork: probe.attemptedNetwork(), kind: 'throw' };
  }
}

function readerStoppedBetween(start: ReaderProbeOutcome, end: ReaderProbeOutcome): boolean {
  if (start.attemptedNetwork && !end.attemptedNetwork) return true;
  if (!start.attemptedNetwork && !end.attemptedNetwork && start.kind !== end.kind) {
    return end.kind === 'not_found' || end.kind === 'format';
  }
  return false;
}

/** Flattens `DIRECTORY_READERS` into a deterministic list of `{ state, key, read }` targets. */
export function defaultReaderTargets(): readonly ReaderTarget[] {
  const targets: ReaderTarget[] = [];
  for (const state of Object.keys(DIRECTORY_READERS).sort()) {
    for (const [key, read] of DIRECTORY_READERS[state] ?? []) {
      targets.push({ state, key, read });
    }
  }
  return targets;
}

/**
 * Finder 3: runs each local directory reader against a dead network at `today` and
 * `today + horizonDays`. Only when a reader stops requesting the network (or transitions to a
 * silent stop) does it binary-search the exact stop day in at most `ceil(log2(horizonDays))`
 * calls, keeping runtime and memory minimal.
 */
export async function findStoppingReaders(opts: {
  readonly today: string;
  readonly horizonDays?: number;
  readonly readers?: readonly ReaderTarget[];
}): Promise<readonly FixedDayFinding[]> {
  const horizonDays = opts.horizonDays ?? DEFAULT_FIXED_DAY_HORIZON_DAYS;
  const horizonDay = addIsoDays(opts.today, horizonDays);
  const readers = opts.readers ?? defaultReaderTargets();
  const findings: FixedDayFinding[] = [];

  for (const reader of readers) {
    const start = await probeReaderOnDay(reader.read, opts.today);
    const end = await probeReaderOnDay(reader.read, horizonDay);
    if (!readerStoppedBetween(start, end)) continue;

    let lo = 1;
    let hi = horizonDays;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      const midOutcome = await probeReaderOnDay(reader.read, addIsoDays(opts.today, mid));
      if (readerStoppedBetween(start, midOutcome)) {
        hi = mid;
      } else {
        lo = mid + 1;
      }
    }
    const stopDay = addIsoDays(opts.today, lo);
    findings.push({
      finder: 'reader',
      day: stopDay,
      target: reader.key,
      state: reader.state,
      detail: `network=${String(start.attemptedNetwork)}(${start.kind}) -> network=${String(end.attemptedNetwork)}(${end.kind})`,
    });
  }

  findings.sort((a, b) => a.day.localeCompare(b.day) || a.target.localeCompare(b.target));
  return findings;
}

function entryMatchesFinding(entry: FixedDayEntry, finding: FixedDayFinding): boolean {
  return (
    entry.finder === finding.finder && entry.day === finding.day && entry.target === finding.target
  );
}

/** Runs all three finders and separates acknowledged vs unacknowledged upcoming typed days. */
export async function evaluateFixedDaysGuard(opts: {
  readonly today: string;
  readonly horizonDays?: number;
  readonly register?: FixedDaysRegister;
  readonly root?: string;
  readonly files?: readonly { readonly path: string; readonly content: string }[];
  readonly probes?: readonly DateFunctionProbe[];
  readonly includePayWindows?: boolean;
  readonly readers?: readonly ReaderTarget[];
}): Promise<FixedDaysGuardResult> {
  const register = opts.register ?? loadFixedDaysRegister(opts.root);
  const horizonDays = opts.horizonDays ?? register.horizon_days;
  const horizonDay = addIsoDays(opts.today, horizonDays);

  const lineFindings = findTypedDateLines({
    today: opts.today,
    horizonDays,
    ...(opts.root === undefined ? {} : { root: opts.root }),
    ...(opts.files === undefined ? {} : { files: opts.files }),
  });
  const fnFindings = findDayFunctionTransitions({
    today: opts.today,
    horizonDays,
    ...(opts.probes === undefined ? {} : { probes: opts.probes }),
    ...(opts.includePayWindows === undefined ? {} : { includePayWindows: opts.includePayWindows }),
  });
  const readerFindings = await findStoppingReaders({
    today: opts.today,
    horizonDays,
    ...(opts.readers === undefined ? {} : { readers: opts.readers }),
  });

  const findings = [...lineFindings, ...fnFindings, ...readerFindings].sort(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      a.finder.localeCompare(b.finder) ||
      a.target.localeCompare(b.target),
  );
  const acknowledged: FixedDayFinding[] = [];
  const unacknowledged: FixedDayFinding[] = [];
  for (const finding of findings) {
    if (register.entries.some((entry) => entryMatchesFinding(entry, finding))) {
      acknowledged.push(finding);
    } else {
      unacknowledged.push(finding);
    }
  }
  return { today: opts.today, horizonDay, findings, acknowledged, unacknowledged };
}

/** Formats unacknowledged typed-day findings for test failures and daily reports. */
export function formatFixedDaysReport(result: FixedDaysGuardResult): string {
  if (result.unacknowledged.length === 0) {
    return `Fixed-days guard clean for ${result.today}..${result.horizonDay} (${String(result.acknowledged.length)} acknowledged).`;
  }
  const lines = [
    `Unacknowledged typed dates within ${result.today}..${result.horizonDay} (${String(result.unacknowledged.length)} finding(s)):`,
    ...result.unacknowledged.map(
      (f) => `  - [${f.finder}] ${f.day} (${f.state}) ${f.target} — ${f.detail}`,
    ),
    `Review each date and record it in ${FIXED_DAYS_REGISTER_PATH} or remove the hardcoded cutoff.`,
  ];
  return lines.join('\n');
}
