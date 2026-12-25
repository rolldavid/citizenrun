// Michigan Bureau of Elections: the `mi-boe` state campaign finance adapter. The Bureau's public
// export service lists nightly ZIP archives by transaction type and year with a `lastupdatedraw`
// stamp and rotating download identifier. Each archive contains a cp1252 tab-separated file with
// a header row and no quoting, streamed once per run in memory via `readZipSequential`.
//
// Candidate committees (`com_type === 'Candidate'`) for the Michigan Legislature and statewide
// offices are listed as filers keyed by `cfr_com_id`, using `can_office_sought` and
// `can_district_sought` for exact seat matching. `electionYear` stays null unless a valid election
// date or year is explicitly filed. Transfers (including own-candidate committee transfers), loans,
// refunds, and interest rows are dropped by reason; in-kind contributions are counted in receipts.
// Individual names and ZIP codes are hashed in memory to count distinct donors and never emitted;
// only employer and occupation reach the classifier. Amendments are resolved per transaction ID
// keeping the latest `doc_seq_no`, negative groups emit no lines, and any filer with an unreadable
// receipt row in a cycle is withheld.
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { IsoDateSchema, looksLikePersonName, looksPersonal, parseName } from '@citizenrun/shared';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readZipSequential } from '../../lib/zip-stream.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import type { CategoryResult, ContributorHash } from '../../money/categories/classify.ts';
import { cycleOfDate } from '../../money/period.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
  organisationProposal,
  unclassifiedStateClassifier,
} from '../../money/state/rows-individuals.ts';
import { STATE_MONEY_FIRST_YEAR } from '../../money/state/scope.ts';
import type {
  AdapterReport,
  Chamber,
  ContributorCategory,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateExpenditureRow,
  StateFiler,
  StateMoneyAdapter,
  StateWindow,
} from '../../money/state/types.ts';

export const MI_DATASET_ID = 'mi-boe-cf';
export const SOURCE_IDS = ['mi-boe-cf'] as const;
export const MI_STATE_CODE = 'MI';

export const MI_BASE_URL = 'https://mi-boe.entellitrak.com/etk-mi-boe-prod/page.request.do';
/** JSON catalog of nightly Michigan Bureau of Elections campaign finance ZIP exports. */
export const MI_EXPORT_LIST_URL = `${MI_BASE_URL}?page=gov.mi.boe.component.cfrexport.page.cfrexportresults&pageSize=100&pageNumber=1&sortDirection=DESC&sortBy=year&type=`;
/** Download URL for one export archive by its catalog `download` identifier. */
export function miExportFileUrl(downloadId: string): string {
  return `${MI_BASE_URL}?page=gov.mi.boe.component.cfrexport.page.cfrexportfile&id=${encodeURIComponent(downloadId)}`;
}

export const MI_LIST_MAX_BYTES = 10_000_000;
export const MI_ZIP_MAX_BYTES = 250_000_000;

/** Required TSV header columns in Michigan contribution export files. */
export const MI_CONTRIBUTION_COLUMNS = [
  'cfr_com_id',
  'com_type',
  'com_legal_name',
  'doc_seq_no',
  'received_date',
  'amount',
  'can_office_sought',
  'can_district_sought',
] as const;

/** Required TSV header columns in Michigan expenditure export files. */
export const MI_EXPENDITURE_COLUMNS = [
  'cfr_com_id',
  'com_type',
  'com_legal_name',
  'doc_seq_no',
  'exp_date',
  'amount',
] as const;

export const MI_UNCLASSIFIED = 'UNCLASSIFIED';

const MI_STATEWIDE_OFFICES: Readonly<Record<string, string>> = {
  GOVERNOR: 'governor',
  'LIEUTENANT GOVERNOR': 'statewide-executive-other',
  'LT GOVERNOR': 'statewide-executive-other',
  'SECRETARY OF STATE': 'secretary-of-state',
  'ATTORNEY GENERAL': 'attorney-general',
  'SUPREME COURT': 'supreme-court',
  'JUSTICE OF THE SUPREME COURT': 'supreme-court',
  'STATE BOARD OF EDUCATION': 'statewide-executive-other',
};

const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  Individual: 'individual',
  Self: 'self',
  Committee: 'organisation',
  PAC: 'organisation',
  Corporation: 'organisation',
  Business: 'organisation',
  Organization: 'organisation',
  'Political Party': 'party_caucus',
  [MI_UNCLASSIFIED]: 'unclassified',
};

const ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/u;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/u;
const US_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;
const DISTRICT_DIGITS = /(\d{1,3})/u;
const ZIP_DIGITS = /(\d{5})/u;
const OWN_COMMITTEE_CUE =
  /\b(?:CAMPAIGN|CANDIDATE|CARRYOVER|COMMITTEE|ELECT|EXPLORATORY|FOR|FRIENDS|REELECT|RE-ELECT|TRANSFER)\b/u;
const BUSINESS_OR_PARTY_CUE =
  /\b(?:INC|LLC|LLP|CORP|CORPORATION|COMPANY|CO|ASSOCIATES|PARTNERS|GROUP|BANK|TRUST|INSURANCE|HOSPITAL|CLINIC|LAW|FIRM|COUNTY|PARTY|DEMOCRATIC|REPUBLICAN|PAC|ASSOC|ASSOCIATION|UNION|FUND)\b/u;
const TRANSFER_CUE = /\b(?:TRANSFER|CARRYOVER|CARRY OVER)\b/iu;
const LOAN_CUE = /\b(?:LOAN|PROMISSORY)\b/iu;
const REFUND_CUE = /\b(?:REFUND|RETURNED|REVERSAL|NSF|VOID)\b/iu;
const INTEREST_CUE = /\b(?:INTEREST|DIVIDEND)\b/iu;

const CP1252_DECODER = new TextDecoder('windows-1252');

// ---------------------------------------------------------------------------------------------
// Errors

export class MiFieldsChanged extends Error {
  override readonly name = 'MiFieldsChanged';
  readonly dataset: string;
  readonly field: string;

  constructor(dataset: string, field: string) {
    super(`mi-boe fields changed in ${dataset}: ${field}`);
    this.dataset = dataset;
    this.field = field;
  }
}

export class MiSourceRefused extends Error {
  override readonly name = 'MiSourceRefused';
  readonly dataset: string;
  readonly reason: string;

  constructor(dataset: string, reason: string) {
    super(`mi-boe refused (${dataset}): ${reason}`);
    this.dataset = dataset;
    this.reason = reason;
  }
}

export class MiSourceNotCleared extends Error {
  override readonly name = 'MiSourceNotCleared';
  readonly reason: string;

  constructor(reason: string) {
    super(`mi-boe not cleared: ${reason}`);
    this.reason = reason;
  }
}

export class MiBoeError extends Error {
  override readonly name = 'MiBoeError';
  readonly reason: string;

  constructor(reason: string) {
    super(`mi-boe error: ${reason}`);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function oneSpace(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  if (by > 0) {
    counts[reason] = (counts[reason] ?? 0) + by;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Decodes cp1252 bytes to UTF-8 text. */
export function decodeCp1252(chunk: Buffer | Uint8Array): string {
  return CP1252_DECODER.decode(chunk, { stream: true });
}

/** Parses MM/DD/YYYY or YYYY-MM-DD into YYYY-MM-DD; null when unreadable. */
export function parseMiDate(raw: string | undefined): string | null {
  const text = oneSpace(raw ?? '');
  if (text === '') return null;
  const iso = ISO_DATE.exec(text);
  if (iso !== null) {
    const candidate = `${iso[1] ?? ''}-${iso[2] ?? ''}-${iso[3] ?? ''}`;
    return IsoDateSchema.safeParse(candidate).success ? candidate : null;
  }
  const us = US_DATE.exec(text);
  if (us !== null) {
    const candidate = `${us[3] ?? ''}-${(us[1] ?? '').padStart(2, '0')}-${(us[2] ?? '').padStart(2, '0')}`;
    return IsoDateSchema.safeParse(candidate).success ? candidate : null;
  }
  return null;
}

/** Legislative chamber named by Michigan `can_office_sought`. */
export function miChamberOf(officeText: string | null): Chamber | null {
  if (officeText === null) return null;
  const upper = oneSpace(officeText).toUpperCase();
  if (/\bSTATE REPRESENTATIVE\b/u.test(upper) || /\bHOUSE\b/u.test(upper)) {
    return 'house';
  }
  if (/\bSTATE SENATOR\b/u.test(upper) || /\bSENATE\b/u.test(upper)) {
    return 'senate';
  }
  return null;
}

/** Statewide office type named by Michigan `can_office_sought`. */
export function miStatewideOfficeOf(officeText: string | null): string | null {
  if (officeText === null) return null;
  const upper = oneSpace(officeText)
    .toUpperCase()
    .replace(/^MICHIGAN\s+/u, '')
    .replace(/^STATE\s+OF\s+MICHIGAN\s+/u, '');
  return MI_STATEWIDE_OFFICES[upper] ?? null;
}

/** Normalizes a Michigan district code (e.g., "045" or "45th District") to plain digits. */
export function miDistrictOf(raw: string | null): string | null {
  if (raw === null) return null;
  const match = DISTRICT_DIGITS.exec(oneSpace(raw));
  return match?.[1] === undefined ? null : String(Number(match[1]));
}

export type MiCatalogItem = {
  readonly transactionType: string;
  readonly year: number;
  readonly lastUpdatedRaw: string;
  readonly downloadId: string;
};

function unknownToString(value: unknown): string {
  if (typeof value === 'string') return oneSpace(value);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

/** Parses the JSON export catalog returned by `MI_EXPORT_LIST_URL`. */
export function parseMiCatalog(payload: unknown): MiCatalogItem[] {
  const list = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.data)
      ? payload.data
      : isRecord(payload) && Array.isArray(payload.rows)
        ? payload.rows
        : null;
  if (list === null) {
    throw new MiFieldsChanged(MI_DATASET_ID, 'catalog_list');
  }
  const out: MiCatalogItem[] = [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    const txType = unknownToString(item.transactiontype ?? item.transactionType);
    const yearNum = Number(item.year);
    const downloadId = unknownToString(item.download);
    const lastUpdatedRaw = unknownToString(item.lastupdatedraw ?? item.lastUpdatedRaw);
    if (txType === '' || !Number.isInteger(yearNum) || downloadId === '') continue;
    out.push({
      transactionType: txType,
      year: yearNum,
      lastUpdatedRaw,
      downloadId,
    });
  }
  return out;
}

/** Selects the newest matching export entry per required year, capped at today's year. */
export function selectMiExports(
  catalog: readonly MiCatalogItem[],
  kind: 'contributions' | 'expenditures',
  windows: readonly StateWindow[],
  today: string,
): MiCatalogItem[] {
  const maxYear = Number(today.slice(0, 4));
  const wantedYears = new Set<number>();
  if (windows.length === 0) {
    const start = Math.max(STATE_MONEY_FIRST_YEAR, maxYear - 1);
    for (let y = start; y <= maxYear; y += 1) wantedYears.add(y);
  } else {
    for (const w of windows) {
      const lo = Math.max(STATE_MONEY_FIRST_YEAR, Number(w.from.slice(0, 4)));
      const hi = Math.min(maxYear, Number(w.to.slice(0, 4)));
      for (let y = lo; y <= hi; y += 1) wantedYears.add(y);
    }
  }
  const byYear = new Map<number, MiCatalogItem>();
  for (const item of catalog) {
    if (!wantedYears.has(item.year)) continue;
    const upper = item.transactionType.toUpperCase();
    const matches =
      kind === 'contributions' ? upper.includes('CONTRIBUTION') : upper.includes('EXPENDITURE');
    if (!matches) continue;
    const prev = byYear.get(item.year);
    if (prev === undefined || item.lastUpdatedRaw > prev.lastUpdatedRaw) {
      byYear.set(item.year, item);
    }
  }
  return [...byYear.values()].sort((a, b) => a.year - b.year);
}

/** True when an organisation contribution is actually an own-candidate committee transfer. */
function isOwnCommitteeTransfer(committeeName: string, contributorName: string): boolean {
  const upper = oneSpace(contributorName).toUpperCase();
  if (!OWN_COMMITTEE_CUE.test(upper)) return false;
  const parsed = parseName(committeeName);
  const last = (parsed.last ?? '').toUpperCase();
  if (last.length < 3) return false;
  return new RegExp(`\\b${last.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\b`, 'u').test(upper);
}

function miOrganisationNamed(contributorClass: string, name: string): boolean {
  const category = CLASSES[contributorClass];
  if (category !== 'organisation' && category !== 'party_caucus') return false;
  const clean = oneSpace(name);
  if (clean === '') return false;
  if (looksPersonal(clean)) return false;
  if (looksLikePersonName(clean) && !BUSINESS_OR_PARTY_CUE.test(clean.toUpperCase())) {
    return false;
  }
  return true;
}

function classifyMiDonor(typeText: string, firstName: string, lastOrOrgName: string): string {
  const upper = typeText.toUpperCase();
  if (upper.includes('PARTY')) return 'Political Party';
  if (upper.includes('PAC') || upper.includes('COMMITTEE')) return 'PAC';
  if (upper.includes('SELF') || upper.includes('CANDIDATE')) return 'Self';
  if (upper.includes('CORP') || upper.includes('BUSINESS') || upper.includes('ORG')) {
    return 'Business';
  }
  if (upper.includes('INDIVIDUAL') || upper.includes('DIRECT')) {
    return firstName !== '' ? 'Individual' : lastOrOrgName === '' ? MI_UNCLASSIFIED : 'Individual';
  }
  if (firstName !== '') return 'Individual';
  if (lastOrOrgName === '') return MI_UNCLASSIFIED;
  if (BUSINESS_OR_PARTY_CUE.test(lastOrOrgName.toUpperCase())) return 'Business';
  if (looksLikePersonName(lastOrOrgName)) return 'Individual';
  return MI_UNCLASSIFIED;
}

// ---------------------------------------------------------------------------------------------
// Row parsing & amendment resolution

type MiPartBase = {
  readonly transactionId: string;
  readonly filerId: string;
  readonly reportId: string;
  readonly date: string;
  readonly amountCents: number;
  readonly contributorClass: string;
  readonly docSeqNo: number;
};

export type MiPart =
  | (MiPartBase & {
      readonly kind: 'named';
      readonly organisationName: string | null;
      readonly industryKey: string | null;
    })
  | (MiPartBase & {
      readonly kind: 'individual';
      readonly category: CategoryResult;
      readonly classified: boolean;
      readonly contributor: ContributorHash | null;
      readonly counted: boolean;
    });

type ColMap = ReadonlyMap<string, number>;

function buildColMap(headerCells: readonly string[], required: readonly string[]): ColMap {
  const map = new Map<string, number>();
  for (let i = 0; i < headerCells.length; i += 1) {
    const key = oneSpace(headerCells[i] ?? '').toLowerCase();
    if (key !== '' && !map.has(key)) map.set(key, i);
  }
  for (const col of required) {
    if (!map.has(col.toLowerCase())) {
      throw new MiFieldsChanged(MI_DATASET_ID, col);
    }
  }
  return map;
}

function cell(cols: readonly string[], map: ColMap, name: string): string {
  const idx = map.get(name.toLowerCase());
  return idx === undefined ? '' : oneSpace(cols[idx] ?? '');
}

/** Resolves amendments per `(filerId, transactionId)`, keeping the highest `doc_seq_no`. */
export function resolveMiAmendments(parts: readonly MiPart[]): {
  readonly kept: MiPart[];
  readonly dropped: number;
} {
  const latest = new Map<string, number>();
  for (const part of parts) {
    const key = `${part.filerId}\u0000${part.transactionId}`;
    const prev = latest.get(key);
    if (prev === undefined || part.docSeqNo > prev) {
      latest.set(key, part.docSeqNo);
    }
  }
  const kept: MiPart[] = [];
  const seen = new Set<string>();
  let dropped = 0;
  for (const part of parts) {
    const key = `${part.filerId}\u0000${part.transactionId}`;
    if (part.docSeqNo < (latest.get(key) ?? 0) || seen.has(key)) {
      dropped += 1;
      continue;
    }
    seen.add(key);
    kept.push(part);
  }
  return { kept, dropped };
}

// ---------------------------------------------------------------------------------------------
// Profile

export const miBoeProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'chamber_full_name', 'office_full_name'],
  chamberOf: miChamberOf,
  termYears: null,
  statewideOfficeOf: miStatewideOfficeOf,
  duplicateRule: 'superseded_original',
  reportUrl: () => null,
  nameFormat: 'first_last',
  stateNameTokens: ['MI', 'MICHIGAN'],
  datasets: [MI_DATASET_ID],
};

// ---------------------------------------------------------------------------------------------
// Adapter

export type MiAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  readonly classifier?: StateClassifier;
};

type MiBoeAdapter = StateMoneyAdapter & { report(): AdapterReport };

type CycleRows = {
  readonly named: StateContributionRow[];
  readonly individuals: StateContributionRow[];
};

type MiIndex = {
  readonly filers: StateFiler[];
  readonly cycles: ReadonlyMap<number, CycleRows>;
};

async function readTsvLines(
  stream: Readable,
  onHeader: (cells: string[]) => void,
  onRow: (cells: string[], lineNumber: number) => void,
): Promise<void> {
  const decoder = new TextDecoder('windows-1252');
  const utf8Stream = (async function* () {
    for await (const chunk of stream as AsyncIterable<Buffer | Uint8Array | string>) {
      if (typeof chunk === 'string') {
        yield chunk;
      } else {
        yield decoder.decode(chunk, { stream: true });
      }
    }
    const tail = decoder.decode();
    if (tail !== '') yield tail;
  })();

  const rl = createInterface({ input: Readable.from(utf8Stream), crlfDelay: Infinity });
  let lineNo = 0;
  for await (const rawLine of rl) {
    const line = lineNo === 0 ? rawLine.replace(/^\uFEFF/u, '') : rawLine;
    if (line.trim() === '') continue;
    lineNo += 1;
    const cells = line.split('\t');
    if (lineNo === 1) {
      onHeader(cells);
    } else {
      onRow(cells, lineNo);
    }
  }
}

export function makeMiBoeAdapter(deps: MiAdapterDeps = {}): MiBoeAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const tally = new CategoryCentsTally();
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let requests = 0;
  let duplicatesRemoved = 0;
  let today: string | null = null;
  let plannedWindows: readonly StateWindow[] = [];
  let catalogPromise: Promise<MiCatalogItem[]> | null = null;
  let indexPromise: Promise<MiIndex> | null = null;
  const loadedContribYears = new Set<number>();
  const expenditureCache = new Map<number, StateExpenditureRow[]>();

  const clearance = async (): Promise<SourceEntry> => {
    const entry = (await loadRegister()).find((item) => item.id === MI_DATASET_ID);
    if (entry === undefined) throw new MiSourceNotCleared('not_registered');
    if (entry.forbidden || entry.link_only === true) throw new MiSourceNotCleared('forbidden');
    return entry;
  };

  const fetchStream = async (
    ctx: RunContext,
    url: string,
    maxBytes: number,
    consume: (body: Readable) => Promise<void>,
  ): Promise<void> => {
    requests += 1;
    const result = await ctx.fetcher.stream(
      { url, class: 'dataset', state: MI_STATE_CODE, maxBytes },
      async (body) => {
        await consume(body);
        return 'done';
      },
    );
    switch (result.kind) {
      case 'streamed':
        return;
      case 'challenge':
        throw new MiSourceRefused(MI_DATASET_ID, 'challenge');
      case 'disallowed':
        throw new MiSourceRefused(MI_DATASET_ID, result.reason);
      case 'not_modified':
        throw new MiBoeError('not_modified');
      case 'error':
        throw new MiBoeError(result.reason);
    }
  };

  const loadCatalog = (ctx: RunContext): Promise<MiCatalogItem[]> => {
    catalogPromise ??= (async () => {
      let raw = '';
      await fetchStream(ctx, MI_EXPORT_LIST_URL, MI_LIST_MAX_BYTES, async (body) => {
        const chunks: Buffer[] = [];
        for await (const chunk of body as AsyncIterable<Buffer>) chunks.push(chunk);
        raw = Buffer.concat(chunks).toString('utf8');
      });
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw) as unknown;
      } catch {
        throw new MiFieldsChanged(MI_DATASET_ID, 'catalog_json');
      }
      return parseMiCatalog(parsed);
    })();
    return catalogPromise;
  };

  const indexed = (
    ctx: RunContext,
    extraWindows: readonly StateWindow[] = [],
  ): Promise<MiIndex> => {
    const windows = extraWindows.length > 0 ? [...plannedWindows, ...extraWindows] : plannedWindows;
    if (indexPromise !== null && extraWindows.length === 0) {
      return indexPromise;
    }
    const build = (async (): Promise<MiIndex> => {
      await clearance();
      today = ctx.today;
      const catalog = await loadCatalog(ctx);
      const maxYear = Number(ctx.today.slice(0, 4));
      if (windows.length === 0) {
        const start = Math.max(STATE_MONEY_FIRST_YEAR, maxYear - 1);
        for (let y = start; y <= maxYear; y += 1) loadedContribYears.add(y);
      } else {
        for (const w of windows) {
          const lo = Math.max(STATE_MONEY_FIRST_YEAR, Number(w.from.slice(0, 4)));
          const hi = Math.min(maxYear, Number(w.to.slice(0, 4)));
          for (let y = lo; y <= hi; y += 1) loadedContribYears.add(y);
        }
      }
      const exports = selectMiExports(catalog, 'contributions', windows, ctx.today);
      const filers = new Map<string, StateFiler>();
      const allParts: MiPart[] = [];
      const unreadableByCycleFiler = new Set<string>();

      for (const item of exports) {
        loadedContribYears.add(item.year);
        await fetchStream(ctx, miExportFileUrl(item.downloadId), MI_ZIP_MAX_BYTES, async (body) => {
          await readZipSequential(body, async (entryName, open) => {
            if (!/\.(?:txt|tsv|csv)$/iu.test(entryName)) return 'skip';
            let cols: ColMap | null = null;
            await readTsvLines(
              open(),
              (header) => {
                cols = buildColMap(header, MI_CONTRIBUTION_COLUMNS);
              },
              (cells, lineNo) => {
                if (cols === null) return;
                rowsRead += 1;
                const comType = cell(cells, cols, 'com_type');
                if (comType.toLowerCase() !== 'candidate') {
                  bump(dropped, 'not_candidate_committee');
                  return;
                }
                const filerId = cell(cells, cols, 'cfr_com_id');
                const committeeName = cell(cells, cols, 'com_legal_name');
                const officeText = cell(cells, cols, 'can_office_sought');
                const districtRaw = cell(cells, cols, 'can_district_sought');
                if (!ID_PATTERN.test(filerId) || committeeName === '') {
                  bump(dropped, 'row_unreadable');
                  return;
                }
                const chamber = miChamberOf(officeText);
                const statewide = miStatewideOfficeOf(officeText);
                if (chamber === null && statewide === null) {
                  bump(dropped, 'office_not_covered');
                  return;
                }
                if (!filers.has(filerId)) {
                  const electionYearRaw = cell(cells, cols, 'election_year');
                  const parsedYear = /^\d{4}$/u.test(electionYearRaw)
                    ? Number(electionYearRaw)
                    : null;
                  filers.set(filerId, {
                    filerId,
                    officeText,
                    district: chamber !== null ? miDistrictOf(districtRaw) : null,
                    candidateName: committeeName,
                    electionYear:
                      parsedYear !== null && parsedYear >= 1990 && parsedYear <= 2100
                        ? parsedYear
                        : null,
                  });
                }

                const date = parseMiDate(cell(cells, cols, 'received_date'));
                if (date === null) {
                  bump(dropped, 'row_unreadable');
                  const fallbackCycle = item.year % 2 === 0 ? item.year : item.year + 1;
                  unreadableByCycleFiler.add(`${String(fallbackCycle)}|${filerId}`);
                  return;
                }
                if (date > ctx.today) {
                  bump(dropped, 'future_date');
                  return;
                }
                if (Number(date.slice(0, 4)) < STATE_MONEY_FIRST_YEAR) {
                  bump(dropped, 'before_window');
                  return;
                }

                let amountCents: number;
                try {
                  amountCents = parseCents(
                    cell(cells, cols, 'amount').replace(/^\$/u, '').replace(/,/gu, ''),
                  );
                } catch (error) {
                  if (error instanceof AmountFormatError) {
                    bump(dropped, 'row_unreadable');
                    unreadableByCycleFiler.add(`${String(cycleOfDate(date))}|${filerId}`);
                    return;
                  }
                  throw error;
                }

                const contribType =
                  cell(cells, cols, 'contribtype') || cell(cells, cols, 'doc_type_desc');
                const desc = cell(cells, cols, 'description');
                const combinedDesc = `${contribType} ${desc}`;
                if (TRANSFER_CUE.test(combinedDesc)) {
                  bump(dropped, 'transfer');
                  return;
                }
                if (LOAN_CUE.test(combinedDesc)) {
                  bump(dropped, 'loan');
                  return;
                }
                if (REFUND_CUE.test(combinedDesc)) {
                  bump(dropped, 'refund');
                  return;
                }
                if (INTEREST_CUE.test(combinedDesc)) {
                  bump(dropped, 'interest');
                  return;
                }

                const docSeqRaw = cell(cells, cols, 'doc_seq_no');
                const docSeqNo = /^\d+$/u.test(docSeqRaw) ? Number(docSeqRaw) : 0;
                const txId =
                  cell(cells, cols, 'contribution_id') ||
                  `${String(item.year)}-${cell(cells, cols, 'page_no') || String(lineNo)}-${cell(cells, cols, 'line_no') || '0'}`;
                const reportId = docSeqRaw !== '' ? docSeqRaw : `mi-${String(item.year)}`;

                const firstName = cell(cells, cols, 'f_name');
                const lastName = cell(cells, cols, 'l_name');
                const employer = cell(cells, cols, 'employer') || null;
                const occupation = cell(cells, cols, 'occupation') || null;
                const zipMatch = ZIP_DIGITS.exec(cell(cells, cols, 'zip'));
                const zip = zipMatch?.[1] ?? null;

                const contributorClass = classifyMiDonor(contribType, firstName, lastName);
                const category = CLASSES[contributorClass] ?? 'unclassified';

                const base: MiPartBase = {
                  transactionId: txId,
                  filerId,
                  reportId,
                  date,
                  amountCents,
                  contributorClass,
                  docSeqNo,
                };

                if (
                  category === 'individual' ||
                  category === 'self' ||
                  category === 'unclassified'
                ) {
                  const fullName = oneSpace(`${firstName} ${lastName}`);
                  const hash =
                    category === 'individual' && fullName !== ''
                      ? classifier.hash(fullName, zip)
                      : null;
                  const classified =
                    category === 'individual' && (employer !== null || occupation !== null);
                  const catResult: CategoryResult = classified
                    ? classifier.classify(
                        { kind: 'individual', employer, occupation },
                        hash,
                        amountCents,
                      )
                    : NO_CATEGORY;
                  allParts.push({
                    ...base,
                    kind: 'individual',
                    category: catResult,
                    classified,
                    contributor: hash,
                    counted: hash !== null,
                  });
                  return;
                }

                if (lastName !== '' && isOwnCommitteeTransfer(committeeName, lastName)) {
                  bump(dropped, 'transfer');
                  return;
                }

                const organisationName =
                  firstName === '' &&
                  lastName !== '' &&
                  miOrganisationNamed(contributorClass, lastName)
                    ? lastName
                    : null;

                allParts.push({
                  ...base,
                  kind: 'named',
                  organisationName,
                  industryKey: organisationProposal(classifier, organisationName, amountCents),
                });
              },
            );
            return 'consume';
          });
        });
      }

      const resolved = resolveMiAmendments(allParts);
      duplicatesRemoved += resolved.dropped;

      const namedGroups = new Map<
        string,
        {
          cycle: number;
          filerId: string;
          reportId: string;
          date: string;
          contributorClass: string;
          organisationName: string | null;
          industryKey: string | null;
          amountCents: number;
        }
      >();
      const sums = new Map<number, IndividualSums>();

      for (const part of resolved.kept) {
        const rowCycle = cycleOfDate(part.date);
        if (unreadableByCycleFiler.has(`${String(rowCycle)}|${part.filerId}`)) {
          bump(dropped, 'filer_withheld_unreadable');
          continue;
        }
        if (part.kind === 'named') {
          const gKey = [
            String(rowCycle),
            part.filerId,
            part.contributorClass,
            part.organisationName ?? '',
            part.industryKey ?? '',
          ].join('\u0000');
          const existing = namedGroups.get(gKey);
          if (existing === undefined) {
            namedGroups.set(gKey, {
              cycle: rowCycle,
              filerId: part.filerId,
              reportId: part.reportId,
              date: part.date,
              contributorClass: part.contributorClass,
              organisationName: part.organisationName,
              industryKey: part.industryKey,
              amountCents: part.amountCents,
            });
          } else {
            existing.amountCents += part.amountCents;
            if (part.date > existing.date) {
              existing.date = part.date;
              existing.reportId = part.reportId;
            }
          }
          continue;
        }
        let sum = sums.get(rowCycle);
        if (sum === undefined) {
          sum = new IndividualSums(tally, byteOrder);
          sums.set(rowCycle, sum);
        }
        sum.add({
          filerId: part.filerId,
          contributorClass: part.contributorClass,
          reportId: part.reportId,
          date: part.date,
          amountCents: part.amountCents,
          category: part.category,
          classified: part.classified,
          contributor: part.contributor,
          counted: part.counted,
        });
      }

      const namedByCycle = new Map<number, StateContributionRow[]>();
      for (const group of namedGroups.values()) {
        if (group.amountCents <= 0) {
          bump(dropped, 'negative_or_zero_group');
          continue;
        }
        if (group.organisationName === null) {
          bump(dropped, 'entity_unnamed');
        }
        const list = namedByCycle.get(group.cycle) ?? [];
        list.push({
          filerId: group.filerId,
          reportId: group.reportId,
          date: group.date,
          amountCents: group.amountCents,
          contributorClass: group.contributorClass,
          organisationName: group.organisationName,
          industryKey: group.industryKey,
          contributorsCapped: null,
        });
        namedByCycle.set(group.cycle, list);
      }

      const cycles = new Map<number, CycleRows>();
      for (const cycle of new Set([...namedByCycle.keys(), ...sums.keys()])) {
        const indRows = (sums.get(cycle)?.rows() ?? []).filter((row) => {
          if (row.amountCents <= 0) {
            bump(dropped, 'negative_or_zero_group');
            return false;
          }
          return true;
        });
        cycles.set(cycle, {
          named: namedByCycle.get(cycle) ?? [],
          individuals: indRows,
        });
      }

      const listedFilers = [...filers.values()].sort((a, b) => byteOrder(a.filerId, b.filerId));
      return { filers: listedFilers, cycles };
    })();

    if (extraWindows.length === 0) {
      indexPromise = build;
    }
    return build;
  };

  const adapter: MiBoeAdapter = {
    id: 'mi-boe',
    state: 'MI',

    planWindows(windows) {
      plannedWindows = [...windows];
    },

    async *filers(ctx) {
      yield* (await indexed(ctx)).filers;
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new MiBoeError('window_rule_unsupported');
      }
      const maxYear = Number(ctx.today.slice(0, 4));
      const lo = Math.max(STATE_MONEY_FIRST_YEAR, Number(window.from.slice(0, 4)));
      const hi = Math.min(maxYear, Number(window.to.slice(0, 4)));
      let needsLoad = false;
      for (let y = lo; y <= hi; y += 1) {
        if (!loadedContribYears.has(y)) needsLoad = true;
      }
      const { cycles } = await indexed(ctx, needsLoad ? [window] : []);
      const wanted = new Set(window.filerIds);
      const rows = cycles.get(window.cycle);
      if (rows === undefined) return;
      const inWindow = (row: StateContributionRow): boolean =>
        wanted.has(row.filerId) && row.date >= window.from && row.date <= window.to;
      yield* rows.named.filter(inWindow);
      yield* rows.individuals.filter(inWindow);
    },

    async *expenditures(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new MiBoeError('window_rule_unsupported');
      }
      await clearance();
      today = ctx.today;
      const catalog = await loadCatalog(ctx);
      const exports = selectMiExports(catalog, 'expenditures', [window], ctx.today);
      const wanted = new Set(window.filerIds);

      for (const item of exports) {
        let rows = expenditureCache.get(item.year);
        if (rows === undefined) {
          rows = [];
          await fetchStream(
            ctx,
            miExportFileUrl(item.downloadId),
            MI_ZIP_MAX_BYTES,
            async (body) => {
              await readZipSequential(body, async (entryName, open) => {
                if (!/\.(?:txt|tsv|csv)$/iu.test(entryName)) return 'skip';
                let cols: ColMap | null = null;
                await readTsvLines(
                  open(),
                  (header) => {
                    cols = buildColMap(header, MI_EXPENDITURE_COLUMNS);
                  },
                  (cells) => {
                    if (cols === null) return;
                    if (cell(cells, cols, 'com_type').toLowerCase() !== 'candidate') return;
                    const filerId = cell(cells, cols, 'cfr_com_id');
                    const date = parseMiDate(cell(cells, cols, 'exp_date'));
                    if (!ID_PATTERN.test(filerId) || date === null || date > ctx.today) return;
                    let amountCents: number;
                    try {
                      amountCents = parseCents(
                        cell(cells, cols, 'amount').replace(/^\$/u, '').replace(/,/gu, ''),
                      );
                    } catch {
                      bump(dropped, 'expenditure_unreadable');
                      return;
                    }
                    const payeeFirst = cell(cells, cols, 'f_name');
                    const payeeLast = cell(cells, cols, 'l_name') || cell(cells, cols, 'vendor');
                    const safePayee =
                      payeeFirst === '' &&
                      payeeLast !== '' &&
                      !looksPersonal(payeeLast) &&
                      !looksLikePersonName(payeeLast) &&
                      (BUSINESS_OR_PARTY_CUE.test(payeeLast.toUpperCase()) ||
                        !/^[A-Z][a-z]+(?:\s+[A-Z]\.?)?\s+[A-Z][a-z]+$/u.test(payeeLast))
                        ? payeeLast
                        : null;
                    rows?.push({
                      filerId,
                      reportId: cell(cells, cols, 'doc_seq_no') || `mi-exp-${String(item.year)}`,
                      date,
                      amountCents,
                      purposeCode: null,
                      purposeText:
                        cell(cells, cols, 'exp_desc') || cell(cells, cols, 'purpose') || null,
                      payeeName: safePayee,
                      payeeEntityCode: null,
                      payeeZip: null,
                    });
                  },
                );
                return 'consume';
              });
            },
          );
          expenditureCache.set(item.year, rows);
        }
        for (const row of rows) {
          if (wanted.has(row.filerId) && row.date >= window.from && row.date <= window.to) {
            yield row;
          }
        }
      }
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      if (today !== null) {
        datasets[MI_DATASET_ID] = {
          edition: today,
          downloaded_on: today,
          source_url: MI_EXPORT_LIST_URL,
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

export const miBoeEntry: StateAdapterEntry = {
  id: 'mi-boe',
  state: 'MI',
  profile: miBoeProfile,
  create: (classifier) => makeMiBoeAdapter({ classifier }),
};
