// Texas Commission on Environmental Quality (TCEQ) Water Utility Database (IWUD) per-district
// information report reader (`tx-tceq-water-reports`).
//
// Reads official per-district HTML reports at:
// `https://www14.tceq.texas.gov/iwud/reports/index.cfm?fuseaction=RunDistrictInformationReport&districtnumber=<number>&districtid=&DistrictTypeCode=&CountyCode=`
//
// Unlike the flat Socrata open-data export (which carries undated and often stale contact rows),
// the IWUD per-district report explicitly states `Number of Directors`, `Activity Status`, and
// per-official `Term Expires` and `Way Chosen` (`Elected` / `Appointed`).
//
// Strict data quality & privacy gates:
// - Streams HTML in memory (`transientStream: true`) and drops all addresses, phones, and emails
//   at parse time before creating any `DirectoryRow`.
// - Keeps only board director roles (filtering out attorneys, engineers, bookkeepers, tax
//   assessors, managers, and consultants).
// - Emits a holder ONLY when `Term Expires` is explicitly present and strictly after `readOn`,
//   and `Way Chosen` is `Elected` or `Appointed`.
// - Excludes known statutorily appointed groundwater conservation districts.
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, SelectionMethod } from './types.ts';

export const SOURCE_IDS = ['tx-tceq-water-reports'] as const;

export const TX_TCEQ_IWUD_REPORT_BASE = 'https://www14.tceq.texas.gov/iwud/reports/index.cfm';

export const TX_TCEQ_WATER_REPORTS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'TX',
  name: 'Texas TCEQ Water Utility Database — Per-District Director Reports',
  publisher: 'Texas Commission on Environmental Quality',
  url: TX_TCEQ_IWUD_REPORT_BASE,
  hosts: ['www14.tceq.texas.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.tceq.texas.gov/about/policies',
    sentence:
      'Public Texas Commission on Environmental Quality water district information reports with no restriction on automated reading of public directory records.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'selection', 'bodySize', 'asOf'],
  notes:
    'Reads per-district TCEQ IWUD HTML reports in memory to extract active board sizes (Number of Directors) and currently seated water district directors with explicit future term end dates and Elected/Appointed flags, while discarding consultants and all contact fields.',
};

/** Groundwater conservation districts whose boards are appointed by statute rather than elected. */
export const TX_APPOINTED_GROUNDWATER_DISTRICTS: readonly RegExp[] = [
  /\bbluebonnet\b/iu,
  /\bbrewster\b/iu,
  /\bcomal\s+trinity\b/iu,
  /\bjeff\s+davis\b/iu,
  /\blower\s+trinity\b/iu,
  /\bneches\s+(?:and|&)\s+trinity\s+valleys\b/iu,
  /\bnorth\s+texas\b/iu,
  /\bred\s+river\b/iu,
  /\bterrell\b/iu,
];

const MAX_BYTES = 2_000_000;

/** Default maximum number of TCEQ water district pages fetched in one run. */
export const DEFAULT_TX_TCEQ_WATER_MAX_DISTRICTS = 400;

const QUOTE_DISTRICT_NUMBER_RE = /\(TCEQ\s+(\d{2,12})\)/u;

const CONSULTANT_OR_STAFF_TITLE_RE =
  /\b(?:attorney|counsel|lawyer|engineer|bookkeeper|accountant|cpa|tax\s+assessor|collector|general\s+manager|district\s+manager|manager|operator|consultant|advisor|auditor|architect|hydrologist|geologist|administrator|staff|contact|bond\s+counsel)\b/iu;

const DIRECTOR_TITLE_RE =
  /\b(?:president|vice[\s-]*president|secretary|assistant\s+secretary|treasurer|director|board\s+member|commissioner|chair(?:man|woman|person)?|supervisor|trustee)\b/iu;

const DIRECTOR_CODE_RE =
  /^(?:PRES|VP|VPRE|SEC|ASEC|ASST|TRES|TREA|DIR|MBR|COMM|CHRM|CHAI|SUPV|TRST)$/u;

const ZIP_OR_ADDRESS_RE =
  /\b\d{5}(?:-\d{4})?\b|\bP\.?\s*O\.?\s*BOX\b|\b(?:SUITE|STE|BLVD|AVE|ST\.|RD\.|DR\.|LN\.|HWY|PKWY)\b/iu;

const HONORIFIC_RE = /^(?:(?:Dr|Mr|Ms|Mrs|Rev|Hon)\.?\s+)+/iu;
const CREDENTIAL_RE = /,?\s+(?:Ed\.?D\.?|Ph\.?D\.?|M\.?D\.?|J\.?D\.?|P\.?E\.?|Esq\.?|CPA)$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Builds the canonical TCEQ IWUD per-district report URL for a numeric district number. */
export function tceqDistrictReportUrl(districtNumber: string): string {
  const digits = words(districtNumber);
  if (!/^\d{2,12}$/u.test(digits)) {
    throw new Error(`Invalid TCEQ district number: ${districtNumber}`);
  }
  const params = new URLSearchParams({
    fuseaction: 'RunDistrictInformationReport',
    districtnumber: digits,
    districtid: '',
    DistrictTypeCode: '',
    CountyCode: '',
  });
  return `${TX_TCEQ_IWUD_REPORT_BASE}?${params.toString()}`;
}

function parseUsDateToIso(raw: string): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(words(raw));
  if (match === null) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 1990 || year > 2100) return null;
  const iso = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

function titleCaseName(raw: string): string {
  let cleaned = words(raw.replace(/[\u200B-\u200D\uFEFF]/gu, ''));
  cleaned = cleaned.replace(HONORIFIC_RE, '').trim();
  for (let i = 0; i < 3 && CREDENTIAL_RE.test(cleaned); i += 1) {
    cleaned = cleaned.replace(CREDENTIAL_RE, '').trim();
  }
  if (/^[A-Z][A-Z .',-]+$/u.test(cleaned) && /[A-Z]{2}/u.test(cleaned)) {
    cleaned = cleaned
      .split(' ')
      .map((part) => {
        if (/^(?:II|III|IV|V|VI),?$/u.test(part)) return part;
        if (/^[A-Z]\.?$/u.test(part)) return part;
        return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
      })
      .join(' ')
      .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  }
  return cleaned;
}

function normalizeCountyName(raw: string | null): string | null {
  if (raw === null) return null;
  const cleaned = words(raw).replace(/\s+COUNTY$/iu, '');
  if (cleaned === '' || !/^[A-Za-z][A-Za-z .'-]{1,40}$/u.test(cleaned)) return null;
  const titled = cleaned
    .split(' ')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ')
    .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  return `${titled} County`;
}

function isAppointedGroundwaterDistrict(
  districtName: string,
  districtType: string | null,
): boolean {
  const combined = `${districtName} ${districtType ?? ''}`;
  if (!/\bgroundwater\b/iu.test(combined)) return false;
  return TX_APPOINTED_GROUNDWATER_DISTRICTS.some((re) => re.test(districtName));
}

/** Extracts flattened non-empty text tokens from IWUD HTML after stripping scripts and styles. */
function extractTokens(html: string): string[] {
  const $ = load(html);
  $('script, style, noscript').remove();
  // Replace tags with pipe boundaries so table cells never merge into one token.
  const rawHtml = $.root().html() ?? '';
  const stripped = rawHtml.replace(/<[^>]+>/gu, '|');
  const decoded = load(`<div>${stripped}</div>`).text();
  return decoded
    .split('|')
    .map((part) => words(part))
    .filter((part) => part !== '');
}

function valueAfter(tokens: readonly string[], label: string): string | null {
  const target = label.toLowerCase();
  const idx = tokens.findIndex((t) => t.toLowerCase() === target);
  if (idx < 0) return null;
  const next = tokens[idx + 1];
  if (next === undefined || next.endsWith(':')) return null;
  return next;
}

export type TxTceqWaterReportParseOptions = {
  readonly districtNumber: string;
  readonly districtName?: string;
  readonly county?: string | null;
  readonly sourceUrl: string;
  readonly readOn: string;
  /** Emit a unit-level board-size row when `Number of Directors > 0` even if no directors have running terms. */
  readonly emitBoardSizeRow?: boolean;
};

export type TxTceqWaterReportParseResult = {
  readonly districtNumber: string;
  readonly districtName: string;
  readonly county: string | null;
  readonly districtType: string | null;
  readonly activityStatus: string | null;
  readonly numberOfDirectors: number | null;
  readonly districtWayChosen: string | null;
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly skippedExpired: number;
  readonly skippedUndated: number;
  readonly skippedConsultant: number;
  readonly skippedAppointedGwcd: boolean;
  readonly unread: readonly string[];
};

/**
 * Parses one TCEQ IWUD `RunDistrictInformationReport` HTML page into PII-free `DirectoryRow`
 * entries. Only directors with explicit future term dates and `Elected`/`Appointed` way-chosen
 * flags are emitted as holders.
 */
export function parseTxTceqWaterReportHtml(
  html: string,
  opts: TxTceqWaterReportParseOptions,
): TxTceqWaterReportParseResult | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const tokens = extractTokens(html);
  if (tokens.length === 0) return null;

  const activityStatus = valueAfter(tokens, 'Activity Status:');
  const districtType = valueAfter(tokens, 'Type:');
  const districtWayChosen = valueAfter(tokens, 'Way Chosen:');
  const rawNumDirectors = valueAfter(tokens, 'Number of Directors:');
  const parsedDirectors =
    rawNumDirectors !== null && /^\d{1,2}$/u.test(rawNumDirectors) ? Number(rawNumDirectors) : null;
  const numberOfDirectors =
    parsedDirectors !== null && parsedDirectors > 0 && parsedDirectors <= 25
      ? parsedDirectors
      : null;

  const parsedName =
    opts.districtName ??
    valueAfter(tokens, 'District Name:') ??
    valueAfter(tokens, 'Name:') ??
    null;
  if (parsedName === null || words(parsedName) === '' || looksPersonal(parsedName)) {
    return null;
  }
  const districtName = words(parsedName);
  const county = normalizeCountyName(opts.county ?? valueAfter(tokens, 'Primary County:'));

  // Refuse inactive districts.
  if (activityStatus !== null && activityStatus.toLowerCase() !== 'active') {
    return {
      districtNumber: opts.districtNumber,
      districtName,
      county,
      districtType,
      activityStatus,
      numberOfDirectors: null,
      districtWayChosen,
      rows: [],
      droppedContact: 0,
      skippedExpired: 0,
      skippedUndated: 0,
      skippedConsultant: 0,
      skippedAppointedGwcd: false,
      unread: [],
    };
  }

  if (isAppointedGroundwaterDistrict(districtName, districtType)) {
    return {
      districtNumber: opts.districtNumber,
      districtName,
      county,
      districtType,
      activityStatus,
      numberOfDirectors,
      districtWayChosen,
      rows: [],
      droppedContact: 0,
      skippedExpired: 0,
      skippedUndated: 0,
      skippedConsultant: 0,
      skippedAppointedGwcd: true,
      unread: [],
    };
  }

  type ParsedOfficial = {
    code: string;
    name: string;
    title: string;
    termEnd: string | null;
    wayChosen: SelectionMethod | null;
  };

  const officials: ParsedOfficial[] = [];
  const startIdx = tokens.findIndex((t) => t.toLowerCase() === 'officials and consultants:');
  if (startIdx >= 0) {
    let current: ParsedOfficial | null = null;
    for (let j = startIdx + 1; j < tokens.length - 1; j += 1) {
      const tok = tokens[j] ?? '';
      const next = tokens[j + 1] ?? '';

      if (/^[A-Z]{2,4}$/u.test(tok) && next.includes(',') && !ZIP_OR_ADDRESS_RE.test(next)) {
        const parts = next
          .split(',')
          .map((s) => words(s))
          .filter((s) => s !== '');
        if (parts.length >= 2) {
          const title = parts[parts.length - 1] ?? '';
          const name = parts.slice(0, -1).join(' ');
          current = { code: tok, name, title, termEnd: null, wayChosen: null };
          officials.push(current);
          continue;
        }
      }

      if (current !== null && tok.toLowerCase() === 'term expires:') {
        const iso = parseUsDateToIso(next);
        if (iso !== null) current.termEnd = iso;
      } else if (current !== null && tok.toLowerCase() === 'way chosen:') {
        const lower = next.toLowerCase();
        if (lower === 'elected' || lower === 'appointed') {
          current.wayChosen = lower;
        }
      }
    }
  }

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let skippedExpired = 0;
  let skippedUndated = 0;
  let skippedConsultant = 0;

  for (const official of officials) {
    const isConsultant = CONSULTANT_OR_STAFF_TITLE_RE.test(official.title);
    const isDirector =
      !isConsultant &&
      (DIRECTOR_TITLE_RE.test(official.title) || DIRECTOR_CODE_RE.test(official.code));

    if (!isDirector) {
      skippedConsultant += 1;
      continue;
    }

    if (official.termEnd === null) {
      skippedUndated += 1;
      continue;
    }
    if (official.termEnd <= opts.readOn) {
      skippedExpired += 1;
      continue;
    }
    if (official.wayChosen === null) {
      skippedUndated += 1;
      continue;
    }

    const cleanedName = titleCaseName(official.name);
    if (cleanedName === '' || looksPersonal(cleanedName)) continue;

    const holder = holderName(cleanedName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanedName, holder)
    ) {
      unread.push(`${districtName} (${opts.districtNumber}) | ${official.name}`);
      continue;
    }

    const dedupKey = `${holder.full.toLowerCase()}|${official.title.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rawRows.push(
      directoryRow({
        directory: TX_TCEQ_WATER_REPORTS.key,
        unit: {
          state: 'TX',
          name: districtName,
          kind: 'special_district',
          county,
        },
        officeTitle: 'Board of Directors',
        bodyName: `${districtName} Board of Directors`,
        holder,
        role: words(official.title),
        termEnd: official.termEnd,
        selection: official.wayChosen,
        bodySize: numberOfDirectors,
        sourceUrl: opts.sourceUrl,
        quote: words(
          `${districtName} (TCEQ ${opts.districtNumber}) | ${official.title} | ${holder.full} | Term Expires ${official.termEnd} | ${official.wayChosen}`,
        ),
        readOn: opts.readOn,
        asOf: opts.readOn,
      }),
    );
  }

  if (rawRows.length === 0 && numberOfDirectors !== null && (opts.emitBoardSizeRow ?? true)) {
    rawRows.push(
      directoryRow({
        directory: TX_TCEQ_WATER_REPORTS.key,
        unit: {
          state: 'TX',
          name: districtName,
          kind: 'special_district',
          county,
        },
        officeTitle: 'Board of Directors',
        bodyName: `${districtName} Board of Directors`,
        bodySize: numberOfDirectors,
        sourceUrl: opts.sourceUrl,
        quote: words(
          `${districtName} (TCEQ ${opts.districtNumber}) | Number of Directors: ${String(numberOfDirectors)}`,
        ),
        readOn: opts.readOn,
        asOf: opts.readOn,
      }),
    );
  }

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.role ?? '', b.role ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );

  const clean = cleanRows(rawRows);
  return {
    districtNumber: opts.districtNumber,
    districtName,
    county,
    districtType,
    activityStatus,
    numberOfDirectors,
    districtWayChosen,
    rows: clean.rows,
    droppedContact: clean.droppedContact,
    skippedExpired,
    skippedUndated,
    skippedConsultant,
    skippedAppointedGwcd: false,
    unread: withoutContact(unread),
  };
}

export type TxTceqWaterDistrictTarget = {
  readonly districtNumber: string;
  readonly districtName?: string;
  readonly county?: string | null;
};

export type TxTceqWaterPriorRow = {
  readonly sourceUrl?: string | null;
  readonly source_url?: string | null;
  readonly quote?: string | null;
  readonly readOn?: string | null;
  readonly read_on?: string | null;
  readonly checkedAt?: string | null;
  readonly checked_at?: string | null;
};

export type TxTceqWaterBatchOptions = {
  /** Maximum number of water district pages fetched in one run (default: 400). */
  readonly maxDistricts?: number;
  /**
   * Prior stored `DirectoryRow` rows for `tx-tceq-water-reports`. Used to order targets
   * oldest-checked first and to preserve rows for districts not fetched (or that failed,
   * refused, or deferred) in this run.
   */
  readonly priorRows?: readonly DirectoryRow[];
  /**
   * Optional per-district last-checked timestamps or ISO dates (including districts that
   * previously succeeded with zero rows) used alongside `priorRows` to order targets
   * oldest-checked first.
   */
  readonly checkedByDistrict?: ReadonlyMap<string, string> | Readonly<Record<string, string>>;
  /** Invoked for each district whose page was fetched and parsed cleanly in this run. */
  readonly onDistrictChecked?: (districtNumber: string, rows: readonly DirectoryRow[]) => void;
};

/** Extracts the numeric TCEQ district number from a stored or parsed row's URL or quote. */
export function tceqDistrictNumberOfRow(row: TxTceqWaterPriorRow): string | null {
  const url = row.sourceUrl ?? row.source_url ?? null;
  if (url !== null) {
    try {
      const param = new URL(url).searchParams.get('districtnumber');
      if (param !== null && /^\d{2,12}$/u.test(param)) return param;
    } catch {
      // Fall back to quote extraction when the URL cannot be parsed.
    }
  }
  const quote = row.quote ?? null;
  if (quote !== null) {
    const match = QUOTE_DISTRICT_NUMBER_RE.exec(quote);
    if (match?.[1] !== undefined) return match[1];
  }
  return null;
}

function isStringMap(
  value: ReadonlyMap<string, string> | Readonly<Record<string, string>>,
): value is ReadonlyMap<string, string> {
  return value instanceof Map;
}

/**
 * Builds a map from normalized district number to the latest known check timestamp/date
 * across prior stored rows and any explicit per-district check records.
 */
export function txTceqDistrictLastChecked(
  priorRows: readonly TxTceqWaterPriorRow[] = [],
  checkedByDistrict?: ReadonlyMap<string, string> | Readonly<Record<string, string>>,
): Map<string, string> {
  const lastChecked = new Map<string, string>();
  const note = (districtNumber: string, stamp: string | null | undefined): void => {
    const id = words(districtNumber);
    if (id === '' || stamp === null || stamp === undefined || stamp === '') return;
    const prev = lastChecked.get(id);
    if (prev === undefined || stamp > prev) {
      lastChecked.set(id, stamp);
    }
  };
  if (checkedByDistrict !== undefined) {
    if (isStringMap(checkedByDistrict)) {
      for (const [id, stamp] of checkedByDistrict) note(id, stamp);
    } else {
      for (const [id, stamp] of Object.entries(checkedByDistrict)) note(id, stamp);
    }
  }
  for (const row of priorRows) {
    const id = tceqDistrictNumberOfRow(row);
    if (id === null) continue;
    const stamp = row.checkedAt ?? row.checked_at ?? row.readOn ?? row.read_on ?? null;
    note(id, stamp);
  }
  return lastChecked;
}

/**
 * Orders TCEQ water district targets oldest-checked first (never-checked districts first, then
 * oldest `checked_at` / `read_on`, breaking ties by district number) and caps the returned batch
 * to `maxDistricts` (default 400).
 */
export function selectTxTceqWaterBatch(
  targets: readonly TxTceqWaterDistrictTarget[],
  opts: {
    readonly maxDistricts?: number;
    readonly priorRows?: readonly TxTceqWaterPriorRow[];
    readonly checkedByDistrict?: ReadonlyMap<string, string> | Readonly<Record<string, string>>;
  } = {},
): TxTceqWaterDistrictTarget[] {
  const limit = Math.max(0, Math.floor(opts.maxDistricts ?? DEFAULT_TX_TCEQ_WATER_MAX_DISTRICTS));
  if (limit === 0 || targets.length === 0) return [];

  const unique: TxTceqWaterDistrictTarget[] = [];
  const seen = new Set<string>();
  for (const target of targets) {
    const id = words(target.districtNumber);
    if (id === '' || seen.has(id)) continue;
    seen.add(id);
    unique.push(target);
  }

  const lastChecked = txTceqDistrictLastChecked(opts.priorRows, opts.checkedByDistrict);
  unique.sort((a, b) => {
    const idA = words(a.districtNumber);
    const idB = words(b.districtNumber);
    const checkedA = lastChecked.get(idA) ?? '';
    const checkedB = lastChecked.get(idB) ?? '';
    if (checkedA !== checkedB) {
      if (checkedA === '') return -1;
      if (checkedB === '') return 1;
      return byteOrder(checkedA, checkedB);
    }
    return byteOrder(idA, idB);
  });

  return unique.slice(0, limit);
}

/**
 * Merges freshly fetched district rows with prior stored rows, preserving every prior row whose
 * district was not cleanly replaced in this run (including unfetched, failed, refused, and
 * deferred districts).
 */
export function mergeTxTceqWaterRows<T extends TxTceqWaterPriorRow>(
  priorRows: readonly T[],
  freshRows: readonly T[],
  succeededDistricts: ReadonlySet<string>,
): T[] {
  const merged: T[] = [];
  for (const row of priorRows) {
    const id = tceqDistrictNumberOfRow(row);
    if (id !== null && succeededDistricts.has(id)) continue;
    merged.push(row);
  }
  for (const row of freshRows) {
    merged.push(row);
  }
  return merged;
}

/** Streams and parses one TCEQ IWUD per-district report in memory without persisting contact fields. */
export async function readTxTceqWaterReport(
  ctx: Pick<RunContext, 'fetcher' | 'today'>,
  target: TxTceqWaterDistrictTarget,
): Promise<DirectoryRead> {
  const directory = TX_TCEQ_WATER_REPORTS.key;
  const url = tceqDistrictReportUrl(target.districtNumber);
  const chunks: Uint8Array[] = [];
  const streamed = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'TX',
      maxBytes: MAX_BYTES,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (streamed.kind !== 'streamed') {
    return readFailure(directory, failureOf(url, streamed));
  }
  if (streamed.aborted || streamed.status !== 200) {
    return { kind: 'fetch_error', directory, url: streamed.finalUrl };
  }

  const html = Buffer.concat(chunks).toString('utf8');
  const parsed = parseTxTceqWaterReportHtml(html, {
    districtNumber: target.districtNumber,
    ...(target.districtName !== undefined ? { districtName: target.districtName } : {}),
    ...(target.county !== undefined ? { county: target.county } : {}),
    sourceUrl: streamed.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory, url: streamed.finalUrl };
  }
  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}

/**
 * Reads a bounded batch of TCEQ IWUD per-district reports (at most `maxDistricts`, default 400,
 * prioritized oldest-checked / never-checked first) and merges freshly read rows with any
 * preserved `priorRows` for districts not replaced in this run.
 */
export async function readTxTceqWaterReports(
  ctx: Pick<RunContext, 'fetcher' | 'today'>,
  targets: readonly TxTceqWaterDistrictTarget[],
  opts: TxTceqWaterBatchOptions = {},
): Promise<DirectoryRead> {
  const directory = TX_TCEQ_WATER_REPORTS.key;
  const batch = selectTxTceqWaterBatch(targets, opts);
  const freshRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  const succeededDistricts = new Set<string>();
  let documents = 0;
  let droppedContact = 0;
  let deferred = false;

  for (const target of batch) {
    const districtNumber = words(target.districtNumber);
    let res: DirectoryRead;
    try {
      res = await readTxTceqWaterReport(ctx, target);
    } catch {
      failed.push(districtNumber);
      continue;
    }
    if (res.kind === 'ok') {
      succeededDistricts.add(districtNumber);
      opts.onDistrictChecked?.(districtNumber, res.rows);
      for (const row of res.rows) freshRows.push(row);
      documents += res.counts.documents;
      droppedContact += res.counts.droppedContact;
      for (const line of res.unreadLines) unreadLines.push(line);
    } else if (res.kind === 'refused') {
      refused.push(res.url);
    } else if (res.kind === 'deferred') {
      deferred = true;
      break;
    } else if (res.kind === 'fetch_error' || res.kind === 'format') {
      failed.push(res.url);
    }
  }

  const mergedRows = mergeTxTceqWaterRows(opts.priorRows ?? [], freshRows, succeededDistricts);
  if (documents === 0 && mergedRows.length === 0) {
    if (deferred && refused.length === 0 && failed.length === 0) {
      return { kind: 'deferred', directory };
    }
    if (refused.length > 0 && failed.length === 0) {
      return {
        kind: 'refused',
        directory,
        url: refused[0] ?? TX_TCEQ_IWUD_REPORT_BASE,
        status: null,
      };
    }
    if (failed.length > 0) {
      return { kind: 'fetch_error', directory, url: failed[0] ?? TX_TCEQ_IWUD_REPORT_BASE };
    }
    return { kind: 'format', directory, url: TX_TCEQ_IWUD_REPORT_BASE };
  }

  const clean = cleanRows(mergedRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(
      clean.rows,
      documents,
      droppedContact + clean.droppedContact,
      unreadLines.length,
    ),
    refused,
    failed,
    unreadLines: withoutContact(unreadLines),
  };
}
