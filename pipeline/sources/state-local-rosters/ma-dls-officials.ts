// Massachusetts Division of Local Services (DLS) Municipal Officials Directory reader.
// Queries the public DLS Gateway JSON endpoint department-by-department strictly in memory using
// `readInMemory` with `transientStream: true`. Raw responses carry personal email addresses, phone
// numbers, and street addresses; only municipality, office title, official name, election status,
// and term dates are projected in memory—nothing raw ever reaches disk, bucket storage, or logs.
import { load } from 'cheerio';
import { z } from 'zod';
import { readInMemory } from '../../lib/fetch/recipes/json-export.ts';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseRosterPerson, titleCasePlace } from './pdf-roster-helpers.ts';
import { cleanRows, countsOf, directoryRow, failureOf, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ma-dls-officials'] as const;

export const MA_DLS_SEARCH_URL =
  'https://dlsgateway.dor.state.ma.us/gateway/DLSPublic/Search/Search';
export const MA_DLS_DATA_URL =
  'https://dlsgateway.dor.state.ma.us/gateway/DLSPublic/Search/GetData';

/** Jurisdiction group codes in the DLS Gateway directory (`35` = Cities and Towns). */
export const MA_DLS_MUNICIPAL_GROUP = '35';

/** DLS department code for municipal Housing Authorities on the Gateway Search page. */
export const MA_DLS_HOUSING_AUTHORITY_DEPT = '185';

/** Default DLS department identifiers covering elected Massachusetts municipal offices. */
export const MA_DLS_DEFAULT_DEPARTMENTS: readonly string[] = [
  '100', // Select Board / Mayor / Council
  '185', // Housing Authority
  '200', // Assessors
  '300', // Clerk
  '400', // Treasurer / Collector
  '500', // Moderator
  '600', // Planning Board
  '610', // Library Trustees
  '620', // Board of Health
  '630', // School Committee
  '650', // Cemetery / Water / Park / Light Commissions
];

export const MA_DLS_OFFICIALS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MA',
  name: 'Massachusetts Division of Local Services — Municipal Officials Directory',
  publisher: 'Massachusetts Department of Revenue, Division of Local Services',
  url: MA_DLS_SEARCH_URL,
  hosts: ['dlsgateway.dor.state.ma.us'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.mass.gov/privacypolicy',
    sentence:
      'Public municipal official records published by the Massachusetts Department of Revenue Division of Local Services.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termStart', 'termEnd', 'selection'],
  notes:
    'Queries the public DLS Municipal Officials Directory department-by-department strictly in memory (`transientStream: true`). Projects only municipality, department, position, official name, election flag, and term dates while discarding all emails, phone numbers, and street addresses before anything leaves memory.',
};

const MAX_SEARCH_BYTES = 2_000_000;
const MAX_DATA_BYTES = 16_000_000;
const PAGE_LENGTH = 20_000;
const IsoDateSchema = z.iso.date();

/** Strict allowlist projection of one DLS row—no contact or address property exists on this type. */
export type SafeMaDlsRecord = {
  readonly jurCode: string | null;
  readonly jurName: string;
  readonly deptTypeName: string;
  readonly functionalRoleName: string | null;
  readonly positionName: string;
  readonly personName: string;
  readonly termInfoTypeDesc: string;
  readonly electionDate: string | null;
  readonly termExpiresDate: string | null;
};

const STAFF_OR_APPOINTED_TITLE_RE =
  /\b(?:administrator|assistant|counsel|solicitor|attorney|secretary|director|chief|superintendent|coordinator|manager|consultant|engineer|inspector|staff|agent|accountant|planner|librarian|clerk\s+to\s+the\s+board|executive\s+secretary|town\s+counsel|city\s+solicitor)\b/iu;

const BOARD_DEPT_RE =
  /\b(?:select\s*board|board\s+of\s+selectmen|city\s+council|town\s+council|aldermen|assessors|library\s+trustees|planning\s+board|board\s+of\s+health|school\s+committee|housing\s+authority|cemetery|water|sewer|park|recreation|light|finance|commission)\b/iu;

function stringField(record: Record<string, unknown>, key: string): string {
  const val = record[key];
  return typeof val === 'string' ? words(val) : typeof val === 'number' ? String(val) : '';
}

/**
 * Projects an untrusted JSON record strictly onto the allowlisted public fields, dropping any
 * email, phone, fax, street address, or personal identifier properties immediately in memory.
 */
export function projectSafeMaDlsRecord(raw: unknown): SafeMaDlsRecord | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const jurName = stringField(obj, 'JurName');
  const deptTypeName = stringField(obj, 'DeptTypeName');
  const positionName = stringField(obj, 'PositionName');
  const directName = stringField(obj, 'PersonCompleteName');
  const combinedName = words(`${stringField(obj, 'FirstName')} ${stringField(obj, 'LastName')}`);
  const personName = directName !== '' ? directName : combinedName;
  if (jurName === '' || personName === '') return null;

  return {
    jurCode: stringField(obj, 'JurCode') || null,
    jurName,
    deptTypeName,
    functionalRoleName: stringField(obj, 'FunctionalRoleName') || null,
    positionName,
    personName,
    termInfoTypeDesc: stringField(obj, 'TermInfoTypeDesc'),
    electionDate: stringField(obj, 'ElectionDate') || null,
    termExpiresDate: stringField(obj, 'TermExpiresDate') || null,
  };
}

/** Parses ISO (`YYYY-MM-DD`), US (`MM/DD/YYYY`), ASP.NET (`/Date(ms)/`), or 4-digit year values. */
export function parseMaDlsDate(raw: string | null): string | null {
  if (raw === null) return null;
  const text = words(raw);
  if (text === '') return null;

  const iso = /^(\d{4}-\d{2}-\d{2})(?:[T\s].*)?$/u.exec(text);
  if (iso?.[1] && IsoDateSchema.safeParse(iso[1]).success) return iso[1];

  const us = /^(\d{1,2})\/(\d{1,2})\/(20\d\d)$/u.exec(text);
  if (us?.[1] && us[2] && us[3]) {
    const day = `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
    return IsoDateSchema.safeParse(day).success ? day : null;
  }

  const ms = /^\/Date\((-?\d+)\)\/$/u.exec(text);
  if (ms?.[1]) {
    const millis = Number.parseInt(ms[1], 10);
    if (Number.isFinite(millis)) {
      const day = new Date(millis).toISOString().slice(0, 10);
      return IsoDateSchema.safeParse(day).success ? day : null;
    }
  }

  if (/^20\d\d$/u.test(text)) return text;
  return null;
}

function isTermActive(termEnd: string, today: string): boolean {
  if (/^\d{4}$/u.test(termEnd)) {
    return termEnd >= today.slice(0, 4);
  }
  return termEnd >= today;
}

function normalizeMunicipalityName(raw: string): string {
  const cleaned = words(raw)
    .replace(/^(?:Town|City)\s+of\s+/iu, '')
    .replace(/,\s*MA$/iu, '');
  return titleCasePlace(cleaned);
}

/** Builds the DataTables form-encoded POST payload for one DLS department query. */
export function buildMaDlsPostBody(opts: {
  readonly departmentId: string;
  readonly jurisdictionGroup?: string;
  readonly start?: number;
  readonly length?: number;
  readonly draw?: number;
}): string {
  const params = new URLSearchParams();
  params.set('draw', String(opts.draw ?? 1));
  params.set('start', String(opts.start ?? 0));
  params.set('length', String(opts.length ?? PAGE_LENGTH));

  const columns = [
    'JurName',
    'DeptTypeName',
    'FunctionalRoleName',
    'PositionName',
    'PersonCompleteName',
  ];
  columns.forEach((col, i) => {
    params.set(`columns[${String(i)}][data]`, col);
    params.set(`columns[${String(i)}][name]`, '');
    params.set(`columns[${String(i)}][searchable]`, 'true');
    params.set(`columns[${String(i)}][orderable]`, 'true');
    params.set(`columns[${String(i)}][search][value]`, '');
    params.set(`columns[${String(i)}][search][regex]`, 'false');
  });

  params.set('order[0][column]', '0');
  params.set('order[0][dir]', 'asc');
  params.set('search[value]', '');
  params.set('search[regex]', 'false');
  params.set('filters[IsAllJurisdictionsSelected]', 'false');
  params.set('filters[IsAllJurisdictionGroupsSelected]', 'false');
  params.set('filters[IsAllDepartmentsSelected]', 'false');
  params.set('filters[IsAllPositionsSelected]', 'false');
  params.append(
    'filters[SelectedJurisdictionGroups][]',
    opts.jurisdictionGroup ?? MA_DLS_MUNICIPAL_GROUP,
  );
  params.append('filters[SelectedDepartments][]', opts.departmentId);
  return params.toString();
}

/** Extracts department option IDs from the DLS Search page HTML, if present. */
export function extractMaDlsDepartmentIds(html: string): string[] {
  const $ = load(html);
  const ids = new Set<string>();
  const select = $(
    'select[name*="Department"], select[id*="Department"], select[id*="SelectedDepartments"]',
  );
  for (const opt of select.find('option').toArray()) {
    const val = words($(opt).attr('value') ?? '');
    if (/^\d{1,6}$/u.test(val)) ids.add(val);
  }
  return [...ids];
}

export type ParsedMaDlsResponse = {
  readonly rows: readonly DirectoryRow[];
  readonly recordsTotal: number;
  readonly rawCount: number;
  readonly skippedNotElected: number;
  readonly skippedExpired: number;
  readonly skippedStaff: number;
  readonly unread: number;
};

/**
 * Parses a DLS Gateway JSON response strictly in memory, projecting only safe public fields and
 * keeping elected, non-staff municipal officials with an unexpired term.
 */
export function parseMaDlsJson(
  payload: unknown,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): ParsedMaDlsResponse | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null;

  const root = payload as Record<string, unknown>;
  const table =
    root['FilterTable'] !== null &&
    typeof root['FilterTable'] === 'object' &&
    !Array.isArray(root['FilterTable'])
      ? (root['FilterTable'] as Record<string, unknown>)
      : root;

  const rawList = table['data'];
  if (!Array.isArray(rawList)) return null;

  const recordsTotal =
    typeof table['recordsTotal'] === 'number' && Number.isFinite(table['recordsTotal'])
      ? table['recordsTotal']
      : rawList.length;

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let skippedNotElected = 0;
  let skippedExpired = 0;
  let skippedStaff = 0;
  let unread = 0;

  for (const rawItem of rawList) {
    // Immediate allowlist projection: contact properties are never read or retained.
    const item = projectSafeMaDlsRecord(rawItem);
    if (item === null) {
      unread += 1;
      continue;
    }

    if (!/^elected$/iu.test(item.termInfoTypeDesc)) {
      skippedNotElected += 1;
      continue;
    }

    const titleCandidate = item.positionName !== '' ? item.positionName : item.deptTypeName;
    if (
      titleCandidate === '' ||
      STAFF_OR_APPOINTED_TITLE_RE.test(item.positionName) ||
      (item.functionalRoleName !== null &&
        STAFF_OR_APPOINTED_TITLE_RE.test(item.functionalRoleName))
    ) {
      skippedStaff += 1;
      continue;
    }

    const termEnd = parseMaDlsDate(item.termExpiresDate);
    if (termEnd === null || !isTermActive(termEnd, opts.readOn)) {
      skippedExpired += 1;
      continue;
    }

    const parsedElection = parseMaDlsDate(item.electionDate);
    const termStart =
      parsedElection !== null && parsedElection <= opts.readOn ? parsedElection : null;

    const holder = parseRosterPerson(item.personName);
    if (holder === null) {
      unread += 1;
      continue;
    }

    const municipality = normalizeMunicipalityName(item.jurName);
    const officeTitle = titleCasePlace(titleCandidate);
    const bodyName =
      item.deptTypeName !== '' && BOARD_DEPT_RE.test(item.deptTypeName)
        ? titleCasePlace(item.deptTypeName)
        : null;
    const role =
      item.functionalRoleName !== null &&
      /^(?:chair|chairman|chairperson|vice[\s-]+chair|clerk|member|president|mayor|moderator)$/iu.test(
        item.functionalRoleName,
      )
        ? titleCasePlace(item.functionalRoleName)
        : null;

    const dedupeKey = `${municipality.toLowerCase()}|${officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: MA_DLS_OFFICIALS.key,
        unit: { state: 'MA', name: municipality, kind: 'municipality', county: null },
        officeTitle,
        bodyName,
        holder,
        role,
        termStart,
        termEnd,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${municipality} | ${officeTitle} | ${holder.full} (Term Ends ${termEnd})`,
        readOn: opts.readOn,
      }),
    );
  }

  return {
    rows,
    recordsTotal,
    rawCount: rawList.length,
    skippedNotElected,
    skippedExpired,
    skippedStaff,
    unread,
  };
}

/**
 * Reads the Massachusetts Division of Local Services municipal officials directory department by
 * department strictly in memory (`transientStream: true`), guaranteeing zero raw PII persistence.
 */
export async function readMaDlsOfficials(
  ctx: RunContext,
  opts?: {
    readonly departments?: readonly string[];
    readonly jurisdictionGroup?: string;
  },
): Promise<DirectoryRead> {
  const directory = MA_DLS_OFFICIALS.key;
  const jurisdictionGroup = opts?.jurisdictionGroup ?? MA_DLS_MUNICIPAL_GROUP;
  let departments = opts?.departments ?? null;
  let documents = 0;

  if (departments === null) {
    const searchRes = await readInMemory(
      ctx.fetcher,
      {
        url: MA_DLS_SEARCH_URL,
        class: 'adapter',
        state: 'MA',
        transientStream: true,
      },
      MAX_SEARCH_BYTES,
    );
    if (searchRes.kind !== 'read') {
      return readFailure(directory, failureOf(MA_DLS_SEARCH_URL, searchRes));
    }
    documents += 1;
    const html = new TextDecoder().decode(searchRes.bytes);
    const discovered = extractMaDlsDepartmentIds(html);
    departments = discovered.length > 0 ? discovered : MA_DLS_DEFAULT_DEPARTMENTS;
  }

  const collected: DirectoryRow[] = [];
  const seenGlobal = new Set<string>();
  const refused: string[] = [];
  const failed: string[] = [];
  let unread = 0;
  let successfulPosts = 0;

  for (const departmentId of departments) {
    const bodyText = buildMaDlsPostBody({ departmentId, jurisdictionGroup });
    const dataRes = await readInMemory(
      ctx.fetcher,
      {
        url: MA_DLS_DATA_URL,
        class: 'adapter',
        method: 'POST',
        state: 'MA',
        transientStream: true,
        headers: {
          'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'x-requested-with': 'XMLHttpRequest',
          accept: 'application/json, text/plain, */*',
        },
        body: new Uint8Array(Buffer.from(bodyText, 'utf8')),
      },
      MAX_DATA_BYTES,
    );

    if (dataRes.kind !== 'read') {
      const failure = failureOf(MA_DLS_DATA_URL, dataRes);
      if (failure.kind === 'deferred') return { kind: 'deferred', directory };
      if (failure.kind === 'refused') refused.push(`${MA_DLS_DATA_URL}#dept=${departmentId}`);
      else failed.push(`${MA_DLS_DATA_URL}#dept=${departmentId}`);
      continue;
    }

    documents += 1;
    let jsonPayload: unknown;
    try {
      jsonPayload = JSON.parse(new TextDecoder().decode(dataRes.bytes));
    } catch {
      failed.push(`${MA_DLS_DATA_URL}#dept=${departmentId}`);
      continue;
    }

    const parsed = parseMaDlsJson(jsonPayload, {
      sourceUrl: MA_DLS_SEARCH_URL,
      readOn: ctx.today,
    });
    if (parsed === null) {
      failed.push(`${MA_DLS_DATA_URL}#dept=${departmentId}`);
      continue;
    }

    successfulPosts += 1;
    unread += parsed.unread;
    for (const row of parsed.rows) {
      const key = `${row.unit.name.toLowerCase()}|${(row.officeTitle ?? '').toLowerCase()}|${(row.holder?.full ?? '').toLowerCase()}`;
      if (seenGlobal.has(key)) continue;
      seenGlobal.add(key);
      collected.push(row);
    }
  }

  if (successfulPosts === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return readFailure(directory, { kind: 'refused', url: MA_DLS_DATA_URL, status: null });
    }
    return readFailure(directory, { kind: 'fetch_error', url: MA_DLS_DATA_URL });
  }

  collected.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const { rows, droppedContact } = cleanRows(collected);
  if (rows.length === 0) {
    return { kind: 'format', directory, url: MA_DLS_SEARCH_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, unread),
    refused,
    failed,
    unreadLines: [],
  };
}
