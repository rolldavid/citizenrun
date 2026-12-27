// New Jersey financial disclosure statement readers for `s13-records-documents`:
//
// 1. Local Finance Board Financial Disclosure Statement search grid (`nj-dca-fds`,
//    https://fds.dca.nj.gov/njdca_prod/fdssearch.aspx): local mayors, municipal council members,
//    township committee members, county commissioners, county constitutional officers, and
//    numbered fire district commissioners under N.J.S.A. 40A:9-22.6.
// 2. School Ethics Commission public filing catalog (`nj-doe-school-ethics`,
//    https://homeroom4.doe.nj.gov/schoolethics): elected board of education members across all
//    filing years, keeping filing IDs and earlier yearly statements.
//
// Both readers stream responses strictly in memory (`transientStream: true`), never open
// individual disclosure PDFs or CAPTCHA-gated statement pages, drop all contact/personal fields
// in memory, and stop immediately on host refusal/challenge or daily quota deferral.
import { createHash } from 'node:crypto';
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import type { StatementSeat } from '../../records/documents-match.ts';
import {
  NJ_ALPHABET_AGENCY_QUERIES,
  NJ_COUNTY_AGENCY_QUERIES,
  NJ_DCA_FDS_URL,
  classifyNjFdsRecord,
  extractWebFormsHiddenFields,
  parseNjFdsEntity,
  parseNjFdsSearchHtml,
} from '../state-local-rosters/nj-dca-fds.ts';
import type { NjFdsGridRecord } from '../state-local-rosters/nj-dca-fds.ts';
import {
  NJ_DOE_COUNTY_CODES,
  NJ_SCHOOL_ETHICS_API_BASE,
  isExcludedNjSchoolDistrict,
  parseNjCountyDistrictsJson,
} from '../state-local-rosters/nj-doe-school-ethics.ts';
import type { NjSchoolDistrictEntry } from '../state-local-rosters/nj-doe-school-ethics.ts';
import { failureOf, holderName, words } from '../state-local-rosters/types.ts';
import type { ListingCheck } from '../house-ethics.ts';
import { STATEMENT_KIND } from './ny-ethics.ts';
import type {
  StateReaderRow,
  StateStatementLink,
  StateStatementOptions,
  StateStatementsRead,
} from './ny-ethics.ts';

export const NJ_DCA_FDS_TITLE = 'Local Government Financial Disclosure Statement';
export const NJ_DOE_SCHOOL_ETHICS_TITLE = 'School Ethics Financial Disclosure Statement';

const MAX_BYTES = 4_000_000;
const MAX_PAGES_PER_QUERY = 250;

const NJ_DCA_OFFICE_TYPE_BY_TITLE: Readonly<Record<string, string>> = Object.freeze({
  Mayor: 'mayor',
  'Council Member': 'city-council',
  'Township Committee Member': 'township-board',
  'County Commissioner': 'county-commission',
  'County Executive': 'county-executive',
  Sheriff: 'sheriff',
  'County Clerk': 'county-clerk',
  Surrogate: 'county-row-other',
  'Register of Deeds and Mortgages': 'county-row-other',
  'Fire Commissioner': 'fire-district-board',
});

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|resigned|deceased|former)\b/iu;

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function makeListingCheck(url: string, body: string, now: string): ListingCheck {
  return {
    url,
    etag: null,
    lastModified: null,
    textSha256: sha256Hex(body),
    rawKey: null,
    checkedAt: now,
  };
}

function buildPostForm(
  hiddenFields: Readonly<Record<string, string>>,
  extra: Readonly<Record<string, string>>,
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(hiddenFields)) {
    params.set(key, value);
  }
  for (const [key, value] of Object.entries(extra)) {
    params.set(key, value);
  }
  return params.toString();
}

type StreamTextOutcome =
  | { readonly kind: 'ok'; readonly url: string; readonly text: string }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string };

async function streamNjText(
  ctx: RunContext,
  url: string,
  formBody?: string,
): Promise<StreamTextOutcome> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'NJ',
      maxBytes: MAX_BYTES,
      transientStream: true,
      ...(formBody !== undefined
        ? {
            method: 'POST' as const,
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: Buffer.from(formBody, 'utf8'),
          }
        : {}),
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

// ---- NJ DCA Local Finance Board FDS ------------------------------------------------------------

/**
 * Converts parsed NJ DCA FDS grid records into deduplicated `StateStatementLink` rows with
 * structured `(state, office, jurisdiction, county)` seat metadata. Appointed bodies, ward seats,
 * legal counsel, committee-chosen mayors, unnumbered fire districts, and placeholder names are
 * dropped; individual CAPTCHA-gated statement links are never followed or emitted.
 */
export function njDcaFdsStatementLinks(
  records: readonly NjFdsGridRecord[],
  sourceUrl: string = NJ_DCA_FDS_URL,
): { readonly statements: StateStatementLink[]; readonly skipped: number } {
  const byKey = new Map<string, StateStatementLink>();
  let skipped = 0;

  for (const record of records) {
    if (record.year < 1900 || record.year > 2100) {
      skipped += 1;
      continue;
    }
    if (BLOCKED_NAME_RE.test(record.name)) {
      skipped += 1;
      continue;
    }
    const classified = classifyNjFdsRecord(record);
    if (classified === null) {
      skipped += 1;
      continue;
    }
    const officeTypeId = NJ_DCA_OFFICE_TYPE_BY_TITLE[classified.officeTitle];
    if (officeTypeId === undefined) {
      skipped += 1;
      continue;
    }
    const parsedName = holderName(record.name);
    if (parsedName === null || parsedName.first === null || parsedName.last === null) {
      skipped += 1;
      continue;
    }
    const filerName = parsedName.full;
    if (looksPersonal(NJ_DCA_FDS_TITLE) || looksPersonal(sourceUrl)) {
      skipped += 1;
      continue;
    }

    const identityKey = [
      String(record.year),
      (classified.county ?? '').toLowerCase(),
      classified.unitKind,
      classified.unitName.toLowerCase(),
      officeTypeId,
      filerName.toLowerCase(),
    ].join('\n');
    if (byKey.has(identityKey)) continue;

    const seat: StatementSeat = {
      state: 'NJ',
      officeTypeId,
      officeTitle: classified.officeTitle,
      jurisdictionName: classified.unitName,
      county: classified.county,
      seatLabel: null,
    };
    const documentId = sha256Hex(`nj-dca-fds\n${identityKey}`).slice(0, 40);
    byKey.set(identityKey, {
      publisher: 'nj-dca-fds',
      kind: STATEMENT_KIND,
      documentId,
      filerName,
      seats: [seat],
      title: NJ_DCA_FDS_TITLE,
      year: record.year,
      filedOn: null,
      documentUrl: sourceUrl,
      sourceUrl,
    });
  }

  const statements = [...byKey.values()].sort((a, b) => byteOrder(a.documentId, b.documentId));
  return { statements, skipped };
}

export type NjDcaFdsStatementsOptions = StateStatementOptions & {
  /** Filing years to read (defaults to current year and prior year). */
  readonly years?: readonly number[];
  /** Agency search prefix queries (defaults to the 21 `%County of <X>` queries). */
  readonly agencyQueries?: readonly string[];
  /** When true, appends A–Z fallback queries for county-less filings. */
  readonly includeAlphabetFallback?: boolean;
  /** Upper bound on pages read per agency query. */
  readonly maxPagesPerQuery?: number;
};

/**
 * Reads New Jersey Local Finance Board FDS search grids strictly in memory and returns statement
 * links carrying structured seat metadata for `(state, seat, full name)` matching.
 */
export async function readNjDcaFdsStatements(
  ctx: RunContext,
  opts: NjDcaFdsStatementsOptions = {},
): Promise<StateStatementsRead> {
  const prior = new Map((opts.prior ?? []).map((check) => [check.url, check]));
  const counts = { pages: 0, statements: 0, statementsSkipped: 0 };
  const listings: ListingCheck[] = [];
  const now = ctx.now.toISOString();
  const empty = (fault: string, changed = false): StateStatementsRead => ({
    statements: [],
    listings,
    changed,
    counts,
    faults: [fault],
  });

  const landing = await streamNjText(ctx, NJ_DCA_FDS_URL);
  if (landing.kind === 'refused' || landing.kind === 'deferred') {
    return empty(landing.kind);
  }
  if (landing.kind === 'fetch_error') {
    return empty('listing_failed:nj-dca-fds');
  }
  counts.pages += 1;
  let hidden = extractWebFormsHiddenFields(landing.text);
  if (!hidden['__VIEWSTATE']) {
    return empty('layout_changed:nj-dca-fds', true);
  }

  const currentYear = Number(ctx.today.slice(0, 4));
  const years = opts.years ?? [currentYear, currentYear - 1];
  const baseQueries = opts.agencyQueries ?? NJ_COUNTY_AGENCY_QUERIES;
  const maxPages = opts.maxPagesPerQuery ?? MAX_PAGES_PER_QUERY;
  const queriesToRun = opts.changeTest === true ? baseQueries.slice(0, 1) : baseQueries;
  const yearsToRun = opts.changeTest === true ? years.slice(0, 1) : years;

  const collected: NjFdsGridRecord[] = [];
  const fingerprintParts: string[] = [];
  let changed = false;

  for (const year of yearsToRun) {
    const yearCollected: NjFdsGridRecord[] = [];
    for (const agencyQuery of queriesToRun) {
      const searchBody = buildPostForm(hidden, {
        ctl00$ContentPlaceHolder1$txtAgency: agencyQuery,
        ctl00$ContentPlaceHolder1$ddYear: String(year),
        ctl00$ContentPlaceHolder1$btnSearch: 'Search',
      });
      const firstPage = await streamNjText(ctx, NJ_DCA_FDS_URL, searchBody);
      if (firstPage.kind === 'refused' || firstPage.kind === 'deferred') {
        return empty(firstPage.kind, changed);
      }
      if (firstPage.kind === 'fetch_error') {
        return empty('listing_failed:nj-dca-fds', changed);
      }
      counts.pages += 1;
      const parsedFirst = parseNjFdsSearchHtml(firstPage.text, year);
      if (parsedFirst.hiddenFields['__VIEWSTATE']) {
        hidden = parsedFirst.hiddenFields;
      }
      fingerprintParts.push(
        `${String(year)}|${agencyQuery}|${String(parsedFirst.showing?.total ?? parsedFirst.records.length)}`,
      );
      yearCollected.push(...parsedFirst.records);

      if (opts.changeTest === true) continue;

      const totalPages = Math.min(parsedFirst.maxPage, maxPages);
      for (let page = 2; page <= totalPages; page += 1) {
        const pageBody = buildPostForm(hidden, {
          __EVENTTARGET: 'ctl00$ContentPlaceHolder1$gvFDSSearch',
          __EVENTARGUMENT: `Page$${String(page)}`,
          ctl00$ContentPlaceHolder1$txtAgency: agencyQuery,
          ctl00$ContentPlaceHolder1$ddYear: String(year),
        });
        const nextPage = await streamNjText(ctx, NJ_DCA_FDS_URL, pageBody);
        if (nextPage.kind === 'refused' || nextPage.kind === 'deferred') {
          return empty(nextPage.kind, changed);
        }
        if (nextPage.kind === 'fetch_error') {
          break;
        }
        counts.pages += 1;
        const parsedPage = parseNjFdsSearchHtml(nextPage.text, year);
        if (parsedPage.hiddenFields['__VIEWSTATE']) {
          hidden = parsedPage.hiddenFields;
        }
        if (parsedPage.records.length === 0) break;
        yearCollected.push(...parsedPage.records);
      }
    }

    if (opts.changeTest !== true && opts.includeAlphabetFallback === true) {
      for (const letter of NJ_ALPHABET_AGENCY_QUERIES) {
        const searchBody = buildPostForm(hidden, {
          ctl00$ContentPlaceHolder1$txtAgency: letter,
          ctl00$ContentPlaceHolder1$ddYear: String(year),
          ctl00$ContentPlaceHolder1$btnSearch: 'Search',
        });
        const firstPage = await streamNjText(ctx, NJ_DCA_FDS_URL, searchBody);
        if (firstPage.kind === 'refused' || firstPage.kind === 'deferred') {
          return empty(firstPage.kind, changed);
        }
        if (firstPage.kind === 'fetch_error') continue;
        counts.pages += 1;
        const parsedFirst = parseNjFdsSearchHtml(firstPage.text, year);
        if (parsedFirst.hiddenFields['__VIEWSTATE']) {
          hidden = parsedFirst.hiddenFields;
        }
        for (const rec of parsedFirst.records) {
          if (parseNjFdsEntity(rec.agency).county === null) {
            yearCollected.push(rec);
          }
        }
      }
    }

    collected.push(...yearCollected);
  }

  const check = makeListingCheck(NJ_DCA_FDS_URL, fingerprintParts.join('\n'), now);
  listings.push(check);
  const previous = prior.get(NJ_DCA_FDS_URL);
  changed = previous === undefined || previous.textSha256 !== check.textSha256;

  const built = njDcaFdsStatementLinks(collected, NJ_DCA_FDS_URL);
  counts.statements = built.statements.length;
  counts.statementsSkipped = built.skipped;
  return {
    statements: built.statements,
    listings,
    changed,
    counts,
    faults: [],
  };
}

// ---- NJ DOE School Ethics Commission filings (all yearly statements) ---------------------------

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function unwrapArray(payload: unknown): readonly unknown[] | null {
  if (Array.isArray(payload)) return payload as readonly unknown[];
  const rec = asRecord(payload);
  if (rec === null) return null;
  for (const key of ['data', 'items', 'results', 'filings', 'records', 'rows']) {
    const candidate = rec[key];
    if (Array.isArray(candidate)) return candidate as readonly unknown[];
  }
  return null;
}

function firstString(rec: Record<string, unknown>, keys: readonly string[]): string | null {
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

function firstInt(rec: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === 'number' && Number.isInteger(val)) return val;
    if (typeof val === 'string' && /^\d{4}$/u.test(val.trim())) return Number(val.trim());
  }
  return null;
}

function buildSchoolFilerName(rec: Record<string, unknown>): string | null {
  const direct = firstString(rec, [
    'fullName',
    'FullName',
    'full_name',
    'officialName',
    'OfficialName',
    'filerName',
    'FilerName',
    'name',
    'Name',
  ]);
  if (direct !== null) {
    const commaMatch = /^([^,]+),\s*([^,]+)$/u.exec(direct);
    if (commaMatch !== null && !/^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu.test(commaMatch[2] ?? '')) {
      return words(`${commaMatch[2] ?? ''} ${commaMatch[1] ?? ''}`);
    }
    return direct;
  }
  const first = firstString(rec, ['firstName', 'FirstName', 'first_name']);
  const middle = firstString(rec, ['middleName', 'MiddleName', 'middle_name', 'middleInitial']);
  const last = firstString(rec, ['lastName', 'LastName', 'last_name']);
  const suffix = firstString(rec, ['suffix', 'Suffix']);
  if (first === null || last === null) return null;
  return words([first, middle, last, suffix].filter((p): p is string => p !== null).join(' '));
}

function formatSchoolDistrictName(raw: string): string {
  const cleaned = words(raw)
    .replace(/\s+Board\s+of\s+Education$/iu, '')
    .trim();
  if (/\b(?:School\s+District|Public\s+Schools|Regional|Consolidated|Schools)$/iu.test(cleaned)) {
    return cleaned;
  }
  return `${cleaned} School District`;
}

/**
 * Parses one NJ school district's School Ethics JSON filings into `StateStatementLink` entries
 * across ALL filing years (not only the newest year), keeping only exact `"Board Member"` rows
 * and stripping all email, phone, and address fields strictly in memory.
 */
export function njDoeSchoolEthicsStatementLinks(
  district: NjSchoolDistrictEntry,
  payload: unknown,
  sourceUrl: string,
): { readonly statements: StateStatementLink[]; readonly skipped: number } | null {
  if (isExcludedNjSchoolDistrict(district.districtName, district.districtType)) {
    return { statements: [], skipped: 0 };
  }
  const list = unwrapArray(payload);
  if (list === null) return null;

  const districtName = formatSchoolDistrictName(district.districtName);
  const byId = new Map<string, StateStatementLink>();
  let skipped = 0;

  for (const item of list) {
    const rec = asRecord(item);
    if (rec === null) {
      skipped += 1;
      continue;
    }
    const filingYear = firstInt(rec, [
      'filingYear',
      'FilingYear',
      'filing_year',
      'year',
      'Year',
      'disclosureYear',
      'DisclosureYear',
    ]);
    const position = firstString(rec, [
      'position',
      'Position',
      'title',
      'Title',
      'role',
      'Role',
      'office',
      'Office',
    ]);
    const rawName = buildSchoolFilerName(rec);
    if (
      filingYear === null ||
      filingYear < 1900 ||
      filingYear > 2100 ||
      position === null ||
      words(position).toLowerCase() !== 'board member' ||
      rawName === null ||
      BLOCKED_NAME_RE.test(rawName)
    ) {
      skipped += 1;
      continue;
    }
    const parsedName = holderName(rawName);
    if (parsedName === null || parsedName.first === null || parsedName.last === null) {
      skipped += 1;
      continue;
    }
    const rawId = firstString(rec, [
      'id',
      'Id',
      'filingId',
      'FilingId',
      'filing_id',
      'disclosureId',
      'DisclosureId',
    ]);
    const cleanId = rawId !== null && /^[A-Za-z0-9._-]{1,80}$/u.test(rawId) ? rawId : null;
    const documentId =
      cleanId ??
      sha256Hex(
        `nj-doe-school-ethics\n${district.districtCode}\n${String(filingYear)}\n${parsedName.full.toLowerCase()}`,
      ).slice(0, 40);
    const documentUrl =
      cleanId !== null ? `${NJ_SCHOOL_ETHICS_API_BASE}/filing/${cleanId}/disclosure` : sourceUrl;
    if (looksPersonal(documentUrl) || looksPersonal(NJ_DOE_SCHOOL_ETHICS_TITLE)) {
      skipped += 1;
      continue;
    }
    if (byId.has(documentId)) continue;

    const seat: StatementSeat = {
      state: 'NJ',
      officeTypeId: 'school-board',
      officeTitle: 'Board of Education Member',
      jurisdictionName: districtName,
      county: district.county,
      seatLabel: null,
    };
    byId.set(documentId, {
      publisher: 'nj-doe-school-ethics',
      kind: STATEMENT_KIND,
      documentId,
      filerName: parsedName.full,
      seats: [seat],
      title: NJ_DOE_SCHOOL_ETHICS_TITLE,
      year: filingYear,
      filedOn: null,
      documentUrl,
      sourceUrl,
    });
  }

  const statements = [...byId.values()].sort((a, b) => byteOrder(a.documentId, b.documentId));
  return { statements, skipped };
}

export type NjDoeSchoolEthicsStatementsOptions = StateStatementOptions & {
  readonly countyCodes?: readonly string[];
};

/**
 * Streams NJ School Ethics Commission county catalogs and per-district filings in memory across
 * all filing years, emitting statement links for elected board members without ever opening PDFs.
 */
export async function readNjDoeSchoolEthicsStatements(
  ctx: RunContext,
  opts: NjDoeSchoolEthicsStatementsOptions = {},
): Promise<StateStatementsRead> {
  const prior = new Map((opts.prior ?? []).map((check) => [check.url, check]));
  const counts = { pages: 0, statements: 0, statementsSkipped: 0 };
  const listings: ListingCheck[] = [];
  const now = ctx.now.toISOString();
  const empty = (fault: string, changed = false): StateStatementsRead => ({
    statements: [],
    listings,
    changed,
    counts,
    faults: [fault],
  });

  const allCounties = opts.countyCodes ?? Object.keys(NJ_DOE_COUNTY_CODES).sort(byteOrder);
  const counties = opts.changeTest === true ? allCounties.slice(0, 1) : allCounties;
  const byId = new Map<string, StateStatementLink>();
  let changed = false;

  for (const countyCode of counties) {
    const countyUrl = `${NJ_SCHOOL_ETHICS_API_BASE}/county/${countyCode}/districts`;
    const countyRes = await streamNjText(ctx, countyUrl);
    if (countyRes.kind === 'refused' || countyRes.kind === 'deferred') {
      return empty(countyRes.kind, changed);
    }
    if (countyRes.kind === 'fetch_error') {
      return empty('listing_failed:nj-doe-school-ethics', changed);
    }
    counts.pages += 1;
    const countyCheck = makeListingCheck(countyUrl, countyRes.text, now);
    listings.push(countyCheck);
    const prevCounty = prior.get(countyUrl);
    changed ||= prevCounty === undefined || prevCounty.textSha256 !== countyCheck.textSha256;

    let countyJson: unknown;
    try {
      countyJson = JSON.parse(countyRes.text);
    } catch {
      return empty('layout_changed:nj-doe-school-ethics', changed);
    }
    const districts = parseNjCountyDistrictsJson(countyJson, countyCode);
    if (districts === null) {
      return empty('layout_changed:nj-doe-school-ethics', changed);
    }
    const electedDistricts = districts.filter(
      (district) => !isExcludedNjSchoolDistrict(district.districtName, district.districtType),
    );
    const toRead = opts.changeTest === true ? electedDistricts.slice(0, 1) : electedDistricts;

    for (const district of toRead) {
      const filingsUrl = `${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=${district.districtCode}`;
      const filingRes = await streamNjText(ctx, filingsUrl);
      if (filingRes.kind === 'refused' || filingRes.kind === 'deferred') {
        return empty(filingRes.kind, changed);
      }
      if (filingRes.kind === 'fetch_error') continue;
      counts.pages += 1;
      const filingCheck = makeListingCheck(filingsUrl, filingRes.text, now);
      listings.push(filingCheck);
      const prevFiling = prior.get(filingsUrl);
      changed ||= prevFiling === undefined || prevFiling.textSha256 !== filingCheck.textSha256;

      let filingJson: unknown;
      try {
        filingJson = JSON.parse(filingRes.text);
      } catch {
        continue;
      }
      const parsed = njDoeSchoolEthicsStatementLinks(district, filingJson, filingsUrl);
      if (parsed === null) continue;
      counts.statementsSkipped += parsed.skipped;
      for (const stmt of parsed.statements) {
        if (!byId.has(stmt.documentId)) byId.set(stmt.documentId, stmt);
      }
    }
  }

  const statements = [...byId.values()].sort((a, b) => byteOrder(a.documentId, b.documentId));
  counts.statements = statements.length;
  return { statements, listings, changed, counts, faults: [] };
}

/** New Jersey's disclosure statement readers, registered in the documents stage's state table. */
export const NJ_READERS: StateReaderRow = {
  statements: { id: 'nj-dca-fds', read: readNjDcaFdsStatements },
  extraStatements: [{ id: 'nj-doe-school-ethics', read: readNjDoeSchoolEthicsStatements }],
};
