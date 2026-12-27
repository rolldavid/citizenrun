// California county Form 700 DisclosureDocs eRetrieval (SouthTech/Granicus) readers for
// Solano County and Humboldt County school and special district governing boards.
//
// Portal compliance & privacy:
// - Both `solanocounty.southtechhosting.com` and `humboldtcounty.southtechhosting.com` return
//   HTTP 404 on `/robots.txt` (no disallow rules) and serve public California Political Reform
//   Act (Cal. Gov. Code §§ 81000-91014) Form 700 filer indexes with no login, no CAPTCHA, and
//   no terms restricting automated retrieval.
// - Queries tick `Show Only Currently Held Positions` (`chbActivesOnly = 'C'`) and paginate
//   cleanly across DevExpress GridView pages of 10 rows using the pipeline's per-run anonymous
//   session jar (`anonymousSession: true`).
// - Strictly filters out staff, managers, superintendents, principals, engineers, attorneys,
//   fire chiefs, consultants, alternates, and `(Candidate)` rows; skips appointed, ex-officio,
//   joint-powers, charter, and landowner-voted bodies; strips any contact PII at parse time.
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  HolderName,
} from './types.ts';

export const SOLANO_DISCLOSURE_URL =
  'https://solanocounty.southtechhosting.com/DDocsWebRetrieval/Search/SearchFilerForms.aspx';
export const HUMBOLDT_DISCLOSURE_URL =
  'https://humboldtcounty.southtechhosting.com/DDocsWebRetrieval/Search/SearchFilerForms.aspx';

export const SOURCE_IDS = ['ca-solano-disclosure-boards', 'ca-humboldt-disclosure-boards'] as const;

export const CA_SOLANO_DISCLOSURE_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: 'Solano County Registrar of Voters — Form 700 DisclosureDocs Filer Register',
  publisher: 'Solano County Registrar of Voters',
  url: SOLANO_DISCLOSURE_URL,
  hosts: ['solanocounty.southtechhosting.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Reads Solano County public Form 700 DisclosureDocs eRetrieval filer pages across elected local school and special district agencies with Show Only Currently Held Positions checked, paginating pages of 10 rows. Skips staff, managers, superintendents, appointed/ex-officio/JPA/landowner agencies, and candidate rows.',
};

export const CA_HUMBOLDT_DISCLOSURE_BOARDS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'CA',
  name: 'Humboldt County — Form 700 DisclosureDocs School & Special District Filer Register',
  publisher: 'Humboldt County Clerk-Recorder / Registrar of Voters',
  url: HUMBOLDT_DISCLOSURE_URL,
  hosts: ['humboldtcounty.southtechhosting.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Reads Humboldt County public Form 700 DisclosureDocs eRetrieval filer pages across School Districts and Special Districts with Show Only Currently Held Positions checked, paginating pages of 10 rows. Strictly skips staff, managers, and rows marked Candidate, and strips any personal contact data at parse time.',
};

const MAX_HTML_BYTES = 4_000_000;
const MAX_PAGES_PER_QUERY = 40;

export type DisclosureOptionItem = {
  readonly value: string;
  readonly text: string;
};

export type DisclosureFilerRow = {
  readonly lastName: string;
  readonly firstName: string;
  readonly middleName: string;
  readonly positionTitle: string;
  readonly agencyName: string;
  readonly entityName: string;
};

export type ParsedDisclosurePage = {
  readonly hiddenFields: Readonly<Record<string, string>>;
  readonly entities: readonly DisclosureOptionItem[];
  readonly agencies: readonly DisclosureOptionItem[];
  readonly rows: readonly DisclosureFilerRow[];
  readonly currentPage: number;
  readonly totalPages: number;
  readonly totalItems: number;
  readonly callbackState: string | null;
};

// --- DevExpress ASP.NET WebForms parsing & request builders -------------------------------------

function unescapeJsSingleQuoted(value: string): string {
  return value.replace(/\\'/gu, "'").replace(/\\\\/gu, '\\');
}

/** Extracts ASP.NET WebForms hidden form state fields (`__VIEWSTATE*`, `__EVENTVALIDATION`, etc.). */
export function extractWebFormsHiddenFields(html: string): Record<string, string> {
  const $ = load(html);
  const fields: Record<string, string> = {};
  $('input[type="hidden"]').each((_, el) => {
    const name = $(el).attr('name');
    if (
      name === '__VIEWSTATE' ||
      name === '__VIEWSTATEGENERATOR' ||
      name === '__VIEWSTATEENCRYPTED' ||
      name === '__EVENTVALIDATION' ||
      /^__VIEWSTATE\d+$/u.test(name ?? '')
    ) {
      fields[name] = $(el).attr('value') ?? '';
    }
  });
  return fields;
}

/** Extracts option items (`value`, `text`) from a DevExpress `ASPxClientListBox` script block. */
export function extractDevExpressListBoxItems(
  html: string,
  controlSuffix: 'ASPxDDL_Entity_DDD_L' | 'ASPxDDL_Agency_DDD_L',
): DisclosureOptionItem[] {
  const blockRe = new RegExp(
    `ASPx\\.createControl\\(ASPxClientListBox,'[^']*${controlSuffix}'[\\s\\S]*?<\\/script>`,
    'u',
  );
  const match = blockRe.exec(html);
  if (match === null) return [];
  const itemsMatch = /'itemsInfo':(\[[\s\S]*?\])\}/u.exec(match[0]);
  if (itemsMatch?.[1] === undefined) return [];
  const items: DisclosureOptionItem[] = [];
  for (const item of itemsMatch[1].matchAll(/\{'value':'([^']*)','text':'((?:[^'\\]|\\.)*)'\}/gu)) {
    const value = item[1];
    const rawText = item[2];
    if (value === undefined || rawText === undefined) continue;
    items.push({ value, text: words(unescapeJsSingleQuoted(rawText)) });
  }
  return items;
}

const PAGER_SUMMARY_RE = /Page\s+(\d+)\s+of\s+(\d+)\s*\((\d+)\s+items?\)/iu;
const CALLBACK_STATE_RE = /'callbackState':'([^']+)'/u;
const DX_CALLBACK_PREFIX_RE = /^\d+\|\/\*DX\*\/\(/u;
const DX_CALLBACK_HTML_RE = /'html':'((?:[^'\\]|\\[\s\S])*)'/u;

function unescapeDevExpressString(escaped: string): string {
  return escaped.replace(
    /\\(?:u([0-9a-fA-F]{4})|([\s\S]))/gu,
    (_m, hex: string | undefined, ch: string | undefined) => {
      if (hex !== undefined) return String.fromCharCode(Number.parseInt(hex, 16));
      if (ch === undefined) return '';
      switch (ch) {
        case 'n':
          return '\n';
        case 'r':
          return '\r';
        case 't':
          return '\t';
        case "'":
          return "'";
        case '"':
          return '"';
        case '\\':
          return '\\';
        case '/':
          return '/';
        default:
          return ch;
      }
    },
  );
}

/** Unwraps DevExpress DX callback JSON payloads (`0|...({'result':{'html':'...'}})`) into raw HTML. */
export function unwrapDevExpressCallbackHtml(raw: string): string {
  if (!DX_CALLBACK_PREFIX_RE.test(raw)) return raw;
  const match = DX_CALLBACK_HTML_RE.exec(raw);
  if (match?.[1] === undefined) return raw;
  return unescapeDevExpressString(match[1]);
}

/** Parses one DisclosureDocs search HTML page or DevExpress GridView callback response. */
export function parseDisclosureDocsPage(raw: string): ParsedDisclosurePage {
  const html = unwrapDevExpressCallbackHtml(raw);
  const $ = load(html);
  const hiddenFields = extractWebFormsHiddenFields(html);
  const entities = extractDevExpressListBoxItems(html, 'ASPxDDL_Entity_DDD_L');
  const agencies = extractDevExpressListBoxItems(html, 'ASPxDDL_Agency_DDD_L');

  const rows: DisclosureFilerRow[] = [];
  $('tr[id^="ctl00_DefaultContent_gridFilers_DXDataRow"]').each((_, tr) => {
    const cells = $(tr)
      .children('td')
      .map((__, td) =>
        words(
          $(td)
            .text()
            .replace(/\u00a0/gu, ' '),
        ),
      )
      .get();
    if (cells.length < 6) return;
    const lastName = cells[0] ?? '';
    const firstName = cells[1] ?? '';
    const middleName = cells[2] ?? '';
    const positionTitle = cells[3] ?? '';
    const agencyName = cells[4] ?? '';
    const entityName = cells[5] ?? '';
    if (lastName === '' && firstName === '') return;
    rows.push({ lastName, firstName, middleName, positionTitle, agencyName, entityName });
  });

  const pagerMatch = PAGER_SUMMARY_RE.exec(html);
  const currentPage = pagerMatch?.[1] !== undefined ? Number(pagerMatch[1]) : 1;
  const totalPages = pagerMatch?.[2] !== undefined ? Number(pagerMatch[2]) : 1;
  const totalItems = pagerMatch?.[3] !== undefined ? Number(pagerMatch[3]) : rows.length;
  const callbackState =
    CALLBACK_STATE_RE.exec(raw)?.[1] ?? CALLBACK_STATE_RE.exec(html)?.[1] ?? null;

  return {
    hiddenFields,
    entities,
    agencies,
    rows,
    currentPage,
    totalPages,
    totalItems,
    callbackState,
  };
}

/** Builds the DevExpress GridView `PAGERONCLICK` callback parameter for zero-based `pageIndex`. */
export function buildDisclosurePagerCallbackParam(pageIndex: number): string {
  const token = `PN${String(pageIndex)}`;
  const inner = `12|PAGERONCLICK${String(token.length)}|${token}`;
  return `c0:GB|${String(inner.length)};${inner};`;
}

function buildDisclosureBaseParams(
  hidden: Readonly<Record<string, string>>,
  entity: DisclosureOptionItem,
  agency: DisclosureOptionItem,
): Record<string, string> {
  return {
    __EVENTTARGET: '',
    __EVENTARGUMENT: '',
    __VIEWSTATE: hidden['__VIEWSTATE'] ?? '',
    __VIEWSTATEGENERATOR: hidden['__VIEWSTATEGENERATOR'] ?? '',
    __VIEWSTATEENCRYPTED: hidden['__VIEWSTATEENCRYPTED'] ?? '',
    __EVENTVALIDATION: hidden['__EVENTVALIDATION'] ?? '',
    ctl00_DefaultContent_roundpaneFormMainSearch_ASPxDDL_Entity_VI: entity.value,
    ctl00$DefaultContent$roundpaneFormMainSearch$ASPxDDL_Entity: entity.text,
    ctl00$DefaultContent$roundpaneFormMainSearch$ASPxDDL_Entity$DDD$L: entity.value,
    ctl00_DefaultContent_roundpaneFormMainSearch_ASPxDDL_Agency_VI: agency.value,
    ctl00$DefaultContent$roundpaneFormMainSearch$ASPxDDL_Agency: agency.text,
    ctl00$DefaultContent$roundpaneFormMainSearch$ASPxDDL_Agency$DDD$L: agency.value,
    ctl00_DefaultContent_roundpaneFormMainSearch_ASPxDDL_Position_VI: '0',
    ctl00$DefaultContent$roundpaneFormMainSearch$ASPxDDL_Position: '(all)',
    ctl00$DefaultContent$roundpaneFormMainSearch$ASPxDDL_Position$DDD$L: '0',
    ctl00_DefaultContent_roundpaneFormType_ASPxDDL_FormLetterList_VI: '0',
    ctl00$DefaultContent$roundpaneFormType$ASPxDDL_FormLetterList: '(all)',
    ctl00$DefaultContent$roundpaneFormType$ASPxDDL_FormLetterList$DDD$L: '0',
    ctl00$DefaultContent$roundpaneFormType$Cal_FormDate_From: '',
    ctl00$DefaultContent$roundpaneFormType$Cal_FormDate_To: '',
    ctl00$DefaultContent$roundpaneNames$RadioList_PartialSearch: '0',
    ctl00$DefaultContent$roundpaneNames$txtLastName: '',
    ctl00$DefaultContent$roundpaneNames$txtFirstName: '',
    // Tick "Show Only Currently Held Positions" (`C` = Checked in DevExpress ASPxCheckBox).
    ctl00$DefaultContent$roundpaneActivesOnly$chbActivesOnly: 'C',
  };
}

/** Builds the form-encoded POST body for a DisclosureDocs search submit. */
export function buildDisclosureSearchBody(
  hidden: Readonly<Record<string, string>>,
  entity: DisclosureOptionItem,
  agency: DisclosureOptionItem,
): string {
  return new URLSearchParams({
    ...buildDisclosureBaseParams(hidden, entity, agency),
    ctl00$DefaultContent$btnFindFilers: 'Search',
  }).toString();
}

/** Builds the form-encoded POST body for a DevExpress GridView page callback (`pageIndex >= 1`). */
export function buildDisclosurePageBody(
  hidden: Readonly<Record<string, string>>,
  entity: DisclosureOptionItem,
  agency: DisclosureOptionItem,
  callbackState: string,
  pageIndex: number,
): string {
  return new URLSearchParams({
    ...buildDisclosureBaseParams(hidden, entity, agency),
    ctl00$DefaultContent$gridFilers$CallbackState: callbackState,
    __CALLBACKID: 'ctl00$DefaultContent$gridFilers',
    __CALLBACKPARAM: buildDisclosurePagerCallbackParam(pageIndex),
  }).toString();
}

// --- Name formatting, agency classification, and elected-position filtering ---------------------

const LOWER_PARTICLES = new Set([
  'de',
  'del',
  'della',
  'der',
  'di',
  'du',
  'da',
  'la',
  'le',
  'van',
  'von',
]);
const ROMAN_SUFFIX_RE = /^(?:II|III|IV|V|VI)$/iu;

function normalizeCaseToken(token: string, isFirst: boolean): string {
  const clean = token.replace(/[.,]+$/u, '');
  const punct = token.slice(clean.length);
  if (ROMAN_SUFFIX_RE.test(clean)) return clean.toUpperCase() + punct;
  if (/^(?:JR|SR)$/iu.test(clean)) {
    return `${clean.slice(0, 1).toUpperCase()}${clean.slice(1).toLowerCase()}.`;
  }
  if (/^[A-Za-z]$/u.test(clean)) return `${clean.toUpperCase()}.`;
  const lower = clean.toLowerCase();
  if (!isFirst && LOWER_PARTICLES.has(lower)) return lower + punct;
  if (/^mc[a-z]{2,}$/u.test(lower)) {
    return `Mc${lower.slice(2, 3).toUpperCase()}${lower.slice(3)}${punct}`;
  }
  if (/^(?:o|d|l)['’][a-z]+$/u.test(lower)) {
    return `${lower.slice(0, 1).toUpperCase()}'${lower.slice(2, 3).toUpperCase()}${lower.slice(3)}${punct}`;
  }
  return `${lower.slice(0, 1).toUpperCase()}${lower.slice(1)}${punct}`;
}

function normalizeNameFragment(raw: string): string {
  const cleaned = words(raw);
  if (cleaned === '') return '';
  const isUniformCase = cleaned === cleaned.toLowerCase() || cleaned === cleaned.toUpperCase();
  if (!isUniformCase) return cleaned;
  return cleaned
    .split(' ')
    .map((token, idx) =>
      token
        .split('-')
        .map((part, partIdx) => normalizeCaseToken(part, idx === 0 && partIdx === 0))
        .join('-'),
    )
    .join(' ');
}

/** Formats DisclosureDocs `(firstName, middleName, lastName)` columns into a validated `HolderName`. */
export function formatDisclosureHolderName(row: DisclosureFilerRow): HolderName | null {
  const first = normalizeNameFragment(row.firstName);
  const middle = normalizeNameFragment(row.middleName);
  const last = normalizeNameFragment(row.lastName);
  const full = words([first, middle, last].filter(Boolean).join(' '));
  if (full === '' || looksPersonal(full)) return null;
  if (/\b(?:vacant|vacancy|none|position|tbd|unknown|test)\b/iu.test(full)) return null;
  const parsed = holderName(full);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  return parsed;
}

const EXCLUDED_POSITION_RE =
  /\b(?:candidate|alternate|superintendent|principal|manager|chief|counsel|attorney|engineer|consultant|coordinator|analyst|accountant|inspector|supervisor|technician|specialist|clerk|secretary|treasurer|librarian|administrator|marshall|marshal|officer|assistant|associate|deputy|executive\s+director|senior\s+director|human\s+resource|finance|fiscal|operations|maintenance|student\s+services|special\s+education|technology|curriculum|environmental|facilities|field\s+operations|technical\s+services|library\s+director|director\s+of)\b/iu;

const SCHOOL_BOARD_TITLE_RE =
  /^(?:governing\s+board\s+member|board\s+member|members?\s+of\s+the\s+(?:county\s+)?board\s+of\s+(?:education|trustees)|board\s+of\s+trustees?\s+member|school\s+board\s+member|trustee)$/iu;

const SPECIAL_DISTRICT_BOARD_TITLE_RE =
  /^(?:director(?:\s*\(\s*board\s+member\s*\))?|district\s+director|board\s+member|governing\s+board\s+member|members?\s+of\s+the\s+board\s+of\s+(?:directors|trustees)|board\s+of\s+trustees?\s+member|trustee)$/iu;

const COUNTY_SUPERINTENDENT_TITLE_RE = /^county\s+superintendent\s+of\s+schools$/iu;

const SCHOOL_AGENCY_RE =
  /\b(?:school\s+district|unified\s+school|union\s+school|elementary\s+school|high\s+school|city\s+schools|community\s+college)\b/iu;

const COUNTY_OFFICE_OF_ED_RE = /\bcounty\s+office\s+of\s+education\b/iu;

const APPOINTED_OR_NON_ELECTED_SOLANO_AGENCY_RE =
  /\b(?:reclamation\s+district|fairfield-suisun\s+sewer|vallejo\s+flood\s+and\s+wastewater|water\s+authority|library\s+district|kairos|academy|cemetery|mosquito|vector|oversight|advisory|lafco|joint\s+powers|transportation\s+authority|transit|soltrans|greenbelt|groundwater|fair\s+association|facilities\s+corporation|emergency\s+services|workforce|child\s+care|first\s+5|community\s+action|planning\s+commission|planning\s+group|assessment\s+appeals|resource\s+conservation)\b/iu;

const ELECTED_SOLANO_AGENCY_CANDIDATE_RE =
  /\b(?:school\s+district|office\s+of\s+education|fire\s+protection\s+district|water\s+district|irrigation\s+district|recreational?\s+district|community\s+services\s+district|sanitary\s+district|healthcare\s+district|hospital\s+district|public\s+library\s+district|reclamation\s+district|sewer\s+district|flood\s+and\s+wastewater|water\s+authority|resource\s+conservation)\b/iu;

/**
 * Selects the local school and special district agencies in Solano County's DisclosureDocs
 * dropdown whose elected boards should be queried (skipping county departments, appointed/JPA
 * boards, advisory commissions, and landowner-voted reclamation districts).
 */
export function selectSolanoDisclosureAgencies(
  agencies: readonly DisclosureOptionItem[],
): DisclosureOptionItem[] {
  return agencies.filter(
    (ag) =>
      ag.value !== '0' &&
      ELECTED_SOLANO_AGENCY_CANDIDATE_RE.test(ag.text) &&
      !APPOINTED_OR_NON_ELECTED_SOLANO_AGENCY_RE.test(ag.text),
  );
}

type ClassifiedFiler = {
  readonly unit: DirectoryUnit;
  readonly officeTitle: string;
  readonly bodyName: string | null;
};

/**
 * Classifies one DisclosureDocs filer row for a California county, returning `null` for staff,
 * managers, candidates, appointed/ex-officio/landowner bodies, or any row containing contact PII.
 */
export function classifyDisclosureFilerRow(
  row: DisclosureFilerRow,
  county: string,
): ClassifiedFiler | null {
  const pos = words(row.positionTitle);
  const agency = words(row.agencyName);
  if (pos === '' || agency === '') return null;
  if (looksPersonal(pos) || looksPersonal(agency)) return null;

  // Never keep candidate rows (e.g. `Director (Candidate)`, `Governing Board Member (Candidate)`).
  if (/\bcandidate\b/iu.test(pos)) return null;

  // County Office of Education: only elected County Board of Education members and elected
  // County Superintendent of Schools (skipping plain administrative `Director` staff!).
  if (COUNTY_OFFICE_OF_ED_RE.test(agency)) {
    if (COUNTY_SUPERINTENDENT_TITLE_RE.test(pos)) {
      return {
        unit: { state: 'CA', name: county, kind: 'county', county },
        officeTitle: 'County Superintendent of Schools',
        bodyName: null,
      };
    }
    if (!EXCLUDED_POSITION_RE.test(pos) && SCHOOL_BOARD_TITLE_RE.test(pos)) {
      return {
        unit: { state: 'CA', name: county, kind: 'county', county },
        officeTitle: 'County Board of Education Member',
        bodyName: 'County Board of Education',
      };
    }
    return null;
  }

  // Skip appointed, JPA, ex-officio, charter, and landowner-voted agencies.
  if (county === 'Solano' && APPOINTED_OR_NON_ELECTED_SOLANO_AGENCY_RE.test(agency)) {
    return null;
  }
  if (/\b(?:reclamation\s+district|cemetery\s+district|mosquito|vector)\b/iu.test(agency)) {
    return null;
  }

  // School districts: strictly require board-member titles (plain `Director` is staff in schools!).
  if (SCHOOL_AGENCY_RE.test(agency) || /^school\s+districts$/iu.test(row.entityName)) {
    if (EXCLUDED_POSITION_RE.test(pos)) return null;
    if (!SCHOOL_BOARD_TITLE_RE.test(pos)) return null;
    return {
      unit: { state: 'CA', name: agency, kind: 'school_district', county },
      officeTitle: 'Governing Board Member',
      bodyName: 'Board of Education',
    };
  }

  // Special districts: require elected board titles (`Director`, `Board Member`, `Trustee`, etc.)
  // while strictly skipping staff/managers/chiefs/attorneys/engineers/alternates.
  if (EXCLUDED_POSITION_RE.test(pos)) return null;
  if (!SPECIAL_DISTRICT_BOARD_TITLE_RE.test(pos)) return null;
  return {
    unit: { state: 'CA', name: agency, kind: 'special_district', county },
    officeTitle: 'Director',
    bodyName: 'Board of Directors',
  };
}

/** Converts parsed DisclosureDocs filer rows into deduplicated, zero-PII `DirectoryRow` records. */
export function disclosureFilersToDirectoryRows(opts: {
  readonly directory: string;
  readonly county: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly filers: readonly DisclosureFilerRow[];
}): { readonly rows: DirectoryRow[]; readonly skipped: number; readonly unread: string[] } {
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let skipped = 0;

  for (const filer of opts.filers) {
    const classified = classifyDisclosureFilerRow(filer, opts.county);
    if (classified === null) {
      skipped += 1;
      continue;
    }
    const holder = formatDisclosureHolderName(filer);
    if (holder === null) {
      unread.push(`${filer.agencyName} | ${filer.positionTitle}`);
      continue;
    }
    const key = `${classified.unit.kind ?? ''}|${classified.unit.name.toLowerCase()}|${classified.officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: opts.directory,
        unit: classified.unit,
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: words(
          `${opts.county} County Form 700 DisclosureDocs (Currently Held) | ${filer.agencyName} | ${filer.positionTitle} | ${holder.full}`,
        ),
        readOn: opts.readOn,
      }),
    );
  }

  return { rows, skipped, unread };
}

// --- Network transport via RunContext fetcher (with anonymousSession cookie jar) ----------------

type StreamOutcome =
  | { readonly kind: 'ok'; readonly url: string; readonly html: string }
  | { readonly kind: 'deferred'; readonly url: string; readonly reason: string }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'fetch_error'; readonly url: string };

async function streamDisclosureHtml(
  ctx: RunContext,
  url: string,
  formBody?: string,
): Promise<StreamOutcome> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'CA',
      maxBytes: MAX_HTML_BYTES,
      transientStream: true,
      anonymousSession: true,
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
  return { kind: 'ok', url: res.finalUrl, html: Buffer.concat(chunks).toString('utf8') };
}

type QuerySpec = {
  readonly entity: DisclosureOptionItem;
  readonly agency: DisclosureOptionItem;
};

async function runDisclosureQueries(
  ctx: RunContext,
  opts: {
    readonly directory: string;
    readonly county: string;
    readonly url: string;
    readonly selectQueries: (initial: ParsedDisclosurePage) => readonly QuerySpec[];
    readonly maxPagesPerQuery?: number;
  },
): Promise<DirectoryRead> {
  const maxPages = opts.maxPagesPerQuery ?? MAX_PAGES_PER_QUERY;
  const initialRes = await streamDisclosureHtml(ctx, opts.url);
  if (initialRes.kind !== 'ok') return readFailure(opts.directory, initialRes);

  const initial = parseDisclosureDocsPage(initialRes.html);
  if (!initial.hiddenFields['__VIEWSTATE']) {
    return { kind: 'format', directory: opts.directory, url: initialRes.url };
  }

  const queries = opts.selectQueries(initial);
  if (queries.length === 0) {
    return { kind: 'format', directory: opts.directory, url: initialRes.url };
  }

  let hidden = initial.hiddenFields;
  let documents = 1;
  const filers: DisclosureFilerRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];

  for (const query of queries) {
    const searchBody = buildDisclosureSearchBody(hidden, query.entity, query.agency);
    const page1Res = await streamDisclosureHtml(ctx, opts.url, searchBody);
    if (page1Res.kind === 'deferred') return readFailure(opts.directory, page1Res);
    if (page1Res.kind === 'refused') {
      refused.push(opts.url);
      continue;
    }
    if (page1Res.kind === 'fetch_error') {
      failed.push(opts.url);
      continue;
    }

    documents += 1;
    const page1 = parseDisclosureDocsPage(page1Res.html);
    if (page1.hiddenFields['__VIEWSTATE']) hidden = page1.hiddenFields;
    filers.push(...page1.rows);

    const totalPages = Math.min(page1.totalPages, maxPages);
    let callbackState = page1.callbackState;

    for (let pageIdx = 1; pageIdx < totalPages && callbackState !== null; pageIdx += 1) {
      const pageBody = buildDisclosurePageBody(
        hidden,
        query.entity,
        query.agency,
        callbackState,
        pageIdx,
      );
      const nextRes = await streamDisclosureHtml(ctx, opts.url, pageBody);
      if (nextRes.kind === 'deferred') return readFailure(opts.directory, nextRes);
      if (nextRes.kind === 'refused') {
        refused.push(opts.url);
        break;
      }
      if (nextRes.kind === 'fetch_error') {
        failed.push(opts.url);
        break;
      }
      documents += 1;
      const parsedNext = parseDisclosureDocsPage(nextRes.html);
      filers.push(...parsedNext.rows);
      if (parsedNext.callbackState !== null) callbackState = parsedNext.callbackState;
    }
  }

  const converted = disclosureFilersToDirectoryRows({
    directory: opts.directory,
    county: opts.county,
    sourceUrl: initialRes.url,
    readOn: ctx.today,
    filers,
  });
  const clean = cleanRows(converted.rows);

  if (clean.rows.length === 0) {
    if (refused.length > 0) {
      return { kind: 'refused', directory: opts.directory, url: opts.url, status: null };
    }
    if (failed.length > 0) {
      return { kind: 'fetch_error', directory: opts.directory, url: opts.url };
    }
    return { kind: 'format', directory: opts.directory, url: opts.url };
  }

  return {
    kind: 'ok',
    directory: opts.directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, converted.unread.length),
    refused,
    failed,
    unreadLines: withoutContact(converted.unread),
  };
}

const ALL_OPTION: DisclosureOptionItem = { value: '0', text: '(all)' };

/** Reads Solano County Form 700 DisclosureDocs filer pages across elected local agencies. */
export async function readCaSolanoDisclosureBoards(
  ctx: RunContext,
  opts: { readonly maxPagesPerQuery?: number } = {},
): Promise<DirectoryRead> {
  return runDisclosureQueries(ctx, {
    directory: CA_SOLANO_DISCLOSURE_BOARDS.key,
    county: 'Solano',
    url: SOLANO_DISCLOSURE_URL,
    selectQueries: (initial) =>
      selectSolanoDisclosureAgencies(initial.agencies).map((agency) => ({
        entity: ALL_OPTION,
        agency,
      })),
    ...(opts.maxPagesPerQuery !== undefined ? { maxPagesPerQuery: opts.maxPagesPerQuery } : {}),
  });
}

/**
 * Reads Humboldt County Form 700 DisclosureDocs filer pages across School Districts and Special
 * Districts with `Show Only Currently Held Positions` checked.
 */
export async function readCaHumboldtDisclosureBoards(
  ctx: RunContext,
  opts: { readonly maxPagesPerQuery?: number } = {},
): Promise<DirectoryRead> {
  return runDisclosureQueries(ctx, {
    directory: CA_HUMBOLDT_DISCLOSURE_BOARDS.key,
    county: 'Humboldt',
    url: HUMBOLDT_DISCLOSURE_URL,
    selectQueries: (initial) => {
      const targetEntities = initial.entities.filter((e) =>
        /^(?:school\s+districts|special\s+districts)$/iu.test(e.text),
      );
      if (targetEntities.length > 0) {
        return targetEntities.map((entity) => ({ entity, agency: ALL_OPTION }));
      }
      // Fallback if entity labels change: query school & special district agencies directly.
      return initial.agencies
        .filter(
          (ag) =>
            ag.value !== '0' &&
            /\b(?:school|unified|union|elementary|high|college|education|water|fire|community\s+services|sanitary|harbor|recreation|park|resort\s+improvement|healthcare|hospital)\b/iu.test(
              ag.text,
            ),
        )
        .map((agency) => ({ entity: ALL_OPTION, agency }));
    },
    ...(opts.maxPagesPerQuery !== undefined ? { maxPagesPerQuery: opts.maxPagesPerQuery } : {}),
  });
}
