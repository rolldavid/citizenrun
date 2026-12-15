// California's state lobbying adapter (PIPE-money-lobbying-state; D-942 O-P) on the Secretary of
// State's CAL-ACCESS export, the same zip the finance reader stores. The zip is downloaded through
// PIPE-fetch as `dataset` class into the export's dataset edition of the day, then streamed from
// the bucket entry by entry (no file is held whole). Only the quarterly reports of lobbyist
// employers and lobbying coalitions (Form 635) are read: the filer is the employer. A report
// filed by a lobbyist (Form 615), a lobbying firm (Form 625) or another person (Form 645) is never
// read, so no lobbyist or firm is named, and a Form 635 filer with a first name is a person and is
// counted and dropped. The employer-year is the reports' summary of payments; its cross-check
// (D-944) is Part III of the same reports, where payments to firms and activity expenses are
// itemized. The person an activity expense benefited stays in memory for the reviewed match;
// payees, addresses, phones and the signer are never read past the header check, and no name is
// logged. Every year the run asks for, from 2018 (D-1024), is read from the same export.
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { RunContext, StageResult } from '../../lib/runner.ts';
import { ZipStreamError, readZipSequential } from '../../lib/zip-stream.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import { editionsDiffer, storedEditions } from '../../money/lobbying-state/editions.ts';
import { LobbyDatasetError } from '../../money/lobbying-state/types.ts';
import type {
  LobbyAdapterReport,
  LobbyCrossCheck,
  LobbyEmployerYear,
  LobbyOfficialRecord,
  StateLobbyingAdapter,
} from '../../money/lobbying-state/types.ts';
import {
  CA_CALACCESS_DATASET,
  CA_CALACCESS_MAX_BYTES,
  CA_CALACCESS_SOURCE_PAGE,
  CA_CALACCESS_ZIP_FILE,
} from '../ca-calaccess.ts';
import { ensureDatasetFile, readEditionRecord } from '../dataset.ts';

export const CA_LOBBY_ADAPTER_ID = 'ca-lobby';
export const CA_LOBBY_CALACCESS = 'ca-lobby-calaccess';
export const CA_LOBBY_DATASETS = [CA_LOBBY_CALACCESS] as const;
/** The fault of a table whose header is not its data/sources.yaml `files` columns, or that is missing. */
export const CA_LOBBY_FIELDS_CHANGED = 'ca_lobby_fields_changed';

/** The zip members read, in the order the export holds them (covers first). */
export const CA_LOBBY_FILES = {
  covers: 'CalAccess/DATA/CVR_LOBBY_DISCLOSURE_CD.TSV',
  expenses: 'CalAccess/DATA/LEXP_CD.TSV',
  payments: 'CalAccess/DATA/LPAY_CD.TSV',
  summary: 'CalAccess/DATA/SMRY_CD.TSV',
} as const;

/** The columns read from each member; every other column is passed over at parse. */
const READ_COLUMNS: Readonly<Record<keyof typeof CA_LOBBY_FILES, readonly string[]>> = {
  covers: [
    'FILING_ID',
    'AMEND_ID',
    'FORM_TYPE',
    'FILER_ID',
    'FILER_NAML',
    'FILER_NAMF',
    'FROM_DATE',
    'THRU_DATE',
  ],
  expenses: [
    'FILING_ID',
    'AMEND_ID',
    'FORM_TYPE',
    'TRAN_ID',
    'BENE_NAME',
    'BENE_POSIT',
    'BENE_AMT',
    'AMOUNT',
  ],
  payments: ['FILING_ID', 'AMEND_ID', 'FORM_TYPE', 'PER_TOTAL'],
  summary: ['FILING_ID', 'AMEND_ID', 'LINE_ITEM', 'FORM_TYPE', 'AMOUNT_A'],
};

/** The report of a lobbyist employer or a lobbying coalition. */
const EMPLOYER_FORM = 'F635';
/** Part III: A in-house lobbyists, B lobbying firms, C activity expenses, D other payments. */
const PART_A = 'F635P3A';
const PART_B = 'F635P3B';
const PART_C = 'F635P3C';
const PART_D = 'F635P3D';
/** The summary of payments' lines: compensation is A plus B, expenses C plus D (E is outside the total). */
const COMPENSATION_LINES = ['A', 'B'] as const;
const EXPENSE_LINES = ['C', 'D'] as const;
/** Part III's own totals: section A's amount this period and section D's total. */
const PART_A_TOTAL = `${PART_A}:1`;
const PART_D_TOTAL = `${PART_D}:3`;

const ROLE_MAX = 200;
const AMOUNT_TEXT_MAX = 300;
const FILER_ID = /^[A-Za-z0-9]{1,20}$/;
const FILING_ID = /^\d{1,12}$/;
const RECORD_ID = /^[A-Za-z0-9._-]{1,80}$/;
const AMEND_ID = /^\d{1,4}$/;
/** CAL-ACCESS dates: `M/D/YYYY h:mm:ss AM`. */
const DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/;
const DECIMAL = /^\d{1,10}(\.\d{1,2})?$/;
/** The download's failures that are a refusal of the host. */
const REFUSALS: ReadonlySet<string> = new Set([
  'challenge',
  'blocked_host',
  'needs_browser',
  'local_only',
  'terms_unread',
  'not_https',
]);

export type CaLobbyOptions = {
  /** data/sources.yaml's entries; read from the repository when absent. */
  readonly sources?: () => Promise<readonly SourceEntry[]>;
};

type Filing = {
  readonly filingId: string;
  readonly amend: number;
  readonly filerId: string;
  readonly name: string;
  readonly person: boolean;
  readonly from: string | null;
  readonly thru: string | null;
};

type Expense = {
  readonly filingId: string;
  readonly tranId: string;
  readonly name: string;
  readonly position: string;
  readonly amount: string;
};

type Kept = Filing & { readonly year: number };

type ExportRead = {
  /** The kept reports of the window, by filing id. */
  readonly filings: ReadonlyMap<string, Kept>;
  /** Per filing, the summary lines and Part III totals read (`<form>:<line>`), in cents or null. */
  readonly lines: ReadonlyMap<string, ReadonlyMap<string, number | null>>;
  /** Per filing, the itemized payments to firms and activity expenses; null once one is unreadable. */
  readonly itemized: ReadonlyMap<string, { payments: number | null; expenses: number | null }>;
  readonly expenses: readonly Expense[];
};

function oneLine(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

/** A CAL-ACCESS date as `YYYY-MM-DD`, or null. */
export function caLobbyDate(text: string): string | null {
  const match = DATE.exec(text.trim());
  if (match === null) return null;
  const [, month, day, year] = match;
  const iso = `${year ?? ''}-${(month ?? '').padStart(2, '0')}-${(day ?? '').padStart(2, '0')}`;
  const time = Date.parse(`${iso}T00:00:00Z`);
  return Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== iso ? null : iso;
}

/** A beneficiary's amount as filed: a plain figure as dollars and cents, else the words. */
export function caLobbyAmountText(filed: string): string | null {
  const text = oneLine(filed);
  if (text === '') return null;
  if (DECIMAL.test(text)) {
    const [whole, cents] = text.split('.');
    return cents === undefined ? `$${whole ?? ''}` : `$${whole ?? ''}.${cents.padEnd(2, '0')}`;
  }
  return text.slice(0, AMOUNT_TEXT_MAX);
}

/** A Last-Modified date as an ISO instant; null when absent or not a date. */
function instantOf(httpDate: string | null): string | null {
  if (httpDate === null) return null;
  const time = Date.parse(httpDate);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

function sumOrNull(values: readonly (number | null)[]): number | null {
  return values.every((value) => value === null)
    ? null
    : values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** California's adapter; one per run (`report()` counts this instance's requests). */
export function createCaLobbyAdapter(opts: CaLobbyOptions = {}): StateLobbyingAdapter {
  const datasets: Record<string, StageResult['datasets'][string]> = {};
  const dropped = new Map<string, number>();
  const counts = { rowsRead: 0, requests: 0 };
  const reads = new Map<string, Promise<ExportRead>>();
  let sources: Promise<readonly SourceEntry[]> | null = null;

  const drop = (reason: string): void => {
    dropped.set(reason, (dropped.get(reason) ?? 0) + 1);
  };

  const entryOf = async (): Promise<SourceEntry & { files: NonNullable<SourceEntry['files']> }> => {
    sources ??= (opts.sources ?? (() => loadSources()))();
    const entry = (await sources).find((source) => source.id === CA_LOBBY_CALACCESS);
    if (entry?.files === undefined || !entry.url.startsWith('https://')) {
      throw new LobbyDatasetError(CA_LOBBY_CALACCESS, 'not_registered');
    }
    return entry as SourceEntry & { files: NonNullable<SourceEntry['files']> };
  };

  /** Cents of a filed amount; null when empty, and null (counted) when negative or unreadable. */
  const centsOf = (value: string | undefined): { readonly cents: number | null; ok: boolean } => {
    const text = oneLine(value);
    if (text === '') return { cents: null, ok: true };
    try {
      const cents = parseCents(text);
      if (cents < 0) {
        drop('negative_amount');
        return { cents: null, ok: false };
      }
      return { cents, ok: true };
    } catch (error) {
      if (error instanceof AmountFormatError) {
        drop('unparsable_amount');
        return { cents: null, ok: false };
      }
      throw error;
    }
  };

  /**
   * Reads one tab-separated member: the columns it reads must be registered, and its header must be
   * the registered columns; a line with another field count is counted and passed over. `first`
   * sees the line's first field before it is split, so most lines of a large member are passed
   * over unsplit.
   */
  const readMember = async (
    body: Readable,
    columns: readonly string[],
    read: readonly string[],
    first: (filingId: string) => boolean,
    onRow: (cell: (name: string) => string) => void,
  ): Promise<void> => {
    if (read.some((name) => !columns.includes(name))) {
      throw new LobbyDatasetError(CA_LOBBY_CALACCESS, CA_LOBBY_FIELDS_CHANGED);
    }
    const index = new Map(columns.map((name, i) => [name, i]));
    let header = false;
    for await (const line of createInterface({ input: body, crlfDelay: Infinity })) {
      if (!header) {
        const names = line.split('\t').map((name) => name.trim());
        if (names.length !== columns.length || names.some((name, i) => name !== columns[i])) {
          throw new LobbyDatasetError(CA_LOBBY_CALACCESS, CA_LOBBY_FIELDS_CHANGED);
        }
        header = true;
        continue;
      }
      if (line === '') continue;
      counts.rowsRead += 1;
      const tab = line.indexOf('\t');
      if (!first((tab === -1 ? line : line.slice(0, tab)).trim())) continue;
      const record = line.split('\t');
      if (record.length !== columns.length) {
        drop('malformed_line');
        continue;
      }
      onRow((name) => (record[index.get(name) ?? -1] ?? '').trim());
    }
    if (!header) {
      throw new LobbyDatasetError(CA_LOBBY_CALACCESS, CA_LOBBY_FIELDS_CHANGED);
    }
  };

  /** The day's copy of the export in its dataset edition: downloaded, or confirmed unchanged. */
  const ensureCopy = async (
    ctx: RunContext,
    url: string,
  ): Promise<{ key: string; edition: string; downloadedOn: string }> => {
    counts.requests += 1;
    const copy = await ensureDatasetFile(ctx, {
      dataset: CA_CALACCESS_DATASET,
      edition: ctx.today,
      url,
      file: CA_CALACCESS_ZIP_FILE,
      maxBytes: CA_CALACCESS_MAX_BYTES,
    });
    if ('needsSeed' in copy) {
      // A page where the zip was expected is a gate or an error page, never parsed.
      throw new LobbyDatasetError(CA_LOBBY_CALACCESS, 'layout_changed');
    }
    if ('failed' in copy) {
      const refused = REFUSALS.has(copy.failed);
      throw new LobbyDatasetError(CA_LOBBY_CALACCESS, refused ? 'refused' : 'failed');
    }
    const record = await readEditionRecord(ctx, CA_CALACCESS_DATASET, ctx.today);
    const file = record?.files.find((f) => f.name === CA_CALACCESS_ZIP_FILE);
    if (record === null || file === undefined) {
      throw new LobbyDatasetError(CA_LOBBY_CALACCESS, 'failed');
    }
    return {
      key: copy.key,
      edition: instantOf(file.last_modified) ?? `sha256:${file.sha256}`,
      downloadedOn: record.confirmed_on ?? record.downloaded_on,
    };
  };

  /** The export read once per run: the window's employer reports, their lines and expenses. */
  const readExport = (ctx: RunContext, years: readonly number[]): Promise<ExportRead> => {
    const key = [...years].sort((a, b) => a - b).join(',');
    let found = reads.get(key);
    if (found === undefined) {
      found = (async () => {
        const entry = await entryOf();
        const files = new Map(entry.files.map((file) => [file.name, file.columns]));
        for (const name of Object.values(CA_LOBBY_FILES)) {
          if (!files.has(name)) {
            throw new LobbyDatasetError(CA_LOBBY_CALACCESS, CA_LOBBY_FIELDS_CHANGED);
          }
        }
        const copy = await ensureCopy(ctx, entry.url);
        const stored = await ctx.bucket.getStream(copy.key);
        if (stored === null) {
          throw new LobbyDatasetError(CA_LOBBY_CALACCESS, 'failed');
        }
        const wanted = new Set(years);
        const latest = new Map<string, Filing>();
        const state: { kept: Map<string, Kept> | null } = { kept: null };
        const lines = new Map<string, Map<string, number | null>>();
        const itemized = new Map<string, { payments: number | null; expenses: number | null }>();
        const expenses: Expense[] = [];
        const seen = new Set<string>();

        /** The reports kept once the covers are read: the window's, latest amendment, newest per period. */
        const keep = (): Map<string, Kept> => {
          const byPeriod = new Map<string, Kept>();
          for (const filing of latest.values()) {
            const from = filing.from === null ? null : Number(filing.from.slice(0, 4));
            const thru = filing.thru === null ? null : Number(filing.thru.slice(0, 4));
            if (thru === null || !wanted.has(thru)) continue;
            if (
              from === null ||
              from !== thru ||
              filing.from === null ||
              filing.thru === null ||
              filing.from > filing.thru
            ) {
              drop('period_unreadable');
              continue;
            }
            if (filing.person) {
              drop('individual_employer');
              continue;
            }
            if (!FILER_ID.test(filing.filerId) || filing.name === '') {
              drop('row_unreadable');
              continue;
            }
            const period = `${filing.filerId}|${filing.from}|${filing.thru}`;
            const known = byPeriod.get(period);
            if (known !== undefined) {
              drop('superseded_filing');
              if (Number(known.filingId) > Number(filing.filingId)) continue;
            }
            byPeriod.set(period, { ...filing, year: thru });
          }
          return new Map([...byPeriod.values()].map((filing) => [filing.filingId, filing]));
        };

        /** True for a row of a kept report at its latest amendment. */
        const current = (cell: (name: string) => string): Kept | null => {
          const filing = state.kept?.get(cell('FILING_ID'));
          const amend = cell('AMEND_ID');
          return filing !== undefined && AMEND_ID.test(amend) && Number(amend) === filing.amend
            ? filing
            : null;
        };
        const isKept = (filingId: string): boolean => state.kept?.has(filingId) ?? false;
        const itemOf = (filingId: string) => {
          const found = itemized.get(filingId) ?? { payments: 0, expenses: 0 };
          itemized.set(filingId, found);
          return found;
        };

        const onCover = (cell: (name: string) => string): void => {
          if (cell('FORM_TYPE') !== EMPLOYER_FORM) return;
          const filingId = cell('FILING_ID');
          const amend = cell('AMEND_ID');
          if (!FILING_ID.test(filingId) || !AMEND_ID.test(amend)) {
            drop('row_unreadable');
            return;
          }
          const known = latest.get(filingId);
          if (known !== undefined && known.amend >= Number(amend)) return;
          latest.set(filingId, {
            filingId,
            amend: Number(amend),
            filerId: cell('FILER_ID'),
            name: oneLine(cell('FILER_NAML')),
            person: cell('FILER_NAMF') !== '',
            from: caLobbyDate(cell('FROM_DATE')),
            thru: caLobbyDate(cell('THRU_DATE')),
          });
        };

        const onExpense = (cell: (name: string) => string): void => {
          if (cell('FORM_TYPE') !== PART_C) return;
          const filing = current(cell);
          if (filing === null) return;
          const amount = centsOf(cell('AMOUNT'));
          const item = itemOf(filing.filingId);
          item.expenses =
            !amount.ok || item.expenses === null ? null : item.expenses + (amount.cents ?? 0);
          const name = oneLine(cell('BENE_NAME'));
          if (name === '') {
            drop('no_beneficiary');
            return;
          }
          expenses.push({
            filingId: filing.filingId,
            tranId: cell('TRAN_ID'),
            name,
            position: oneLine(cell('BENE_POSIT')),
            amount: cell('BENE_AMT'),
          });
        };

        const onPayment = (cell: (name: string) => string): void => {
          if (cell('FORM_TYPE') !== PART_B) return;
          const filing = current(cell);
          if (filing === null) return;
          const amount = centsOf(cell('PER_TOTAL'));
          const item = itemOf(filing.filingId);
          item.payments =
            !amount.ok || item.payments === null ? null : item.payments + (amount.cents ?? 0);
        };

        const onSummary = (cell: (name: string) => string): void => {
          const form = cell('FORM_TYPE');
          if (form !== EMPLOYER_FORM && form !== PART_A && form !== PART_D) return;
          const filing = current(cell);
          if (filing === null) return;
          const found = lines.get(filing.filingId) ?? new Map<string, number | null>();
          lines.set(filing.filingId, found);
          found.set(`${form}:${cell('LINE_ITEM')}`, centsOf(cell('AMOUNT_A')).cents);
        };

        const members: Readonly<
          Record<
            string,
            {
              readonly part: keyof typeof CA_LOBBY_FILES;
              readonly onRow: (cell: (name: string) => string) => void;
            }
          >
        > = {
          [CA_LOBBY_FILES.covers]: { part: 'covers', onRow: onCover },
          [CA_LOBBY_FILES.expenses]: { part: 'expenses', onRow: onExpense },
          [CA_LOBBY_FILES.payments]: { part: 'payments', onRow: onPayment },
          [CA_LOBBY_FILES.summary]: { part: 'summary', onRow: onSummary },
        };

        try {
          await readZipSequential(stored.body, async (name, openEntry) => {
            const member = members[name];
            if (member === undefined) return 'skip';
            if (member.part === 'covers') {
              if (state.kept !== null) {
                throw new LobbyDatasetError(CA_LOBBY_CALACCESS, 'layout_changed');
              }
            } else if (state.kept === null) {
              // The covers come first in the export; a report's lines cannot be read before them.
              throw new LobbyDatasetError(CA_LOBBY_CALACCESS, CA_LOBBY_FIELDS_CHANGED);
            }
            seen.add(name);
            await readMember(
              openEntry(),
              files.get(name) ?? [],
              READ_COLUMNS[member.part],
              member.part === 'covers' ? () => true : isKept,
              member.onRow,
            );
            if (member.part === 'covers') state.kept = keep();
            return seen.size === Object.keys(members).length ? 'stop' : 'consume';
          });
        } catch (error) {
          stored.body.destroy();
          if (error instanceof LobbyDatasetError) throw error;
          if (error instanceof ZipStreamError) {
            throw new LobbyDatasetError(CA_LOBBY_CALACCESS, 'layout_changed');
          }
          throw error;
        }
        stored.body.destroy();
        const kept = state.kept;
        if (kept === null || seen.size !== Object.keys(members).length) {
          throw new LobbyDatasetError(CA_LOBBY_CALACCESS, CA_LOBBY_FIELDS_CHANGED);
        }
        datasets[CA_LOBBY_CALACCESS] = {
          edition: copy.edition,
          downloaded_on: copy.downloadedOn,
          source_url: entry.url,
        };
        expenses.sort(
          (a, b) => Number(a.filingId) - Number(b.filingId) || byteOrder(a.tranId, b.tranId),
        );
        return { filings: kept, lines, itemized, expenses };
      })();
      reads.set(key, found);
    }
    return found;
  };

  /** Per filer, the name of its newest report in the window. */
  const filerNames = (filings: ReadonlyMap<string, Kept>): Map<string, string> => {
    const newest = new Map<string, Kept>();
    for (const filing of filings.values()) {
      const known = newest.get(filing.filerId);
      if (known === undefined || Number(filing.filingId) > Number(known.filingId)) {
        newest.set(filing.filerId, filing);
      }
    }
    return new Map([...newest].map(([filerId, filing]) => [filerId, filing.name]));
  };

  /** The window's reports grouped by filer and year, in year then filer order. */
  const employerGroups = (filings: ReadonlyMap<string, Kept>): Kept[][] => {
    const groups = new Map<string, Kept[]>();
    for (const filing of filings.values()) {
      const key = `${filing.filerId}|${String(filing.year)}`;
      groups.set(key, [...(groups.get(key) ?? []), filing]);
    }
    return [...groups.values()].sort((a, b) => {
      const [x, y] = [a[0], b[0]];
      return x === undefined || y === undefined
        ? 0
        : x.year - y.year || byteOrder(x.filerId, y.filerId);
    });
  };

  return {
    id: CA_LOBBY_ADAPTER_ID,
    state: 'CA',
    datasets: CA_LOBBY_DATASETS,
    keyDatasets: { employerYears: CA_LOBBY_CALACCESS, officialRecords: CA_LOBBY_CALACCESS },

    async *employerYears(ctx, years): AsyncIterable<LobbyEmployerYear> {
      const read = await readExport(ctx, years);
      const names = filerNames(read.filings);
      for (const group of employerGroups(read.filings)) {
        const first = group[0];
        if (first === undefined) continue;
        const line = (filing: Kept, item: string): number | null =>
          read.lines.get(filing.filingId)?.get(`${EMPLOYER_FORM}:${item}`) ?? null;
        yield {
          employerId: first.filerId,
          employerNameAsFiled: names.get(first.filerId) ?? first.name,
          year: first.year,
          compensationCents: sumOrNull(
            group.flatMap((filing) => COMPENSATION_LINES.map((item) => line(filing, item))),
          ),
          expensesCents: sumOrNull(
            group.flatMap((filing) => EXPENSE_LINES.map((item) => line(filing, item))),
          ),
          sourceUrl: CA_CALACCESS_SOURCE_PAGE,
        };
      }
    },

    async *crossCheck(ctx, years): AsyncIterable<LobbyCrossCheck> {
      const read = await readExport(ctx, years);
      for (const group of employerGroups(read.filings)) {
        const first = group[0];
        if (first === undefined) continue;
        // Part III of every report of the year: section A's and D's totals and the itemized B and C.
        const totals = group.map((filing) => {
          const lines = read.lines.get(filing.filingId);
          const a = lines?.get(PART_A_TOTAL) ?? null;
          const d = lines?.get(PART_D_TOTAL) ?? null;
          const item = read.itemized.get(filing.filingId) ?? { payments: 0, expenses: 0 };
          return a === null || d === null || item.payments === null || item.expenses === null
            ? null
            : a + item.payments + item.expenses + d;
        });
        if (totals.some((total) => total === null)) {
          drop('cross_check_incomplete');
          continue;
        }
        yield {
          employerId: first.filerId,
          year: first.year,
          totalCents: totals.reduce<number>((sum, total) => sum + (total ?? 0), 0),
        };
      }
    },

    async *officialRecords(ctx, years): AsyncIterable<LobbyOfficialRecord> {
      const read = await readExport(ctx, years);
      const names = filerNames(read.filings);
      for (const expense of read.expenses) {
        const filing = read.filings.get(expense.filingId);
        if (filing === undefined) continue;
        const recordId = `${expense.filingId}-${expense.tranId.replace(/~/g, '.')}`;
        if (!RECORD_ID.test(recordId)) {
          drop('row_unreadable');
          continue;
        }
        yield {
          recordId,
          kind: 'official_benefit',
          employerId: filing.filerId,
          employerNameAsFiled: names.get(filing.filerId) ?? filing.name,
          officialNameAsFiled: expense.name,
          roleText: expense.position === '' ? null : expense.position.slice(0, ROLE_MAX),
          year: filing.year,
          amountText: caLobbyAmountText(expense.amount),
          // The export records what the consideration was in words only, never as a kind.
          benefitKind: 'other',
          sourceUrl: CA_CALACCESS_SOURCE_PAGE,
        };
      }
    },

    async changed(ctx): Promise<boolean> {
      const stored = (await storedEditions(ctx, 'CA'))?.[CA_LOBBY_CALACCESS];
      const storedTime = stored === undefined ? NaN : Date.parse(stored);
      if (stored === undefined || Number.isNaN(storedTime)) {
        return true;
      }
      const entry = await entryOf();
      const seen: { lastModified: string | null } = { lastModified: null };
      counts.requests += 1;
      // A conditional request: an unchanged export answers 304 and sends nothing (D-945).
      const result = await ctx.fetcher.stream(
        {
          url: entry.url,
          class: 'dataset',
          state: 'CA',
          maxBytes: CA_CALACCESS_MAX_BYTES,
          conditional: { etag: null, lastModified: new Date(storedTime).toUTCString() },
        },
        (_body, meta) => {
          seen.lastModified = meta.lastModified;
          return Promise.resolve('abort' as const);
        },
      );
      if (result.kind === 'not_modified') {
        return false;
      }
      if (result.kind === 'streamed') {
        return editionsDiffer(
          { [CA_LOBBY_CALACCESS]: stored },
          { [CA_LOBBY_CALACCESS]: instantOf(seen.lastModified) ?? 'unknown' },
        );
      }
      // What is left is a refusal (disallowed, a challenge or a 403) or an error.
      const refused = result.kind === 'error' ? result.status === 403 : true;
      throw new LobbyDatasetError(CA_LOBBY_CALACCESS, refused ? 'refused' : 'failed');
    },

    report(): LobbyAdapterReport {
      return {
        datasets: { ...datasets },
        rowsRead: counts.rowsRead,
        requests: counts.requests,
        rowsDropped: [...dropped]
          .map(([reason, count]) => ({ reason, count }))
          .sort((a, b) => byteOrder(a.reason, b.reason)),
      };
    },
  };
}
