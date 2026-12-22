// Wyoming Secretary of State (PIPE-money-state): the `wy-sos` state funding adapter. The Campaign
// Finance Information System's Search Contributions page searches the contributions to candidates
// and candidate committees of one election year cycle, and its results offer an export control that
// sends every row found as a quoted comma-separated text file. The adapter types each election year
// cycle covered into the search in the pipeline's form session (D-325 class b), presses the page's
// own search and export controls, and reads each export in memory: the bytes are never written to
// the bucket or the disk.
//
// A row names the contributor, the recipient (a candidate or a candidate's committee, as filed),
// the recipient's type, the contribution's type (money, in kind, anonymous, unitemised or a loan),
// the date, the filing status (filed, or added or deleted by an amendment) and the amount, and the
// contributor's city, state and ZIP code. A deleted row's amount is taken off its filer's total. The
// export files no contributor class, no office, no district and no recipient id: every contribution
// is `unclassified` (counted in the total only, never named), and a filer is a recipient by the name
// filed, with no office text, so the join reads full names only (proposals are queued for review,
// never linked unreviewed). Only the recipient, its type, the contribution's type, the date, the
// filing status and the amount are read; the contributor's columns are never read (12b invariant 6;
// INV-75, INV-86). The export carries no report summary, so every person cycle reads
// `no_second_source` (D-944), and no row carries a per-report link (D-583).
import { createHash } from 'node:crypto';
import { parse } from 'csv-parse/sync';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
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

export const WY_DATASET_ID = 'wy-sos-cf';
export const SOURCE_IDS = ['wy-sos-cf'] as const;
export const WY_STATE_CODE = 'WY';

/** The Search Contributions page (the register's entry URL). */
export const WY_SEARCH_PAGE =
  'https://www.wycampaignfinance.gov/WYCFWebApplication/GSF_SystemConfiguration/SearchContributions.aspx';
export const WY_ELECTION_YEAR_FIELD = '#ctl00_BodyContent_txtElectionYearCC';
export const WY_SEARCH_CONTROL = '#ctl00_BodyContent_bntSearch';
/** The results' own export control. */
export const WY_EXPORT_CONTROL = '#ctl00_BodyContent_btnExport';
export const WY_EXPORT_VISIBLE_TIMEOUT_MS = 300_000;
export const WY_DOWNLOAD_TIMEOUT_MS = 900_000;
export const WY_MAX_BYTES = 500_000_000;

/** Every column the adapter reads, as the export's header names them. */
export const WY_EXPORT_COLUMNS = [
  'Recipient Name',
  'Recipient Type',
  'Contribution Type',
  'Date',
  'Filing Status',
  'Amount',
] as const;

/** The recipient types of a candidate's campaign; every other recipient is not a filer. */
export const WY_RECIPIENT_TYPES: ReadonlySet<string> = new Set([
  'CANDIDATE',
  'CANDIDATE COMMITTEE',
]);
/** The contribution types that are not contributions received, by the reason each is dropped. */
export const WY_NOT_CONTRIBUTION: Readonly<Record<string, string>> = {
  LOAN: 'loan',
};
/** The contribution types a contribution is received as (money, in kind, D-1057). */
export const WY_CONTRIBUTION_TYPES: ReadonlySet<string> = new Set([
  'MONETARY',
  'IN-KIND',
  'ANONYMOUS',
  'UN-ITEMIZED',
]);
/**
 * The filing status of a row an amendment deleted. The export keeps the deleted item's own row
 * beside it (`FILED` or `AMEND - ADD`), so a deleted row's amount is taken off its filer's total.
 */
export const WY_DELETED_STATUS = 'AMEND - DELETE';

/** The one class every row takes: the export files none, so its dollars count in the total only. */
export const WY_UNCLASSIFIED = 'UNCLASSIFIED';
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  [WY_UNCLASSIFIED]: 'unclassified',
};

const SOURCE_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u;
const FILER_ID_MAX = 64;
const DELETED_STATUS = /^AMEND\s*-\s*DELETE$/u;

// ---------------------------------------------------------------------------------------------
// Errors

/** A column the adapter reads is missing from the export, or a control from the page. */
export class WyFieldsChanged extends Error {
  override readonly name = 'WyFieldsChanged';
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
export class WySourceRefused extends Error {
  override readonly name = 'WySourceRefused';
  readonly datasetId: string;
  readonly reason: string;

  constructor(datasetId: string, reason: string) {
    super(`source_refused: ${datasetId} ${reason}`);
    this.datasetId = datasetId;
    this.reason = reason;
  }
}

/** The register does not clear the source; no session is opened. */
export class WySourceNotCleared extends Error {
  override readonly name = 'WySourceNotCleared';
  readonly reason: 'not_registered' | 'forbidden';

  constructor(reason: WySourceNotCleared['reason']) {
    super(`source_not_cleared: ${WY_DATASET_ID} ${reason}`);
    this.reason = reason;
  }
}

/** The export did not finish (a timeout, too large, a status). */
export class WyExportFailed extends Error {
  override readonly name = 'WyExportFailed';
  readonly reason: string;

  constructor(reason: string) {
    super(`export_failed: ${reason}`);
    this.reason = reason;
  }
}

/** The adapter was asked for something it does not do. */
export class WySosError extends Error {
  override readonly name = 'WySosError';
  readonly reason: 'window_rule_unsupported';

  constructor(reason: WySosError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

export const wySosProfile: StateAdapterProfile = {
  classes: CLASSES,
  // The export names no office: full names only (a candidate for any office is a filer).
  tiers: ['full_name'],
  chamberOf: () => null,
  termYears: null,
  // The export names no office, so no filer's office type is known: a statewide person is tried on
  // full_name alone (PIPE-money-state step 2).
  statewideOfficeOf: () => null,
  // An amendment's rows are separate rows: an added item counts, a deleted one is taken off.
  duplicateRule: 'superseded_original',
  reportUrl: () => null,
  nameFormat: 'first_last',
  stateNameTokens: ['WYOMING', 'WY', 'WYO'],
  datasets: [WY_DATASET_ID],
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

/**
 * Trims, reads a leading minus or enclosing parentheses as a negative sign, and removes one `$`
 * and every comma between two digits; `parseCents` reads the rest.
 */
export function cleanAmount(text: string): string {
  let rest = text.trim();
  let negative = false;
  if (rest.startsWith('(') && rest.endsWith(')')) {
    negative = true;
    rest = rest.slice(1, -1).trim();
  }
  if (rest.startsWith('-')) {
    negative = !negative;
    rest = rest.slice(1).trim();
  }
  if (rest.startsWith('$')) {
    rest = rest.slice(1);
  }
  rest = rest.replace(/(?<=\d),(?=\d)/gu, '');
  return negative ? `-${rest}` : rest;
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

/** The export's `MM/DD/YYYY`; null for an empty field or a date that is not real. */
export function parseWyDate(text: string): string | null {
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
 * A hardened filer id from a recipient's name: diacritics folded, punctuation normalised to
 * hyphens, capped at 64 characters with a deterministic hash suffix on truncation so it always
 * satisfies the state filer id pattern; '' when empty or personal-data-shaped.
 */
export function wyFilerId(recipientName: string): string {
  const trimmed = oneSpace(recipientName);
  if (trimmed === '' || looksPersonal(trimmed)) {
    return '';
  }
  const slug = trimmed
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/['’]/gu, '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/u)
    .filter((part) => part !== '')
    .join('-');
  if (slug === '') {
    return '';
  }
  if (slug.length <= FILER_ID_MAX) {
    return slug;
  }
  const hash = createHash('sha256').update(slug, 'utf8').digest('hex').slice(0, 8);
  return `${slug.slice(0, FILER_ID_MAX - 9).replace(/-+$/u, '')}-${hash}`;
}

/**
 * The election year cycles searched: every even year from the first two-year cycle covered to the
 * cycle that holds the run's day (the search is by the election a committee registered for, so the
 * cycle's own year is never past it).
 */
export function wyCyclesThrough(today: string): number[] {
  const cycles: number[] = [];
  const last = cycleOfYear(Number(today.slice(0, 4)));
  for (let cycle = cycleOfYear(STATE_MONEY_FIRST_YEAR); cycle <= last; cycle += 2) {
    cycles.push(cycle);
  }
  return cycles;
}

/** The form steps of one election year cycle's search. */
export function wySearchSteps(cycle: number): FormStep[] {
  return [
    { kind: 'fill', selector: WY_ELECTION_YEAR_FIELD, value: String(cycle) },
    { kind: 'click', selector: WY_SEARCH_CONTROL, waitForUrl: null },
  ];
}

// ---------------------------------------------------------------------------------------------
// Reading an export

/** One export row, by the columns read. */
export type WyRecord = Readonly<Record<(typeof WY_EXPORT_COLUMNS)[number], string>>;

/**
 * The rows of one export: the header must name every column read (else `missing` names the first
 * it lacks); a row whose field count is not the header's is counted as malformed and skipped.
 */
export function readWyExport(
  bytes: Uint8Array,
  onRecord: (record: WyRecord) => void,
): { missing: string | null; rows: number; malformed: number } {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const records: string[][] = parse(text, {
    bom: true,
    skip_empty_lines: true,
    relax_quotes: true,
    relax_column_count: true,
  });
  const [head, ...rest] = records;
  if (head === undefined) {
    return { missing: WY_EXPORT_COLUMNS[0], rows: 0, malformed: 0 };
  }
  const header = head.map((column) => column.trim());
  const missing = WY_EXPORT_COLUMNS.find((column) => !header.includes(column)) ?? null;
  if (missing !== null) {
    return { missing, rows: 0, malformed: 0 };
  }
  const at = Object.fromEntries(
    WY_EXPORT_COLUMNS.map((column) => [column, header.indexOf(column)]),
  );
  let rows = 0;
  let malformed = 0;
  for (const cells of rest) {
    if (cells.length !== header.length) {
      malformed += 1;
      continue;
    }
    rows += 1;
    onRecord(
      Object.fromEntries(
        WY_EXPORT_COLUMNS.map((column) => [column, (cells[at[column] ?? -1] ?? '').trim()]),
      ) as WyRecord,
    );
  }
  return { missing: null, rows, malformed };
}

// ---------------------------------------------------------------------------------------------
// One row

export type WyRowOutcome =
  | {
      kind: 'part';
      filerId: string;
      candidateName: string;
      contributionType: string;
      date: string;
      amountCents: number;
      /** True for a row an amendment deleted: cancels one matching positive row. */
      deleted: boolean;
    }
  | { kind: 'drop'; reason: string }
  | { kind: 'skip' };

/**
 * One row: a row whose recipient is not a candidate's campaign is skipped. A loan and a
 * contribution type the adapter does not know are dropped by their reasons, and so is a row whose
 * recipient, date or amount is unreadable, or whose amount is not above zero. A row an amendment
 * deleted is a part marked `deleted`. Every kept row is a total's part with no class and no name:
 * the contributor's cells were never read.
 */
export function parseWyRow(record: WyRecord): WyRowOutcome {
  if (!WY_RECIPIENT_TYPES.has(oneSpace(record['Recipient Type']).toUpperCase())) {
    return { kind: 'skip' };
  }
  const type = oneSpace(record['Contribution Type']).toUpperCase();
  if (!WY_CONTRIBUTION_TYPES.has(type)) {
    return {
      kind: 'drop',
      reason: Object.hasOwn(WY_NOT_CONTRIBUTION, type)
        ? (WY_NOT_CONTRIBUTION[type] ?? 'not_contribution')
        : 'contribution_type_other',
    };
  }
  const deleted = DELETED_STATUS.test(oneSpace(record['Filing Status']).toUpperCase());
  const candidateName = oneSpace(record['Recipient Name']);
  const filerId = wyFilerId(candidateName);
  const date = parseWyDate(record.Date);
  const amountCents = centsOf(record.Amount);
  if (filerId === '' || date === null || amountCents === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  if (amountCents <= 0) {
    return { kind: 'drop', reason: 'refund' };
  }
  return {
    kind: 'part',
    filerId,
    candidateName,
    contributionType: type,
    date,
    amountCents,
    deleted,
  };
}

/** The filers: one per filer id, named by its spelling with most rows (ties: byte order). */
export function wyFilersOf(names: ReadonlyMap<string, ReadonlyMap<string, number>>): StateFiler[] {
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

export type WyAdapterDeps = {
  readonly openSession?: (ctx: RunContext) => Promise<FormSession>;
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass: nothing of Wyoming's export reaches it, as no class is filed. */
  readonly classifier?: StateClassifier;
};

function pipelineFetcherOf(fetcher: RunContext['fetcher']): PipelineFetcher {
  const candidate = fetcher as Partial<PipelineFetcher>;
  if (
    typeof candidate.robotsFor !== 'function' ||
    typeof candidate.acquireHostSlot !== 'function' ||
    typeof candidate.reportChallenge !== 'function'
  ) {
    throw new WyExportFailed('fetcher_without_browser_policy');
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
      return new WySourceRefused(WY_DATASET_ID, error.reason);
    case 'control_missing':
      return new WyFieldsChanged(WY_DATASET_ID, error.selector ?? 'control');
    case 'sign_in_form':
    case 'timeout':
    case 'too_large':
    case 'http_status':
      return new WyExportFailed(error.reason);
  }
}

type WySosAdapter = StateMoneyAdapter & { report(): AdapterReport };

type Index = {
  readonly filers: StateFiler[];
  /** Per two-year cycle, the unclassified totals of each filer. */
  readonly cycles: ReadonlyMap<number, readonly StateContributionRow[]>;
};

/**
 * One fresh `wy-sos` adapter: it searches and exports each election year cycle covered once per
 * run in one form session, reads each export in one pass, and keeps per two-year cycle each filer's
 * total.
 */
export function makeWySosAdapter(deps: WyAdapterDeps = {}): WySosAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const openSession =
    deps.openSession ??
    ((ctx: RunContext) => openFormSession(pipelineFetcherOf(ctx.fetcher), ctx.log));
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;
  let today: string | null = null;
  let index: Promise<Index> | null = null;

  /** The register's entry: a missing, forbidden or link-only entry opens no session. */
  const clearance = async (): Promise<SourceEntry> => {
    const entry = (await loadRegister()).find((item) => item.id === WY_DATASET_ID);
    if (entry === undefined) {
      throw new WySourceNotCleared('not_registered');
    }
    if (entry.forbidden || entry.link_only === true) {
      throw new WySourceNotCleared('forbidden');
    }
    return entry;
  };

  const indexed = (ctx: RunContext): Promise<Index> => {
    index ??= (async () => {
      await clearance();
      today = ctx.today;
      type WyPart = {
        readonly filerId: string;
        readonly candidateName: string;
        readonly contributionType: string;
        readonly date: string;
        readonly amountCents: number;
        readonly reportId: string;
      };
      const positives: WyPart[] = [];
      const deletes: WyPart[] = [];
      const session = await openSession(ctx);
      try {
        for (const cycle of wyCyclesThrough(ctx.today)) {
          const started = performance.now();
          let bytes: Uint8Array;
          try {
            ({ bytes } = await session.exportAfterForm({
              pageUrl: WY_SEARCH_PAGE,
              state: WY_STATE_CODE,
              steps: wySearchSteps(cycle),
              exportSelector: WY_EXPORT_CONTROL,
              exportVisibleTimeoutMs: WY_EXPORT_VISIBLE_TIMEOUT_MS,
              downloadTimeoutMs: WY_DOWNLOAD_TIMEOUT_MS,
              maxBytes: WY_MAX_BYTES,
            }));
          } catch (error) {
            throw adapterError(error);
          }
          const read = readWyExport(bytes, (record) => {
            const outcome = parseWyRow(record);
            if (outcome.kind === 'skip') return;
            if (outcome.kind === 'drop') {
              bump(dropped, outcome.reason);
              return;
            }
            const part: WyPart = {
              filerId: outcome.filerId,
              candidateName: outcome.candidateName,
              contributionType: outcome.contributionType,
              date: outcome.date,
              amountCents: outcome.amountCents,
              reportId: `election ${String(cycle)}`,
            };
            if (outcome.deleted) {
              deletes.push(part);
            } else {
              positives.push(part);
            }
          });
          if (read.missing !== null) {
            throw new WyFieldsChanged(WY_DATASET_ID, read.missing);
          }
          bump(dropped, 'malformed_line', read.malformed);
          rowsRead += read.rows;
          ctx.log.info('wy_sos.pass', {
            dataset: WY_DATASET_ID,
            cycle,
            rows_read: read.rows,
            seconds: Math.round((performance.now() - started) / 1000),
          });
        }
      } finally {
        const log = session.requestLog();
        requests += log.length;
        ctx.log.info('wy_sos.pacing', { datasetId: WY_DATASET_ID, hosts: pacing(log) });
        await session.close();
      }
      // Match each AMEND-DELETE row 1-to-1 against a positive contribution of the same filer,
      // type, date and amount; drop unmatched deletes rather than subtracting from other gifts.
      const matchKey = (part: WyPart): string =>
        `${part.filerId}\u0000${part.contributionType}\u0000${part.date}\u0000${String(part.amountCents)}`;
      const available = new Map<string, number[]>();
      positives.forEach((part, idx) => {
        const key = matchKey(part);
        const list = available.get(key) ?? [];
        list.push(idx);
        available.set(key, list);
      });
      const cancelled = new Set<number>();
      for (const del of deletes) {
        const list = available.get(matchKey(del));
        const matchedIndex = list?.pop();
        if (matchedIndex !== undefined) {
          cancelled.add(matchedIndex);
          duplicatesRemoved += 1;
        } else {
          bump(dropped, 'unmatched_delete');
        }
      }
      const names = new Map<string, Map<string, number>>();
      const sums = new Map<number, IndividualSums>();
      positives.forEach((part, idx) => {
        if (cancelled.has(idx)) return;
        const spellings = names.get(part.filerId) ?? new Map<string, number>();
        spellings.set(part.candidateName, (spellings.get(part.candidateName) ?? 0) + 1);
        names.set(part.filerId, spellings);
        const dated = cycleOfDate(part.date);
        let sum = sums.get(dated);
        if (sum === undefined) {
          sum = new IndividualSums(tally, byteOrder);
          sums.set(dated, sum);
        }
        sum.add({
          filerId: part.filerId,
          contributorClass: WY_UNCLASSIFIED,
          reportId: part.reportId,
          date: part.date,
          amountCents: part.amountCents,
          category: NO_CATEGORY,
          classified: false,
          contributor: null,
          counted: false,
        });
      });
      const cycles = new Map<number, readonly StateContributionRow[]>();
      for (const [cycle, sum] of sums) {
        const rows = sum.rows();
        const left = rows.filter((row) => row.amountCents > 0);
        bump(dropped, 'net_not_positive', rows.length - left.length);
        cycles.set(cycle, left);
      }
      const filers = wyFilersOf(names);
      ctx.log.info('wy_sos.filers', { filers: filers.length });
      return { filers, cycles };
    })();
    return index;
  };

  const adapter: WySosAdapter = {
    id: 'wy-sos',
    state: 'WY',

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new WySosError('window_rule_unsupported');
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
        datasets[WY_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: WY_SEARCH_PAGE,
        };
      }
      return {
        datasets,
        rowsRead,
        requests,
        duplicatesRemoved,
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

export const wySosEntry: StateAdapterEntry = {
  id: 'wy-sos',
  state: 'WY',
  profile: wySosProfile,
  create: (classifier) => makeWySosAdapter({ classifier }),
};
