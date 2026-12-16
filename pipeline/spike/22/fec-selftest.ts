// `spike-fec-selftest` (PIPE-spike-fec-selftest): the raw-filing reader's self-test with the
// project's own user agent. Six named committees and one over-itemised committee; each posted
// filing is fetched once into the private `raw/fec-filings/` prefix, read, and deleted; the latest
// amendment of each coverage period is checked against its own summary line to the cent. Writes
// `filings.csv`, `selftest.json` and `machine-half.json` under `reports/spike-22/<run id>/`. No
// individual's name, address, memo text or transaction id leaves the reader (INV-75, INV-86).
import type { Readable } from 'node:stream';
import { z } from 'zod';
import { bucketKeys, loggedKey, storeHttpStatus } from '../../lib/bucket.ts';
import { ForbiddenHostError } from '../../lib/fetch/errors.ts';
import type { FetchRequest, FetchResult, Fetcher, StreamMeta } from '../../lib/fetch/types.ts';
import { productToken } from '../../lib/fetch/user-agent.ts';
import type { RunContext } from '../../lib/runner.ts';
import { DatasetUnavailableError } from '../../sources/dataset.ts';
import { BulkFileError, cycleSuffix } from '../../sources/fec/common.ts';
import { listF3xFilings } from '../../sources/fec/openfec.ts';
import { streamOth } from '../../sources/fec/oth.ts';
import { streamPas2 } from '../../sources/fec/pas2.ts';
import { RssUnavailableError, fetchRssFilings } from '../../sources/fec/rss.ts';
import type { RssFiling } from '../../sources/fec/rss.ts';
import { SummaryHeaderError, loadCommitteeSummaries } from '../../sources/fec/summaries.ts';
import type { CommitteeSummary } from '../../sources/fec/summaries.ts';
import { loadFecMapping } from '../../sources/fec-raw/mapping.ts';
import type { FecMapping } from '../../sources/fec-raw/mapping.ts';
import { readFiling } from '../../sources/fec-raw/reader.ts';
import type { FecLineType, FilingHeader, FilingRead } from '../../sources/fec-raw/reader.ts';
import { addGiverRow, overItemisedPick } from './over-itemised.ts';
import type { OverItemisedPick } from './over-itemised.ts';
import { machineHalf } from './pass-rule.ts';
import { listPlans } from './resolver.ts';
import { csvText } from './worksheets.ts';

export type SelftestLine = '23' | '24';

export const SELFTEST_COMMITTEES: readonly {
  readonly committeeId: string;
  readonly cycles: readonly (2024 | 2026)[];
  readonly lines: readonly SelftestLine[];
}[] = [
  { committeeId: 'C00797670', cycles: [2024, 2026], lines: ['23'] },
  { committeeId: 'C00441949', cycles: [2026], lines: ['23'] },
  { committeeId: 'C00247403', cycles: [2026], lines: ['23'] },
  { committeeId: 'C00004036', cycles: [2026], lines: ['23'] },
  { committeeId: 'C00799031', cycles: [2026], lines: ['23', '24'] },
  { committeeId: 'C00710848', cycles: [2026], lines: ['24'] },
]; // PIPE-spike-fec-selftest

export type KnownFigure = {
  readonly committeeId: string;
  readonly cycle: number;
  readonly totalCents: number;
  readonly filings: number | null;
  readonly ownCents: number | null;
  readonly earmarkedCents: number | null;
};

/** Line 23 sums over the latest filings, checked against and reported, never judged (PIPE-spike-fec-selftest). */
export const KNOWN_FIGURES: readonly KnownFigure[] = [
  {
    committeeId: 'C00797670',
    cycle: 2026,
    totalCents: 5_328_952_953,
    filings: 22,
    ownCents: 307_100_000,
    earmarkedCents: 5_021_852_953,
  },
  {
    committeeId: 'C00797670',
    cycle: 2024,
    totalCents: 5_369_947_491,
    filings: null,
    ownCents: 350_450_000,
    earmarkedCents: 5_019_497_500,
  },
  {
    committeeId: 'C00441949',
    cycle: 2026,
    totalCents: 896_511_643,
    filings: 22,
    ownCents: null,
    earmarkedCents: null,
  },
  {
    committeeId: 'C00247403',
    cycle: 2026,
    totalCents: 269_577_069,
    filings: 22,
    ownCents: 8_783_200,
    earmarkedCents: 260_793_869,
  },
  {
    committeeId: 'C00004036',
    cycle: 2026,
    totalCents: 1_119_518_557,
    filings: null,
    ownCents: null,
    earmarkedCents: null,
  },
];

/** The cycle the over-itemised pick is made on and its committee read in. */
export const OVER_ITEMISED_CYCLE = 2026;
/** The largest posted filing fetched (12b 1.7 rule 2). */
export const POSTED_FILING_MAX_BYTES = 300_000_000;
const DOCQUERY_HOST = 'docquery.fec.gov';

/** The only docquery address the pipeline asks for (D-331). */
export function postedFilingUrl(fileNumber: number): string {
  return `https://${DOCQUERY_HOST}/dcdev/posted/${String(fileNumber)}.fec`;
}

/** The FEC's daily e-filing zip of a day, the recorded fallback for a refused filing (12b 1.7 rule 2). */
export function dailyZipUrl(isoDate: string): string {
  return `https://www.fec.gov/files/bulk-downloads/electronic/${isoDate.replace(/-/g, '')}.zip`;
}

/** The two-year cycle that holds a date: an odd year belongs to the cycle ending the next year. */
export function cycleOf(isoDate: string): number {
  const year = Number(isoDate.slice(0, 4));
  return year % 2 === 0 ? year : year + 1;
}

const LINE_TYPES: Readonly<Record<SelftestLine, FecLineType>> = { '23': 'SB23', '24': 'SE' };

/** One committee the run reads: the six are judged, the over-itemised committee is not. */
export type SelftestTarget = {
  readonly committeeId: string;
  readonly cycles: readonly number[];
  readonly lines: readonly SelftestLine[];
  readonly judged: boolean;
};

/** What the run keeps of one filing; nothing else of a raw filing leaves the read. */
export type KeptFiling =
  | {
      readonly kind: 'read';
      readonly header: FilingHeader;
      readonly checks: readonly {
        readonly line: SelftestLine;
        readonly summaryCents: number;
        readonly rowsCents: number;
        readonly differenceCents: number;
      }[];
      /** Non-memo rows behind each line. */
      readonly rows: Readonly<Record<SelftestLine, number>>;
      /** Non-memo SB23 rows without and with earmark text (L-earmark-test). */
      readonly ownCents: number;
      readonly earmarkedCents: number;
    }
  | { readonly kind: 'parser_error'; readonly reason: string }
  | {
      readonly kind: 'refused';
      readonly fallback: 'daily_zip' | 'local_fetch';
      readonly date: string | null;
    }
  | { readonly kind: 'not_fetched'; readonly reason: string };

export type FilingOutcome = {
  readonly committeeId: string;
  /** The cycle whose list named the filing. */
  readonly listedCycle: number;
  readonly fileNumber: number;
  readonly kept: KeptFiling;
};

const F3X_FORMS: ReadonlySet<FilingHeader['form']> = new Set(['F3XN', 'F3XA', 'F3XT']);

/** Reduces a read to what the self-test keeps: the header, the checks of lines 23 and 24, counts and the own and earmarked split. */
export function keepRead(read: FilingRead): KeptFiling {
  if (read.kind === 'error') {
    return { kind: 'parser_error', reason: read.reason };
  }
  const rows: Record<SelftestLine, number> = { '23': 0, '24': 0 };
  let ownCents = 0;
  let earmarkedCents = 0;
  for (const row of read.rows) {
    if (row.type === 'SB23' && !row.memo) {
      rows['23'] += 1;
      if (row.earmarkText) earmarkedCents += row.cents;
      else ownCents += row.cents;
    } else if (row.type === 'SE' && !row.memo) {
      rows['24'] += 1;
    }
  }
  const checks = read.checks.flatMap((check) =>
    check.line === '23' || check.line === '24'
      ? [
          {
            line: check.line,
            summaryCents: check.summaryCents,
            rowsCents: check.rowsCents,
            differenceCents: check.differenceCents,
          },
        ]
      : [],
  );
  return { kind: 'read', header: read.header, checks, rows, ownCents, earmarkedCents };
}

type ReadFiling = Extract<KeptFiling, { kind: 'read' }>;

function isF3x(kept: KeptFiling): kept is ReadFiling {
  return kept.kind === 'read' && F3X_FORMS.has(kept.header.form);
}

/** A read filing's cycle: the one that holds its coverage-through date, else the listed cycle. */
export function filingCycle(outcome: FilingOutcome): number {
  const through = outcome.kept.kind === 'read' ? outcome.kept.header.coverageThrough : null;
  return through === null ? outcome.listedCycle : cycleOf(through);
}

/**
 * The period filings (PIPE-fec-reader rule 6): per committee and cycle, the F3X filings with the
 * same coverage from and through dates form one period, and the greatest file number is that
 * period's filing. Keys are `<committee id>|<file number>`.
 */
export function periodFilings(outcomes: readonly FilingOutcome[]): ReadonlySet<string> {
  const best = new Map<string, FilingOutcome>();
  for (const outcome of outcomes) {
    if (!isF3x(outcome.kept)) continue;
    const { coverageFrom, coverageThrough } = outcome.kept.header;
    const period =
      coverageFrom === null || coverageThrough === null
        ? `file:${String(outcome.fileNumber)}`
        : `${coverageFrom}|${coverageThrough}`;
    const key = `${outcome.committeeId}|${String(filingCycle(outcome))}|${period}`;
    const held = best.get(key);
    if (held === undefined || outcome.fileNumber > held.fileNumber) best.set(key, outcome);
  }
  return new Set([...best.values()].map((o) => `${o.committeeId}|${String(o.fileNumber)}`));
}

export const FILINGS_COLUMNS = [
  'committee_id',
  'cycle',
  'file_number',
  'form',
  'amendment',
  'coverage_from',
  'coverage_through',
  'report_type',
  'line',
  'line_total_cents',
  'row_sum_cents',
  'difference_cents',
  'rows',
  'result',
  'judged',
] as const;

export type FilingsRow = {
  readonly committee_id: string;
  readonly cycle: number;
  readonly file_number: number;
  readonly form: string | null;
  readonly amendment: string | null;
  readonly coverage_from: string | null;
  readonly coverage_through: string | null;
  readonly report_type: string | null;
  readonly line: SelftestLine | null;
  readonly line_total_cents: number | null;
  readonly row_sum_cents: number | null;
  readonly difference_cents: number | null;
  readonly rows: number | null;
  readonly result: string;
  readonly judged: boolean;
};

function headerFields(header: FilingHeader) {
  return {
    form: F3X_FORMS.has(header.form) ? 'F3X' : header.form,
    amendment: header.amendment,
    coverage_from: header.coverageFrom,
    coverage_through: header.coverageThrough,
    report_type: header.reportType,
  };
}

const EMPTY = {
  form: null,
  amendment: null,
  coverage_from: null,
  coverage_through: null,
  report_type: null,
  line: null,
  line_total_cents: null,
  row_sum_cents: null,
  difference_cents: null,
  rows: null,
} as const;

/**
 * The rows of `filings.csv` (step 6): one per period filing and judged line, and one per
 * superseded, not-F3X, refused or not-fetched filing with its unknown fields empty. `judged` is
 * true only for the six committees' rows of a cycle they are tested in; a superseded or not-F3X
 * filing and every row of the over-itemised committee are never judged.
 */
export function filingsRows(
  targets: readonly SelftestTarget[],
  outcomes: readonly FilingOutcome[],
): FilingsRow[] {
  const periods = periodFilings(outcomes);
  const order = new Map(targets.map((target, at) => [target.committeeId, at]));
  const out: FilingsRow[] = [];
  for (const outcome of outcomes) {
    const target = targets.find((t) => t.committeeId === outcome.committeeId);
    if (target === undefined) continue;
    const cycle = filingCycle(outcome);
    const judgedHere = target.judged && target.cycles.includes(cycle);
    const base = { committee_id: outcome.committeeId, cycle, file_number: outcome.fileNumber };
    const { kept } = outcome;
    switch (kept.kind) {
      case 'read': {
        if (!F3X_FORMS.has(kept.header.form)) {
          out.push({
            ...base,
            ...EMPTY,
            ...headerFields(kept.header),
            result: 'not_f3x',
            judged: false,
          });
          break;
        }
        if (!periods.has(`${outcome.committeeId}|${String(outcome.fileNumber)}`)) {
          out.push({
            ...base,
            ...EMPTY,
            ...headerFields(kept.header),
            result: 'superseded',
            judged: false,
          });
          break;
        }
        for (const line of target.lines) {
          const check = kept.checks.find((c) => c.line === line);
          out.push({
            ...base,
            ...headerFields(kept.header),
            line,
            line_total_cents: check?.summaryCents ?? null,
            row_sum_cents: check?.rowsCents ?? null,
            difference_cents: check?.differenceCents ?? null,
            rows: kept.rows[line],
            result:
              check === undefined
                ? 'parser_error:check_missing'
                : check.differenceCents === 0
                  ? 'equal'
                  : 'differs',
            judged: judgedHere,
          });
        }
        break;
      }
      case 'parser_error':
        for (const line of target.lines) {
          out.push({
            ...base,
            ...EMPTY,
            line,
            result: `parser_error:${kept.reason}`,
            judged: judgedHere,
          });
        }
        break;
      case 'refused':
        out.push({ ...base, ...EMPTY, result: 'refused', judged: judgedHere });
        break;
      case 'not_fetched':
        out.push({ ...base, ...EMPTY, result: 'not_fetched', judged: judgedHere });
        break;
    }
  }
  return out.sort(
    (a, b) =>
      (order.get(a.committee_id) ?? 0) - (order.get(b.committee_id) ?? 0) ||
      a.cycle - b.cycle ||
      a.file_number - b.file_number ||
      (a.line ?? '').localeCompare(b.line ?? ''),
  );
}

function cell(value: string | number | boolean | null): string {
  return value === null ? '' : String(value);
}

/** `filings.csv`: exactly FILINGS_COLUMNS, `\n` line ends. */
export function filingsCsv(rows: readonly FilingsRow[]): string {
  return csvText(
    FILINGS_COLUMNS,
    rows.map((row) => FILINGS_COLUMNS.map((column) => cell(row[column]))),
  );
}

export type KnownFigureReport = {
  committee_id: string;
  cycle: number;
  expected_cents: number;
  found_cents: number | null;
  difference_cents: number | null;
  expected_filings: number | null;
  found_filings: number | null;
  expected_own_cents: number | null;
  found_own_cents: number | null;
  expected_earmarked_cents: number | null;
  found_earmarked_cents: number | null;
};

/** The known figures beside the line 23 sums over the judged period filings; null where nothing was read. */
export function knownFigures(
  targets: readonly SelftestTarget[],
  outcomes: readonly FilingOutcome[],
): KnownFigureReport[] {
  const periods = periodFilings(outcomes);
  return KNOWN_FIGURES.map((figure) => {
    const target = targets.find((t) => t.committeeId === figure.committeeId);
    const read = outcomes.filter(
      (o): o is FilingOutcome & { kept: ReadFiling } =>
        o.committeeId === figure.committeeId &&
        isF3x(o.kept) &&
        periods.has(`${o.committeeId}|${String(o.fileNumber)}`) &&
        filingCycle(o) === figure.cycle &&
        target !== undefined &&
        target.judged &&
        target.lines.includes('23'),
    );
    const sum = (pick: (kept: ReadFiling) => number): number | null =>
      read.length === 0 ? null : read.reduce((total, o) => total + pick(o.kept), 0);
    const found = sum((kept) => kept.checks.find((c) => c.line === '23')?.summaryCents ?? 0);
    return {
      committee_id: figure.committeeId,
      cycle: figure.cycle,
      expected_cents: figure.totalCents,
      found_cents: found,
      difference_cents: found === null ? null : found - figure.totalCents,
      expected_filings: figure.filings,
      found_filings: read.length === 0 ? null : read.length,
      expected_own_cents: figure.ownCents,
      found_own_cents: sum((kept) => kept.ownCents),
      expected_earmarked_cents: figure.earmarkedCents,
      found_earmarked_cents: sum((kept) => kept.earmarkedCents),
    };
  });
}

// --- the host record -------------------------------------------------------------------------

type HostTally = { statuses: Map<string, number>; challenge: boolean };

/** How one answer is counted in a host's `statuses`. */
export function statusLabel(result: FetchResult | { kind: 'streamed'; status: number }): string {
  switch (result.kind) {
    case 'ok':
    case 'streamed':
      return String(result.status);
    case 'not_modified':
      return '304';
    case 'challenge':
      return String(result.status);
    case 'disallowed':
      return `disallowed:${result.reason}`;
    case 'error':
      // A status with a body the fetcher refused (too large, too slow) names its reason too.
      if (result.status === null) return `error:${result.reason}`;
      return result.reason === 'http_status'
        ? String(result.status)
        : `${String(result.status)}:${result.reason}`;
  }
}

/** Counts every answer per host, and whether a challenge page appeared, for `selftest.json`. */
export class HostRecorder {
  readonly #hosts = new Map<string, HostTally>();

  #note(url: string, label: string, challenge: boolean): void {
    let host: string;
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      host = 'invalid';
    }
    const tally = this.#hosts.get(host) ?? {
      statuses: new Map<string, number>(),
      challenge: false,
    };
    tally.statuses.set(label, (tally.statuses.get(label) ?? 0) + 1);
    tally.challenge ||= challenge;
    this.#hosts.set(host, tally);
  }

  #record(url: string, result: FetchResult | { kind: 'streamed'; status: number }): void {
    this.#note(url, statusLabel(result), result.kind === 'challenge');
  }

  /** The same fetcher, with every answer counted. */
  wrap(inner: Fetcher): Fetcher {
    const watch = async <T extends FetchResult | { kind: 'streamed'; status: number }>(
      req: FetchRequest,
      call: () => Promise<T>,
    ): Promise<T> => {
      try {
        const result = await call();
        this.#record(req.url, result);
        return result;
      } catch (error) {
        this.#note(req.url, 'thrown', false);
        throw error;
      }
    };
    return {
      fetch: (req) => watch(req, () => inner.fetch(req)),
      download: (req, key) => watch(req, () => inner.download(req, key)),
      stream: (req, consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>) =>
        watch(req, () => inner.stream(req, consume)),
    };
  }

  hosts(stopped: ReadonlySet<string>): {
    host: string;
    statuses: Record<string, number>;
    challenge: boolean;
    stopped: boolean;
  }[] {
    return [...this.#hosts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([host, tally]) => ({
        host,
        statuses: Object.fromEntries([...tally.statuses].sort(([a], [b]) => a.localeCompare(b))),
        challenge: tally.challenge,
        stopped: stopped.has(host),
      }));
  }
}

/** A refusal of the project's agent: a challenge, a 403 or a host stopped for the run (step 4). */
export function isRefusal(result: FetchResult): boolean {
  return (
    result.kind === 'challenge' ||
    (result.kind === 'error' && result.status === 403) ||
    (result.kind === 'disallowed' && result.reason === 'blocked_host')
  );
}

/** The recorded fallback of a refused filing: the daily zip when its date is known, else the local fetch. */
export function fallbackFor(date: string | null): Extract<KeptFiling, { kind: 'refused' }> {
  return date === null
    ? { kind: 'refused', fallback: 'local_fetch', date: null }
    : { kind: 'refused', fallback: 'daily_zip', date };
}

// --- selftest.json ---------------------------------------------------------------------------

const nullableInt = z.int().nullable();

export const SelftestJsonSchema = z.strictObject({
  run_id: z.string(),
  created_at: z.string(),
  from: z.enum(['owner_machine', 'github_runner']),
  product_token: z.string(),
  committees: z.array(
    z.strictObject({
      committee_id: z.string(),
      cycle: z.int(),
      list_source: z.enum([
        'openfec',
        'bulk_and_rss',
        'bulk',
        'bulk_partial_and_rss',
        'bulk_partial',
        'openfec_rate_limited',
        'openfec_unavailable',
      ]),
      filings_found: z.int().min(0),
      lookups_skipped: z.boolean(),
    }),
  ),
  bulk_files: z.array(
    z.strictObject({
      file: z.string(),
      cycle: z.int(),
      read: z.boolean(),
      reason: z.string().nullable(),
    }),
  ),
  over_itemised: z
    .strictObject({
      committeeId: z.string(),
      rowsCents: z.int(),
      summaryCents: z.int(),
      designationChecked: z.boolean(),
    })
    .nullable(),
  hosts: z.array(
    z.strictObject({
      host: z.string(),
      statuses: z.record(z.string(), z.int().min(0)),
      challenge: z.boolean(),
      stopped: z.boolean(),
    }),
  ),
  known_figures: z.array(
    z.strictObject({
      committee_id: z.string(),
      cycle: z.int(),
      expected_cents: z.int(),
      found_cents: nullableInt,
      difference_cents: nullableInt,
      expected_filings: nullableInt,
      found_filings: nullableInt,
      expected_own_cents: nullableInt,
      found_own_cents: nullableInt,
      expected_earmarked_cents: nullableInt,
      found_earmarked_cents: nullableInt,
    }),
  ),
  fallbacks: z.array(
    z.strictObject({
      committee_id: z.string(),
      file_number: z.int(),
      fallback: z.enum(['daily_zip', 'local_fetch']),
      date: z.string().nullable(),
    }),
  ),
  not_fetched: z.array(
    z.strictObject({ committee_id: z.string(), file_number: z.int(), reason: z.string() }),
  ),
});

export type SelftestJson = z.infer<typeof SelftestJsonSchema>;

// --- the command -----------------------------------------------------------------------------

export type SelftestDeps = {
  readonly repoRoot: string;
  /** The reader; a test replaces it to make one filing throw. */
  readonly read?: typeof readFiling;
  readonly loadMapping?: (repoRoot: string) => FecMapping;
  /** The hosts the pipeline's fetcher stopped in this run. */
  readonly stoppedHosts?: () => readonly string[];
};

type ListSource = SelftestJson['committees'][number]['list_source'];

export type FilingList = {
  readonly committeeId: string;
  readonly cycle: number;
  readonly source: ListSource;
  readonly fileNumbers: readonly number[];
  /** A filing's receipt date where the list gave one. */
  readonly dates: ReadonlyMap<number, string>;
};

/** One bulk file the lists and the pick are read from, and whether it was read whole. */
export type BulkFileRead = {
  readonly file: string;
  readonly cycle: number;
  readonly read: boolean;
  readonly reason: string | null;
};

export type SelftestLists = {
  readonly targets: readonly SelftestTarget[];
  readonly bulkFiles: readonly BulkFileRead[];
  readonly lists: readonly FilingList[];
  readonly pick: OverItemisedPick | null;
};

export type SelftestRun = {
  readonly exitCode: 0 | 1;
  /** The lists and the pick of a dry run, for the command line's counts. */
  readonly lists: SelftestLists | null;
};

function addTo(map: Map<string, Set<number>>, filer: string, n: number | null): void {
  if (n === null || filer === '') return;
  const set = map.get(filer) ?? new Set<number>();
  set.add(n);
  map.set(filer, set);
}

/** Error codes of a connection to the store that broke while a body streamed. */
const STORE_CONNECTION_CODES: ReadonlySet<string> = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ERR_STREAM_PREMATURE_CLOSE',
]);

/**
 * The reason a bulk file is recorded unread with when the store or the connection to it fails
 * while the file streams: `store_timeout` for a timeout or an abort, `store_error` for a store
 * answer or a broken connection. Null for any other error, which still ends the run.
 */
export function bulkStoreFailure(error: unknown): 'store_timeout' | 'store_error' | null {
  if (!(error instanceof Error)) return null;
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'store_timeout';
  if (error.name === 'RequestCanceled' || storeHttpStatus(error) !== null) return 'store_error';
  const code = 'code' in error && typeof error.code === 'string' ? error.code : null;
  return code !== null && STORE_CONNECTION_CODES.has(code) ? 'store_error' : null;
}

/** Step 3: the bulk passes, the pick and each committee's filing list. */
async function buildLists(run: RunContext): Promise<SelftestLists> {
  const sixIds = new Set(SELFTEST_COMMITTEES.map((c) => c.committeeId));
  const bulk = new Map<number, Map<string, Set<number>>>();
  const giverSums = new Map<string, number>();
  const bulkFiles: BulkFileRead[] = [];
  // A bulk file that cannot be read is recorded, and the lists that needed it are marked partial.
  const pass = async (file: string, cycle: number, call: () => Promise<unknown>) => {
    try {
      await call();
      bulkFiles.push({ file, cycle, read: true, reason: null });
      return true;
    } catch (error) {
      const reason =
        bulkStoreFailure(error) ??
        (error instanceof SummaryHeaderError
          ? 'summary_header'
          : error instanceof DatasetUnavailableError || error instanceof BulkFileError
            ? error.reason
            : null);
      if (reason === null) {
        throw error;
      }
      bulkFiles.push({ file, cycle, read: false, reason });
      run.log.warn('spike_fec_selftest.bulk_unavailable', { file, cycle, reason });
      return false;
    }
  };
  let pickInputsRead = true;
  for (const cycle of [2024, 2026] as const) {
    const numbers = new Map<string, Set<number>>();
    bulk.set(cycle, numbers);
    // Every filer's numbers in the pick's cycle, the named committees' in the other.
    const keep = (filer: string) =>
      cycle === OVER_ITEMISED_CYCLE ||
      SELFTEST_COMMITTEES.some((c) => c.committeeId === filer && c.cycles.includes(cycle));
    const oth = await pass(`oth${cycleSuffix(cycle)}.zip`, cycle, () =>
      streamOth(run, cycle, (row) => {
        if (keep(row.filer)) addTo(numbers, row.filer, row.fileNumber);
        if (cycle === OVER_ITEMISED_CYCLE) addGiverRow(giverSums, row);
      }),
    );
    if (cycle === OVER_ITEMISED_CYCLE && !oth) pickInputsRead = false;
    await pass(`pas2${cycleSuffix(cycle)}.zip`, cycle, () =>
      streamPas2(run, cycle, (row) => {
        if (keep(row.filer)) addTo(numbers, row.filer, row.fileNumber);
      }),
    );
  }
  let summaries: ReadonlyMap<string, CommitteeSummary> = new Map();
  const summariesRead = await pass(
    `committee_summary_${String(OVER_ITEMISED_CYCLE)}.csv`,
    OVER_ITEMISED_CYCLE,
    async () => {
      summaries = await loadCommitteeSummaries(run, OVER_ITEMISED_CYCLE);
    },
  );
  // The pick is made only on a whole `oth` file and a summary file, never on a part (recorded).
  const pick =
    pickInputsRead && summariesRead ? overItemisedPick(giverSums, summaries, sixIds) : null;
  const targets: SelftestTarget[] = [
    ...SELFTEST_COMMITTEES.map((c) => ({ ...c, judged: true })),
    ...(pick === null
      ? []
      : [
          {
            committeeId: pick.committeeId,
            cycles: [OVER_ITEMISED_CYCLE],
            lines: ['23'] as const,
            judged: false,
          },
        ]),
  ];

  const key = run.env.FEC_API_KEY;
  const state = { rateLimited: false };
  // Read through a call: listF3xFilings sets the flag.
  const limited = (): boolean => state.rateLimited;
  const rss: { available: boolean } = { available: true };
  const rssOf = async (committeeId: string): Promise<RssFiling[]> => {
    if (!rss.available) return [];
    try {
      return await fetchRssFilings(run, committeeId);
    } catch (error) {
      if (!(error instanceof RssUnavailableError)) throw error;
      rss.available = false;
      run.log.warn('spike_fec_selftest.rss_unavailable', { reason: error.reason });
      return [];
    }
  };
  const lists: FilingList[] = [];
  for (const target of targets) {
    for (const cycle of target.cycles) {
      let source: ListSource;
      if (key !== null && !limited()) {
        const listed = await listF3xFilings(run, key, target.committeeId, cycle, state);
        if (listed !== null) {
          lists.push({
            committeeId: target.committeeId,
            cycle,
            source: 'openfec',
            fileNumbers: [...new Set(listed.map((f) => f.fileNumber))].sort((a, b) => a - b),
            dates: new Map(
              listed.flatMap((f) =>
                f.receiptDate === null ? [] : [[f.fileNumber, f.receiptDate] as const],
              ),
            ),
          });
          continue;
        }
        source = limited() ? 'openfec_rate_limited' : 'openfec_unavailable';
      } else {
        source = key === null ? 'bulk_and_rss' : 'openfec_rate_limited';
      }
      const numbers = new Set(bulk.get(cycle)?.get(target.committeeId) ?? []);
      const partial = bulkFiles.some(
        (f) => f.cycle === cycle && !f.read && !f.file.endsWith('.csv'),
      );
      const latest = Math.max(...target.cycles);
      for (const item of await rssOf(target.committeeId)) {
        const itemCycle = item.coverageThrough === null ? latest : cycleOf(item.coverageThrough);
        if (item.formType.toUpperCase().startsWith('F3X') && itemCycle === cycle) {
          numbers.add(item.fileNumber);
        }
      }
      lists.push({
        committeeId: target.committeeId,
        cycle,
        source:
          source !== 'bulk_and_rss'
            ? source
            : partial
              ? rss.available
                ? 'bulk_partial_and_rss'
                : 'bulk_partial'
              : rss.available
                ? 'bulk_and_rss'
                : 'bulk',
        fileNumbers: [...numbers].sort((a, b) => a - b),
        dates: new Map(),
      });
    }
  }
  for (const list of lists) {
    run.log.info('spike_fec_selftest.list', {
      committeeId: list.committeeId,
      cycle: list.cycle,
      listSource: list.source,
      filings: list.fileNumbers.length,
    });
  }
  return { targets, bulkFiles, lists, pick };
}

/** Step 4: each listed filing fetched once, read, and its raw object deleted. */
async function fetchAndRead(
  run: RunContext,
  lists: SelftestLists,
  opts: {
    readonly mapping: FecMapping;
    readonly read: typeof readFiling;
    readonly written: Set<string>;
  },
): Promise<{ outcomes: FilingOutcome[]; refusedHosts: Set<string> }> {
  const outcomes: FilingOutcome[] = [];
  const refusedHosts = new Set<string>();
  for (const target of lists.targets) {
    const seen = new Set<number>();
    const types = target.lines.map((line) => LINE_TYPES[line]);
    for (const list of lists.lists
      .filter((l) => l.committeeId === target.committeeId)
      .sort((a, b) => a.cycle - b.cycle)) {
      for (const fileNumber of list.fileNumbers) {
        if (seen.has(fileNumber)) continue;
        seen.add(fileNumber);
        const date = list.dates.get(fileNumber) ?? null;
        const push = (kept: KeptFiling) =>
          outcomes.push({
            committeeId: target.committeeId,
            listedCycle: list.cycle,
            fileNumber,
            kept,
          });
        if (refusedHosts.has(DOCQUERY_HOST)) {
          push(fallbackFor(date));
          continue;
        }
        const objectKey = bucketKeys.rawFecFiling(target.committeeId, fileNumber);
        opts.written.add(objectKey);
        let result: FetchResult;
        try {
          result = await run.fetcher.download(
            {
              url: postedFilingUrl(fileNumber),
              class: 'adapter',
              maxBytes: POSTED_FILING_MAX_BYTES,
            },
            objectKey,
          );
        } catch (error) {
          if (!(error instanceof ForbiddenHostError)) throw error;
          result = { kind: 'disallowed', reason: 'blocked_host' };
        }
        if (isRefusal(result)) {
          refusedHosts.add(DOCQUERY_HOST);
          push(fallbackFor(date));
          continue;
        }
        if (result.kind !== 'ok') {
          push({
            kind: 'not_fetched',
            reason:
              result.kind === 'disallowed'
                ? result.reason
                : result.kind === 'error'
                  ? `${result.reason}${result.status === null ? '' : `_${String(result.status)}`}`
                  : result.kind,
          });
          continue;
        }
        try {
          const bytes = await run.bucket.getBytes(objectKey);
          if (bytes === null) {
            push({ kind: 'not_fetched', reason: 'not_stored' });
            continue;
          }
          let kept: KeptFiling;
          try {
            kept = keepRead(opts.read(bytes, opts.mapping, { fileNumber, lines: types }));
          } catch {
            // The reader failed on this filing: a parser fault, recorded like any other.
            kept = { kind: 'parser_error', reason: 'reader_threw' };
          }
          push(kept);
        } finally {
          // Deleted by the run that parsed it (12b 1.4).
          await run.bucket.delete([objectKey]);
        }
      }
    }
  }
  return { outcomes, refusedHosts };
}

/** Deletes every object this run wrote under `raw/fec-filings/` that is still there. */
async function sweepRaw(run: RunContext, written: ReadonlySet<string>): Promise<void> {
  if (written.size === 0 || run.bucket.dryRun) return;
  const left: string[] = [];
  for await (const object of run.bucket.list(bucketKeys.rawFecFilingsPrefix())) {
    if (written.has(object.key)) left.push(object.key);
  }
  if (left.length > 0) {
    await run.bucket.delete(left);
  }
  run.log.info('spike_fec_selftest.swept', {
    objectKey: loggedKey(bucketKeys.rawFecFilingsPrefix()),
    count: left.length,
  });
}

async function textOf(run: RunContext, key: string): Promise<string | null> {
  const bytes = await run.bucket.getBytes(key);
  return bytes === null ? null : Buffer.from(bytes).toString('utf8');
}

async function putText(run: RunContext, file: string, text: string, type: string): Promise<void> {
  await run.bucket.putBytes(
    bucketKeys.spikeReport(run.runId, file),
    new TextEncoder().encode(text),
    type,
  );
}

/** `spike-fec-selftest [--dry-run]`: exit 0 when every listed filing was attempted or recorded, 1 on a run error. */
export async function runFecSelftest(
  ctx: RunContext,
  deps: SelftestDeps,
  opts: { readonly dryRun: boolean } = { dryRun: false },
): Promise<SelftestRun> {
  const recorder = new HostRecorder();
  const run: RunContext = { ...ctx, fetcher: recorder.wrap(ctx.fetcher) };
  const written = new Set<string>();
  try {
    const mapping = (deps.loadMapping ?? loadFecMapping)(deps.repoRoot);
    const lists = await buildLists(run);
    if (opts.dryRun) {
      return { exitCode: 0, lists };
    }
    const { outcomes, refusedHosts } = await fetchAndRead(run, lists, {
      mapping,
      read: deps.read ?? readFiling,
      written,
    });
    const rows = filingsRows(lists.targets, outcomes);
    const csv = filingsCsv(rows);

    const plan = (await listPlans(run.bucket))[0] ?? null;
    const half = machineHalf({
      measuresJson:
        plan === null
          ? null
          : await textOf(run, bucketKeys.spikeReport(plan.run_id, 'measures.json')),
      walkCsv:
        plan === null ? null : await textOf(run, bucketKeys.spikeReport(plan.run_id, 'walk.csv')),
      filingsCsv: csv,
    });

    const stopped = new Set([...refusedHosts, ...(deps.stoppedHosts?.() ?? [])]);
    const hosts = recorder.hosts(stopped);
    const selftest: SelftestJson = {
      run_id: run.runId,
      created_at: run.now.toISOString(),
      from: run.isCi ? 'github_runner' : 'owner_machine',
      product_token: productToken(),
      committees: lists.lists.map((list) => ({
        committee_id: list.committeeId,
        cycle: list.cycle,
        list_source: list.source,
        filings_found: list.fileNumbers.length,
        lookups_skipped: list.source !== 'openfec',
      })),
      bulk_files: [...lists.bulkFiles],
      over_itemised: lists.pick,
      hosts,
      known_figures: knownFigures(lists.targets, outcomes),
      fallbacks: outcomes.flatMap((o) =>
        o.kept.kind === 'refused'
          ? [
              {
                committee_id: o.committeeId,
                file_number: o.fileNumber,
                fallback: o.kept.fallback,
                date: o.kept.date,
              },
            ]
          : [],
      ),
      not_fetched: outcomes.flatMap((o) =>
        o.kept.kind === 'not_fetched'
          ? [{ committee_id: o.committeeId, file_number: o.fileNumber, reason: o.kept.reason }]
          : [],
      ),
    };

    await putText(run, 'filings.csv', csv, 'text/csv; charset=utf-8');
    await putText(
      run,
      'machine-half.json',
      `${JSON.stringify(half, null, 2)}\n`,
      'application/json',
    );
    // Written last: a run is found by its selftest.json.
    await run.bucket.putJson(
      bucketKeys.spikeReport(run.runId, 'selftest.json'),
      selftest,
      SelftestJsonSchema,
    );

    const results: Record<string, number> = {};
    for (const row of rows) {
      const result = row.result.startsWith('parser_error') ? 'parser_error' : row.result;
      results[result] = (results[result] ?? 0) + 1;
    }
    run.log.info('spike_fec_selftest.done', {
      runId: run.runId,
      filings: outcomes.length,
      results,
      hosts: hosts.map((h) => ({ host: h.host, statuses: h.statuses, stopped: h.stopped })),
      overItemised: lists.pick?.committeeId ?? null,
      filingsHalf: half.filings.result,
    });
    return { exitCode: 0, lists: null };
  } catch (error) {
    run.log.error('spike_fec_selftest.failed', {
      runId: run.runId,
      errorClass: error instanceof Error ? error.name : 'Error',
    });
    return { exitCode: 1, lists: null };
  } finally {
    await sweepRaw(run, written);
  }
}
