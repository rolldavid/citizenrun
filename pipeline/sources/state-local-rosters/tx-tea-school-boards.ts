// Texas Education Agency (TEA) AskTED statewide public school board trustees reader.
//
// Downloads the live public AskTED district personnel CSV (filtered at submission time to the six
// district board trustee roles) and optional campus/district directory CSV in memory
// (`transientStream: true`). Contact columns (phone, fax, email, street address) are never read
// or retained in rows, quotes, or errors.
//
// Covers all active Texas Independent and Common school districts statewide while:
// - excluding charter schools and known appointed or state-managed boards,
// - supporting boards of any valid size (3 to 15 members; anomalous oversized lists are held),
// - trimming whitespace on `Charter Type` before filtering,
// - accepting boards without term dates (recording `asOf: readOn`) while holding rows with
//   expired (`termEnd < YYYY-MM`), reversed, or over-long (> 6 year) term dates,
// - enforcing a statewide row floor on live downloads so truncated exports are refused.
import { IsoDateSchema, looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { parse } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  hasUnsafeComma,
  holderName,
  officialUrl,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['tx-tea-school-boards'] as const;

export const TX_ASKTED_PERSONNEL_URL =
  'https://tealprod.tea.state.tx.us/Tea.AskTed.Web/Forms/DownloadFile2.aspx';
export const TX_ASKTED_DISTRICTS_URL =
  'https://tealprod.tea.state.tx.us/Tea.AskTed.Web/Forms/DownloadFile.aspx';

export const TX_ASKTED_BOARD_ROLES = [
  'BOARD PRESIDENT',
  'BOARD VICE-PRESIDENT',
  'BOARD SECRETARY',
  'BOARD ASSISTANT SECRETARY',
  'BOARD TREASURER',
  'BOARD MEMBER',
] as const;

const BOARD_ROLE_SET: ReadonlySet<string> = new Set(TX_ASKTED_BOARD_ROLES);

/**
 * Texas ISDs whose boards are state-managed, appointed by statute (military reservations or
 * special residential districts), or list anomalous non-standard trustee counts. Held from
 * regular elected school board publication.
 */
export const TX_EXCLUDED_DISTRICT_NUMBERS: ReadonlySet<string> = new Set([
  '123910', // Beaumont ISD (state-managed / conservator history)
  '161921', // Connally ISD (state-managed)
  '220905', // Fort Worth ISD (state-managed)
  '101912', // Houston ISD (board of managers)
  '108912', // La Joya ISD (board of managers)
  '220910', // Lake Worth ISD (state-managed)
  '204904', // Shepherd ISD (state-managed)
  '015908', // South San Antonio ISD (state-managed)
  '180901', // Boys Ranch ISD (appointed)
  '015906', // Randolph Field ISD (military appointed)
  '015913', // Lackland ISD (military appointed)
  '015914', // Fort Sam Houston ISD (military appointed)
  '031916', // South Texas ISD (23-member regional board without term dates)
]);

export const TX_EXCLUDED_DISTRICT_NAMES: ReadonlySet<string> = new Set([
  'BEAUMONT ISD',
  'CONNALLY ISD',
  'FORT WORTH ISD',
  'HOUSTON ISD',
  'LA JOYA ISD',
  'LAKE WORTH ISD',
  'SHEPHERD ISD',
  'SOUTH SAN ANTONIO ISD',
  'BOYS RANCH ISD',
  'RANDOLPH FIELD ISD',
  'LACKLAND ISD',
  'FORT SAM HOUSTON ISD',
  'FT SAM HOUSTON ISD',
  'SOUTH TEXAS ISD',
]);

export const TX_TEA_SCHOOL_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'TX',
  name: 'Texas Education Agency (AskTED) — Statewide School Board Trustees',
  publisher: 'Texas Education Agency',
  url: TX_ASKTED_PERSONNEL_URL,
  hosts: ['tealprod.tea.state.tx.us'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://tealprod.tea.state.tx.us/Tea.AskTed.Web/help/Questions_About_Using_the_Data.htm',
    sentence:
      'Public AskTED download forms provide CSV exports of Texas public school district directory data for database use.',
    readOn: '2026-12-24',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'role',
    'termStart',
    'termEnd',
    'selection',
    'bodySize',
    'unitSite',
    'asOf',
  ],
  notes:
    'Streams the live TEA AskTED personnel CSV in memory for the six district board trustee roles across all active Independent and Common school districts, excluding charters and state-managed or appointed boards, holding expired terms, and discarding all contact columns at parse time.',
};

const MAX_BYTES = 12_000_000;
const LIVE_MIN_ROWS = 6_500;
const MAX_BOARD_ROWS = 15;
const STANDARD_BOARD_SIZES: ReadonlySet<number> = new Set([3, 5, 7, 9]);

const ALLOWED_SUBTYPES: ReadonlySet<string> = new Set(['INDEPENDENT', 'COMMON']);

const TERM_BEGIN_COL = 'Date Board Member Term Begins';
const TERM_END_COL = 'Date Board Member Term Expires';

const COMMON_COLS = ['District Name', 'District Number', 'County Name', 'County Number'] as const;
const PERSONNEL_COLS = [
  ...COMMON_COLS,
  'Role',
  TERM_BEGIN_COL,
  TERM_END_COL,
  'Organization Type',
  'Organization Name',
  'Organization Number',
  'Organization SubType',
  'Charter Type',
  'First Name',
  'Last Name',
  'Full Name',
] as const;

const CAMPUS_COLS = [
  ...COMMON_COLS,
  'District Type',
  'NCES District ID',
  'District Web Page Address',
  'District State',
] as const;

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|open|unfilled|seat|board|member|interim|former|pending|trustee|staff|unknown|retired|tbd|tba|none|position|place)\b/iu;

const HONORIFIC_RE = /^(?:(?:Dr|Mr|Ms|Mrs|Rev|Hon)\.?\s+)+/iu;
const CREDENTIAL_RE = /,?\s+(?:Ed\.?D\.?|Ph\.?D\.?|M\.?D\.?|J\.?D\.?|D\.?O\.?|Esq\.?|CPA|RN)$/iu;

type CsvFields = Readonly<Record<string, string>>;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function stripLeadingQuote(raw: string | undefined): string {
  const cleaned = words(raw ?? '');
  return cleaned.startsWith("'") ? cleaned.slice(1).trim() : cleaned;
}

function titleCaseWord(word: string): string {
  if (/^(?:ISD|CISD|MSD|CSD|I\.S\.D\.)$/iu.test(word)) return word.toUpperCase();
  if (/^(?:OF|AND|DE|LA|DEL|EL|LOS|LAS)$/iu.test(word)) return word.toLowerCase();
  if (/^[A-Za-z]'[A-Za-z]+$/u.test(word)) {
    const [a = '', b = ''] = word.split("'");
    return `${a.toUpperCase()}'${b.charAt(0).toUpperCase()}${b.slice(1).toLowerCase()}`;
  }
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

function normalizeDistrictName(raw: string): string {
  return words(raw)
    .split(' ')
    .map((token, idx) => {
      const titled = token.includes('-')
        ? token
            .split('-')
            .map((part) => titleCaseWord(part))
            .join('-')
        : titleCaseWord(token);
      return idx === 0 ? titled.charAt(0).toUpperCase() + titled.slice(1) : titled;
    })
    .join(' ')
    .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
}

function normalizeCountyName(raw: string): string | null {
  const cleaned = words(raw).replace(/\s+COUNTY$/iu, '');
  if (cleaned === '' || !/^[A-Za-z][A-Za-z .'-]{1,40}$/u.test(cleaned)) return null;
  const titled = cleaned
    .split(' ')
    .map((w) => titleCaseWord(w))
    .join(' ')
    .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  return `${titled} County`;
}

function normalizeRoleLabel(raw: string): string {
  switch (words(raw).toUpperCase()) {
    case 'BOARD PRESIDENT':
      return 'Board President';
    case 'BOARD VICE-PRESIDENT':
      return 'Board Vice-President';
    case 'BOARD SECRETARY':
      return 'Board Secretary';
    case 'BOARD ASSISTANT SECRETARY':
      return 'Board Assistant Secretary';
    case 'BOARD TREASURER':
      return 'Board Treasurer';
    case 'BOARD MEMBER':
      return 'Board Member';
    default:
      return words(raw);
  }
}

function parseMonthYear(raw: string | undefined): string | null {
  const cleaned = words(raw ?? '');
  if (!/^(?:0[1-9]|1[0-2])\/20\d\d$/u.test(cleaned)) return null;
  return `${cleaned.slice(3)}-${cleaned.slice(0, 2)}`;
}

function cleanTrusteeName(raw: string): string {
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
        if (part.includes('-')) {
          return part
            .split('-')
            .map((sub) => titleCaseWord(sub))
            .join('-');
        }
        return titleCaseWord(part);
      })
      .join(' ')
      .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  }
  return cleaned;
}

function safeCsvRows(csv: string, fields: readonly string[]): CsvFields[] | null {
  let records: string[][];
  try {
    records = parse(csv, { bom: true, skip_empty_lines: true, relax_column_count: true });
  } catch {
    return null;
  }
  const headers = (records.shift() ?? []).map((h) => words(h));
  if (fields.some((k) => headers.indexOf(k) < 0 || headers.lastIndexOf(k) !== headers.indexOf(k))) {
    return null;
  }
  const columns = fields.map((k) => [k, headers.indexOf(k)] as const);
  return records.map((row) =>
    Object.fromEntries(columns.map(([k, i]) => [k, words(row[i] ?? '')])),
  );
}

function parseOfficialHost(raw: string | undefined): string | null {
  const cleaned = words(raw ?? '');
  if (
    cleaned === '' ||
    !/^(?:https?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/?$/iu.test(cleaned)
  ) {
    return null;
  }
  const url = officialUrl(cleaned);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  if (host === 'tea.texas.gov' || host === 'texas.gov' || host.endsWith('.state.tx.us')) {
    return null;
  }
  return `https://${host}/`;
}

/** Builds the POST form payload for an AskTED download page, selecting only board trustee roles. */
export function buildAskTedFormPayload(html: string, url: string): string | null {
  const $ = load(html);
  const form = $('form');
  const submit = form.find('input[name=btnDownloadFile][type=submit]');
  const sort = form.find('select[name=ddlSortOrder] option:selected');
  const action = URL.parse(form.attr('action') ?? url, url);
  if (
    form.length !== 1 ||
    form.attr('method')?.toLowerCase() !== 'post' ||
    action?.href !== url ||
    submit.length !== 1 ||
    submit.val() !== 'Download File' ||
    sort.length !== 1 ||
    $('input[type=password]').length > 0
  ) {
    return null;
  }
  const params = new URLSearchParams();
  for (const hidden of form.find('input[type=hidden][name]').toArray()) {
    const key = $(hidden).attr('name') ?? '';
    if (
      /^__(?:VIEWSTATE(?:GENERATOR|FIELDCOUNT|\d+)?|EVENTVALIDATION|EVENTTARGET|EVENTARGUMENT|LASTFOCUS)$/u.test(
        key,
      )
    ) {
      params.append(key, $(hidden).attr('value') ?? '');
    }
  }
  if (!params.get('__VIEWSTATE')) return null;

  if (url === TX_ASKTED_PERSONNEL_URL) {
    if (form.find('select[name=lstDistrictStaff][multiple]').length !== 1) return null;
    const values = new Set<string>();
    for (const role of TX_ASKTED_BOARD_ROLES) {
      const opt = form
        .find('select[name=lstDistrictStaff] option')
        .filter((_, el) => words($(el).text()).toUpperCase() === role);
      const value = opt.attr('value');
      if (opt.length !== 1 || !value || !/^\d+$/u.test(value) || values.has(value)) return null;
      values.add(value);
      params.append('lstDistrictStaff', value);
    }
  }
  params.append('ddlSortOrder', sort.attr('value') ?? '');
  params.append('btnDownloadFile', 'Download File');
  return params.toString();
}

export type TxTeaDistrictSummary = {
  readonly districtNumber: string;
  readonly districtName: string;
  readonly countyName: string;
  readonly ncesId: string | null;
  readonly unitSite: string | null;
  readonly bodySize: number | null;
  readonly trusteeCount: number;
};

export type TxTeaSchoolBoardsParseOptions = {
  readonly readOn: string;
  readonly sourceUrl?: string;
  /** Minimum total raw CSV rows required before accepting the file (defaults to 1; live uses 6500). */
  readonly minRows?: number;
  /** Optional campus/district CSV for NCES ID and official website enrichment. */
  readonly districtsCsv?: string | null;
};

export type TxTeaSchoolBoardsParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly districts: readonly TxTeaDistrictSummary[];
  readonly totalInputRows: number;
  readonly droppedContact: number;
  readonly skippedCharter: number;
  readonly skippedExcludedDistrict: number;
  readonly skippedOversizedBoard: number;
  readonly skippedVacant: number;
  readonly skippedExpired: number;
  readonly malformedTerms: number;
  readonly unread: readonly string[];
};

function parseDistrictMeta(
  districtsCsv: string | null | undefined,
): ReadonlyMap<string, { readonly ncesId: string | null; readonly unitSite: string | null }> {
  const result = new Map<
    string,
    { readonly ncesId: string | null; readonly unitSite: string | null }
  >();
  if (!districtsCsv) return result;
  const rows = safeCsvRows(districtsCsv, CAMPUS_COLS);
  if (!rows) return result;

  const grouped = new Map<string, CsvFields[]>();
  for (const r of rows) {
    const id = stripLeadingQuote(r['District Number']);
    if (!/^\d{6}$/u.test(id)) continue;
    if (!ALLOWED_SUBTYPES.has((r['District Type'] ?? '').toUpperCase())) continue;
    if ((r['District State'] ?? '').toUpperCase() !== 'TX') continue;
    const list = grouped.get(id) ?? [];
    list.push(r);
    grouped.set(id, list);
  }

  for (const [id, group] of grouped) {
    const ncesValues = new Set(
      group
        .map((r) => stripLeadingQuote(r['NCES District ID']))
        .filter((v) => /^48\d{5}$/u.test(v)),
    );
    const ncesId = ncesValues.size === 1 ? ([...ncesValues][0] ?? null) : null;
    const siteValues = new Set(
      group.map((r) => parseOfficialHost(r['District Web Page Address'])).filter((v) => v !== null),
    );
    const unitSite = siteValues.size === 1 ? ([...siteValues][0] ?? null) : null;
    result.set(id, { ncesId, unitSite });
  }
  return result;
}

/**
 * Parses the TEA AskTED personnel CSV into normalized statewide Texas school board `DirectoryRow`
 * entries. Contact columns are never read, expired terms are held, and all rows pass `cleanRows`.
 */
export function parseTxTeaSchoolBoardsCsv(
  personnelCsv: string,
  opts: TxTeaSchoolBoardsParseOptions,
): TxTeaSchoolBoardsParseResult | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const records = safeCsvRows(personnelCsv, PERSONNEL_COLS);
  if (records === null || records.length === 0) return null;
  const minRows = opts.minRows ?? 1;
  if (records.length < minRows) return null;

  const sourceUrl = opts.sourceUrl ?? TX_ASKTED_PERSONNEL_URL;
  const readMonth = opts.readOn.slice(0, 7);
  const districtMeta = parseDistrictMeta(opts.districtsCsv);

  let skippedCharter = 0;
  let skippedExcludedDistrict = 0;
  let skippedOversizedBoard = 0;
  let skippedVacant = 0;
  let skippedExpired = 0;
  let malformedTerms = 0;

  // Group qualifying district-level board rows by 6-digit TEA district number.
  const byDistrict = new Map<string, CsvFields[]>();

  for (const row of records) {
    const subtype = (row['Organization SubType'] ?? '').toUpperCase();
    const charterType = words(row['Charter Type'] ?? '');
    if (!ALLOWED_SUBTYPES.has(subtype) || charterType !== '') {
      skippedCharter += 1;
      continue;
    }
    if ((row['Organization Type'] ?? '').toLowerCase() !== 'district') continue;

    const role = (row['Role'] ?? '').toUpperCase();
    if (!BOARD_ROLE_SET.has(role)) continue;

    const districtNum = stripLeadingQuote(row['District Number']);
    const orgNum = stripLeadingQuote(row['Organization Number']);
    const countyNum = stripLeadingQuote(row['County Number']);
    if (!/^\d{6}$/u.test(districtNum) || (orgNum !== '' && orgNum !== districtNum)) continue;
    if (!/^\d{3}$/u.test(countyNum) || !districtNum.startsWith(countyNum)) continue;

    const rawDistrictName = words(row['District Name'] ?? '').toUpperCase();
    if (
      TX_EXCLUDED_DISTRICT_NUMBERS.has(districtNum) ||
      TX_EXCLUDED_DISTRICT_NAMES.has(rawDistrictName)
    ) {
      skippedExcludedDistrict += 1;
      continue;
    }

    const list = byDistrict.get(districtNum) ?? [];
    list.push(row);
    byDistrict.set(districtNum, list);
  }

  const rawRows: DirectoryRow[] = [];
  const districts: TxTeaDistrictSummary[] = [];
  const unread: string[] = [];

  for (const [districtNum, rows] of byDistrict) {
    if (rows.length > MAX_BOARD_ROWS) {
      skippedOversizedBoard += 1;
      continue;
    }

    const first = rows[0];
    if (!first) continue;
    const rawDistrictName = words(first['District Name'] ?? '');
    const countyName = normalizeCountyName(first['County Name'] ?? '');
    if (
      rawDistrictName === '' ||
      countyName === null ||
      looksPersonal(rawDistrictName) ||
      looksPersonal(countyName)
    ) {
      continue;
    }

    const districtName = normalizeDistrictName(rawDistrictName);
    const meta = districtMeta.get(districtNum);

    // First pass over the district's rows to deduplicate people and detect vacancies.
    let hasVacancy = false;
    const distinctKeys = new Set<string>();
    const acceptedInDistrict: {
      readonly holder: NonNullable<ReturnType<typeof holderName>>;
      readonly roleLabel: string;
      readonly termStart: string | null;
      readonly termEnd: string | null;
      readonly rawBegin: string;
      readonly rawEnd: string;
    }[] = [];

    for (const r of rows) {
      const rawFull = words(r['Full Name'] ?? '');
      const fallbackFull = words(`${r['First Name'] ?? ''} ${r['Last Name'] ?? ''}`);
      const candidateRaw = rawFull !== '' ? rawFull : fallbackFull;
      const cleanedName = cleanTrusteeName(candidateRaw);

      if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) {
        hasVacancy = true;
        skippedVacant += 1;
        continue;
      }

      const holder = holderName(cleanedName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(cleanedName, holder)
      ) {
        unread.push(`${districtName} (${districtNum}) | ${candidateRaw}`);
        continue;
      }

      const personKey = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      if (distinctKeys.has(personKey)) continue;
      distinctKeys.add(personKey);

      const rawBegin = words(r[TERM_BEGIN_COL] ?? '');
      const rawEnd = words(r[TERM_END_COL] ?? '');
      let termStart = parseMonthYear(rawBegin);
      let termEnd = parseMonthYear(rawEnd);

      // Reject reversed or implausibly long (> 6 year) reported terms rather than publishing bad dates.
      if (termStart !== null && termEnd !== null) {
        const spanYears = Number(termEnd.slice(0, 4)) - Number(termStart.slice(0, 4));
        if (termEnd < termStart || spanYears > 6) {
          malformedTerms += 1;
          termStart = null;
          termEnd = null;
        }
      }

      // Hold expired trustees whose reported term ended before the read month.
      if (termEnd !== null && termEnd < readMonth) {
        skippedExpired += 1;
        continue;
      }

      acceptedInDistrict.push({
        holder,
        roleLabel: normalizeRoleLabel(r['Role'] ?? 'BOARD MEMBER'),
        termStart,
        termEnd,
        rawBegin,
        rawEnd,
      });
    }

    // Only report bodySize when the board has no vacancies and its distinct count is standard (3, 5, 7, 9).
    const bodySize =
      !hasVacancy && STANDARD_BOARD_SIZES.has(distinctKeys.size) ? distinctKeys.size : null;

    if (acceptedInDistrict.length === 0) continue;

    districts.push({
      districtNumber: districtNum,
      districtName,
      countyName,
      ncesId: meta?.ncesId ?? null,
      unitSite: meta?.unitSite ?? null,
      bodySize,
      trusteeCount: acceptedInDistrict.length,
    });

    for (const item of acceptedInDistrict) {
      const quoteParts = [
        `${districtName} (TEA ${districtNum})`,
        countyName,
        item.roleLabel,
        item.holder.full,
        item.termStart !== null || item.termEnd !== null
          ? `Term ${item.termStart ?? '?'}..${item.termEnd ?? '?'}`
          : null,
      ].filter((p): p is string => p !== null);

      rawRows.push(
        directoryRow({
          directory: TX_TEA_SCHOOL_BOARDS.key,
          unit: {
            state: 'TX',
            name: districtName,
            kind: 'school_district',
            county: countyName,
          },
          officeTitle: 'Board of Trustees',
          bodyName: `${districtName} Board of Trustees`,
          holder: item.holder,
          role: item.roleLabel,
          termStart: item.termStart,
          termEnd: item.termEnd,
          selection: 'elected',
          bodySize,
          unitSite: meta?.unitSite ?? null,
          sourceUrl,
          quote: words(quoteParts.join(' | ')),
          readOn: opts.readOn,
          asOf: opts.readOn,
        }),
      );
    }
  }

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.county ?? '', b.unit.county ?? '') ||
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.role ?? '', b.role ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );

  districts.sort(
    (a, b) =>
      byteOrder(a.districtNumber, b.districtNumber) || byteOrder(a.districtName, b.districtName),
  );

  const clean = cleanRows(rawRows);
  return {
    rows: clean.rows,
    districts,
    totalInputRows: records.length,
    droppedContact: clean.droppedContact,
    skippedCharter,
    skippedExcludedDistrict,
    skippedOversizedBoard,
    skippedVacant,
    skippedExpired,
    malformedTerms,
    unread: withoutContact(unread),
  };
}

async function streamAskTed(
  ctx: Pick<RunContext, 'fetcher'>,
  url: string,
  form?: string,
): Promise<string | null> {
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'TX',
      maxBytes: MAX_BYTES,
      transientStream: true,
      followRedirect: () => false,
      ...(form
        ? {
            method: 'POST' as const,
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: Buffer.from(form),
          }
        : {}),
    },
    async (body, meta) => {
      if (!meta.contentType?.toLowerCase().startsWith(form ? 'text/csv' : 'text/html')) {
        return 'abort';
      }
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (response.kind !== 'streamed') return null;
  if (response.status !== 200 || response.aborted || response.finalUrl !== url) return null;
  return Buffer.concat(chunks).toString('utf8');
}

async function downloadAskTedCsv(
  ctx: Pick<RunContext, 'fetcher'>,
  url: string,
): Promise<string | null> {
  const html = await streamAskTed(ctx, url);
  if (html === null) return null;
  const payload = buildAskTedFormPayload(html, url);
  if (payload === null) return null;
  return streamAskTed(ctx, url, payload);
}

/**
 * Live reader for the statewide Texas TEA AskTED school board trustees directory.
 * Enforces the 6,500-row minimum guard on the personnel export unless overridden.
 */
export async function readTxTeaSchoolBoards(
  ctx: Pick<RunContext, 'fetcher' | 'today'>,
  opts: { readonly minRows?: number; readonly includeDistrictSites?: boolean } = {},
): Promise<DirectoryRead> {
  const directory = TX_TEA_SCHOOL_BOARDS.key;
  const personnelCsv = await downloadAskTedCsv(ctx, TX_ASKTED_PERSONNEL_URL);
  if (personnelCsv === null) {
    return { kind: 'fetch_error', directory, url: TX_ASKTED_PERSONNEL_URL };
  }

  let districtsCsv: string | null = null;
  if (opts.includeDistrictSites ?? true) {
    districtsCsv = await downloadAskTedCsv(ctx, TX_ASKTED_DISTRICTS_URL);
  }

  const parsed = parseTxTeaSchoolBoardsCsv(personnelCsv, {
    readOn: ctx.today,
    sourceUrl: TX_ASKTED_PERSONNEL_URL,
    minRows: opts.minRows ?? LIVE_MIN_ROWS,
    districtsCsv,
  });

  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: TX_ASKTED_PERSONNEL_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(
      parsed.rows,
      districtsCsv === null ? 1 : 2,
      parsed.droppedContact,
      parsed.unread.length,
    ),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
