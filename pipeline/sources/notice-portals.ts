// Public-notice portal clients wiring the Column national full-text feed, ASPX press-association
// search lists, and state JSON search endpoints into `statutory-notices.ts`.
//
// Operational rules enforced here:
// - Column feed (`api.column.us`): every search word must appear in the notice text, so use short
//   queries with full state names and pageSize=1000; flag texts >= 8,950 chars as truncated
//   (Column cuts text at 9,000 characters).
// - ASPX press-list portals (`GridView1`): use `rdoType=EXACT` for multi-word phrases (avoiding
//   false hits like Georgia probate notices on AND queries), and read ONLY search list rows —
//   never open individual detail pages.
// - Notices only add or confirm facts; failed or empty reads never remove previously saved data.
import { createHash } from 'node:crypto';
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { DataBucket } from '../lib/bucket.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import type { ParsedListingRow } from './census-gus.ts';
import {
  extractCoSchoolBoardCancellationNotice,
  extractCountyElectionNoticeHolders,
  extractGaQualifyingFeeNotice,
  extractMnTownshipFilingNotice,
  extractNyFireDistrictNotice,
  extractNyVillageNotice,
  extractPaTaxCollectorVacancyNotice,
  extractStatutoryNoticeOfficials,
  extractUtahCancelledElectionNotice,
  extractVacancyOrSpecialElectionNotice,
  extractWisconsinNoncandidacyNotices,
  extractWisconsinTypeANotices,
  findStatutoryNoticePortalByUrl,
  matchMnTownshipFilingNotice,
  mergeMnTownshipFilingNoticePair,
  mnTownshipMarchElectionDate,
  mnTownshipMarchFilingWindow,
  stripNoticePii,
} from './statutory-notices.ts';
import type {
  CoSchoolCancellationResult,
  CountyElectionNoticeHeld,
  CountyElectionNoticeHolder,
  ExtractStatutoryNoticeOptions,
  ExtractStatutoryNoticeResult,
  GaQualifyingFeeNotice,
  MatchedMnTownshipFilingNotice,
  MnTownshipCensusUnit,
  MnTownshipFilingNotice,
  NyFireDistrictNotice,
  NyVillageNotice,
  PaTaxCollectorVacancyNotice,
  StatutoryNoticeInput,
  StatutoryNoticePortalId,
  UtahCancelledElectionResult,
  VacancyOrSpecialElectionNotice,
  WisconsinNoncandidacyNotice,
  WisconsinTypeANotice,
} from './statutory-notices.ts';

export const SOURCE_IDS = ['statutory-notices'] as const;

export const COLUMN_SEARCH_URL = 'https://api.column.us/v1/column/default/search/public-notices';
export const COLUMN_DEFAULT_PAGE_SIZE = 1000;
export const COLUMN_TEXT_TRUNCATION_THRESHOLD = 8950;
export const COLUMN_MAX_PAGES = 10;

export type ColumnQuerySpec = {
  readonly id: string;
  readonly words: string;
  readonly stateName: string;
  readonly stateCode: string;
  readonly purpose: string;
  readonly season: string;
};

/**
 * Builds the two Missouri Column filing-notice search queries for an April municipal election date
 * (for example `'april 6, 2027'`). Running both catches notices using "candidacy" as well as
 * township and municipal notices that print "filing" alongside the election date.
 */
export function buildMoFilingColumnQueries(
  electionDateLabel = 'april 6, 2027',
): readonly ColumnQuerySpec[] {
  const cleanedDate = electionDateLabel.trim().replace(/\s+/gu, ' ');
  return [
    {
      id: 'mo-candidacy',
      words: 'candidacy',
      stateName: 'Missouri',
      stateCode: 'MO',
      purpose: 'seats up, filing fees, and filing details for April election',
      season: '15 Nov to 20 Jan',
    },
    {
      id: 'mo-filing-date',
      words: `filing ${cleanedDate}`,
      stateName: 'Missouri',
      stateCode: 'MO',
      purpose: 'filing notices naming the April election date without the word candidacy',
      season: '15 Nov to 20 Jan',
    },
  ];
}

/**
 * Builds the seasonal Column search queries for Missouri and Arkansas county election notices
 * that list unopposed local board members and municipal officials.
 */
export function buildMoArCountyElectionColumnQueries(): readonly ColumnQuerySpec[] {
  return [
    {
      id: 'mo-county-election-notices',
      words: 'notice of election',
      stateName: 'Missouri',
      stateCode: 'MO',
      purpose: 'county sample ballots and municipal notices naming unopposed board members',
      season: '1 Dec to 15 Apr',
    },
    {
      id: 'ar-unopposed-candidates',
      words: 'unopposed candidates',
      stateName: 'Arkansas',
      stateCode: 'AR',
      purpose: 'county election notices listing unopposed local council and county officers',
      season: '15 Sep to 10 Nov',
    },
  ];
}

/**
 * Safely trims the incomplete trailing fragment of a notice whose text hit Column's 9,000-char
 * truncation cap so downstream extractors never emit half-parsed or garbled trailing names.
 */
export function trimTruncatedNoticeTail(
  body: string,
  textTruncated: boolean,
): { readonly text: string; readonly trimmedChars: number } {
  if (!textTruncated) {
    return { text: body, trimmedChars: 0 };
  }
  const trimmedRaw = body.trimEnd();
  if (trimmedRaw.length === 0) {
    return { text: '', trimmedChars: 0 };
  }
  const lastNewline = trimmedRaw.lastIndexOf('\n');
  if (lastNewline > trimmedRaw.length * 0.5) {
    const safe = trimmedRaw.slice(0, lastNewline).trimEnd();
    return { text: safe, trimmedChars: trimmedRaw.length - safe.length };
  }
  const lastPunct = Math.max(
    trimmedRaw.lastIndexOf('. '),
    trimmedRaw.lastIndexOf('; '),
    trimmedRaw.lastIndexOf('.\t'),
  );
  if (lastPunct > trimmedRaw.length * 0.5) {
    const safe = trimmedRaw.slice(0, lastPunct + 1).trimEnd();
    return { text: safe, trimmedChars: trimmedRaw.length - safe.length };
  }
  const lastSpace = trimmedRaw.lastIndexOf(' ');
  const safe = lastSpace > 0 ? trimmedRaw.slice(0, lastSpace).trimEnd() : '';
  return { text: safe, trimmedChars: trimmedRaw.length - safe.length };
}

/** Weekly Pennsylvania ASPX public-notice vacancy search phrases (`www.publicnoticepa.com`). */
export const PA_WEEKLY_VACANCY_QUERIES: readonly {
  readonly id: string;
  readonly query: string;
  readonly matchType: 'EXACT';
  readonly portalId: 'pa-public-notices';
  readonly cadence: 'weekly';
  readonly purpose: string;
}[] = Object.freeze([
  {
    id: 'pa-notice-of-vacancy',
    query: 'notice of vacancy',
    matchType: 'EXACT',
    portalId: 'pa-public-notices',
    cadence: 'weekly',
    purpose: 'municipal and township elected seat vacancies',
  },
  {
    id: 'pa-tax-collector-vacancy',
    query: 'tax collector',
    matchType: 'EXACT',
    portalId: 'pa-public-notices',
    cadence: 'weekly',
    purpose: 'elected municipal and township tax collector offices filled by appointment',
  },
]);

/** Checked seasonal Column queries covering WI, NY, MO, MN, and ID. */
export const COLUMN_STANDARD_QUERIES: readonly ColumnQuerySpec[] = Object.freeze([
  {
    id: 'wi-type-a-incumbents',
    words: 'incumbents',
    stateName: 'Wisconsin',
    stateCode: 'WI',
    purpose: 'holders of seats up in April spring election',
    season: '15 Oct to 31 Dec',
  },
  {
    id: 'wi-caucus',
    words: 'caucus',
    stateName: 'Wisconsin',
    stateCode: 'WI',
    purpose: 'town and village caucus date',
    season: '1 Dec to 21 Jan',
  },
  {
    id: 'ny-fire-districts',
    words: 'fire district annual election commissioner',
    stateName: 'New York',
    stateCode: 'NY',
    purpose: 'fire district seats, terms, ballot access, filing deadline',
    season: '20 Oct to 31 Dec',
  },
  {
    id: 'ny-villages-offices',
    words: 'village election offices to be filled',
    stateName: 'New York',
    stateCode: 'NY',
    purpose: 'village seats and terms for March election',
    season: '1 Oct to 15 Mar',
  },
  {
    id: 'ny-villages-march',
    words: 'village election march trustee',
    stateName: 'New York',
    stateCode: 'NY',
    purpose: 'village seats and terms for March election (alternate phrasing)',
    season: '1 Oct to 15 Mar',
  },
  {
    id: 'mo-candidacy',
    words: 'candidacy',
    stateName: 'Missouri',
    stateCode: 'MO',
    purpose: 'seats up and filing details for April election',
    season: '20 Nov to 5 Jan',
  },
  {
    id: 'mn-township-candidacy',
    words: 'township candidacy',
    stateName: 'Minnesota',
    stateCode: 'MN',
    purpose: 'full Minnesota March township filing notices (seats up, terms, filing window)',
    season: '1 Dec to 15 Jan',
  },
  {
    id: 'mn-township-filing',
    words: 'township filing',
    stateName: 'Minnesota',
    stateCode: 'MN',
    purpose: 'full Minnesota March township filing notices without the word candidacy',
    season: '1 Dec to 15 Jan',
  },
  {
    id: 'id-election-calendar',
    words: 'election calendar',
    stateName: 'Idaho',
    stateCode: 'ID',
    purpose: 'county taxing-district election calendars',
    season: 'Nov to Jan',
  },
]);

/** Returns the standard Minnesota township Column queries (`mn-township-candidacy` and `mn-township-filing`). */
export function buildMnTownshipColumnQueries(): readonly ColumnQuerySpec[] {
  return COLUMN_STANDARD_QUERIES.filter((query) => query.stateCode === 'MN');
}

export type ColumnSearchBody = {
  readonly search: string;
  readonly allFilters: readonly Record<string, unknown>[];
  readonly noneFilters: readonly Record<string, unknown>[];
  readonly sort: readonly { readonly publishedtimestamp: 'desc' | 'asc' }[];
  readonly pageSize: number;
  readonly current: number;
  readonly isDemo: false;
};

/** Builds a Column API search JSON request body. Every word in `words` must appear in the notice. */
export function buildColumnSearchBody(params: {
  readonly words: string;
  readonly stateName?: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly page?: number;
  readonly pageSize?: number;
}): ColumnSearchBody {
  const allFilters: Record<string, unknown>[] = [
    { publishedtimestamp: { from: Math.trunc(params.startMs), to: Math.trunc(params.endMs) } },
  ];
  if (params.stateName && params.stateName.trim() !== '') {
    allFilters.push({ state: [params.stateName.trim()] });
  }
  return {
    search: params.words.trim(),
    allFilters,
    noneFilters: [],
    sort: [{ publishedtimestamp: 'desc' }],
    pageSize: Math.min(1000, Math.max(1, params.pageSize ?? COLUMN_DEFAULT_PAGE_SIZE)),
    current: Math.max(1, params.page ?? 1),
    isDemo: false,
  };
}

const STATE_NAME_TO_CODE: Readonly<Record<string, string>> = Object.freeze({
  alabama: 'AL',
  alaska: 'AK',
  arizona: 'AZ',
  arkansas: 'AR',
  california: 'CA',
  colorado: 'CO',
  connecticut: 'CT',
  delaware: 'DE',
  'district of columbia': 'DC',
  florida: 'FL',
  georgia: 'GA',
  hawaii: 'HI',
  idaho: 'ID',
  illinois: 'IL',
  indiana: 'IN',
  iowa: 'IA',
  kansas: 'KS',
  kentucky: 'KY',
  louisiana: 'LA',
  maine: 'ME',
  maryland: 'MD',
  massachusetts: 'MA',
  michigan: 'MI',
  minnesota: 'MN',
  mississippi: 'MS',
  missouri: 'MO',
  montana: 'MT',
  nebraska: 'NE',
  nevada: 'NV',
  'new hampshire': 'NH',
  'new jersey': 'NJ',
  'new mexico': 'NM',
  'new york': 'NY',
  'north carolina': 'NC',
  'north dakota': 'ND',
  ohio: 'OH',
  oklahoma: 'OK',
  oregon: 'OR',
  pennsylvania: 'PA',
  'rhode island': 'RI',
  'south carolina': 'SC',
  'south dakota': 'SD',
  tennessee: 'TN',
  texas: 'TX',
  utah: 'UT',
  vermont: 'VT',
  virginia: 'VA',
  washington: 'WA',
  'west virginia': 'WV',
  wisconsin: 'WI',
  wyoming: 'WY',
});

const ColumnHitSchema = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  noticeId: z.union([z.string(), z.number()]).optional(),
  title: z.string().nullish(),
  headline: z.string().nullish(),
  noticetype: z.string().nullish(),
  text: z.string().nullish(),
  content: z.string().nullish(),
  state: z.string().nullish(),
  county: z.string().nullish(),
  newspaper: z.string().nullish(),
  newspapername: z.string().nullish(),
  newspaperName: z.string().nullish(),
  publisher: z.string().nullish(),
  url: z.string().nullish(),
  pdfurl: z.string().nullish(),
  publishedtimestamp: z.union([z.number(), z.string()]).nullish(),
  publishedDate: z.string().nullish(),
});

const ColumnPageMetaSchema = z.object({
  current: z.number().int().positive().optional(),
  total_pages: z.number().int().nonnegative().optional(),
  total_results: z.number().int().nonnegative().optional(),
  size: z.number().int().positive().optional(),
});

export type NormalizedPortalNotice = StatutoryNoticeInput & {
  readonly newspaper: string | null;
  readonly noticeType?: string | null;
  /** True when the feed text hits Column's 9,000-character truncation limit. */
  readonly textTruncated: boolean;
};

function toStateCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^[A-Za-z]{2}$/.test(trimmed)) return trimmed.toUpperCase();
  return STATE_NAME_TO_CODE[trimmed.toLowerCase()] ?? null;
}

function toIsoDate(
  timestamp: number | string | null | undefined,
  fallbackDate?: string | null,
): string | null {
  if (typeof fallbackDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(fallbackDate.trim())) {
    return fallbackDate.trim().slice(0, 10);
  }
  if (typeof timestamp === 'number' && Number.isFinite(timestamp)) {
    const ms = timestamp < 1e12 ? timestamp * 1000 : timestamp;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  if (typeof timestamp === 'string' && /^\d+$/.test(timestamp.trim())) {
    const num = Number(timestamp.trim());
    const ms = num < 1e12 ? num * 1000 : num;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  return null;
}

/**
 * Parses a Column API search JSON payload into normalized `NormalizedPortalNotice` records,
 * flagging notices whose text is truncated at Column's 9,000-character cap.
 */
export function parseColumnSearchResponse(payload: unknown): {
  readonly total: number;
  readonly totalPages: number;
  readonly notices: readonly NormalizedPortalNotice[];
  readonly truncatedCount: number;
} {
  if (payload === null || typeof payload !== 'object') {
    return { total: 0, totalPages: 0, notices: [], truncatedCount: 0 };
  }
  const obj = payload as Record<string, unknown>;
  const rawList = Array.isArray(obj['results'])
    ? obj['results']
    : Array.isArray(obj['notices'])
      ? obj['notices']
      : Array.isArray(obj['data'])
        ? obj['data']
        : [];
  const pageMeta = ColumnPageMetaSchema.safeParse(obj['page']);
  const total =
    pageMeta.success && pageMeta.data.total_results !== undefined
      ? pageMeta.data.total_results
      : typeof obj['total'] === 'number'
        ? obj['total']
        : typeof obj['totalResults'] === 'number'
          ? obj['totalResults']
          : rawList.length;
  const totalPages =
    pageMeta.success && pageMeta.data.total_pages !== undefined
      ? pageMeta.data.total_pages
      : rawList.length > 0
        ? 1
        : 0;

  const notices: NormalizedPortalNotice[] = [];
  let truncatedCount = 0;

  for (const item of rawList) {
    const parsed = ColumnHitSchema.safeParse(item);
    if (!parsed.success) continue;
    const hit = parsed.data;
    const body = (hit.text ?? hit.content ?? '').trim();
    if (body === '') continue;
    const textTruncated = body.length >= COLUMN_TEXT_TRUNCATION_THRESHOLD;
    if (textTruncated) truncatedCount += 1;

    const stateCode = toStateCode(hit.state);
    const title = (hit.title ?? hit.headline ?? body.slice(0, 120).split('\n')[0] ?? '').trim();
    const publishedDate = toIsoDate(hit.publishedtimestamp, hit.publishedDate);
    const url = hit.url?.trim() || hit.pdfurl?.trim() || null;
    const portalId: StatutoryNoticePortalId | null =
      url !== null ? (findStatutoryNoticePortalByUrl(url)?.id ?? null) : null;
    const newspaper =
      (hit.newspaper ?? hit.newspapername ?? hit.newspaperName ?? hit.publisher)?.trim() || null;
    const noticeType = hit.noticetype?.trim() || null;

    notices.push({
      portalId,
      noticeId:
        hit.id !== undefined
          ? String(hit.id)
          : hit.noticeId !== undefined
            ? String(hit.noticeId)
            : null,
      url,
      title,
      body,
      entityName: title.slice(0, 120),
      state: stateCode,
      county: hit.county?.trim() || null,
      publishedDate,
      newspaper,
      ...(noticeType !== null ? { noticeType } : {}),
      textTruncated,
    });
  }

  return { total, totalPages, notices, truncatedCount };
}

export type ColumnFetchDeps = {
  readonly fetcher: Fetcher;
  readonly bucket: DataBucket;
};

export type FetchColumnNoticesOptions = {
  readonly words: string;
  readonly stateName?: string;
  readonly stateCode?: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly pageSize?: number;
  readonly maxPages?: number;
  readonly endpointUrl?: string;
};

export type FetchColumnNoticesResult =
  | {
      readonly ok: true;
      readonly notices: readonly NormalizedPortalNotice[];
      readonly pagesFetched: number;
      readonly totalReported: number;
      readonly truncatedCount: number;
    }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly status: number | null;
      readonly pagesFetched: number;
    };

/**
 * Queries the Column public-notice search API via the pipeline fetcher and returns all parsed
 * notices across pages up to `maxPages`. Failed reads return `{ ok: false }` without throwing so
 * callers can preserve last-good stored facts.
 */
export async function fetchColumnNotices(
  deps: ColumnFetchDeps,
  opts: FetchColumnNoticesOptions,
): Promise<FetchColumnNoticesResult> {
  const endpointUrl = opts.endpointUrl ?? COLUMN_SEARCH_URL;
  const pageSize = Math.min(1000, Math.max(1, opts.pageSize ?? COLUMN_DEFAULT_PAGE_SIZE));
  const maxPages = Math.min(COLUMN_MAX_PAGES, Math.max(1, opts.maxPages ?? COLUMN_MAX_PAGES));

  const notices: NormalizedPortalNotice[] = [];
  let pagesFetched = 0;
  let totalReported = 0;
  let truncatedCount = 0;

  for (let page = 1; page <= maxPages; page += 1) {
    const requestBody = buildColumnSearchBody({
      words: opts.words,
      ...(opts.stateName !== undefined ? { stateName: opts.stateName } : {}),
      startMs: opts.startMs,
      endMs: opts.endMs,
      page,
      pageSize,
    });
    const encoded = new Uint8Array(Buffer.from(JSON.stringify(requestBody), 'utf8'));
    const fetched = await deps.fetcher.fetch({
      url: endpointUrl,
      class: 'adapter',
      method: 'POST',
      body: encoded,
      ...(opts.stateCode !== undefined ? { state: opts.stateCode } : {}),
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      expectedKind: 'json',
    });

    if (fetched.kind !== 'ok') {
      const status =
        fetched.kind === 'error' || fetched.kind === 'challenge' ? fetched.status : null;
      const reason =
        fetched.kind === 'not_modified'
          ? 'not_modified'
          : fetched.kind === 'challenge'
            ? 'challenge'
            : fetched.reason;
      return { ok: false, reason, status, pagesFetched };
    }

    const bytes = await deps.bucket.getBytes(fetched.cacheKey);
    if (bytes === null) {
      return { ok: false, reason: 'cache_missing', status: fetched.status, pagesFetched };
    }

    let payload: unknown;
    try {
      payload = JSON.parse(Buffer.from(bytes).toString('utf8'));
    } catch {
      return { ok: false, reason: 'invalid_json', status: fetched.status, pagesFetched };
    }

    const parsed = parseColumnSearchResponse(payload);
    pagesFetched += 1;
    totalReported = Math.max(totalReported, parsed.total);
    truncatedCount += parsed.truncatedCount;
    notices.push(...parsed.notices);

    if (parsed.totalPages <= page || parsed.notices.length === 0) {
      break;
    }
  }

  return {
    ok: true,
    notices,
    pagesFetched,
    totalReported,
    truncatedCount,
  };
}

// --- ASPX Press-List Portal Helpers --------------------------------------------------------------

const ASPX_PREFIX = 'ctl00$ContentPlaceHolder1$as1$';
const ASPX_GRID_PREFIX = 'ctl00$ContentPlaceHolder1$WSExtendedGridNP1$GridView1$ctl01$';

/** Extracts hidden, text, and checked radio `<input>` fields from an ASPX search page. */
export function extractAspxFormFields(html: string): Record<string, string> {
  const $ = load(html);
  const fields: Record<string, string> = {};
  $('input[name]').each((_, el) => {
    const name = $(el).attr('name');
    if (!name) return;
    const type = ($(el).attr('type') ?? 'text').toLowerCase();
    const value = $(el).attr('value') ?? '';
    if (
      type === 'hidden' ||
      type === 'text' ||
      (type === 'radio' && $(el).attr('checked') !== undefined)
    ) {
      fields[name] = value;
    }
  });
  return fields;
}

/**
 * Builds POST form fields for an ASPX statewide press-association search portal.
 * Defaults to `EXACT` when `query` contains spaces so phrases like `"qualifying fee"` do not
 * return unrelated probate/estate notices.
 */
export function buildAspxSearchForm(
  baseFields: Readonly<Record<string, string>>,
  opts: {
    readonly query: string;
    readonly matchType?: 'EXACT' | 'AND' | 'OR';
    readonly days?: number;
    readonly dateRange?: readonly [from: string, to: string];
  },
): URLSearchParams {
  const matchType = opts.matchType ?? (opts.query.trim().includes(' ') ? 'EXACT' : 'AND');
  const form: Record<string, string> = {
    ...baseFields,
    [`${ASPX_PREFIX}txtSearch`]: opts.query.trim(),
    [`${ASPX_PREFIX}rdoType`]: matchType,
    [`${ASPX_PREFIX}btnGo`]: '',
  };
  if (opts.dateRange) {
    form[`${ASPX_PREFIX}dateRange`] = 'rbRange';
    form[`${ASPX_PREFIX}txtDateFrom`] = opts.dateRange[0];
    form[`${ASPX_PREFIX}txtDateTo`] = opts.dateRange[1];
  } else {
    form[`${ASPX_PREFIX}dateRange`] = 'rbLastNumDays';
    form[`${ASPX_PREFIX}txtLastNumDays`] = String(opts.days ?? 30);
  }
  return new URLSearchParams(form);
}

/** Builds the ASPX postback form to switch a GridView result list to 50 rows per page. */
export function buildAspxPerPageForm(
  baseFields: Readonly<Record<string, string>>,
  perPage = 50,
): URLSearchParams {
  return new URLSearchParams({
    ...baseFields,
    __EVENTTARGET: `${ASPX_GRID_PREFIX}ddlPerPage`,
    __EVENTARGUMENT: '',
    [`${ASPX_GRID_PREFIX}ddlPerPage`]: String(perPage),
  });
}

/**
 * Resolves the session-scoped ASPX form action URL (e.g. `Search.aspx`) from the HTML `<form>`
 * element so follow-up search and pagination posts never fall back to `default.aspx`.
 */
export function extractAspxFormAction(html: string, currentUrl: string): string {
  const $ = load(html);
  const action = $('form[action]').first().attr('action')?.trim();
  if (!action) return currentUrl;
  try {
    return new URL(action, currentUrl).toString();
  } catch {
    return currentUrl;
  }
}

/**
 * Builds the ASPX postback form to step to the next page of a GridView result list.
 * Supports either an explicit Next link event target or numeric `Page$<n>` postbacks.
 */
export function buildAspxNextPageForm(
  baseFields: Readonly<Record<string, string>>,
  nextPageNumber: number,
  eventTarget = `${ASPX_GRID_PREFIX}lbNext`,
): URLSearchParams {
  const usePageArg = !eventTarget.endsWith('lbNext') && !eventTarget.endsWith('btnNext');
  return new URLSearchParams({
    ...baseFields,
    __EVENTTARGET: eventTarget,
    __EVENTARGUMENT: usePageArg ? `Page$${String(nextPageNumber)}` : '',
  });
}

// --- Colorado Press Association Cancelled District Election Reader -------------------------------

export const CO_PUBLIC_NOTICE_URL = 'https://www.publicnoticecolorado.com/';
export const CO_CANCELLED_ELECTION_QUERY = 'cancellation of regular election';

const CO_BID_RE = /\b(?:business\s+improvement\s+dist(?:r?ict)?|b\.i\.d\.)\b/iu;
const CO_NOTICE_LEAD_RE =
  /^.*?\b(?:notice\s+of\s+)?cancell?(?:ation|ed)\s+of\s+(?:regular\s+)?election(?:\s+and\s+certified\s+statement\s+of\s+results)?(?:\s+by\s+the\s+designated\s+election\s+official)?(?:\s+(?:for|of)\s+(?:the\s+)?)?/iu;
const CO_DISTRICT_NAME_RE =
  /\b([0-9A-Z][A-Za-z0-9&.,'’/ -]{1,100}?(?:Metropolitan|Metro\.?|Fire\s+Protection|Water\s+and\s+Sanitation|Water\s*&\s*Sanitation|Water|Sanitation|Park\s+and\s+Recreation|Park\s*&\s*Recreation|Hospital|Health\s+Service|Ambulance|Library|Cemetery|Conservancy|Conservation)\s+Dist(?:r?ict)?\.?(?:\s+(?:Nos?\.?|#)?\s*\d+[A-Za-z]?(?:\s*(?:,|and|&|-)\s*\d+[A-Za-z]?)*)?)\b/u;

export type CoCancelledDistrictElection = {
  readonly districtName: string;
  readonly normalizedName: string;
  readonly electionYear: number | null;
  readonly publishedDate: string | null;
  readonly newspaper: string;
  readonly noticeId: string | null;
  readonly quote: string;
};

/** Normalizes abbreviated Colorado special-district spellings (`Metro. Dist. #4` -> `metropolitan district 4`). */
export function normalizeCoCancelledDistrictName(raw: string): string {
  return raw
    .replace(/\bMetro\.?\s+Dist\.?\b/giu, 'Metropolitan District')
    .replace(/\bDist\.?\b/giu, 'District')
    .replace(/\bNos?\.?\s+(?=\d)/giu, '')
    .replace(/#/gu, ' ')
    .replace(/[.,]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Extracts a Colorado special-district cancelled-election record from a single GridView1 search
 * preview row without opening CAPTCHA-gated detail pages. Excludes Business Improvement Districts
 * and any preview carrying personal contact data.
 */
export function parseCoCancelledElectionNotice(
  row: AspxGridNoticeRow,
): CoCancelledDistrictElection | null {
  const preview = row.previewText.trim();
  if (preview === '' || CO_BID_RE.test(preview)) return null;
  if (!/\bcancell?(?:ed|ation)\b/iu.test(preview)) return null;
  const afterLead = preview.replace(CO_NOTICE_LEAD_RE, '').trim();
  const match = CO_DISTRICT_NAME_RE.exec(afterLead) ?? CO_DISTRICT_NAME_RE.exec(preview);
  const rawDistrict = match?.[1]?.replace(/\s+/gu, ' ').trim();
  if (!rawDistrict || CO_BID_RE.test(rawDistrict)) return null;
  const yearMatch =
    /\bMay\s+\d{1,2},?\s+(20\d{2})\b/iu.exec(preview) ??
    /\b(20\d{2})\b/u.exec(row.publishedDate ?? '');
  const electionYear = yearMatch?.[1] !== undefined ? Number(yearMatch[1]) : null;
  const quote = preview.slice(0, 300);
  if (looksPersonal(rawDistrict) || looksPersonal(quote)) return null;
  return {
    districtName: rawDistrict,
    normalizedName: normalizeCoCancelledDistrictName(rawDistrict),
    electionYear,
    publishedDate: row.publishedDate,
    newspaper: row.newspaper,
    noticeId: row.noticeId,
    quote,
  };
}

export type FetchCoCancelledNoticesOptions = {
  readonly dateRange: readonly [from: string, to: string];
  readonly query?: string;
  readonly perPage?: number;
  readonly maxPages?: number;
  readonly portalUrl?: string;
};

export type FetchCoCancelledNoticesResult =
  | {
      readonly ok: true;
      readonly notices: readonly CoCancelledDistrictElection[];
      readonly rawRowCount: number;
      readonly pagesFetched: number;
      readonly totalPages: number;
    }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly status: number | null;
      readonly pagesFetched: number;
    };

/**
 * Queries `publicnoticecolorado.com` using the ASPX session search form (`EXACT` match on
 * `"cancellation of regular election"`), switches to 50 rows/page, and steps through GridView1
 * pages via Next postbacks — strictly reading list previews only and never opening `Details.aspx`.
 */
export async function fetchCoCancelledDistrictNotices(
  deps: ColumnFetchDeps,
  opts: FetchCoCancelledNoticesOptions,
): Promise<FetchCoCancelledNoticesResult> {
  const portalUrl = opts.portalUrl ?? CO_PUBLIC_NOTICE_URL;
  const query = opts.query ?? CO_CANCELLED_ELECTION_QUERY;
  const perPage = opts.perPage ?? 50;
  const maxPages = Math.max(1, opts.maxPages ?? 25);

  const loadHtml = async (
    url: string,
    method: 'GET' | 'POST',
    form?: URLSearchParams,
  ): Promise<
    | { readonly ok: true; readonly html: string; readonly finalUrl: string }
    | { readonly ok: false; readonly reason: string; readonly status: number | null }
  > => {
    const fetched = await deps.fetcher.fetch({
      url,
      class: 'adapter',
      state: 'CO',
      method,
      ...(form !== undefined
        ? {
            body: new Uint8Array(Buffer.from(form.toString(), 'utf8')),
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          }
        : {}),
      expectedKind: 'html',
    });
    if (fetched.kind !== 'ok') {
      const status =
        fetched.kind === 'error' || fetched.kind === 'challenge' ? fetched.status : null;
      const reason =
        fetched.kind === 'not_modified'
          ? 'not_modified'
          : fetched.kind === 'challenge'
            ? 'challenge'
            : fetched.reason;
      return { ok: false, reason, status };
    }
    const bytes = await deps.bucket.getBytes(fetched.cacheKey);
    if (bytes === null) {
      return { ok: false, reason: 'cache_missing', status: fetched.status };
    }
    return {
      ok: true,
      html: Buffer.from(bytes).toString('utf8'),
      finalUrl: fetched.finalUrl,
    };
  };

  // Step 1: GET portal entry page to establish session URL and extract ViewState/form fields.
  const initial = await loadHtml(portalUrl, 'GET');
  if (!initial.ok) {
    return { ok: false, reason: initial.reason, status: initial.status, pagesFetched: 0 };
  }
  const initialFields = extractAspxFormFields(initial.html);
  const searchUrl = extractAspxFormAction(initial.html, initial.finalUrl);

  // Step 2: POST exact-phrase date-range search to session Search.aspx.
  const searchForm = buildAspxSearchForm(initialFields, {
    query,
    matchType: 'EXACT',
    dateRange: opts.dateRange,
  });
  let pageRes = await loadHtml(searchUrl, 'POST', searchForm);
  if (!pageRes.ok) {
    return { ok: false, reason: pageRes.reason, status: pageRes.status, pagesFetched: 0 };
  }
  if (!pageRes.html.includes('GridView1')) {
    return { ok: false, reason: 'missing_result_grid', status: 200, pagesFetched: 0 };
  }

  // Step 3: Switch result grid to 50 rows/page when more than 1 page or perPage requested.
  const postSearchFields = extractAspxFormFields(pageRes.html);
  const gridActionUrl = extractAspxFormAction(pageRes.html, pageRes.finalUrl);
  if (perPage > 0 && pageRes.html.includes('ddlPerPage')) {
    const sizedRes = await loadHtml(
      gridActionUrl,
      'POST',
      buildAspxPerPageForm(postSearchFields, perPage),
    );
    if (sizedRes.ok && sizedRes.html.includes('GridView1')) {
      pageRes = sizedRes;
    }
  }

  const notices: CoCancelledDistrictElection[] = [];
  const seenKey = new Set<string>();
  let rawRowCount = 0;
  let pagesFetched = 0;
  let totalPages = 1;

  for (let pageNum = 1; pageNum <= maxPages; pageNum += 1) {
    if (!pageRes.html.includes('GridView1')) {
      return { ok: false, reason: 'missing_result_grid', status: 200, pagesFetched };
    }
    const grid = parseAspxGridRows(pageRes.html);
    pagesFetched += 1;
    totalPages = Math.max(totalPages, grid.totalPages);
    rawRowCount += grid.rows.length;

    for (const row of grid.rows) {
      const parsed = parseCoCancelledElectionNotice(row);
      if (parsed === null) continue;
      const dedup = `${parsed.normalizedName}|${String(parsed.electionYear ?? '')}|${parsed.noticeId ?? parsed.publishedDate ?? ''}`;
      if (seenKey.has(dedup)) continue;
      seenKey.add(dedup);
      notices.push(parsed);
    }

    if (pageNum >= grid.totalPages || grid.rows.length === 0 || pageNum >= maxPages) {
      break;
    }

    const nextFields = extractAspxFormFields(pageRes.html);
    const nextUrl = extractAspxFormAction(pageRes.html, pageRes.finalUrl);
    const nextRes = await loadHtml(nextUrl, 'POST', buildAspxNextPageForm(nextFields, pageNum + 1));
    if (!nextRes.ok) {
      return { ok: false, reason: nextRes.reason, status: nextRes.status, pagesFetched };
    }
    pageRes = nextRes;
  }

  return {
    ok: true,
    notices,
    rawRowCount,
    pagesFetched,
    totalPages,
  };
}

export type AspxGridNoticeRow = {
  readonly newspaper: string;
  readonly publishedDateRaw: string;
  readonly publishedDate: string | null;
  readonly previewText: string;
  readonly noticeId: string | null;
};

const ASPX_DATE_RE =
  /((?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,\s+([A-Z][a-z]+)\s+(\d{1,2}),\s+(\d{4}))/u;

const MONTH_MAP: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
});

/**
 * Parses search result rows directly from the ASPX `GridView1` results HTML.
 * Never loads individual `Details.aspx` notice pages.
 */
export function parseAspxGridRows(html: string): {
  readonly totalPages: number;
  readonly rows: readonly AspxGridNoticeRow[];
} {
  const pagesMatch = /of\s+(\d+)\s+Pages/i.exec(html);
  const gridIdx = html.indexOf('GridView1');
  if (gridIdx === -1) {
    return { totalPages: 0, rows: [] };
  }
  const ids = [...html.matchAll(/Details\.aspx\?SID=[^&"']*&(?:amp;)?ID=(\d+)/gi)].map(
    (m) => m[1] ?? null,
  );
  const gridSlice = html
    .slice(gridIdx)
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '');
  const text = load(`<div>${gridSlice}</div>`)
    .root()
    .text()
    .replace(/\u00a0/g, ' ');
  const normalized = text
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line !== '')
    .join('\n');

  const blocks = normalized.split(/click 'view' to open the full text\./i);
  const rows: AspxGridNoticeRow[] = [];
  for (let i = 0; i < blocks.length - 1; i += 1) {
    const block = blocks[i] ?? '';
    const dateMatch = ASPX_DATE_RE.exec(block);
    if (dateMatch === null) continue;
    const beforeLines = block
      .slice(0, dateMatch.index)
      .trim()
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const newspaper = beforeLines[beforeLines.length - 1] ?? '';
    const previewText = block
      .slice(dateMatch.index + dateMatch[0].length)
      .replace(/\s+/gu, ' ')
      .trim();
    const month = MONTH_MAP[(dateMatch[2] ?? '').toLowerCase()];
    const yearStr = dateMatch[4];
    const publishedDate =
      month !== undefined && yearStr !== undefined
        ? `${yearStr}-${month}-${String(Number(dateMatch[3])).padStart(2, '0')}`
        : null;
    rows.push({
      newspaper,
      publishedDateRaw: dateMatch[1] ?? '',
      publishedDate,
      previewText,
      noticeId: ids[i] ?? null,
    });
  }

  const totalPages = pagesMatch !== null ? Number(pagesMatch[1]) : rows.length > 0 ? 1 : 0;
  return { totalPages, rows };
}

// --- Utah Public Notice Website (PMN) Cancelled-Election Search & Notice Reader -----------------

export const UTAH_PMN_SEARCH_URL = 'https://www.utah.gov/pmn/search.html';
export const UTAH_PMN_ORIGIN = 'https://www.utah.gov';

export type UtahPmnCancellationQuerySpec = {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  readonly purpose: string;
};

/**
 * The five verified Utah Public Notice Website (PMN) search queries that surface cancelled-vote
 * notices naming unopposed winners under Utah Code 20A-1-206 across towns, cities, and special
 * districts.
 */
export const UTAH_PMN_CANCELLATION_QUERIES: readonly UtahPmnCancellationQuerySpec[] = Object.freeze(
  [
    {
      id: 'ut-pmn-title-election-text-cancel',
      title: 'election',
      text: 'cancel',
      purpose: 'election notices whose body announces cancellation',
    },
    {
      id: 'ut-pmn-title-cancel-text-election',
      title: 'cancel',
      text: 'election',
      purpose: 'cancellation notices referencing a municipal or district election',
    },
    {
      id: 'ut-pmn-text-unopposed',
      title: '',
      text: 'unopposed',
      purpose: 'unopposed candidate declarations without a ballot',
    },
    {
      id: 'ut-pmn-text-20a-1-206',
      title: '',
      text: '20A-1-206',
      purpose: 'notices citing Utah Code 20A-1-206 election cancellation authority',
    },
    {
      id: 'ut-pmn-text-considered-elected',
      title: '',
      text: 'considered elected',
      purpose: 'statutory notices declaring unopposed filers considered elected',
    },
  ],
);

export type UtahPmnSearchRequest = {
  readonly queryId: string;
  readonly electionYear: number;
  readonly title: string;
  readonly text: string;
  readonly dateFrom: string;
  readonly dateTo: string;
  readonly url: string;
};

/**
 * Builds Utah PMN search requests across all five verified queries for each odd election year
 * (defaulting to 2025 and 2023, scoped to June 1 through December 31 of each election year).
 */
export function buildUtahPmnCancellationSearchRequests(
  years: readonly number[] = [2025, 2023],
  searchUrl: string = UTAH_PMN_SEARCH_URL,
): readonly UtahPmnSearchRequest[] {
  const requests: UtahPmnSearchRequest[] = [];
  for (const year of years) {
    if (!Number.isInteger(year) || year < 2019 || year > 2099) continue;
    const dateFrom = `${String(year)}-06-01`;
    const dateTo = `${String(year)}-12-31`;
    for (const q of UTAH_PMN_CANCELLATION_QUERIES) {
      const params = new URLSearchParams();
      if (q.title !== '') params.set('title', q.title);
      if (q.text !== '') params.set('text', q.text);
      params.set('from', dateFrom);
      params.set('to', dateTo);
      requests.push({
        queryId: q.id,
        electionYear: year,
        title: q.title,
        text: q.text,
        dateFrom,
        dateTo,
        url: `${searchUrl}?${params.toString()}`,
      });
    }
  }
  return requests;
}

export type UtahPmnNoticeLink = {
  readonly noticeId: string;
  readonly url: string;
  readonly title: string;
};

const UTAH_PMN_NOTICE_HREF_RE = /\/pmn\/sitemap\/notice\/(\d+)\.html$/iu;

/** Extracts deduplicated Utah PMN notice links (`/pmn/sitemap/notice/<id>.html`) from search HTML. */
export function parseUtahPmnSearchResultLinks(
  html: string,
  baseUrl: string = UTAH_PMN_ORIGIN,
): readonly UtahPmnNoticeLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: UtahPmnNoticeLink[] = [];
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href) return;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    const match = UTAH_PMN_NOTICE_HREF_RE.exec(new URL(resolved).pathname);
    const noticeId = match?.[1];
    if (!noticeId || seen.has(noticeId)) return;
    seen.add(noticeId);
    const title = $(el).text().replace(/\s+/gu, ' ').trim();
    out.push({ noticeId, url: resolved, title });
  });
  return out;
}

export type ParsedUtahPmnNoticePage = {
  readonly noticeId: string | null;
  readonly url: string;
  readonly bodyName: string;
  readonly title: string;
  readonly publishedDate: string | null;
  readonly text: string;
  readonly hasScanAttachment: boolean;
  readonly piiTokensStripped: number;
};

/**
 * Parses one Utah PMN notice HTML page (`/pmn/sitemap/notice/<id>.html`), scrubbing home
 * addresses and clerk contact info at parse time and flagging PDF attachments.
 */
export function parseUtahPmnNoticePage(html: string, noticeUrl: string): ParsedUtahPmnNoticePage {
  const $ = load(html);
  $('script, style, nav, footer').remove();
  const noticeId = UTAH_PMN_NOTICE_HREF_RE.exec(noticeUrl)?.[1] ?? null;

  const headingTitle =
    $('h1, h2, .notice-title, [data-field="title"]').first().text().replace(/\s+/gu, ' ').trim() ||
    $('title').first().text().replace(/\s+/gu, ' ').trim();
  const bodyElText = $('[data-field="entity"], .entity-name, .public-body, #entityName')
    .first()
    .text()
    .replace(/\s+/gu, ' ')
    .trim();

  const rawText = $('body')
    .text()
    .replace(/\u00a0/gu, ' ');
  const entityMatch = /(?:Entity|Public\s+Body|Government\s+Entity)\s*:\s*([^\n]+)/iu.exec(rawText);
  const bodyName = (bodyElText || entityMatch?.[1]?.trim() || headingTitle)
    .replace(/\s+/gu, ' ')
    .trim();

  const dateMatch =
    /(?:Posted|Published|Date|Notice\s+Date)\s*:\s*(?:(\d{4}-\d{2}-\d{2})|(\d{1,2})\/(\d{1,2})\/(20\d{2}))/iu.exec(
      rawText,
    );
  let publishedDate: string | null = null;
  if (dateMatch?.[1]) {
    publishedDate = dateMatch[1];
  } else if (dateMatch?.[2] && dateMatch[3] && dateMatch[4]) {
    publishedDate = `${dateMatch[4]}-${dateMatch[2].padStart(2, '0')}-${dateMatch[3].padStart(2, '0')}`;
  }

  let hasScanAttachment = false;
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').toLowerCase();
    if (href.includes('/pmn/files/') || href.endsWith('.pdf')) {
      hasScanAttachment = true;
    }
  });

  const scrubbed = stripNoticePii(rawText);
  return {
    noticeId,
    url: noticeUrl,
    bodyName,
    title: headingTitle,
    publishedDate,
    text: scrubbed.cleaned,
    hasScanAttachment,
    piiTokensStripped: scrubbed.strippedCount,
  };
}

export type FetchUtahPmnCancellationsOptions = {
  readonly years?: readonly number[];
  readonly readOn?: string;
  readonly searchUrl?: string;
  readonly maxNotices?: number;
};

export type FetchUtahPmnCancellationsResult = {
  readonly queriesRun: number;
  readonly noticesFetched: number;
  readonly results: readonly UtahCancelledElectionResult[];
  readonly failedUrls: readonly string[];
};

/**
 * Searches Utah PMN across all five verified queries for 2025 and 2023, fetches each unique
 * notice page via `deps.fetcher`, strips home addresses/PII at parse time, and extracts
 * cancelled-election winners (skipping notices that name nobody).
 */
export async function fetchUtahPmnCancellationNotices(
  deps: ColumnFetchDeps,
  opts: FetchUtahPmnCancellationsOptions = {},
): Promise<FetchUtahPmnCancellationsResult> {
  const requests = buildUtahPmnCancellationSearchRequests(
    opts.years ?? [2025, 2023],
    opts.searchUrl ?? UTAH_PMN_SEARCH_URL,
  );
  const maxNotices = Math.max(1, opts.maxNotices ?? 250);
  const failedUrls: string[] = [];
  const discovered = new Map<string, { readonly link: UtahPmnNoticeLink; readonly year: number }>();

  for (const req of requests) {
    const res = await deps.fetcher.fetch({
      url: req.url,
      class: 'adapter',
      state: 'UT',
      expectedKind: 'html',
    });
    if (res.kind !== 'ok') {
      failedUrls.push(req.url);
      continue;
    }
    const bytes = await deps.bucket.getBytes(res.cacheKey);
    if (bytes === null) {
      failedUrls.push(req.url);
      continue;
    }
    const html = Buffer.from(bytes).toString('utf8');
    for (const link of parseUtahPmnSearchResultLinks(html, res.finalUrl)) {
      if (!discovered.has(link.noticeId)) {
        discovered.set(link.noticeId, { link, year: req.electionYear });
      }
    }
  }

  const results: UtahCancelledElectionResult[] = [];
  let noticesFetched = 0;

  for (const { link, year } of [...discovered.values()].slice(0, maxNotices)) {
    const res = await deps.fetcher.fetch({
      url: link.url,
      class: 'adapter',
      state: 'UT',
      expectedKind: 'html',
    });
    if (res.kind !== 'ok') {
      failedUrls.push(link.url);
      continue;
    }
    const bytes = await deps.bucket.getBytes(res.cacheKey);
    if (bytes === null) {
      failedUrls.push(link.url);
      continue;
    }
    noticesFetched += 1;
    const html = Buffer.from(bytes).toString('utf8');
    const page = parseUtahPmnNoticePage(html, res.finalUrl);
    results.push(
      extractUtahCancelledElectionNotice({
        bodyName: page.bodyName,
        title: page.title || link.title,
        text: page.text,
        electionYear: year,
        publishedDate: page.publishedDate,
        ...(opts.readOn !== undefined ? { readOn: opts.readOn } : {}),
        sourceUrl: page.url,
        hasScanAttachment: page.hasScanAttachment,
      }),
    );
  }

  return {
    queriesRun: requests.length,
    noticesFetched,
    results,
    failedUrls,
  };
}

// --- Unified Batch Processor (wires portals -> statutory-notices.ts) -----------------------------

export type ProcessedNoticeBatch = {
  readonly officialExtractions: readonly ExtractStatutoryNoticeResult[];
  readonly wisconsinTypeA: readonly WisconsinTypeANotice[];
  readonly wisconsinNoncandidacy: readonly WisconsinNoncandidacyNotice[];
  readonly mnTownshipFilings: readonly MnTownshipFilingNotice[];
  readonly countyElectionHolders: readonly CountyElectionNoticeHolder[];
  readonly countyElectionHeld: readonly CountyElectionNoticeHeld[];
  readonly nyFireDistricts: readonly NyFireDistrictNotice[];
  readonly nyVillages: readonly NyVillageNotice[];
  readonly gaQualifyingFees: readonly GaQualifyingFeeNotice[];
  readonly paTaxCollectorVacancies: readonly PaTaxCollectorVacancyNotice[];
  readonly utahCancelledElections: readonly UtahCancelledElectionResult[];
  readonly coSchoolCancellations: readonly CoSchoolCancellationResult[];
  readonly vacancies: readonly VacancyOrSpecialElectionNotice[];
  readonly recallQuestions: readonly VacancyOrSpecialElectionNotice[];
  readonly counts: {
    readonly inputNotices: number;
    readonly truncatedNotices: number;
    readonly truncatedTailTrimmed: number;
    readonly officialRecords: number;
    readonly countyElectionHolders: number;
    readonly utahCancelledWinners: number;
    readonly coSchoolCancelledWinners: number;
  };
};

/**
 * Processes a batch of portal notices through `extractStatutoryNoticeOfficials` and the checked
 * specialized structured extractors (WI Type A/caucus/noncandidacy, MN township filings, MO/AR
 * county election notices, NY fire districts, NY villages, GA fees, PA tax collector appointment
 * vacancies, UT PMN cancelled-vote notices, CO C.R.S. 1-5-208 school cancellation notices, and
 * vacancy/special election filters). Trims trailing partial fragments on truncated Column notices
 * so garbled names are never emitted. Pure and additive: never emits deletions.
 */
export function processPortalNoticeBatch(
  notices: readonly NormalizedPortalNotice[],
  options: ExtractStatutoryNoticeOptions = {},
): ProcessedNoticeBatch {
  const officialExtractions: ExtractStatutoryNoticeResult[] = [];
  const wisconsinTypeA: WisconsinTypeANotice[] = [];
  const wisconsinNoncandidacy: WisconsinNoncandidacyNotice[] = [];
  const mnTownshipFilings: MnTownshipFilingNotice[] = [];
  const countyElectionHolders: CountyElectionNoticeHolder[] = [];
  const countyElectionHeld: CountyElectionNoticeHeld[] = [];
  const nyFireDistricts: NyFireDistrictNotice[] = [];
  const nyVillages: NyVillageNotice[] = [];
  const gaQualifyingFees: GaQualifyingFeeNotice[] = [];
  const paTaxCollectorVacancies: PaTaxCollectorVacancyNotice[] = [];
  const utahCancelledElections: UtahCancelledElectionResult[] = [];
  const coSchoolCancellations: CoSchoolCancellationResult[] = [];
  const vacancies: VacancyOrSpecialElectionNotice[] = [];
  const recallQuestions: VacancyOrSpecialElectionNotice[] = [];
  let truncatedNotices = 0;
  let truncatedTailTrimmed = 0;
  let officialRecords = 0;
  let utahCancelledWinners = 0;
  let coSchoolCancelledWinners = 0;

  for (const notice of notices) {
    if (notice.textTruncated) truncatedNotices += 1;
    const { text: safeBody, trimmedChars } = trimTruncatedNoticeTail(
      notice.body,
      notice.textTruncated,
    );
    if (trimmedChars > 0) truncatedTailTrimmed += 1;
    const safeNotice: NormalizedPortalNotice =
      trimmedChars > 0 ? { ...notice, body: safeBody } : notice;

    const extracted = extractStatutoryNoticeOfficials(safeNotice, options);
    officialExtractions.push(extracted);
    officialRecords += extracted.records.length;

    const state = (notice.state ?? '').toUpperCase();
    if (state === 'WI') {
      wisconsinTypeA.push(...extractWisconsinTypeANotices(safeBody));
      wisconsinNoncandidacy.push(...extractWisconsinNoncandidacyNotices(safeBody));
    }
    if (state === 'MO' || state === 'AR') {
      const countyParsed = extractCountyElectionNoticeHolders({
        state,
        county: notice.county ?? null,
        title: notice.title,
        body: notice.body,
        publishedDate: notice.publishedDate ?? null,
        sourceUrl: notice.url ?? null,
        textTruncated: notice.textTruncated,
      });
      countyElectionHolders.push(...countyParsed.holders);
      countyElectionHeld.push(...countyParsed.held);
    }
    if (state === 'MN') {
      const mnTownship = extractMnTownshipFilingNotice({
        noticeId: notice.noticeId ?? null,
        newspaper: notice.newspaper,
        countyHint: notice.county ?? null,
        publishedDate: notice.publishedDate ?? null,
        text: notice.body,
        sourceUrl: notice.url ?? null,
      });
      if (mnTownship !== null) mnTownshipFilings.push(mnTownship);
    }
    if (state === 'NY') {
      const fire = extractNyFireDistrictNotice(safeBody);
      if (fire !== null) nyFireDistricts.push(fire);
      const village = extractNyVillageNotice(notice.title, safeBody);
      if (village !== null) nyVillages.push(village);
    }
    if (state === 'GA') {
      const fee = extractGaQualifyingFeeNotice(safeBody);
      if (fee !== null) gaQualifyingFees.push(fee);
    }
    if (state === 'PA') {
      const paTax = extractPaTaxCollectorVacancyNotice(notice.title, safeBody, {
        county: notice.county ?? null,
        publishedDate: notice.publishedDate ?? null,
        url: notice.url ?? null,
      });
      if (paTax !== null) paTaxCollectorVacancies.push(paTax);
    }
    if (state === 'UT') {
      const utCancelled = extractUtahCancelledElectionNotice({
        bodyName: notice.entityName,
        title: notice.title,
        text: safeBody,
        publishedDate: notice.publishedDate ?? null,
        sourceUrl: notice.url ?? null,
      });
      if (utCancelled.status !== 'not_cancellation') {
        utahCancelledElections.push(utCancelled);
        utahCancelledWinners += utCancelled.winners.length;
      }
    }
    if (state === 'CO') {
      const coSchool = extractCoSchoolBoardCancellationNotice({
        title: notice.title,
        text: safeBody,
        publishedDate: notice.publishedDate ?? null,
        sourceUrl: notice.url ?? null,
      });
      if (coSchool.accepted) {
        coSchoolCancellations.push(coSchool);
        coSchoolCancelledWinners += coSchool.winners.length;
      }
    }
    const vac = extractVacancyOrSpecialElectionNotice(notice.title, safeBody);
    if (vac !== null) {
      if (vac.kind === 'recall_question') {
        recallQuestions.push(vac);
      } else if (!vac.appointedBoardExcluded && !vac.nonSeatMeasureExcluded) {
        vacancies.push(vac);
      }
    }
  }

  return {
    officialExtractions,
    wisconsinTypeA,
    wisconsinNoncandidacy,
    mnTownshipFilings,
    countyElectionHolders,
    countyElectionHeld,
    nyFireDistricts,
    nyVillages,
    gaQualifyingFees,
    paTaxCollectorVacancies,
    utahCancelledElections,
    coSchoolCancellations,
    vacancies,
    recallQuestions,
    counts: {
      inputNotices: notices.length,
      truncatedNotices,
      truncatedTailTrimmed,
      officialRecords,
      countyElectionHolders: countyElectionHolders.length,
      utahCancelledWinners,
      coSchoolCancelledWinners,
    },
  };
}

export type MnTownshipFutureCycleNotice = {
  readonly electionYear: number;
  readonly censusId: string | null;
  readonly townshipName: string;
  readonly county: string | null;
  readonly electionDate: string;
  readonly publishedDate: string | null;
  readonly bodyDigest: string;
};

export type MnTownshipFilingRunResult = {
  readonly ok: boolean;
  readonly partialFailure: boolean;
  readonly targetElectionYear: number;
  readonly queriesRun: number;
  readonly queriesSucceeded: number;
  readonly rawFetched: number;
  readonly uniqueRaw: number;
  readonly parsed: number;
  readonly matched: readonly MatchedMnTownshipFilingNotice[];
  readonly futureCycleNotices: readonly MnTownshipFutureCycleNotice[];
  readonly missingCounty: number;
  readonly unmatched: number;
  readonly piiTokensStripped: number;
  readonly storageKey: string;
};

const MnTownshipDateConflictSchema = z.strictObject({
  field: z.enum(['election_date', 'filing_open_date', 'filing_close_date']),
  values: z.array(z.iso.date()).min(2),
});

const MnTownshipSeatConflictSchema = z.strictObject({
  kind: z.enum(['term_conflict', 'seat_count_change']),
  office: z.enum(['Supervisor', 'Clerk', 'Treasurer', 'Clerk-Treasurer']),
  seat_label: z.string().max(40).nullable(),
  details: z.string().min(1).max(200),
});

const MnTownshipStoredNoticeSchema = z.strictObject({
  census_id: z.string().min(1),
  township_name: z.string().min(1).max(200),
  county: z.string().min(1).max(100),
  election_date: z.iso.date(),
  observed_election_date: z.iso.date().nullable().default(null),
  filing_open_date: z.iso.date().nullable(),
  filing_close_date: z.iso.date().nullable(),
  printed_dates_match_statute: z.boolean(),
  seats: z.array(
    z.strictObject({
      office: z.enum(['Supervisor', 'Clerk', 'Treasurer', 'Clerk-Treasurer']),
      seat_count: z.int().min(1),
      seat_label: z.string().max(40).nullable(),
      term_years: z.int().min(1).max(6).nullable(),
      is_short_term: z.boolean(),
    }),
  ),
  place_to_file: z.string().max(100).nullable(),
  published_date: z.iso.date().nullable(),
  source_url: z.string().max(1000).nullable(),
  date_conflicts: z.array(MnTownshipDateConflictSchema).default([]),
  seat_conflicts: z.array(MnTownshipSeatConflictSchema).default([]),
  source_body_digests: z.array(z.string().min(8).max(64)).default([]),
  last_confirmed_on: z.iso.date().nullable().default(null),
});

const MnTownshipStoredStateSchema = z.strictObject({
  version: z.literal(1),
  target_election_year: z.int().min(2024).max(2100),
  read_on: z.iso.date(),
  last_partial_run_on: z.iso.date().nullable().default(null),
  rows: z.array(MnTownshipStoredNoticeSchema).max(3000),
});

const MnTownshipFutureReviewStateSchema = z.strictObject({
  version: z.literal(1),
  election_year: z.int().min(2024).max(2100),
  read_on: z.iso.date(),
  notices: z.array(
    z.strictObject({
      census_id: z.string().min(1).nullable(),
      township_name: z.string().min(1).max(200),
      county: z.string().min(1).max(100).nullable(),
      election_date: z.iso.date(),
      published_date: z.iso.date().nullable(),
      body_digest: z.string().min(8).max(64),
    }),
  ),
});

/** Converts a Census Governments listing row into a Minnesota township matching unit. */
export function censusListingRowToMnTownshipUnit(
  row: ParsedListingRow,
): MnTownshipCensusUnit | null {
  if (row.state !== 'MN' && row.fips_state !== '27') return null;
  if (!row.active || row.tab !== 'General Purpose') return null;
  const upperType = (row.unit_type ?? '').toUpperCase();
  const upperName = row.unit_name.toUpperCase();
  if (!/TOWNSHIP/u.test(upperType) && !/\bTOWNSHIP\b/u.test(upperName)) return null;
  const county = row.county_area_name?.trim() ?? '';
  if (county === '') return null;
  return {
    censusId: `census:${row.pid6}`,
    name: row.unit_name,
    county,
  };
}

/** Bucket key storing sanitized Minnesota township filing notices for `year`. */
export function mnTownshipFilingNoticesKey(year: number): string {
  return `pipeline-state/notices/mn-township-filings-${String(year)}.json`;
}

/** Bucket key storing future-cycle Minnesota township notices routed to review. */
export function mnTownshipFutureReviewKey(year: number): string {
  return `pipeline-state/notices/mn-township-filings-${String(year)}-review.json`;
}

function storedRowToNotice(
  row: z.infer<typeof MnTownshipStoredNoticeSchema>,
  targetElectionYear: number,
): MnTownshipFilingNotice {
  const statutoryElectionDate = mnTownshipMarchElectionDate(targetElectionYear);
  const statutoryWindow = mnTownshipMarchFilingWindow(statutoryElectionDate);
  return {
    townshipName: row.township_name,
    county: row.county,
    countySource: 'notice_text',
    electionDate:
      row.observed_election_date ??
      (row.election_date !== statutoryElectionDate ? row.election_date : null),
    statutoryElectionDate,
    filingOpenDate: row.filing_open_date,
    filingCloseDate: row.filing_close_date,
    statutoryFilingOpenDate: statutoryWindow.opensOn,
    statutoryFilingCloseDate: statutoryWindow.closesOn,
    printedDatesMatchStatute: row.printed_dates_match_statute,
    seats: row.seats.map((s) => ({
      office: s.office,
      seatCount: s.seat_count,
      seatLabel: s.seat_label,
      termYears: s.term_years,
      isShortTerm: s.is_short_term,
    })),
    placeToFile: row.place_to_file,
    filingHours: null,
    newspaper: null,
    publishedDate: row.published_date,
    noticeId: null,
    sourceUrl: row.source_url,
    piiTokensStripped: 0,
    ...(row.date_conflicts.length > 0 ? { dateConflicts: row.date_conflicts } : {}),
    ...(row.seat_conflicts.length > 0
      ? {
          seatConflicts: row.seat_conflicts.map((sc) => ({
            kind: sc.kind,
            office: sc.office,
            seatLabel: sc.seat_label,
            details: sc.details,
          })),
        }
      : {}),
    ...(row.source_body_digests.length > 0 ? { bodyDigests: row.source_body_digests } : {}),
  };
}

function noticeToStoredRow(
  unit: { readonly censusId: string; readonly name: string; readonly county: string },
  notice: MnTownshipFilingNotice,
  lastConfirmedOn: string | null,
): z.infer<typeof MnTownshipStoredNoticeSchema> {
  const safePlace =
    notice.placeToFile !== null && !looksPersonal(notice.placeToFile) ? notice.placeToFile : null;
  const safeUrl =
    notice.sourceUrl !== null && !looksPersonal(notice.sourceUrl) ? notice.sourceUrl : null;
  return {
    census_id: unit.censusId,
    township_name: unit.name,
    county: unit.county,
    election_date: notice.electionDate ?? notice.statutoryElectionDate,
    observed_election_date: notice.electionDate,
    filing_open_date: notice.filingOpenDate,
    filing_close_date: notice.filingCloseDate,
    printed_dates_match_statute: notice.printedDatesMatchStatute,
    seats: notice.seats.map((seat) => ({
      office: seat.office,
      seat_count: seat.seatCount,
      seat_label: seat.seatLabel,
      term_years: seat.termYears,
      is_short_term: seat.isShortTerm,
    })),
    place_to_file: safePlace,
    published_date: notice.publishedDate,
    source_url: safeUrl,
    date_conflicts: (notice.dateConflicts ?? []).map((c) => ({
      field: c.field,
      values: [...c.values],
    })),
    seat_conflicts: (notice.seatConflicts ?? []).map((sc) => ({
      kind: sc.kind,
      office: sc.office,
      seat_label: sc.seatLabel,
      details: sc.details,
    })),
    source_body_digests: [...(notice.bodyDigests ?? [])],
    last_confirmed_on: lastConfirmedOn,
  };
}

/**
 * Fetches full-text Minnesota township filing notices from the Column feed (`mn-township-candidacy`
 * and `mn-township-filing`), extracts seats and filing dates while stripping clerk PII in memory,
 * matches strictly on `(township, county)` together, merges multiple notices per unit in a
 * deterministic order-independent way without letting older/partial/future-cycle items overwrite
 * current evidence, and persists sanitized rows without removing prior rows on a failed read.
 */
export async function runMnTownshipFilingNotices(
  deps: { readonly fetcher: Fetcher; readonly bucket: DataBucket },
  options: {
    readonly censusUnits: readonly MnTownshipCensusUnit[];
    readonly targetElectionYear?: number;
    readonly today: string;
    readonly since?: string;
    readonly dryRun?: boolean;
  },
): Promise<MnTownshipFilingRunResult> {
  const targetElectionYear = options.targetElectionYear ?? Number(options.today.slice(0, 4));
  const sinceIso = options.since ?? `${String(targetElectionYear - 1)}-11-15`;
  const startMs = Date.parse(`${sinceIso}T00:00:00.000Z`);
  const endMs = Date.parse(`${options.today}T23:59:59.999Z`);
  const queries = buildMnTownshipColumnQueries();
  const storageKey = mnTownshipFilingNoticesKey(targetElectionYear);

  let queriesSucceeded = 0;
  let rawFetched = 0;
  // Key deduplication on `(noticeId, bodyDigest)` so identical notices across both Column queries
  // collapse while distinct bodies reusing the same `noticeId` or URL are BOTH preserved.
  const deduped = new Map<
    string,
    { readonly notice: NormalizedPortalNotice; readonly bodyDigest: string }
  >();

  for (const query of queries) {
    const res = await fetchColumnNotices(deps, {
      words: query.words,
      stateName: query.stateName,
      startMs,
      endMs,
      stateCode: 'MN',
    });
    if (!res.ok) continue;
    queriesSucceeded += 1;
    rawFetched += res.notices.length;
    for (const notice of res.notices) {
      const bodyDigest = createHash('sha256')
        .update(notice.body.trim(), 'utf8')
        .digest('hex')
        .slice(0, 16);
      const key = `${notice.noticeId ?? ''}|${bodyDigest}`;
      if (!deduped.has(key)) {
        deduped.set(key, { notice, bodyDigest });
      }
    }
  }

  let parsedCount = 0;
  let missingCounty = 0;
  let unmatched = 0;
  let piiTokensStripped = 0;
  const matchedByUnit = new Map<string, MatchedMnTownshipFilingNotice>();
  const futureCycleByKey = new Map<string, MnTownshipFutureCycleNotice>();

  // Sort deterministically before folding so response ordering can never alter output.
  const orderedEntries = [...deduped.values()].sort(
    (a, b) =>
      (a.notice.publishedDate ?? '').localeCompare(b.notice.publishedDate ?? '') ||
      a.bodyDigest.localeCompare(b.bodyDigest),
  );

  for (const { notice, bodyDigest } of orderedEntries) {
    const parsed = extractMnTownshipFilingNotice(
      {
        noticeId: notice.noticeId ?? null,
        newspaper: notice.newspaper,
        countyHint: notice.county ?? null,
        publishedDate: notice.publishedDate ?? null,
        text: notice.body,
        sourceUrl: notice.url ?? null,
      },
      { targetElectionYear, allowFutureCycle: true },
    );
    if (parsed === null) continue;
    parsedCount += 1;
    piiTokensStripped += parsed.piiTokensStripped;
    const withDigest: MnTownshipFilingNotice = {
      ...parsed,
      bodyDigests: [bodyDigest],
    };

    // Route future-cycle notices (e.g., March 2028) into future-cycle review; NEVER let them enter
    // or displace target-year (e.g., 2027) records.
    const explicitYear =
      withDigest.electionDate !== null ? Number(withDigest.electionDate.slice(0, 4)) : null;
    if (explicitYear !== null && explicitYear > targetElectionYear) {
      const futureMatch = matchMnTownshipFilingNotice(withDigest, options.censusUnits);
      const futureKey = `${String(explicitYear)}|${futureMatch.matched ? futureMatch.unit.censusId : withDigest.townshipName}|${bodyDigest}`;
      futureCycleByKey.set(futureKey, {
        electionYear: explicitYear,
        censusId: futureMatch.matched ? futureMatch.unit.censusId : null,
        townshipName: futureMatch.matched ? futureMatch.unit.name : withDigest.townshipName,
        county: futureMatch.matched ? futureMatch.unit.county : withDigest.county,
        electionDate: withDigest.electionDate as string,
        publishedDate: withDigest.publishedDate,
        bodyDigest,
      });
      continue;
    }

    const matched = matchMnTownshipFilingNotice(withDigest, options.censusUnits);
    if (!matched.matched) {
      if (matched.reason === 'missing_county_disambiguation') missingCounty += 1;
      else unmatched += 1;
      continue;
    }

    const existing = matchedByUnit.get(matched.unit.censusId);
    if (existing === undefined) {
      matchedByUnit.set(matched.unit.censusId, matched);
    } else {
      matchedByUnit.set(matched.unit.censusId, {
        ...existing,
        notice: mergeMnTownshipFilingNoticePair(existing.notice, matched.notice),
      });
    }
  }

  const matchedList = [...matchedByUnit.values()].sort((a, b) =>
    a.unit.censusId.localeCompare(b.unit.censusId),
  );
  const futureCycleNotices = [...futureCycleByKey.values()].sort(
    (a, b) =>
      a.electionYear - b.electionYear ||
      (a.censusId ?? a.townshipName).localeCompare(b.censusId ?? b.townshipName) ||
      a.bodyDigest.localeCompare(b.bodyDigest),
  );
  const partialFailure = queriesSucceeded > 0 && queriesSucceeded < queries.length;

  if (options.dryRun !== true && queriesSucceeded > 0) {
    if (matchedList.length > 0) {
      const prior = await deps.bucket.getJson(storageKey, MnTownshipStoredStateSchema);
      const merged = new Map<string, z.infer<typeof MnTownshipStoredNoticeSchema>>(
        (prior?.rows ?? []).map((row) => [row.census_id, row]),
      );

      for (const item of matchedList) {
        const prevRow = merged.get(item.unit.censusId);
        if (prevRow === undefined) {
          merged.set(item.unit.censusId, noticeToStoredRow(item.unit, item.notice, options.today));
        } else {
          const prevNotice = storedRowToNotice(prevRow, targetElectionYear);
          const combined = mergeMnTownshipFilingNoticePair(prevNotice, item.notice);
          merged.set(item.unit.censusId, noticeToStoredRow(item.unit, combined, options.today));
        }
      }

      const rows = [...merged.values()].sort((a, b) => a.census_id.localeCompare(b.census_id));
      // Only advance the file-level full-sweep `read_on` when every query succeeded; on partial
      // search failure preserve the prior full-sweep date and record `last_partial_run_on` so
      // proof never advances for units absent from the failed query.
      const readOn = partialFailure ? (prior?.read_on ?? options.today) : options.today;
      await deps.bucket.putJson(
        storageKey,
        {
          version: 1 as const,
          target_election_year: targetElectionYear,
          read_on: readOn,
          last_partial_run_on: partialFailure
            ? options.today
            : (prior?.last_partial_run_on ?? null),
          rows,
        },
        MnTownshipStoredStateSchema,
      );
    }

    // Persist any future-cycle notices into their own review bucket, separate from target year.
    const futureByYear = new Map<number, MnTownshipFutureCycleNotice[]>();
    for (const fn of futureCycleNotices) {
      const list = futureByYear.get(fn.electionYear) ?? [];
      list.push(fn);
      futureByYear.set(fn.electionYear, list);
    }
    for (const [futureYear, items] of futureByYear) {
      const reviewKey = mnTownshipFutureReviewKey(futureYear);
      const priorReview = await deps.bucket.getJson(reviewKey, MnTownshipFutureReviewStateSchema);
      const byDigest = new Map(
        (priorReview?.notices ?? []).map((n) => [
          `${n.census_id ?? n.township_name}|${n.body_digest}`,
          n,
        ]),
      );
      for (const item of items) {
        byDigest.set(`${item.censusId ?? item.townshipName}|${item.bodyDigest}`, {
          census_id: item.censusId,
          township_name: item.townshipName,
          county: item.county,
          election_date: item.electionDate,
          published_date: item.publishedDate,
          body_digest: item.bodyDigest,
        });
      }
      await deps.bucket.putJson(
        reviewKey,
        {
          version: 1 as const,
          election_year: futureYear,
          read_on: options.today,
          notices: [...byDigest.values()].sort(
            (a, b) =>
              (a.census_id ?? a.township_name).localeCompare(b.census_id ?? b.township_name) ||
              a.body_digest.localeCompare(b.body_digest),
          ),
        },
        MnTownshipFutureReviewStateSchema,
      );
    }
  }

  return {
    ok: queriesSucceeded > 0,
    partialFailure,
    targetElectionYear,
    queriesRun: queries.length,
    queriesSucceeded,
    rawFetched,
    uniqueRaw: deduped.size,
    parsed: parsedCount,
    matched: matchedList,
    futureCycleNotices,
    missingCounty,
    unmatched,
    piiTokensStripped,
    storageKey,
  };
}

export {
  PA_NJ_MEETING_NOTICES_KEY,
  buildPaNjRegularMeetingsColumnQueries,
  extractRegularMeetingScheduleNotice,
} from './pa-nj-meeting-notices.ts';
export type {
  ExtractedRegularMeetingSchedule,
  RegularMeetingNoticeInput,
  RegularMeetingScheduleExtraction,
} from './pa-nj-meeting-notices.ts';

export {
  NY_SCHOOL_NOTICES_KEY,
  NY_SCHOOL_NOTICES_WINDOW,
  buildNySchoolVoteColumnQueries,
  deriveNyBoardSizeFromAnnualNotices,
  extractNySchoolVoteNotice,
  isExpiringMemberActiveOn,
} from './ny-school-notices.ts';
export type {
  NyAnnualSeatObservation,
  NyBoardKind,
  NyDerivedBoardSize,
  NyExpiringBoardMember,
  NySchoolColumnQuery,
  NySchoolNoticeInput,
  NySchoolVoteNotice,
} from './ny-school-notices.ts';
