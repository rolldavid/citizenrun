// Oregon Government Ethics Commission (OGEC) Statement of Economic Interest (SEI)
// public filer directory reader.
//
// Reads the OGEC public jurisdiction lookup catalog and per-office CSV filer exports:
// - Public portal: https://apps.oregon.gov/OGEC/EFS/Records
// - Lookup data: https://apps.oregon.gov/OGEC/EFS/Records/GetJurisdictionLookupData
// - CSV report: https://apps.oregon.gov/OGEC/EFS/Records/GetCSVReport?ResultType=Filers&FilerType=SEI&...
//
// Streams all responses strictly in memory (`transientStream: true`) and never opens
// individual filer profile links. Keeps only elected city council, school board, and
// elected port commission offices while excluding appointed municipal judges, recorders,
// planning commissions, budget committees, Port of Portland (appointed), and Portland
// City Council (covered by its own directory). Dates every record `asOf` April 15 of the
// filing year (statutory SEI filing deadline under ORS 244.050) and holds any board
// exceeding its statutory maximum seat count.
import { nameKey } from '@citizenrun/shared';
import { parse } from 'csv-parse/sync';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { isOrRecalledOfficial } from './or-recalled.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['or-ogec-officials'] as const;

export const OR_OGEC_RECORDS_URL = 'https://apps.oregon.gov/OGEC/EFS/Records';
export const OR_OGEC_LOOKUP_URL =
  'https://apps.oregon.gov/OGEC/EFS/Records/GetJurisdictionLookupData';
export const OR_OGEC_CSV_URL = 'https://apps.oregon.gov/OGEC/EFS/Records/GetCSVReport';

export const OR_OGEC_OFFICIALS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OR',
  name: 'Oregon Government Ethics Commission Statement of Economic Interest Filers',
  publisher: 'Oregon Government Ethics Commission',
  url: OR_OGEC_RECORDS_URL,
  hosts: ['apps.oregon.gov'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.oregon.gov/pages/terms-and-conditions.aspx',
    sentence:
      'Oregon state website terms place no restriction on reading or reusing public ethics filing catalogs; reads only public jurisdiction lookup and SEI filer CSV exports in memory without opening filer profiles.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection', 'asOf'],
  notes:
    'Streams OGEC jurisdiction lookup JSON and per-office SEI CSV exports strictly in memory for Oregon city councils, school boards, and elected port commissions, dating each name to the April 15 statutory filing deadline (ORS 244.050) and holding over-capacity boards.',
};

const MAX_BYTES = 4_000_000;
const IsoDateSchema = z.iso.date();

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|resigned|deceased|former)\b/iu;

const NON_ELECTED_OFFICE_RE =
  /\b(?:municipal\s+judge|city\s+judge|pro\s+tem\s+judge|recorder|city\s+recorder|planning\s+commission|planning\s+board|budget\s+committee|budget\s+officer|city\s+manager|city\s+administrator|city\s+attorney|superintendent|business\s+manager|clerk|treasurer|finance\s+director|chief\s+of\s+police|fire\s+chief|hearing\s+officer|staff|secretary|attorney|counsel|mayor|charter\s+school|esd|education\s+service\s+district)\b/iu;

export type OrOgecOfficeTarget = {
  readonly categoryId: string;
  readonly categoryName: string;
  readonly jurisdictionId: string;
  readonly jurisdictionName: string;
  readonly officeId: string;
  readonly officeName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly normalizedUnitName: string;
  readonly normalizedOfficeTitle: string;
  readonly bodyName: string;
  readonly maxSeats: number;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function firstStr(rec: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === 'string') {
      const cleaned = words(val);
      if (cleaned !== '') return cleaned;
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return null;
}

function normalizeCityName(raw: string): string {
  return words(raw)
    .replace(/^City\s+of\s+/iu, '')
    .replace(/^Town\s+of\s+/iu, '')
    .replace(/,\s*(?:OR|Oregon)$/iu, '')
    .trim();
}

function classifyOgecEntry(
  categoryName: string,
  jurisdictionName: string,
  officeName: string,
): {
  readonly unitKind: DirectoryUnitKind;
  readonly normalizedUnitName: string;
  readonly normalizedOfficeTitle: string;
  readonly bodyName: string;
  readonly maxSeats: number;
} | null {
  const cat = words(categoryName);
  const jur = words(jurisdictionName);
  const off = words(officeName);
  if (jur === '' || off === '') return null;
  if (NON_ELECTED_OFFICE_RE.test(off) || NON_ELECTED_OFFICE_RE.test(jur)) return null;

  // City councils (excluding Portland, covered by its own reader).
  if (
    (/\b(?:City|Municipal|Town)\b/iu.test(cat) || /^City\s+of\s+/iu.test(jur)) &&
    /\b(?:City\s+Council|Council\s*Member|Councilor|Councilperson|Councilman|Councilwoman|Alderman|Alderwoman|City\s+Commissioner)\b/iu.test(
      off,
    )
  ) {
    const cityName = normalizeCityName(jur);
    if (cityName === '' || cityName.toLowerCase() === 'portland') return null;
    return {
      unitKind: 'city',
      normalizedUnitName: cityName,
      normalizedOfficeTitle: 'City Councilor',
      bodyName: 'City Council',
      maxSeats: 9,
    };
  }

  // Public school boards (ORS 332.011: 5 or 7 members, max 9; skip ESDs & charters).
  if (
    (/\bSchool\b/iu.test(cat) || /\bSchool\s+District\b/iu.test(jur)) &&
    /\b(?:School\s+Board|Board\s+of\s+Education|Board\s+of\s+Directors|Board\s+Member|Director)\b/iu.test(
      off,
    )
  ) {
    return {
      unitKind: 'school_district',
      normalizedUnitName: jur,
      normalizedOfficeTitle: 'School Board Member',
      bodyName: 'School Board',
      maxSeats: 9,
    };
  }

  // Elected port commissions (ORS 777.135: 5 elected commissioners; Port of Portland is governor-appointed).
  if (
    (/\bPort\b/iu.test(cat) || /\bPort\s+of\b/iu.test(jur) || /\bPort\s+District\b/iu.test(jur)) &&
    /\b(?:Port\s+Commissioner|Commissioner|Board\s+of\s+Commissioners|Board\s+Member)\b/iu.test(off)
  ) {
    if (/^Port\s+of\s+Portland$/iu.test(jur)) return null;
    return {
      unitKind: 'special_district',
      normalizedUnitName: jur,
      normalizedOfficeTitle: 'Port Commissioner',
      bodyName: 'Port Commission',
      maxSeats: 7,
    };
  }

  return null;
}

/**
 * Parses OGEC `GetJurisdictionLookupData` JSON (flat array or nested categories/jurisdictions/offices)
 * into elected local office targets.
 */
export function parseOrOgecLookupJson(payload: unknown): readonly OrOgecOfficeTarget[] | null {
  const rawItems: unknown[] = Array.isArray(payload)
    ? payload
    : (() => {
        const rec = asRecord(payload);
        if (rec === null) return [];
        for (const key of [
          'data',
          'items',
          'rows',
          'jurisdictions',
          'lookupData',
          'Jurisdictions',
        ]) {
          if (Array.isArray(rec[key])) return rec[key] as unknown[];
        }
        return [];
      })();

  if (rawItems.length === 0) return null;

  const seen = new Set<string>();
  const targets: OrOgecOfficeTarget[] = [];

  const maybeAdd = (
    categoryId: string,
    categoryName: string,
    jurisdictionId: string,
    jurisdictionName: string,
    officeId: string,
    officeName: string,
  ): void => {
    const key = `${categoryId}|${jurisdictionId}|${officeId}`;
    if (seen.has(key)) return;
    const classified = classifyOgecEntry(categoryName, jurisdictionName, officeName);
    if (classified === null) return;
    seen.add(key);
    targets.push({
      categoryId,
      categoryName,
      jurisdictionId,
      jurisdictionName,
      officeId,
      officeName,
      ...classified,
    });
  };

  for (const item of rawItems) {
    const rec = asRecord(item);
    if (rec === null) continue;

    // Shape A: flat row with category + jurisdiction + office fields.
    const catId = firstStr(rec, [
      'JurisdictionCategoryID',
      'jurisdictionCategoryId',
      'CategoryID',
      'categoryId',
    ]);
    const catName =
      firstStr(rec, [
        'JurisdictionCategoryName',
        'jurisdictionCategoryName',
        'CategoryName',
        'categoryName',
        'Category',
      ]) ?? '';
    const jurId = firstStr(rec, ['JurisdictionID', 'jurisdictionId', 'ID', 'id']);
    const jurName = firstStr(rec, ['JurisdictionName', 'jurisdictionName', 'Name', 'name']);
    const offId = firstStr(rec, [
      'JurisdictionOfficeID',
      'jurisdictionOfficeId',
      'OfficeID',
      'officeId',
    ]);
    const offName = firstStr(rec, [
      'JurisdictionOfficeName',
      'jurisdictionOfficeName',
      'OfficeName',
      'officeName',
      'Office',
    ]);

    if (
      catId !== null &&
      jurId !== null &&
      jurName !== null &&
      offId !== null &&
      offName !== null
    ) {
      maybeAdd(catId, catName, jurId, jurName, offId, offName);
      continue;
    }

    // Shape B: nested jurisdiction with `Offices` array.
    const nestedOffices = rec['Offices'] ?? rec['offices'];
    if (Array.isArray(nestedOffices) && catId !== null && jurId !== null && jurName !== null) {
      for (const offItem of nestedOffices) {
        const offRec = asRecord(offItem);
        if (offRec === null) continue;
        const nOffId = firstStr(offRec, [
          'JurisdictionOfficeID',
          'jurisdictionOfficeId',
          'OfficeID',
          'officeId',
          'ID',
          'id',
        ]);
        const nOffName = firstStr(offRec, [
          'JurisdictionOfficeName',
          'jurisdictionOfficeName',
          'OfficeName',
          'officeName',
          'Name',
          'name',
        ]);
        if (nOffId !== null && nOffName !== null) {
          maybeAdd(catId, catName, jurId, jurName, nOffId, nOffName);
        }
      }
    }
  }

  targets.sort((a, b) =>
    byteOrder(
      `${a.unitKind}|${a.normalizedUnitName}|${a.officeId}`,
      `${b.unitKind}|${b.normalizedUnitName}|${b.officeId}`,
    ),
  );
  return targets;
}

/** Builds the OGEC `GetCSVReport` URL for one office and SEI filing year. */
export function buildOrOgecCsvUrl(target: OrOgecOfficeTarget, filingYear: number): string {
  const params = new URLSearchParams({
    ResultType: 'Filers',
    FilerType: 'SEI',
    FromYear: String(filingYear),
    ToYear: String(filingYear),
    JurisdictionCategoryID: target.categoryId,
    JurisdictionID: target.jurisdictionId,
    JurisdictionOfficeID: target.officeId,
  });
  return `${OR_OGEC_CSV_URL}?${params.toString()}`;
}

/**
 * Parses one OGEC `GetCSVReport` CSV body for a specific office query.
 * Takes jurisdiction and office strictly from `target` (since OGEC reply rows leave
 * those columns blank), sets `asOf` to `<filingYear>-04-15` (ORS 244.050), drops any
 * profile link / contact columns in memory, and holds over-capacity boards.
 */
export function parseOrOgecCsv(
  csvText: string,
  target: OrOgecOfficeTarget,
  opts: { readonly sourceUrl: string; readonly readOn: string; readonly filingYear: number },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  let records: string[][];
  try {
    records = parse(csvText, {
      bom: true,
      skip_empty_lines: true,
      relax_column_count: true,
    });
  } catch {
    return null;
  }
  if (records.length === 0) return { rows: [], unread: [] };

  const headers = (records[0] ?? []).map((h) => words(h).toLowerCase());
  const firstCol = headers.findIndex((h) => /\bfirst\s*name\b/u.test(h));
  const lastCol = headers.findIndex((h) => /\blast\s*name\b/u.test(h));
  const middleCol = headers.findIndex((h) => /\bmiddle\b/u.test(h));
  const fullCol = headers.findIndex(
    (h) => /^(?:filer\s*)?name$/u.test(h) || /\bfull\s*name\b/u.test(h),
  );
  const yearCol = headers.findIndex((h) => /\byear\b/u.test(h));

  if (fullCol < 0 && (firstCol < 0 || lastCol < 0)) return null;

  const asOf = `${String(opts.filingYear)}-04-15`;
  const byPerson = new Map<string, { readonly name: string; readonly row: DirectoryRow }>();
  const unread: string[] = [];

  for (const rawRow of records.slice(1)) {
    if (yearCol >= 0) {
      const yrText = words(rawRow[yearCol] ?? '');
      if (yrText !== '' && /^\d{4}$/u.test(yrText) && Number(yrText) !== opts.filingYear) {
        continue;
      }
    }

    let rawName = '';
    if (firstCol >= 0 && lastCol >= 0) {
      const first = words(rawRow[firstCol] ?? '');
      const middle = middleCol >= 0 ? words(rawRow[middleCol] ?? '') : '';
      const last = words(rawRow[lastCol] ?? '');
      rawName = words([first, middle, last].filter(Boolean).join(' '));
    } else if (fullCol >= 0) {
      const direct = words(rawRow[fullCol] ?? '');
      const comma = /^([^,]+),\s*([^,]+)$/u.exec(direct);
      rawName =
        comma !== null && !/^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu.test(comma[2] ?? '')
          ? words(`${comma[2] ?? ''} ${comma[1] ?? ''}`)
          : direct;
    }

    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      if (rawName !== '') unread.push(`OR OGEC ${target.normalizedUnitName}: skipped placeholder`);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`OR OGEC ${target.normalizedUnitName}: unparsed filer name`);
      continue;
    }

    if (
      isOrRecalledOfficial({
        unitName: target.normalizedUnitName,
        unitKind: target.unitKind,
        officeTitle: `${target.normalizedOfficeTitle} ${target.officeName}`,
        first: holder.first,
        last: holder.last,
        readOn: opts.readOn,
      })
    ) {
      continue;
    }

    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    if (byPerson.has(personId)) continue;

    byPerson.set(personId, {
      name: holder.full,
      row: directoryRow({
        directory: OR_OGEC_OFFICIALS.key,
        unit: {
          state: 'OR',
          name: target.normalizedUnitName,
          kind: target.unitKind,
          county: null,
        },
        officeTitle: target.normalizedOfficeTitle,
        bodyName: target.bodyName,
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: words(
          `${target.normalizedUnitName} | ${target.normalizedOfficeTitle} | ${holder.full} | SEI ${String(opts.filingYear)}`,
        ),
        readOn: opts.readOn,
        asOf,
      }),
    });
  }

  if (byPerson.size > target.maxSeats) {
    return {
      rows: [],
      unread: [
        ...unread,
        `OR OGEC ${target.normalizedUnitName} ${target.normalizedOfficeTitle}: held oversized board (${String(byPerson.size)} > ${String(target.maxSeats)})`,
      ],
    };
  }

  const rows = [...byPerson.values()]
    .sort((a, b) => byteOrder(a.name, b.name))
    .map((entry) => entry.row);
  return { rows, unread };
}

type StreamTextOutcome =
  | { readonly kind: 'ok'; readonly url: string; readonly text: string }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string };

async function streamText(ctx: RunContext, url: string): Promise<StreamTextOutcome> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'OR',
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
  if (res.kind !== 'streamed') return failureOf(url, res);
  if (res.aborted || res.status !== 200) return { kind: 'fetch_error', url };
  return { kind: 'ok', url: res.finalUrl, text: Buffer.concat(chunks).toString('utf8') };
}

export const FILING_YEAR_ROLLOVER_MIN_SHARE = 0.8;

/** Returns true when the prior filing year should be retained because the new year has fewer than 80% as many filers. */
export function shouldKeepPriorFilingYear(currentCount: number, priorCount: number): boolean {
  return priorCount > 0 && currentCount < priorCount * FILING_YEAR_ROLLOVER_MIN_SHARE;
}

export type OrOgecOptions = {
  /** Target SEI filing year (defaults to `ctx.today` year, falling back to prior year until >=80% populated). */
  readonly filingYear?: number;
  /** Optional cap on office queries for incremental or test runs. */
  readonly maxOffices?: number;
};

async function readOrOgecYear(
  ctx: RunContext,
  selected: readonly OrOgecOfficeTarget[],
  filingYear: number,
): Promise<{
  readonly rows: DirectoryRow[];
  readonly droppedContact: number;
  readonly unreadLines: string[];
  readonly refused: string[];
  readonly failed: string[];
  readonly documents: number;
}> {
  let documents = 0;
  const rawRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];

  for (const target of selected) {
    const csvUrl = buildOrOgecCsvUrl(target, filingYear);
    const csvRes = await streamText(ctx, csvUrl);
    if (csvRes.kind === 'refused') {
      refused.push(csvUrl);
      break;
    }
    if (csvRes.kind === 'deferred') break;
    if (csvRes.kind === 'fetch_error') {
      failed.push(csvUrl);
      continue;
    }
    documents += 1;

    const parsed = parseOrOgecCsv(csvRes.text, target, {
      sourceUrl: csvUrl,
      readOn: ctx.today,
      filingYear,
    });
    if (parsed === null) {
      failed.push(csvUrl);
      continue;
    }
    rawRows.push(...parsed.rows);
    unreadLines.push(...parsed.unread);
  }

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
    unreadLines,
    refused,
    failed,
    documents,
  };
}

/**
 * Streams the OGEC Records page, jurisdiction lookup JSON, and per-office SEI CSV exports
 * strictly in memory. Never fetches filer profile pages.
 */
export async function readOrOgecOfficials(
  ctx: RunContext,
  options: OrOgecOptions = {},
): Promise<DirectoryRead> {
  const directory = OR_OGEC_OFFICIALS.key;
  const currentYear = options.filingYear ?? Number(ctx.today.slice(0, 4));

  // Touch the landing page first to initialize any session state.
  const landing = await streamText(ctx, OR_OGEC_RECORDS_URL);
  if (landing.kind !== 'ok') return readFailure(directory, landing);

  const lookupRes = await streamText(ctx, OR_OGEC_LOOKUP_URL);
  if (lookupRes.kind !== 'ok') return readFailure(directory, lookupRes);

  let lookupPayload: unknown;
  try {
    lookupPayload = JSON.parse(lookupRes.text) as unknown;
  } catch {
    return { kind: 'format', directory, url: OR_OGEC_LOOKUP_URL };
  }

  const targets = parseOrOgecLookupJson(lookupPayload);
  if (targets === null || targets.length === 0) {
    return { kind: 'format', directory, url: OR_OGEC_LOOKUP_URL };
  }

  const selected =
    options.maxOffices !== undefined ? targets.slice(0, options.maxOffices) : targets;
  const primary = await readOrOgecYear(ctx, selected, currentYear);
  let chosen = primary;
  let totalDocuments = 2 + primary.documents;
  let allRefused = primary.refused;
  let allFailed = primary.failed;

  // On calendar rollover, keep reading the prior filing year until the new year has at least 80% as many filers.
  if (options.filingYear === undefined && primary.refused.length === 0) {
    const prior = await readOrOgecYear(ctx, selected, currentYear - 1);
    totalDocuments += prior.documents;
    if (shouldKeepPriorFilingYear(primary.rows.length, prior.rows.length)) {
      chosen = prior;
      allRefused = prior.refused;
      allFailed = prior.failed;
    }
  }

  if (chosen.rows.length === 0) {
    return allRefused.length > 0
      ? { kind: 'refused', directory, url: allRefused[0] ?? OR_OGEC_RECORDS_URL, status: 403 }
      : { kind: 'format', directory, url: OR_OGEC_RECORDS_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: chosen.rows,
    counts: countsOf(chosen.rows, totalDocuments, chosen.droppedContact, chosen.unreadLines.length),
    refused: allRefused,
    failed: allFailed,
    unreadLines: chosen.unreadLines,
  };
}
