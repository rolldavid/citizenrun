// PIPE-money-3l: Form 3L bundler rows. Each covered campaign's Form 3L filings are listed (OpenFEC
// with the key, else the filings log and the file numbers `fec-lobbyist-bundle` links carry),
// fetched once each as posted files, read for their SA3L lines and cached in the private prefix,
// reduced to the latest amendment per covered period with no period counted twice, and turned into
// `bundled_3l` rows keyed by the bundler's FEC id, never its name. Individual lobbyists are a count
// and a sum per person and period, stored only from five (L-money-small-group); no lobbyist's name
// is read past the reader. Logs carry counts, committee ids and file numbers only (INV-86).
import { IsoInstantSchema } from '@citizenrun/shared';
import { mayCountPeople, moneyRowKey } from '@citizenrun/shared/funding';
import { BMoneyReceiptSchema } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { form3lCacheKey } from '../lib/bucket.ts';
import { form3lThresholdFor } from '../lib/data-files-funding.ts';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { readFilingHeader } from '../sources/fec-raw/header.ts';
import type { FilingHeaderFields } from '../sources/fec-raw/header.ts';
import { loadFecMapping } from '../sources/fec-raw/mapping.ts';
import type { FecMapping } from '../sources/fec-raw/mapping.ts';
import { readFiling } from '../sources/fec-raw/reader.ts';
import type { FecRow } from '../sources/fec-raw/reader.ts';
import type { LobbyistBundleRow } from '../sources/fec/lobbyist-bundle.ts';
import { OPENFEC_BASE_URL, openFecRunState } from '../sources/fec/openfec.ts';
import { writeFilingHeader } from './coverage.ts';
import { cycleOfDate } from './period.ts';
import { deletePostedFiling, fetchPostedFiling } from './posted.ts';
import type { Line23Status } from './status.ts';
import type { BFinanceFilerLink, BMoneyReceipt, FilingLogEntry } from './types.ts';
import { appendAll } from '../lib/arrays.ts';

// ---------------------------------------------------------------------------------------------
// Types

export type Form3lListEntry = {
  recipientCommitteeId: string;
  fileNumber: number;
  filedOn: string | null;
  source: 'api' | 'log' | 'lobbyist_bundle';
};

/** One gzip NDJSON line per Form 3L file in `form3lCacheKey(cycle, recipient)`. */
export type Form3lCacheLine = {
  file_number: number;
  form: string;
  amends: number | null;
  report_code: string | null;
  coverage_from: string;
  coverage_through: string;
  /** Committee bundlers by FEC id, summed within the file. */
  bundlers: { committee_id: string; cents: number }[];
  /** Non-individual rows without a valid FEC id. */
  no_id_bundlers: number;
  /** The individual lobbyists' rows of this file: never a name. */
  lobbyists: { entries: number; cents: number };
  read_at: string;
};

export type Form3lFiling = Form3lCacheLine & { recipientCommitteeId: string; cycle: number };

export type Form3lLobbyistTotal = {
  personKey: string;
  cycle: number;
  count: number | null;
  cents: number | null;
};

export type Form3lRunReport = {
  listSource: 'api' | 'keyless' | 'mixed';
  listed: number;
  read: number;
  fromCache: number;
  unfetched: number[];
  faults: { fileNumber: number; reason: string; line: number | null }[];
  unlisted: number;
  superseded: number;
  contained: number;
  overlaps: { recipient: string; cycle: number }[];
  noIdBundlers: number;
  recipientNotCampaign: number;
  suppressed: number;
  bundlerNoStatus: number;
  bundlerUnreconciled: number;
  rows: number;
  lobbyistTotalsStored: number;
  lobbyistTotalsUnderFive: number;
  thresholdsMissing: number[];
  lookupsSkipped: string[];
};

export type Form3lStepInput = {
  cycles: readonly number[];
  links: readonly BFinanceFilerLink[];
  earmarked: readonly BMoneyReceipt[];
  thresholds: FundingFiles['form3lThresholds'];
  log: readonly FilingLogEntry[];
  lobbyistBundle: readonly LobbyistBundleRow[];
  lineStatus: (committeeId: string, cycle: number) => Line23Status | null;
  now: string;
};

export type Form3lStepResult = {
  ok: boolean;
  rows: BMoneyReceipt[];
  lobbyistTotals: Form3lLobbyistTotal[];
  citedFileNumbers: number[];
  report: Form3lRunReport;
};

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const CommitteeId = z.string().regex(/^C\d{8}$/);
const FileNumber = z.int().min(1).max(99_999_999);
const Cents = z.int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);

/** The private cache's line, read back strictly. */
export const Form3lCacheLineSchema = z.strictObject({
  file_number: FileNumber,
  form: z.string().min(1).max(10),
  amends: FileNumber.nullable(),
  report_code: z.string().min(1).max(20).nullable(),
  coverage_from: IsoDate,
  coverage_through: IsoDate,
  bundlers: z.array(z.strictObject({ committee_id: CommitteeId, cents: Cents })).max(10_000),
  no_id_bundlers: z.int().min(0),
  lobbyists: z.strictObject({ entries: z.int().min(0), cents: Cents }),
  read_at: IsoInstantSchema,
});

/** The entity type the mapping and the filings give an individual's SA3L row. */
export const INDIVIDUAL_ENTITY = 'IND';

/** The lookup a keyless run skips. */
export const FORM3L_LIST_LOOKUP = 'form3l_filing_list';

function emptyReport(): Form3lRunReport {
  return {
    listSource: 'keyless',
    listed: 0,
    read: 0,
    fromCache: 0,
    unfetched: [],
    faults: [],
    unlisted: 0,
    superseded: 0,
    contained: 0,
    overlaps: [],
    noIdBundlers: 0,
    recipientNotCampaign: 0,
    suppressed: 0,
    bundlerNoStatus: 0,
    bundlerUnreconciled: 0,
    rows: 0,
    lobbyistTotalsStored: 0,
    lobbyistTotalsUnderFive: 0,
    thresholdsMissing: [],
    lookupsSkipped: [],
  };
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// ---------------------------------------------------------------------------------------------
// One file's summary (pure)

/**
 * What a read of one Form 3L keeps: per committee bundler (its FEC id) the sum within the file,
 * the count of non-individual rows with no valid FEC id, and the individual lobbyists' row count
 * and sum. Null when the cover gives no coverage dates. Pure.
 */
export function form3lCacheLineOf(
  fileNumber: number,
  header: FilingHeaderFields,
  rows: readonly FecRow[],
  readAt: string,
): Form3lCacheLine | null {
  if (header.coverageFrom === null || header.coverageThrough === null) {
    return null;
  }
  const bundlers = new Map<string, number>();
  let noId = 0;
  let entries = 0;
  let lobbyistCents = 0;
  for (const row of rows) {
    if (row.type !== 'SA3L' || row.memo) {
      continue;
    }
    if ((row.bundlerEntityType ?? '').toUpperCase() === INDIVIDUAL_ENTITY) {
      entries += 1;
      lobbyistCents += row.cents;
    } else if (row.bundlerCommitteeId !== null) {
      bundlers.set(row.bundlerCommitteeId, (bundlers.get(row.bundlerCommitteeId) ?? 0) + row.cents);
    } else {
      // Always group by FEC id; a committee row without one is dropped and counted.
      noId += 1;
    }
  }
  return {
    file_number: fileNumber,
    form: `F3L${header.amendment === 'A' ? 'A' : 'N'}`,
    amends: header.amendsFileNumber,
    report_code: header.reportType,
    coverage_from: header.coverageFrom,
    coverage_through: header.coverageThrough,
    bundlers: [...bundlers]
      .sort(([a], [b]) => byteOrder(a, b))
      .map(([committee_id, cents]) => ({ committee_id, cents })),
    no_id_bundlers: noId,
    lobbyists: { entries, cents: lobbyistCents },
    read_at: readAt,
  };
}

// ---------------------------------------------------------------------------------------------
// The filing list

const FilingSchema = z.looseObject({
  committee_id: z.string().max(20).nullable().optional(),
  file_number: z.number().int().positive().nullable().optional(),
  receipt_date: z.string().max(40).nullable().optional(),
  coverage_start_date: z.string().max(40).nullable().optional(),
  coverage_end_date: z.string().max(40).nullable().optional(),
});
const PageSchema = z.looseObject({
  pagination: z.looseObject({ pages: z.number().int().min(0) }),
  results: z.array(FilingSchema),
});

/** At most this many pages of one cycle's Form 3L list are read. */
const MAX_PAGES = 50;

/** The Form 3L filings URL of one cycle and page; it never holds the key. */
export function form3lFilingsUrl(cycle: number, page: number): string {
  const query = new URLSearchParams({
    form_type: 'F3L',
    cycle: String(cycle),
    per_page: '100',
    page: String(page),
  });
  return `${OPENFEC_BASE_URL}filings/?${query.toString()}`;
}

function isoDay(value: string | null | undefined): string | null {
  const day = (value ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

type ApiFiling = {
  committeeId: string;
  fileNumber: number;
  filedOn: string | null;
  coverageFrom: string | null;
  coverageThrough: string | null;
};

/**
 * Every Form 3L filing OpenFEC lists for a cycle, page by page until the reply's page count.
 * `complete` is false when a page failed; a 429 also stops every later OpenFEC call of the run.
 */
async function apiForm3lFilings(
  ctx: RunContext,
  apiKey: string,
  cycle: number,
  state: { rateLimited: boolean },
): Promise<{ filings: ApiFiling[]; complete: boolean }> {
  const filings: ApiFiling[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    if (state.rateLimited) {
      return { filings, complete: false };
    }
    const result = await ctx.fetcher.fetch({
      url: form3lFilingsUrl(cycle, page),
      class: 'api',
      headers: { 'X-Api-Key': apiKey },
    });
    if (result.kind !== 'ok') {
      const status = 'status' in result ? result.status : null;
      if (status === 429) {
        state.rateLimited = true;
      }
      ctx.log.warn('money.form3l_list_api_stopped', { cycle, page, kind: result.kind, status });
      return { filings, complete: false };
    }
    const bytes = await ctx.bucket.getBytes(result.cacheKey);
    let parsed;
    try {
      parsed = PageSchema.safeParse(
        JSON.parse(Buffer.from(bytes ?? new Uint8Array()).toString('utf8')) as unknown,
      );
    } catch {
      parsed = null;
    }
    if (parsed === null || !parsed.success) {
      ctx.log.warn('money.form3l_list_api_stopped', { cycle, page, kind: 'invalid', status: null });
      return { filings, complete: false };
    }
    for (const row of parsed.data.results) {
      const committeeId = (row.committee_id ?? '').trim();
      if (
        !/^C\d{8}$/.test(committeeId) ||
        row.file_number === null ||
        row.file_number === undefined
      ) {
        continue;
      }
      filings.push({
        committeeId,
        fileNumber: row.file_number,
        filedOn: isoDay(row.receipt_date),
        coverageFrom: isoDay(row.coverage_start_date),
        coverageThrough: isoDay(row.coverage_end_date),
      });
    }
    if (page >= parsed.data.pagination.pages) {
      return { filings, complete: true };
    }
  }
  return { filings, complete: true };
}

const SOURCE_RANK: Readonly<Record<Form3lListEntry['source'], number>> = {
  api: 0,
  log: 1,
  lobbyist_bundle: 2,
};

/** The cycle of a date, or null when there is none. */
function cycleOrNull(date: string | null): number | null {
  return date === null ? null : cycleOfDate(date);
}

/**
 * The Form 3L filings of the recipients: OpenFEC's list per cycle with `FEC_API_KEY` (a 429 leaves
 * the rest of the list keyless, `mixed`); otherwise the filings log's `F3L` entries plus every
 * file number a `fec-lobbyist-bundle` row's link carries. A `fec-lobbyist-bundle` report of a
 * recipient in a loaded cycle that no listed file covers is counted `unlisted`.
 */
export async function listForm3lFilings(
  ctx: RunContext,
  input: {
    cycles: readonly number[];
    recipients: ReadonlySet<string>;
    log: readonly FilingLogEntry[];
    lobbyistBundle: readonly LobbyistBundleRow[];
  },
): Promise<{
  entries: Form3lListEntry[];
  report: Pick<Form3lRunReport, 'listSource' | 'unlisted' | 'lookupsSkipped'>;
}> {
  const cycles = [...new Set(input.cycles)].sort((a, b) => a - b);
  const loaded = new Set(cycles);
  const entries = new Map<number, Form3lListEntry>();
  const coverage: { committee: string; from: string; through: string }[] = [];
  const add = (entry: Form3lListEntry): void => {
    const previous = entries.get(entry.fileNumber);
    if (previous === undefined || SOURCE_RANK[entry.source] < SOURCE_RANK[previous.source]) {
      entries.set(entry.fileNumber, entry);
    }
  };
  const apiKey = ctx.env.FEC_API_KEY;
  const state = openFecRunState(ctx);
  const keylessCycles = new Set<number>();
  for (const cycle of cycles) {
    let complete = false;
    if (apiKey !== null && apiKey !== '' && !state.rateLimited) {
      const listed = await apiForm3lFilings(ctx, apiKey, cycle, state);
      for (const filing of listed.filings) {
        if (!input.recipients.has(filing.committeeId)) continue;
        add({
          recipientCommitteeId: filing.committeeId,
          fileNumber: filing.fileNumber,
          filedOn: filing.filedOn,
          source: 'api',
        });
        if (filing.coverageFrom !== null && filing.coverageThrough !== null) {
          coverage.push({
            committee: filing.committeeId,
            from: filing.coverageFrom,
            through: filing.coverageThrough,
          });
        }
      }
      complete = listed.complete;
    }
    if (!complete) {
      keylessCycles.add(cycle);
    }
  }
  // A keyless cycle, or an entry whose cycle is not known, is listed from the log and the links.
  const keyless = (date: string | null): boolean => {
    const cycle = cycleOrNull(date);
    return cycle === null ? keylessCycles.size > 0 : keylessCycles.has(cycle);
  };
  for (const entry of input.log) {
    if (!entry.form.toUpperCase().startsWith('F3L')) continue;
    if (!input.recipients.has(entry.committeeId)) continue;
    if (!keyless(entry.coverageThrough ?? entry.filedOn)) continue;
    add({
      recipientCommitteeId: entry.committeeId,
      fileNumber: entry.fileNumber,
      filedOn: entry.filedOn,
      source: 'log',
    });
    if (entry.coverageFrom !== null && entry.coverageThrough !== null) {
      coverage.push({
        committee: entry.committeeId,
        from: entry.coverageFrom,
        through: entry.coverageThrough,
      });
    }
  }
  for (const row of input.lobbyistBundle) {
    if (row.fileNumber === null || !input.recipients.has(row.committeeId)) continue;
    if (!keyless(row.coverageThrough)) continue;
    add({
      recipientCommitteeId: row.committeeId,
      fileNumber: row.fileNumber,
      filedOn: null,
      source: 'lobbyist_bundle',
    });
  }
  let unlisted = 0;
  for (const row of input.lobbyistBundle) {
    if (!input.recipients.has(row.committeeId) || row.coverageThrough === null) continue;
    if (!loaded.has(cycleOfDate(row.coverageThrough))) continue;
    const byNumber =
      row.fileNumber !== null &&
      entries.get(row.fileNumber)?.recipientCommitteeId === row.committeeId;
    const from = row.coverageFrom ?? row.coverageThrough;
    const byCoverage = coverage.some(
      (listed) =>
        listed.committee === row.committeeId &&
        listed.from <= from &&
        listed.through >= (row.coverageThrough ?? ''),
    );
    if (!byNumber && !byCoverage) {
      unlisted += 1;
    }
  }
  const listSource: Form3lRunReport['listSource'] =
    apiKey === null || apiKey === '' ? 'keyless' : keylessCycles.size > 0 ? 'mixed' : 'api';
  return {
    entries: [...entries.values()].sort(
      (a, b) =>
        byteOrder(a.recipientCommitteeId, b.recipientCommitteeId) || a.fileNumber - b.fileNumber,
    ),
    report: {
      listSource,
      unlisted,
      lookupsSkipped: listSource === 'keyless' ? [FORM3L_LIST_LOOKUP] : [],
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Reading, once per file, through the private cache

let defaultMapping: FecMapping | null = null;

function mappingOf(given: FecMapping | undefined): FecMapping {
  if (given !== undefined) return given;
  defaultMapping ??= loadFecMapping(repoRoot());
  return defaultMapping;
}

async function readCacheFile(
  ctx: RunContext,
  cycle: number,
  recipient: string,
): Promise<Map<number, Form3lCacheLine>> {
  const lines = new Map<number, Form3lCacheLine>();
  const found = await ctx.bucket.getStream(form3lCacheKey(cycle, recipient));
  if (found === null) {
    return lines;
  }
  for await (const line of readNdjsonGz(found.body, Form3lCacheLineSchema)) {
    lines.set(line.file_number, line);
  }
  return lines;
}

/** The cycles whose cache files may hold a listed file: each filing date's cycle and the one before. */
function candidateCycles(entries: readonly Form3lListEntry[], today: string): number[] {
  const cycles = new Set<number>([cycleOfDate(today), cycleOfDate(today) - 2]);
  for (const entry of entries) {
    if (entry.filedOn !== null) {
      cycles.add(cycleOfDate(entry.filedOn));
      cycles.add(cycleOfDate(entry.filedOn) - 2);
    }
  }
  return [...cycles].sort((a, b) => a - b);
}

/**
 * Reads the listed files: a file whose line is in its recipient's cache is read from it, and every
 * other one is fetched once as the posted file, read for its SA3L lines, written to the cache
 * (every line sorted by file number), given its header cache entry, and its raw object deleted.
 * `refused` and `unavailable` list the file under `unfetched`; `deferred` stops new fetches for the
 * run; a reader error is a fault, with its reason and line and never content, and is not cached.
 * Every cached line of a recipient is returned. `opts.cycles` names the cycles whose cache files
 * are read (by default each filing date's cycle and the one before).
 */
export async function readForm3lFilings(
  ctx: RunContext,
  entries: readonly Form3lListEntry[],
  opts: { cycles?: readonly number[]; mapping?: FecMapping } = {},
): Promise<{
  filings: Form3lFiling[];
  unfetched: number[];
  faults: Form3lRunReport['faults'];
  fromCache: number;
  read: number;
}> {
  const mapping = mappingOf(opts.mapping);
  const cycles = opts.cycles ?? candidateCycles(entries, ctx.today);
  const byRecipient = new Map<string, Form3lListEntry[]>();
  for (const entry of entries) {
    const list = byRecipient.get(entry.recipientCommitteeId) ?? [];
    list.push(entry);
    byRecipient.set(entry.recipientCommitteeId, list);
  }
  // `${cycle}|${recipient}` → that cache file's lines.
  const caches = new Map<string, Map<number, Form3lCacheLine>>();
  const cacheOf = async (cycle: number, recipient: string) => {
    const key = `${String(cycle)}|${recipient}`;
    let lines = caches.get(key);
    if (lines === undefined) {
      lines = await readCacheFile(ctx, cycle, recipient);
      caches.set(key, lines);
    }
    return lines;
  };
  const unfetched: number[] = [];
  const faults: Form3lRunReport['faults'] = [];
  const readNow = new Set<number>();
  let stopped = false;
  const recipients = [...byRecipient.keys()].sort(byteOrder);
  for (const recipient of recipients) {
    const cached = new Set<number>();
    for (const cycle of cycles) {
      for (const fileNumber of (await cacheOf(cycle, recipient)).keys()) cached.add(fileNumber);
    }
    const listed = (byRecipient.get(recipient) ?? []).sort((a, b) => a.fileNumber - b.fileNumber);
    for (const entry of listed) {
      if (cached.has(entry.fileNumber) || stopped) {
        continue;
      }
      const req = {
        committeeId: recipient,
        fileNumber: entry.fileNumber,
        filedOn: entry.filedOn,
      };
      const got = await fetchPostedFiling(ctx, req);
      if (got.kind === 'deferred') {
        stopped = true;
        continue;
      }
      if (got.kind !== 'ok') {
        unfetched.push(entry.fileNumber);
        continue;
      }
      try {
        const header = readFilingHeader(got.bytes, mapping);
        if ('error' in header) {
          faults.push({ fileNumber: entry.fileNumber, reason: header.error, line: null });
          continue;
        }
        if (header.form !== 'F3L') {
          faults.push({ fileNumber: entry.fileNumber, reason: 'not_form3l', line: null });
          continue;
        }
        const parsed = readFiling(got.bytes, mapping, {
          fileNumber: entry.fileNumber,
          lines: ['SA3L'],
        });
        if (parsed.kind === 'error') {
          faults.push({ fileNumber: entry.fileNumber, reason: parsed.reason, line: parsed.line });
          continue;
        }
        const line = form3lCacheLineOf(
          entry.fileNumber,
          header,
          parsed.rows,
          ctx.now.toISOString(),
        );
        if (line === null) {
          faults.push({ fileNumber: entry.fileNumber, reason: 'coverage_missing', line: null });
          continue;
        }
        const cycle = cycleOfDate(line.coverage_through);
        const lines = await cacheOf(cycle, recipient);
        lines.set(line.file_number, line);
        await ctx.bucket.putBytes(
          form3lCacheKey(cycle, recipient),
          encodeNdjsonGz([...lines.values()].sort((a, b) => a.file_number - b.file_number)),
          'application/gzip',
        );
        await writeFilingHeader(ctx, {
          fileNumber: entry.fileNumber,
          committeeId: recipient,
          form: header.form,
          reportCode: header.reportType,
          coverageFrom: header.coverageFrom,
          coverageThrough: header.coverageThrough,
          amends: header.amendsFileNumber,
          readAt: ctx.now.toISOString(),
        });
        readNow.add(entry.fileNumber);
      } finally {
        await deletePostedFiling(ctx, req);
      }
    }
  }
  const filings: Form3lFiling[] = [];
  let fromCache = 0;
  for (const [key, lines] of [...caches].sort(([a], [b]) => byteOrder(a, b))) {
    const [cycleText = '', recipient = ''] = key.split('|');
    if (!byRecipient.has(recipient)) continue;
    for (const line of lines.values()) {
      filings.push({ ...line, recipientCommitteeId: recipient, cycle: Number(cycleText) });
      if (!readNow.has(line.file_number)) fromCache += 1;
    }
  }
  filings.sort(
    (a, b) =>
      byteOrder(a.recipientCommitteeId, b.recipientCommitteeId) ||
      a.cycle - b.cycle ||
      a.file_number - b.file_number,
  );
  const read = readNow.size;
  ctx.log.info('money.form3l_read', {
    listed: entries.length,
    read,
    fromCache,
    unfetched: unfetched.length,
    faults: faults.length,
    deferred: stopped,
  });
  return { filings, unfetched: unfetched.sort((a, b) => a - b), faults, fromCache, read };
}

// ---------------------------------------------------------------------------------------------
// Selection (pure)

function inside(a: Form3lFiling, b: Form3lFiling): boolean {
  return a.coverage_from >= b.coverage_from && a.coverage_through <= b.coverage_through;
}

function overlap(a: Form3lFiling, b: Form3lFiling): boolean {
  return a.coverage_from <= b.coverage_through && b.coverage_from <= a.coverage_through;
}

/**
 * Per recipient and cycle: (a) per covered period the highest file number (the latest
 * amendment); (b) a kept filing whose coverage lies inside another kept filing's is dropped as
 * `contained`; (c) two kept filings that overlap without one containing the other are both
 * dropped and the pair is reported, so no bundled money is counted twice. Pure.
 */
export function selectForm3lFilings(filings: readonly Form3lFiling[]): {
  kept: Form3lFiling[];
  superseded: number;
  contained: number;
  overlaps: { recipient: string; cycle: number }[];
} {
  const groups = new Map<string, Form3lFiling[]>();
  for (const filing of filings) {
    const key = `${filing.recipientCommitteeId}|${String(filing.cycle)}`;
    const list = groups.get(key) ?? [];
    list.push(filing);
    groups.set(key, list);
  }
  const kept: Form3lFiling[] = [];
  let superseded = 0;
  let contained = 0;
  const overlaps: { recipient: string; cycle: number }[] = [];
  for (const key of [...groups.keys()].sort(byteOrder)) {
    const group = groups.get(key) ?? [];
    const latest = new Map<string, Form3lFiling>();
    for (const filing of group) {
      const period = `${filing.coverage_from}|${filing.coverage_through}`;
      const previous = latest.get(period);
      if (previous === undefined) {
        latest.set(period, filing);
        continue;
      }
      superseded += 1;
      if (filing.file_number > previous.file_number) latest.set(period, filing);
    }
    const periods = [...latest.values()].sort((a, b) => a.file_number - b.file_number);
    const outer = periods.filter(
      (filing) => !periods.some((other) => other !== filing && inside(filing, other)),
    );
    contained += periods.length - outer.length;
    const dropped = new Set<Form3lFiling>();
    for (let i = 0; i < outer.length; i += 1) {
      for (let j = i + 1; j < outer.length; j += 1) {
        const a = outer[i];
        const b = outer[j];
        if (a !== undefined && b !== undefined && overlap(a, b)) {
          dropped.add(a);
          dropped.add(b);
          overlaps.push({ recipient: a.recipientCommitteeId, cycle: a.cycle });
        }
      }
    }
    appendAll(
      kept,
      outer.filter((filing) => !dropped.has(filing)),
    );
  }
  kept.sort(
    (a, b) =>
      byteOrder(a.recipientCommitteeId, b.recipientCommitteeId) ||
      a.cycle - b.cycle ||
      a.file_number - b.file_number,
  );
  return { kept, superseded, contained, overlaps };
}

// ---------------------------------------------------------------------------------------------
// Rows and the lobbyists' totals (pure)

const CAMPAIGN_DESIGNATIONS: ReadonlySet<string> = new Set(['P', 'A']);
const PERSON_DESIGNATIONS: ReadonlySet<string> = new Set(['P', 'A', 'D', 'J']);

type LinkIndex = {
  /** `${cycle}|${committee}` → the person of a campaign (P or A) link. */
  campaign: Map<string, string>;
  /** `${person}|${cycle}` → every committee P-, A-, D- or J-linked to the person. */
  committees: Map<string, Set<string>>;
};

function indexLinks(links: readonly BFinanceFilerLink[]): LinkIndex {
  const campaign = new Map<string, string>();
  const committees = new Map<string, Set<string>>();
  for (const link of links) {
    if (link.scope !== 'federal' || link.filer_kind !== 'fec_committee') continue;
    const committee = link.fec_committee_id;
    const designation = link.fec_designation;
    if (committee === null || designation === null) continue;
    if (link.link_kind === 'campaign' && CAMPAIGN_DESIGNATIONS.has(designation)) {
      campaign.set(`${String(link.cycle)}|${committee}`, link.person_key);
    }
    if (PERSON_DESIGNATIONS.has(designation)) {
      const key = `${link.person_key}|${String(link.cycle)}`;
      const set = committees.get(key) ?? new Set<string>();
      set.add(committee);
      committees.set(key, set);
    }
  }
  return { campaign, committees };
}

/** The campaign committees (P or A links) of the loaded cycles: the step's recipients. */
export function form3lRecipients(
  links: readonly BFinanceFilerLink[],
  cycles: readonly number[],
): Set<string> {
  const loaded = new Set(cycles);
  const out = new Set<string>();
  for (const [key] of indexLinks(links).campaign) {
    const [cycle = '', committee = ''] = key.split('|');
    if (loaded.has(Number(cycle))) out.add(committee);
  }
  return out;
}

function formsUrl(recipient: string, fileNumber: number): string {
  return `https://docquery.fec.gov/cgi-bin/forms/${recipient}/${String(fileNumber)}/`;
}

type BundlerSum = { cents: number; files: number[]; through: string };

/**
 * The `bundled_3l` rows and the individual lobbyists' totals of the kept filings (PIPE-money-3l).
 * A kept filing whose recipient has no campaign link in its cycle builds nothing and is counted
 * `recipientNotCampaign`. A year of a kept filing's coverage end with no threshold fails the step:
 * no row and no total. A bundler with an `earmarked_through` row for the same person in the same
 * period, to any of the person's committees, gets no row (`suppressed`); one with no line 23
 * status, or an unreconciled one, gets none either. Pure.
 */
export function buildForm3lRows(
  kept: readonly Form3lFiling[],
  input: Omit<Form3lStepInput, 'log' | 'lobbyistBundle'>,
): Form3lStepResult {
  const report = emptyReport();
  const loaded = new Set(input.cycles);
  const links = indexLinks(input.links);
  const eligible: (Form3lFiling & { personKey: string })[] = [];
  for (const filing of kept) {
    if (!loaded.has(filing.cycle)) continue;
    const personKey = links.campaign.get(`${String(filing.cycle)}|${filing.recipientCommitteeId}`);
    if (personKey === undefined) {
      report.recipientNotCampaign += 1;
      continue;
    }
    eligible.push({ ...filing, personKey });
  }
  const missing = new Set<number>();
  for (const filing of eligible) {
    const year = Number(filing.coverage_through.slice(0, 4));
    if (form3lThresholdFor(input.thresholds, year) === null) missing.add(year);
  }
  if (missing.size > 0) {
    report.thresholdsMissing = [...missing].sort((a, b) => a - b);
    return { ok: false, rows: [], lobbyistTotals: [], citedFileNumbers: [], report };
  }

  const earmarks = new Set<string>();
  for (const row of input.earmarked) {
    if (row.channel !== 'earmarked_through' || row.committee_id === null) continue;
    if (row.recipient_committee_id === null) continue;
    earmarks.add(`${String(row.cycle)}|${row.committee_id}|${row.recipient_committee_id}`);
  }

  const groups = new Map<string, (Form3lFiling & { personKey: string })[]>();
  for (const filing of eligible) {
    report.noIdBundlers += filing.no_id_bundlers;
    const key = `${String(filing.cycle)}|${filing.recipientCommitteeId}`;
    const list = groups.get(key) ?? [];
    list.push(filing);
    groups.set(key, list);
  }

  const rows: BMoneyReceipt[] = [];
  const cited = new Set<number>();
  for (const key of [...groups.keys()].sort(byteOrder)) {
    const group = groups.get(key) ?? [];
    const first = group[0];
    if (first === undefined) continue;
    const { cycle, recipientCommitteeId: recipient, personKey } = first;
    const sums = new Map<string, BundlerSum>();
    for (const filing of group) {
      for (const bundler of filing.bundlers) {
        const sum = sums.get(bundler.committee_id) ?? { cents: 0, files: [], through: '' };
        sum.cents += bundler.cents;
        sum.files.push(filing.file_number);
        if (filing.coverage_through > sum.through) sum.through = filing.coverage_through;
        sums.set(bundler.committee_id, sum);
      }
    }
    const committees =
      links.committees.get(`${personKey}|${String(cycle)}`) ?? new Set([recipient]);
    for (const bundler of [...sums.keys()].sort(byteOrder)) {
      const sum = sums.get(bundler);
      if (sum === undefined) continue;
      if ([...committees].some((c) => earmarks.has(`${String(cycle)}|${bundler}|${c}`))) {
        report.suppressed += 1;
        continue;
      }
      const status = input.lineStatus(bundler, cycle);
      if (status === null) {
        report.bundlerNoStatus += 1;
        continue;
      }
      if (status === 'unreconciled') {
        report.bundlerUnreconciled += 1;
        continue;
      }
      if (sum.cents <= 0) continue;
      const files = [...new Set(sum.files)].sort((a, b) => a - b);
      const highest = files[files.length - 1] ?? 0;
      rows.push(
        BMoneyReceiptSchema.parse({
          source_key: moneyRowKey({
            form: 'federal_contribution',
            cycle,
            recipientCommitteeId: recipient,
            committeeId: bundler,
            channel: 'bundled_3l',
            jfcCommitteeId: null,
          }),
          scope: 'federal',
          cycle,
          channel: 'bundled_3l',
          election: null,
          election_year: null,
          position: null,
          entity_key: `fec:${bundler}`,
          committee_id: bundler,
          recipient_committee_id: recipient,
          candidate_id: null,
          state_filer_id: null,
          recipient_kind: 'campaign',
          via_committee_id: null,
          via_committee_name: null,
          jfc_own_cents: null,
          amount_net_cents: sum.cents,
          gross_cents: sum.cents,
          voids_cents: 0,
          refunds_cents: 0,
          refund_source: null,
          voids_unloaded_cents: null,
          count: null,
          count_kind: 'none',
          small_group: false,
          built_from: 'raw_form3l',
          earmark_text: false,
          notice_cents: null,
          notices_from: null,
          max_single_cents: null,
          matched_by_name: false,
          through: sum.through,
          source_files: files,
          source_url: formsUrl(recipient, highest),
          filer_status: status,
          checked_at: input.now,
        }),
      );
      for (const file of files) cited.add(file);
    }
  }

  // Individual lobbyists: per person and cycle, the largest number of rows in any one kept report
  // (one report lists each lobbyist once, so it is a floor on distinct people) and the sum over
  // every kept report; entries are never summed across reports (D-720).
  const people = new Map<
    string,
    { personKey: string; cycle: number; max: number; cents: number; files: number[] }
  >();
  for (const filing of eligible) {
    const key = `${filing.personKey}|${String(filing.cycle)}`;
    const total = people.get(key) ?? {
      personKey: filing.personKey,
      cycle: filing.cycle,
      max: 0,
      cents: 0,
      files: [],
    };
    total.max = Math.max(total.max, filing.lobbyists.entries);
    total.cents += filing.lobbyists.cents;
    total.files.push(filing.file_number);
    people.set(key, total);
  }
  const lobbyistTotals: Form3lLobbyistTotal[] = [];
  for (const total of people.values()) {
    if (total.max === 0) continue;
    const { personKey, cycle } = total;
    if (mayCountPeople(total.max)) {
      lobbyistTotals.push({ personKey, cycle, count: total.max, cents: total.cents });
      report.lobbyistTotalsStored += 1;
      for (const file of total.files) cited.add(file);
    } else {
      lobbyistTotals.push({ personKey, cycle, count: null, cents: null });
      report.lobbyistTotalsUnderFive += 1;
    }
  }
  rows.sort((a, b) => byteOrder(a.source_key, b.source_key));
  lobbyistTotals.sort((a, b) => byteOrder(a.personKey, b.personKey) || a.cycle - b.cycle);
  report.rows = rows.length;
  return {
    ok: true,
    rows,
    lobbyistTotals,
    citedFileNumbers: [...cited].sort((a, b) => a - b),
    report,
  };
}

// ---------------------------------------------------------------------------------------------
// The step

/**
 * Form 3L reports the step knows of (the filings log's `F3L` entries and the file numbers of
 * `fec-lobbyist-bundle`'s links) in a loaded cycle whose filer is no campaign committee: they are
 * never listed, read or built, only counted.
 */
function notCampaignReports(input: Form3lStepInput, recipients: ReadonlySet<string>): number {
  const loaded = new Set(input.cycles);
  const files = new Set<number>();
  for (const entry of input.log) {
    if (!entry.form.toUpperCase().startsWith('F3L') || recipients.has(entry.committeeId)) continue;
    const cycle = cycleOrNull(entry.coverageThrough ?? entry.filedOn);
    if (cycle !== null && loaded.has(cycle)) files.add(entry.fileNumber);
  }
  for (const row of input.lobbyistBundle) {
    if (row.fileNumber === null || recipients.has(row.committeeId)) continue;
    const cycle = cycleOrNull(row.coverageThrough);
    if (cycle !== null && loaded.has(cycle)) files.add(row.fileNumber);
  }
  return files.size;
}

/** Runs PIPE-money-3l: recipients, the filing list, the reads, the selection, the rows. */
export async function runForm3lStep(
  ctx: RunContext,
  input: Form3lStepInput,
): Promise<Form3lStepResult> {
  const recipients = form3lRecipients(input.links, input.cycles);
  const listed = await listForm3lFilings(ctx, {
    cycles: input.cycles,
    recipients,
    log: input.log,
    lobbyistBundle: input.lobbyistBundle,
  });
  const read = await readForm3lFilings(ctx, listed.entries, { cycles: input.cycles });
  const selected = selectForm3lFilings(read.filings);
  const built = buildForm3lRows(selected.kept, {
    cycles: input.cycles,
    links: input.links,
    earmarked: input.earmarked,
    thresholds: input.thresholds,
    lineStatus: input.lineStatus,
    now: input.now,
  });
  const report: Form3lRunReport = {
    ...built.report,
    listSource: listed.report.listSource,
    listed: listed.entries.length,
    read: read.read,
    fromCache: read.fromCache,
    unfetched: read.unfetched,
    faults: read.faults,
    unlisted: listed.report.unlisted,
    superseded: selected.superseded,
    contained: selected.contained,
    overlaps: selected.overlaps,
    recipientNotCampaign: built.report.recipientNotCampaign + notCampaignReports(input, recipients),
    lookupsSkipped: listed.report.lookupsSkipped,
  };
  ctx.log.info('money.form3l', {
    ok: built.ok,
    listSource: report.listSource,
    listed: report.listed,
    read: report.read,
    rows: report.rows,
    suppressed: report.suppressed,
    unfetched: report.unfetched.length,
    thresholdsMissing: report.thresholdsMissing,
  });
  return { ...built, report };
}
