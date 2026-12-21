// Report types and the coverage end of a report (PIPE-money-status; 3.1 rule 8 of PIPE-money).
// A report whose period the calendar fixes ends on a date computed from its type and year; any
// other report's end is read once from its own header and cached per file number, because a file
// number never changes.
import { bucketKeys } from '../lib/bucket.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { readReportHeader } from '../sources/fec-raw/header.ts';
import { loadFecMapping } from '../sources/fec-raw/mapping.ts';
import type { FecMapping } from '../sources/fec-raw/mapping.ts';
import { deletePostedFiling, fetchPostedFiling } from './posted.ts';
import { FilingHeaderEntrySchema } from './types.ts';
import type { CoverageEndFn, FilingHeaderEntry, FilingLogEntry } from './types.ts';

export type ReportTypeInfo = {
  code: string;
  name: string;
  rule: 'month' | 'quarter' | 'midyear' | 'yearend' | 'election' | 'termination' | 'other';
};

function entry(code: string, name: string, rule: ReportTypeInfo['rule']): [string, ReportTypeInfo] {
  return [code, Object.freeze({ code, name, rule })];
}

/**
 * The FEC's report type codes and names, copied from its published list
 * https://www.fec.gov/campaign-finance-data/report-type-code-descriptions/ (read 2026-12-04).
 */
export const REPORT_TYPES: Readonly<Record<string, ReportTypeInfo>> = Object.freeze(
  Object.fromEntries([
    entry('12C', 'Pre-convention', 'election'),
    entry('12G', 'Pre-general', 'election'),
    entry('12P', 'Pre-primary', 'election'),
    entry('12R', 'Pre-Runoff', 'election'),
    entry('12S', 'Pre-special', 'election'),
    entry('30D', 'Post-Election', 'election'),
    entry('30G', 'Post-general', 'election'),
    entry('30P', 'Post-primary', 'election'),
    entry('30R', 'Post-runoff', 'election'),
    entry('30S', 'Post-special', 'election'),
    entry('60D', 'Post-convention', 'other'),
    entry('ADJ', 'Comprehensive adjusted amendment', 'other'),
    entry('CA', 'Comprehensive amendment', 'other'),
    entry('M10', 'October monthly', 'month'),
    entry('M11', 'November monthly', 'month'),
    entry('M12', 'December monthly', 'month'),
    entry('M2', 'February monthly', 'month'),
    entry('M3', 'March monthly', 'month'),
    entry('M4', 'April monthly', 'month'),
    entry('M5', 'May monthly', 'month'),
    entry('M6', 'June monthly', 'month'),
    entry('M7', 'July monthly', 'month'),
    entry('M8', 'August monthly', 'month'),
    entry('M9', 'September monthly', 'month'),
    entry('MY', 'Mid-year', 'midyear'),
    entry('Q1', 'April quarterly', 'quarter'),
    entry('Q2', 'July quarterly', 'quarter'),
    entry('Q3', 'October quarterly', 'quarter'),
    entry('TER', 'Termination', 'termination'),
    entry('YE', 'Year end', 'yearend'),
    entry('90S', 'Post inaugural supplement', 'other'),
    entry('90D', 'Post inaugural', 'other'),
    entry('48H', '48-hour', 'other'),
    entry('24H', '24-hour', 'other'),
  ]),
);

/** The FEC's name of a report type, or null for a code its list does not hold. */
export function reportName(code: string | null): string | null {
  if (code === null) {
    return null;
  }
  return REPORT_TYPES[code.trim().toUpperCase()]?.name ?? null;
}

const MONTH_REPORT = /^M([2-9]|1[0-2])$/;
const FIXED_ENDS: Readonly<Record<string, string>> = {
  Q1: '03-31',
  Q2: '06-30',
  Q3: '09-30',
  MY: '06-30',
  YE: '12-31',
};

function lastDayOfMonth(year: number, month: number): number {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
}

/**
 * The coverage end the calendar fixes for a report type in `year` (the year of the transaction
 * dates the report holds): `M<n>` covers the month before `n`, so it ends on that month's last
 * day; `Q1`, `Q2`, `Q3`, `MY` and `YE` end on their fixed days; any other code is null. Pure.
 */
export function calendarCoverageEnd(code: string, year: number): string | null {
  if (!Number.isInteger(year) || year < 1000 || year > 9999) {
    return null;
  }
  const upper = code.trim().toUpperCase();
  const month = MONTH_REPORT.exec(upper)?.[1];
  if (month !== undefined) {
    const covered = Number(month) - 1;
    const day = lastDayOfMonth(year, covered);
    return `${String(year)}-${String(covered).padStart(2, '0')}-${String(day)}`;
  }
  const fixed = FIXED_ENDS[upper];
  return fixed === undefined ? null : `${String(year)}-${fixed}`;
}

/** The cached headers of these file numbers; a number with no cache entry is absent. */
export async function loadFilingHeaders(
  ctx: RunContext,
  fileNumbers: readonly number[],
): Promise<Map<number, FilingHeaderEntry>> {
  const out = new Map<number, FilingHeaderEntry>();
  // These are immutable objects in our private store. Leave public FEC reads serial.
  // Bound both outstanding reads and promises, even on the first nationwide build.
  const unique = [...new Set(fileNumbers)];
  const width = 12;
  for (let i = 0; i < unique.length; i += width) {
    const entries = await Promise.all(
      unique.slice(i, i + width).map(async (fileNumber) => {
        const found = await ctx.bucket.getJson(
          bucketKeys.filingHeaderKey(fileNumber),
          FilingHeaderEntrySchema,
        );
        if (found !== null && found.fileNumber !== fileNumber) {
          throw new Error('Filing header cache key mismatch');
        }
        return found;
      }),
    );
    for (const found of entries) {
      if (found !== null) out.set(found.fileNumber, found);
    }
  }
  return out;
}

/**
 * Writes one header cache entry, once: an entry that exists is never changed. Returns true when
 * it wrote one.
 */
export async function writeFilingHeader(
  ctx: RunContext,
  value: FilingHeaderEntry,
): Promise<boolean> {
  const key = bucketKeys.filingHeaderKey(value.fileNumber);
  if ((await ctx.bucket.head(key)) !== null) {
    return false;
  }
  await ctx.bucket.putJson(key, value, FilingHeaderEntrySchema);
  return true;
}

let defaultMapping: FecMapping | null = null;

function mapping(): FecMapping {
  defaultMapping ??= loadFecMapping(repoRoot());
  return defaultMapping;
}

/**
 * Reads the header of each wanted filing that has no cache entry yet, in the order given, until
 * `maxFetches` posted files have been asked for: the posted file through `fetchPostedFiling`, only
 * its header parsed, the cache entry written and the raw object deleted at once. The rest are
 * returned as `pending` for a later run; a fetch the daily cap defers ends the reads.
 */
export async function ensureFilingHeaders(
  ctx: RunContext,
  wanted: readonly { committeeId: string; fileNumber: number; filedOn: string | null }[],
  opts: { maxFetches: number },
): Promise<{ read: number; pending: number[] }> {
  let read = 0;
  let fetches = 0;
  let stopped = false;
  const pending: number[] = [];
  const seen = new Set<number>();
  for (const want of wanted) {
    if (seen.has(want.fileNumber)) {
      continue;
    }
    seen.add(want.fileNumber);
    if ((await ctx.bucket.head(bucketKeys.filingHeaderKey(want.fileNumber))) !== null) {
      continue;
    }
    if (stopped || fetches >= opts.maxFetches) {
      pending.push(want.fileNumber);
      continue;
    }
    fetches += 1;
    const result = await fetchPostedFiling(ctx, want);
    if (result.kind === 'deferred') {
      stopped = true;
      pending.push(want.fileNumber);
      continue;
    }
    if (result.kind !== 'ok') {
      pending.push(want.fileNumber);
      continue;
    }
    try {
      const header = readReportHeader(result.bytes, mapping(), want.committeeId);
      if ('error' in header) {
        ctx.log.warn('money.header_unreadable', {
          committeeId: want.committeeId,
          fileNumber: want.fileNumber,
          reason: header.error,
        });
        pending.push(want.fileNumber);
        continue;
      }
      await writeFilingHeader(ctx, {
        fileNumber: want.fileNumber,
        committeeId: want.committeeId,
        form: header.form,
        reportCode: header.reportType,
        coverageFrom: header.coverageFrom,
        coverageThrough: header.coverageThrough,
        amends: header.amendsFileNumber,
        readAt: ctx.now.toISOString(),
      });
      read += 1;
    } finally {
      await deletePostedFiling(ctx, want);
    }
  }
  ctx.log.info('money.filing_headers', { read, pending: pending.length, fetches });
  return { read, pending };
}

/**
 * The build has already enumerated the cache and ordered unique missing filings by priority.
 * Limit fresh downloads so one backfill cannot starve publication. Keep three quarters of
 * each batch for the newest reports and walk the rest daily, including past failed headers.
 * Untouched files cost no HEAD requests. They remain pending, with no inferred dates.
 */
export async function fillBuildHeaders(
  ctx: RunContext,
  missing: Parameters<typeof ensureFilingHeaders>[1],
  budget = 180,
): Promise<{ read: number; pending: number[] }> {
  if (!Number.isSafeInteger(budget) || budget < 1) throw new Error('Invalid filing header budget');
  const ordered = [...missing];
  if (missing.length > budget) {
    const reserve = Math.ceil(budget / 4);
    const priority = budget - reserve;
    const tail = missing.slice(priority);
    const day = Math.floor(Date.parse(ctx.today) / 86_400_000);
    const offset = (day * reserve) % tail.length;
    ordered.length = priority;
    for (const entry of tail.slice(offset)) ordered.push(entry);
    for (const entry of tail.slice(0, offset)) ordered.push(entry);
  }
  const { read, pending } = await ensureFilingHeaders(ctx, ordered.slice(0, budget), {
    maxFetches: budget,
  });
  for (const entry of ordered.slice(budget)) pending.push(entry.fileNumber);
  ctx.log.info('money.header_backlog', { wanted: missing.length, read, pending: pending.length });
  return { read, pending };
}

/**
 * The coverage end of a report: the header cache first, then the filings log entry's
 * `coverageThrough`, then the calendar end of its report type in the transaction year; else null.
 */
export function makeCoverageEnd(
  headers: ReadonlyMap<number, FilingHeaderEntry>,
  log: ReadonlyMap<number, FilingLogEntry>,
): CoverageEndFn {
  return (fileNumber, reportType, transactionYear) => {
    const fromHeader = headers.get(fileNumber)?.coverageThrough ?? null;
    if (fromHeader !== null) {
      return fromHeader;
    }
    const fromLog = log.get(fileNumber)?.coverageThrough ?? null;
    if (fromLog !== null) {
      return fromLog;
    }
    if (reportType === null || transactionYear === null) {
      return null;
    }
    return calendarCoverageEnd(reportType, transactionYear);
  };
}
