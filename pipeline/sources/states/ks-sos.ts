// Kansas Secretary of State (PIPE-money-state): the `ks-sos` state funding adapter. The Campaign
// Finance Viewer's Contribution search covers the electronically filed reports of statewide
// candidates only; legislators' reports are documents a person reads, so no legislator is a filer
// here. The search takes a date range, and its results page offers an export control that sends the
// rows found as an HTML table (`Contributions.xls`). The adapter fills the range of one calendar
// year at a time in the pipeline's form session (D-325 class b), presses the page's own search and
// export controls, and reads each export in memory: the bytes are never written to the bucket or the
// disk.
//
// A row names the candidate, the contributor's name and address, occupation and industry, the date
// received and the tender (check, cash, credit card, a loan or a refund), the amount or the in-kind
// amount, and the period the report covers. The export files no contributor class, no office and no
// candidate id: every contribution is `unclassified` (counted in the total only, never named), and a
// filer is a candidate by the name filed, with no office text, so the join reads full names only
// (proposals are queued for review, never linked unreviewed). Only the candidate's name, the date,
// the tender, the two amounts and the period are read; the contributor's columns are never read
// (12b invariant 6; INV-75, INV-86). The export carries no report summary, so every person cycle
// reads `no_second_source` (D-944), and no row carries a per-report link (D-583).
import { createHash } from 'node:crypto';
import { IsoDateSchema } from '@citizenrun/shared';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import { FormExportError, openFormSession, pacing } from '../../lib/fetch/form-export.ts';
import type { FormSession, FormStep } from '../../lib/fetch/form-export.ts';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import { cycleOfDate, cycleOfYear } from '../../money/period.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
} from '../../money/state/rows-individuals.ts';
import { STATE_MONEY_FIRST_YEAR } from '../../money/state/scope.ts';
import type {
  AdapterReport,
  ContributorCategory,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateFiler,
  StateMoneyAdapter,
} from '../../money/state/types.ts';

export const KS_DATASET_ID = 'ks-sos-cf';
export const SOURCE_IDS = ['ks-sos-cf'] as const;
export const KS_STATE_CODE = 'KS';

/** The viewer's Contribution search form (the register's entry page leads here). */
export const KS_SEARCH_PAGE =
  'https://www.kssos.org/elections/cfr_viewer/cfr_examiner_contribution.aspx';
/** The results page the search leads to. */
export const KS_RESULTS_PAGE = /\/cfr_examiner_contribution_results\.aspx/u;
export const KS_START_FIELD = '#txtStartDate';
export const KS_END_FIELD = '#txtEndDate';
export const KS_SEARCH_CONTROL = '#btnSubmit';
/** The results page's own export control. */
export const KS_EXPORT_CONTROL = '#btnExport';
export const KS_EXPORT_VISIBLE_TIMEOUT_MS = 300_000;
/** The 2022 export (80,918,257 bytes, 49,643 rows) arrived 40 seconds after the search on 2026-12-21. */
export const KS_DOWNLOAD_TIMEOUT_MS = 1_800_000;
export const KS_MAX_BYTES = 1_500_000_000;

/** Every header column the adapter reads, as the export's table head prints it. */
export const KS_EXPORT_COLUMNS = [
  "Candidate's Name",
  'Date Received/Type',
  'Amount',
  'In-Kind Amount',
  'Period Covered',
] as const;
/** Every cell of a row the adapter reads, by its span's id (`lbl<Field>_<row>`). */
export const KS_ROW_FIELDS = [
  'CandName',
  'Date',
  'TypeofTender',
  'Amount',
  'InKindAmount',
  'StartDate',
  'EndDate',
] as const;
type KsField = (typeof KS_ROW_FIELDS)[number];
const READ_FIELDS: ReadonlySet<string> = new Set(KS_ROW_FIELDS);

/** The one class every row takes: the export files none, so its dollars count in the total only. */
export const KS_UNCLASSIFIED = 'UNCLASSIFIED';
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  [KS_UNCLASSIFIED]: 'unclassified',
};

/** The tenders that are not contributions received, by the reason each is dropped. */
export const KS_NOT_CONTRIBUTION: Readonly<Record<string, string>> = {
  Loan: 'loan',
  Refund: 'refund',
};
/** The tenders a contribution is received in, as the search form lists them (blank for in-kind). */
export const KS_TENDERS = ['Check', 'Cash', 'Credit Card', 'E Funds', 'Other', ''] as const;

const SOURCE_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u;
const AMOUNT = /^(\()?(-)?\$?([0-9][0-9,]*(?:\.[0-9]+)?)(\))?$/u;
const FILER_ID_MAX = 64;

// ---------------------------------------------------------------------------------------------
// Errors

/** A column or cell the adapter reads is missing from the export, or a control from the page. */
export class KsFieldsChanged extends Error {
  override readonly name = 'KsFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

/** The host refused the session (a policy refusal or a challenge); nothing is retried. */
export class KsSourceRefused extends Error {
  override readonly name = 'KsSourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The register does not clear the source; nothing is requested. */
export class KsSourceNotCleared extends Error {
  override readonly name = 'KsSourceNotCleared';
  readonly reason: 'not_registered' | 'forbidden';

  constructor(reason: KsSourceNotCleared['reason']) {
    super(`source_not_cleared: ${KS_DATASET_ID} ${reason}`);
    this.reason = reason;
  }
}

/** An export did not arrive (a timeout, a status, too large, a sign-in form). */
export class KsExportFailed extends Error {
  override readonly name = 'KsExportFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`export_failed: ${reason}`);
    this.reason = reason;
  }
}

/** The adapter was asked for something it does not do. */
export class KsSosError extends Error {
  override readonly name = 'KsSosError';
  readonly reason: 'window_rule_unsupported';

  constructor(reason: KsSosError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

export const ksSosProfile: StateAdapterProfile = {
  classes: CLASSES,
  // The export names no office and covers statewide candidates only: legislators are excluded.
  tiers: ['full_name'],
  chamberOf: () => null,
  termYears: null,
  statewideOfficeOf: () => null,
  statewideOnly: true,
  // The export lists each item of each report as filed and marks no amendment.
  duplicateRule: 'none',
  reportUrl: () => null,
  nameFormat: 'first_last',
  stateNameTokens: ['KANSAS', 'KS', 'KAN'],
  datasets: [KS_DATASET_ID],
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

function oneSpace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** The calendar years the run reads: from the floor's first to the run's own, never later. */
export function ksYearsThrough(today: string): number[] {
  const first = cycleOfYear(STATE_MONEY_FIRST_YEAR) - 1;
  const last = Number(today.slice(0, 4));
  const years: number[] = [];
  for (let year = first; year <= last; year += 1) years.push(year);
  return years;
}

function slashDate(iso: string): string {
  return `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
}

/** The form steps of one year's search: its first day to its last, or to the run's day. */
export function ksSearchSteps(year: number, today: string): FormStep[] {
  const end = `${String(year)}-12-31`;
  return [
    { kind: 'fill', selector: KS_START_FIELD, value: slashDate(`${String(year)}-01-01`) },
    { kind: 'fill', selector: KS_END_FIELD, value: slashDate(end < today ? end : today) },
    { kind: 'click', selector: KS_SEARCH_CONTROL, waitForUrl: KS_RESULTS_PAGE },
  ];
}

/** The export's `M/D/YYYY` as `YYYY-MM-DD`; null for an empty field or a date that is not real. */
export function parseKsDate(text: string): string | null {
  const match = SOURCE_DATE.exec(text.trim());
  if (match === null) {
    return null;
  }
  const iso = `${match[3] ?? ''}-${(match[1] ?? '').padStart(2, '0')}-${(match[2] ?? '').padStart(2, '0')}`;
  if (!IsoDateSchema.safeParse(iso).success) {
    return null;
  }
  const day = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === iso ? iso : null;
}

/**
 * The export's dollar amount (`$1,250.00`, `($25.00)`, `-$25.00`) as `parseCents` reads it; an
 * empty cell is the empty string, and text that is not an amount is returned as it is, so
 * `parseCents` refuses it.
 */
export function cleanAmount(text: string): string {
  const trimmed = text.trim().replace(/\s+/gu, '');
  const match = AMOUNT.exec(trimmed);
  if (match === null) {
    return trimmed;
  }
  const negative = (match[1] === '(' && match[4] === ')') || match[2] === '-';
  if ((match[1] === '(') !== (match[4] === ')')) {
    return trimmed;
  }
  return `${negative ? '-' : ''}${(match[3] ?? '').replace(/,/gu, '')}`;
}

function centsOf(text: string): number | null {
  try {
    return parseCents(cleanAmount(text));
  } catch (error) {
    if (error instanceof AmountFormatError) {
      return null;
    }
    throw error;
  }
}

/**
 * A candidate's filer id: NFKD-normalised letters and digits in upper case, joined by hyphens,
 * with a deterministic hash suffix when a name exceeds the 64-character bound so distinct names
 * never collide.
 */
export function ksFilerId(candidateName: string): string {
  const raw = candidateName
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/u)
    .filter((part) => part !== '')
    .join('-');
  if (raw.length <= FILER_ID_MAX) {
    return raw;
  }
  const hash = createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 8);
  const prefix = raw.slice(0, FILER_ID_MAX - 9).replace(/-+$/u, '');
  return `${prefix}-${hash}`;
}

/** The report a row was filed on, by the period it covers. */
export function ksReportId(from: string | null, to: string | null): string | null {
  return from === null || to === null ? null : `${from}_${to}`;
}

// ---------------------------------------------------------------------------------------------
// Reading an export

const HEAD_ROW = /<tr\b[^>]*>([\s\S]*?)<\/tr>/iu;
const HEAD_CELL = /<th\b[^>]*>([\s\S]*?)<\/th>/giu;
const SPAN = /<span\b[^>]*\bid="lbl([A-Za-z0-9]+)_(\d+)"[^>]*>([^<]*)<\/span>/gu;

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** A cell's text: its tags dropped, its entities decoded, its spacing folded. */
export function ksText(html: string): string {
  return oneSpace(
    html
      .replace(/<br\s*\/?>/giu, ' ')
      .replace(/<[^>]*>/gu, '')
      .replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/giu, (whole, code: string) => {
        if (code.startsWith('#x') || code.startsWith('#X')) {
          return String.fromCodePoint(Number.parseInt(code.slice(2), 16));
        }
        if (code.startsWith('#')) {
          return String.fromCodePoint(Number.parseInt(code.slice(1), 10));
        }
        return ENTITIES[code.toLowerCase()] ?? whole;
      }),
  );
}

/** The export's table head, each column's text as it prints, a line break after a slash dropped. */
export function ksHeader(html: string): string[] {
  const head = HEAD_ROW.exec(html)?.[1] ?? '';
  return [...head.matchAll(HEAD_CELL)].map((match) =>
    ksText(match[1] ?? '').replace(/\s*\/\s*/gu, '/'),
  );
}

/** One row's cells the adapter reads, by field. */
export type KsRecord = Readonly<Record<KsField, string>>;

/**
 * The rows of one export: the header must hold every column the adapter reads, and the first row
 * every cell it reads, else the read ends with the missing one. Only the cells KS_ROW_FIELDS names
 * are kept: the contributor's cells are passed over unread.
 */
export function readKsExport(
  bytes: Uint8Array,
  onRecord: (record: KsRecord) => void,
): { missing: string | null; rows: number } {
  const html = Buffer.from(bytes).toString('utf8');
  const header = ksHeader(html);
  const missingColumn = KS_EXPORT_COLUMNS.find((column) => !header.includes(column)) ?? null;
  if (missingColumn !== null) {
    return { missing: missingColumn, rows: 0 };
  }
  let current: string | null = null;
  let cells: Partial<Record<KsField, string>> = {};
  let rows = 0;
  const flush = (): string | null => {
    if (current === null) {
      return null;
    }
    const lacking = KS_ROW_FIELDS.find((field) => cells[field] === undefined) ?? null;
    if (lacking !== null) {
      return `lbl${lacking}`;
    }
    rows += 1;
    onRecord(cells as KsRecord);
    return null;
  };
  for (const match of html.matchAll(SPAN)) {
    const field = match[1] ?? '';
    const row = match[2] ?? '';
    if (row !== current) {
      const lacking = flush();
      if (lacking !== null) {
        return { missing: lacking, rows };
      }
      current = row;
      cells = {};
    }
    if (READ_FIELDS.has(field)) {
      cells[field as KsField] = ksText(match[3] ?? '');
    }
  }
  return { missing: flush(), rows };
}

// ---------------------------------------------------------------------------------------------
// One row

export type KsRowOutcome =
  | {
      kind: 'part';
      filerId: string;
      candidateName: string;
      reportId: string;
      date: string;
      amountCents: number;
    }
  | { kind: 'drop'; reason: string };

/**
 * One row: a loan or a refund is dropped by its reason, and so is a row whose candidate, date or
 * amount is unreadable, or whose amount is not above zero (a return). A contribution's amount is
 * its amount and its in-kind amount together (D-1057). Every kept row is a total's part with no
 * class and no name: the contributor's cells were never read.
 */
export function parseKsRow(record: KsRecord): KsRowOutcome {
  const tender = oneSpace(record.TypeofTender);
  if (Object.hasOwn(KS_NOT_CONTRIBUTION, tender)) {
    return { kind: 'drop', reason: KS_NOT_CONTRIBUTION[tender] ?? 'not_contribution' };
  }
  if (/transfer/iu.test(tender)) {
    return { kind: 'drop', reason: 'transfer' };
  }
  if (/interest/iu.test(tender)) {
    return { kind: 'drop', reason: 'interest' };
  }
  if (!(KS_TENDERS as readonly string[]).includes(tender)) {
    return { kind: 'drop', reason: 'tender_unknown' };
  }
  const candidateName = oneSpace(record.CandName);
  const filerId = ksFilerId(candidateName);
  const date = parseKsDate(record.Date);
  const amount = record.Amount.trim();
  const inKind = record.InKindAmount.trim();
  const parts = [amount, inKind].filter((text) => text !== '');
  const cents = parts.map(centsOf);
  if (filerId === '' || date === null || parts.length === 0 || cents.includes(null)) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  const amountCents = cents.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  if (amountCents <= 0) {
    return { kind: 'drop', reason: 'refund' };
  }
  const reportId =
    ksReportId(parseKsDate(record.StartDate), parseKsDate(record.EndDate)) ?? date.slice(0, 4);
  return { kind: 'part', filerId, candidateName, reportId, date, amountCents };
}

/** The filers: one per filer id, named by its spelling with most rows (ties: byte order). */
export function ksFilersOf(names: ReadonlyMap<string, ReadonlyMap<string, number>>): StateFiler[] {
  const filers: StateFiler[] = [];
  for (const [filerId, spellings] of names) {
    let chosen: { name: string; rows: number } | null = null;
    for (const [name, rows] of [...spellings].sort(([a], [b]) => byteOrder(a, b))) {
      if (chosen === null || rows > chosen.rows) chosen = { name, rows };
    }
    if (chosen === null) continue;
    filers.push({
      filerId,
      officeText: null,
      district: null,
      candidateName: chosen.name,
      electionYear: null,
    });
  }
  return filers.sort((a, b) => byteOrder(a.filerId, b.filerId));
}

// ---------------------------------------------------------------------------------------------
// The adapter

export type KsAdapterDeps = {
  readonly openSession?: (ctx: RunContext) => Promise<FormSession>;
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass: nothing of Kansas's export reaches it, as no class is filed. */
  readonly classifier?: StateClassifier;
};

function pipelineFetcherOf(fetcher: RunContext['fetcher']): PipelineFetcher {
  const candidate = fetcher as Partial<PipelineFetcher>;
  if (
    typeof candidate.robotsFor !== 'function' ||
    typeof candidate.acquireHostSlot !== 'function' ||
    typeof candidate.reportChallenge !== 'function'
  ) {
    throw new KsExportFailed('fetcher_without_browser_policy');
  }
  return fetcher as PipelineFetcher;
}

/** A form session's failure as the adapter's own error. */
function adapterError(error: unknown): unknown {
  if (!(error instanceof FormExportError)) {
    return error;
  }
  switch (error.reason) {
    case 'disallowed':
    case 'challenge':
      return new KsSourceRefused(KS_DATASET_ID, error.reason);
    case 'control_missing':
      return new KsFieldsChanged(KS_DATASET_ID, error.selector ?? 'control');
    case 'sign_in_form':
    case 'timeout':
    case 'too_large':
    case 'http_status':
      return new KsExportFailed(error.reason);
  }
}

type KsSosAdapter = StateMoneyAdapter & { report(): AdapterReport };

type Index = {
  readonly filers: StateFiler[];
  /** Per two-year cycle, the unclassified totals of each filer. */
  readonly cycles: ReadonlyMap<number, readonly StateContributionRow[]>;
};

/**
 * One fresh `ks-sos` adapter: it searches and exports each calendar year since the floor's once per
 * run in one form session, reads each export in one pass, and keeps per two-year cycle each filer's
 * total.
 */
export function makeKsSosAdapter(deps: KsAdapterDeps = {}): KsSosAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const openSession =
    deps.openSession ??
    ((ctx: RunContext) => openFormSession(pipelineFetcherOf(ctx.fetcher), ctx.log));
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let today: string | null = null;
  let index: Promise<Index> | null = null;

  /** The register's entry: a missing, forbidden or link-only entry opens no session. */
  const clearance = async (): Promise<SourceEntry> => {
    const entry = (await loadRegister()).find((item) => item.id === KS_DATASET_ID);
    if (entry === undefined) {
      throw new KsSourceNotCleared('not_registered');
    }
    if (entry.forbidden || entry.link_only === true) {
      throw new KsSourceNotCleared('forbidden');
    }
    return entry;
  };

  const indexed = (ctx: RunContext): Promise<Index> => {
    index ??= (async () => {
      await clearance();
      today = ctx.today;
      const names = new Map<string, Map<string, number>>();
      const sums = new Map<number, IndividualSums>();
      const session = await openSession(ctx);
      try {
        for (const year of ksYearsThrough(ctx.today)) {
          const started = performance.now();
          let bytes: Uint8Array;
          try {
            ({ bytes } = await session.exportAfterForm({
              pageUrl: KS_SEARCH_PAGE,
              state: KS_STATE_CODE,
              steps: ksSearchSteps(year, ctx.today),
              exportSelector: KS_EXPORT_CONTROL,
              exportVisibleTimeoutMs: KS_EXPORT_VISIBLE_TIMEOUT_MS,
              downloadTimeoutMs: KS_DOWNLOAD_TIMEOUT_MS,
              maxBytes: KS_MAX_BYTES,
            }));
          } catch (error) {
            throw adapterError(error);
          }
          const read = readKsExport(bytes, (record) => {
            const outcome = parseKsRow(record);
            if (outcome.kind === 'drop') {
              bump(dropped, outcome.reason);
              return;
            }
            const spellings = names.get(outcome.filerId) ?? new Map<string, number>();
            spellings.set(outcome.candidateName, (spellings.get(outcome.candidateName) ?? 0) + 1);
            names.set(outcome.filerId, spellings);
            const cycle = cycleOfDate(outcome.date);
            let sum = sums.get(cycle);
            if (sum === undefined) {
              sum = new IndividualSums(tally, byteOrder);
              sums.set(cycle, sum);
            }
            sum.add({
              filerId: outcome.filerId,
              contributorClass: KS_UNCLASSIFIED,
              reportId: outcome.reportId,
              date: outcome.date,
              amountCents: outcome.amountCents,
              category: NO_CATEGORY,
              classified: false,
              contributor: null,
              counted: false,
            });
          });
          if (read.missing !== null) {
            throw new KsFieldsChanged(KS_DATASET_ID, read.missing);
          }
          rowsRead += read.rows;
          ctx.log.info('ks_sos.pass', {
            dataset: KS_DATASET_ID,
            year,
            rows_read: read.rows,
            seconds: Math.round((performance.now() - started) / 1000),
          });
        }
      } finally {
        const log = session.requestLog();
        requests += log.length;
        ctx.log.info('ks_sos.pacing', { datasetId: KS_DATASET_ID, hosts: pacing(log) });
        await session.close();
      }
      const cycles = new Map<number, readonly StateContributionRow[]>();
      for (const [cycle, sum] of sums) cycles.set(cycle, sum.rows());
      const filers = ksFilersOf(names);
      ctx.log.info('ks_sos.filers', { filers: filers.length });
      return { filers, cycles };
    })();
    return index;
  };

  const adapter: KsSosAdapter = {
    id: 'ks-sos',
    state: 'KS',

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new KsSosError('window_rule_unsupported');
      }
      const { cycles } = await indexed(ctx);
      const wanted = new Set(window.filerIds);
      yield* (cycles.get(window.cycle) ?? []).filter(
        (row) => wanted.has(row.filerId) && row.date >= window.from && row.date <= window.to,
      );
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        datasets[KS_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: KS_SEARCH_PAGE,
        };
      }
      return {
        datasets,
        rowsRead,
        requests,
        duplicatesRemoved: 0,
        rowsDropped: Object.entries(dropped)
          .filter(([, count]) => count > 0)
          .sort(([a], [b]) => byteOrder(a, b))
          .map(([reason, count]) => ({ reason, count })),
        categoryCents: tally.snapshot(),
      };
    },
  };
  return adapter;
}

export const ksSosEntry: StateAdapterEntry = {
  id: 'ks-sos',
  state: 'KS',
  profile: ksSosProfile,
  create: (classifier) => makeKsSosAdapter({ classifier }),
};
