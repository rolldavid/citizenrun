// South Dakota weekly newspaper open town-minutes readers:
// - `sd-grant-county-review-minutes`: Grant County Review open legal proceedings pages
//   (`https://www.grantcountyreview.com/category/legals`, e.g. La Bolt, Revillo, Twin Brooks,
//   Stockholm, Corona, Wilmot). Enforces 10-second pacing between requests and strictly skips
//   subscriber-only / paywalled posts.
// - `sd-clark-county-courier-minutes`: Clark County Courier WordPress media town minutes
//   (`https://www.clarkcountypublishing.com/wp-json/wp/v2/media?per_page=100&search=Town`, e.g.
//   Garden City, Naples, Raymond, Bradley, Vienna). Selects only the newest file per town and
//   enforces freshness against the most recent municipal election date.
//
// Both readers delegate roll-call extraction to the statutory-notices roll-call engine
// (`extractStatutoryNoticeOfficials` in `statutory-notices.ts`), strictly requiring roll-call
// confirmation, excluding guests, visitors, finance officers, and clerks, leaving `termEnd`
// unset until the statutory election-month transition is verified, and stripping all PII.
import { hasOrganisationWord } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { extractStatutoryNoticeOfficials } from '../statutory-notices.ts';
import {
  cleanHolder,
  isPdfBytes,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';

export const SOURCE_IDS = [
  'sd-grant-county-review-minutes',
  'sd-clark-county-courier-minutes',
] as const;

export const SD_GRANT_COUNTY_REVIEW_URL = 'https://www.grantcountyreview.com/category/legals';

export const SD_CLARK_COUNTY_COURIER_MEDIA_URL =
  'https://www.clarkcountypublishing.com/wp-json/wp/v2/media?per_page=100&search=Town';

/** Default inter-request delay for Grant County Review (10 seconds per publisher politeness). */
export const GRANT_COUNTY_REVIEW_PACE_MS = 10_000;

export const SD_GRANT_COUNTY_REVIEW_MINUTES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'SD',
  name: 'Grant County Review Legal Town Minutes',
  publisher: 'Grant County Review',
  url: SD_GRANT_COUNTY_REVIEW_URL,
  hosts: ['www.grantcountyreview.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: SD_GRANT_COUNTY_REVIEW_URL,
    sentence:
      'Open statutory municipal meeting minutes published in the Grant County Review legals section under SDCL § 9-18-1; skips subscriber-only posts and paces requests at 10 seconds.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection', 'asOf'],
  notes:
    'Reads open town and city council proceedings from Grant County Review legals using roll-call confirmation, excluding guests and finance officers, skipping subscriber-only posts, and stripping PII.',
};

export const SD_CLARK_COUNTY_COURIER_MINUTES: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'SD',
  name: 'Clark County Courier Town Minutes Media Feed',
  publisher: 'Clark County Courier',
  url: SD_CLARK_COUNTY_COURIER_MEDIA_URL,
  hosts: ['www.clarkcountypublishing.com'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.clarkcountypublishing.com/wp-json/wp/v2/media',
    sentence:
      'Open statutory municipal meeting minutes posted in the public WordPress media library of the Clark County Courier under SDCL § 9-18-1.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection', 'asOf'],
  notes:
    'Reads the newest municipal minutes file per town from the Clark County Courier WordPress media feed using roll-call confirmation, enforcing election freshness guards, excluding guests and finance officers, and stripping PII.',
};

const DEFAULT_MAX_BYTES = 8_000_000;

const SUBSCRIBER_PAYWALL_RE =
  /\b(?:subscribers?\s+only|subscribe\s+to\s+read|subscriber\s+content|must\s+be\s+a\s+subscriber|log\s+in\s+to\s+view\s+this\s+article|you\s+must\s+log\s+in\s+to\s+continue\s+reading|purchase\s+a\s+subscription)\b/iu;

const SD_NON_BOARD_STAFF_RE =
  /\b(?:finance\s+officer|deputy\s+finance\s+officer|town\s+clerk|city\s+clerk|city\s+attorney|town\s+attorney|city\s+administrator|utilities?\s+superintendent|maintenance|guests?\s*:|visitors?\s*:|speaker|presenter)\b/iu;

const SD_ROLE_PREFIX_STRIP_RE =
  /^(?:(?:council\s*(?:members?|persons?|m[ae]n|wom[ae]n)?|alder(?:m[ae]n|persons?|wom[ae]n)?|trustees?|board\s+members?|members?|commissioners?|president|vice[- ]?president|chair(?:man|woman|person)?|mayor|ward\s+\d+)\s*[:-]?\s*)+/iu;

const SD_TRAILING_ROLE_STRIP_RE =
  /(?:\s*[,(-]\s*(?:mayor|president|vice[- ]?president|chair(?:man|woman|person)?|council\s*(?:member|person)?|trustee|alder(?:man|woman|person)|ward\s+\d+)\)?)+$/iu;

const SD_WERE_PRESENT_CLAUSE_RE =
  /(?:^|[.;\n])\s*(?:roll\s+call\s*[:-]?\s*)?(?:(?:council\s*(?:members?|persons?|m[ae]n|wom[ae]n)?|alder(?:m[ae]n|persons?|wom[ae]n)?|trustees?|board\s+members?|members?|commissioners?)\s+)?(?<names>[^.;\n]{8,320}?)\s+(?:were|was)\s+present\b/giu;

const SD_FOLLOWING_PRESENT_CLAUSE_RE =
  /(?:(?:with\s+)?the\s+following\s+(?:(?:board\s+|council\s+|town\s+|city\s+)?(?:members?|trustees?|alder(?:m[ae]n|persons?)|commissioners?)\s+)?present|(?<!also\s)(?<!others\s)(?<!staff\s)(?:members?|trustees?|council\s*(?:members?|persons?)?|board\s+members?|commissioners?)\s+present)\s*(?:were|was|:|-|–)*\s*(?<names>[^.\n]{8,320})/giu;

const SD_ROLL_CALL_STOP_RE =
  /\b(?:absent|also\s+present|others?\s+present|staff(?:\s+present)?|guests?|visitors?|finance\s+officer|deputy\s+finance\s+officer|town\s+clerk|city\s+clerk|city\s+administrator|attorney|superintendent|were\s+present|was\s+present|motion\b|called\s+to\s+order)\b/iu;

function parseSdNameSegment(segment: string): readonly string[] {
  const cut = segment.split(SD_ROLL_CALL_STOP_RE)[0] ?? '';
  const parts = cut.split(/[;,]+|\band\b|&/iu);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const cleaned = words(part)
      .replace(SD_ROLE_PREFIX_STRIP_RE, '')
      .replace(SD_TRAILING_ROLE_STRIP_RE, '')
      .replace(/^[:.,;\-–—\s]+|[:.,;\-–—\s]+$/gu, '')
      .trim();
    if (cleaned === '' || SD_NON_BOARD_STAFF_RE.test(cleaned)) continue;
    if (hasOrganisationWord(cleaned)) continue;
    // Skip prose clauses containing verbs or meeting/business words.
    if (
      /\b(?:meeting|minutes|proceedings|called|order|pledge|allegiance|motion|seconded|approved|adjourned|mayor|city|town|county|review|cheese|builders?|company|corp|llc|inc|bank|clinic|church|department|services?|engineering|construction)\b/iu.test(
        cleaned,
      )
    ) {
      continue;
    }
    const holder = cleanHolder(cleaned);
    if (holder === null || holder.first === null || holder.last === null) continue;
    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(holder.full);
  }
  return out;
}

/**
 * Extracts verified board-member names from South Dakota town/city minutes roll calls using:
 * 1. `<names> were present` (stopping strictly at `were present` so speakers and business names
 *    printed later in the minutes—such as Milbank proceedings—are never absorbed);
 * 2. `(with) the following [members/trustees] present: <names>` and `members present: <names>`
 *    (covering Revillo, Corona, and Clark County town minutes).
 */
export function extractSdDirectRollCallNames(rawBody: string): readonly string[] {
  const head = rawBody.replace(/\r\n?/gu, '\n').slice(0, 2000);
  const found: string[] = [];
  const seen = new Set<string>();

  const addAll = (names: readonly string[]): void => {
    for (const name of names) {
      const k = name.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      found.push(name);
    }
  };

  for (const match of head.matchAll(SD_WERE_PRESENT_CLAUSE_RE)) {
    const namesSeg = match.groups?.['names'];
    if (namesSeg === undefined) continue;
    if (/\b(?:also|others?|staff|guests?|visitors?)\b/iu.test(namesSeg)) continue;
    addAll(parseSdNameSegment(namesSeg));
  }
  if (found.length > 0) return found;

  for (const match of head.matchAll(SD_FOLLOWING_PRESENT_CLAUSE_RE)) {
    const namesSeg = match.groups?.['names'];
    if (namesSeg === undefined) continue;
    addAll(parseSdNameSegment(namesSeg));
  }
  return found;
}

const SD_TOWN_PROCEEDINGS_RE =
  /\b(?:town\s+of\s+(?<townOf>[A-Z][A-Za-z.\s'-]{1,28}?)|(?<townBefore>[A-Z][A-Za-z.\s'-]{1,28}?)\s+(?:town|city))\s+(?:board|council)\s+(?:proceedings|minutes|meeting)\b/iu;

const KNOWN_GRANT_AREA_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  'la bolt': 'Grant',
  labolt: 'Grant',
  revillo: 'Grant',
  'twin brooks': 'Grant',
  stockholm: 'Grant',
  'big stone city': 'Grant',
  milbank: 'Grant',
  marvin: 'Grant',
  strandburg: 'Grant',
  albee: 'Grant',
  corona: 'Roberts',
  wilmot: 'Roberts',
});

const CANONICAL_SD_TOWN_NAMES: Readonly<Record<string, string>> = Object.freeze({
  labolt: 'La Bolt',
  'la bolt': 'La Bolt',
  'twin brooks': 'Twin Brooks',
  'garden city': 'Garden City',
  revillo: 'Revillo',
  stockholm: 'Stockholm',
  corona: 'Corona',
  wilmot: 'Wilmot',
  naples: 'Naples',
  raymond: 'Raymond',
  bradley: 'Bradley',
  vienna: 'Vienna',
});

function canonicalSdTownName(raw: string): string {
  const pre = words(raw)
    .replace(/\b(?:town|city)\s+of\s+/iu, '')
    .replace(/[-_]+/gu, ' ')
    .trim();
  const directMapped = CANONICAL_SD_TOWN_NAMES[pre.toLowerCase()];
  if (directMapped !== undefined) return directMapped;
  const cleaned = pre.replace(/\b(?:town|city)$/iu, '').trim();
  const mapped = CANONICAL_SD_TOWN_NAMES[cleaned.toLowerCase()];
  if (mapped !== undefined) return mapped;
  return cleaned
    .split(/\s+/u)
    .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : ''))
    .join(' ');
}

function inferSdTownAndKind(text: string): {
  readonly placeName: string;
  readonly unitName: string;
  readonly unitKind: 'city' | 'town';
  readonly county: string | null;
} | null {
  const normalized = words(text.replace(/[-_]+/gu, ' '));
  const match = SD_TOWN_PROCEEDINGS_RE.exec(normalized);
  let rawPlace: string | null = null;
  let unitKind: 'city' | 'town' = 'town';

  if (match?.groups?.['townOf'] !== undefined) {
    rawPlace = match.groups['townOf'];
    unitKind = 'town';
  } else if (match?.groups?.['townBefore'] !== undefined) {
    rawPlace = match.groups['townBefore'];
    unitKind = /\bcity\s+(?:council|board)\b/iu.test(match[0]) ? 'city' : 'town';
  } else {
    const cityMatch =
      /\b(?:city\s+of\s+([A-Z][A-Za-z.\s'-]{1,28}?)|([A-Z][A-Za-z.\s'-]{1,28}?)\s+city)\s+council/iu.exec(
        normalized,
      );
    if (cityMatch?.[1] !== undefined || cityMatch?.[2] !== undefined) {
      rawPlace = cityMatch[1] ?? cityMatch[2] ?? null;
      unitKind = 'city';
    } else {
      const slugMatch =
        /\b(la\s*bolt|revillo|twin\s*brooks|stockholm|corona|wilmot|garden\s*city|naples|raymond|bradley|vienna)\b/iu.exec(
          normalized,
        );
      if (slugMatch?.[1] !== undefined) {
        rawPlace = slugMatch[1];
        unitKind = rawPlace.toLowerCase() === 'wilmot' ? 'city' : 'town';
      }
    }
  }

  if (rawPlace === null) return null;
  const placeName = canonicalSdTownName(rawPlace);
  if (placeName === '' || /\b(?:county|school|district)\b/iu.test(placeName)) return null;

  const county = KNOWN_GRANT_AREA_COUNTIES[placeName.toLowerCase()] ?? null;
  return {
    placeName,
    unitName: `${placeName} ${unitKind}`,
    unitKind,
    county,
  };
}

/**
 * Strips guests, visitors, finance officers, staff segments, and post-`were present` prose from
 * South Dakota town-minutes roll calls before passing the body to the statutory roll-call
 * extractor so speakers and business names after `were present` never become board members.
 */
export function sanitizeSdMinutesRollCallBody(rawBody: string): string {
  const normalized = rawBody.replace(/\r\n?/gu, '\n');
  const werePresentEnd = /\b(?:were|was)\s+present\b/iu.exec(normalized);
  const bounded =
    werePresentEnd !== null
      ? normalized.slice(0, werePresentEnd.index + werePresentEnd[0].length)
      : normalized;
  return bounded
    .replace(
      /\b(?:finance\s+officer|deputy\s+finance\s+officer|town\s+clerk|city\s+clerk)\s+[A-Z][a-z]+(?:\s+[A-Z]\.?)?\s+[A-Z][a-z'’-]+/gu,
      '',
    )
    .replace(
      /\b[A-Z][a-z]+(?:\s+[A-Z]\.?)?\s+[A-Z][a-z'’-]+\s*,?\s*(?:finance\s+officer|deputy\s+finance\s+officer|town\s+clerk|city\s+clerk)\b/gu,
      '',
    )
    .replace(/\b(?:guests?|visitors?)\s*[:.-]?\s*[^.\n]+/giu, '')
    .replace(/\b(?:and\s+)?(?:finance\s+officer|clerk)\b[^.\n]*/giu, '');
}

/**
 * Extracts verified South Dakota town/city governing-board members from one meeting minutes
 * text using `extractStatutoryNoticeOfficials` (roll-call confirmation required).
 * Rejects subscriber-only pages, stale minutes predating `lastElectionDate`, non-roll-call
 * notices, guests/finance officers, and any contact PII.
 */
export function extractSdMinutesRollCallRows(input: {
  readonly directory: string;
  readonly title: string;
  readonly body: string;
  readonly county: string;
  readonly publishedDate: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly lastElectionDate?: string | null;
  readonly knownCandidates?: readonly string[];
}): {
  readonly rows: readonly DirectoryRow[];
  readonly skippedPaywall: boolean;
  readonly skippedStale: boolean;
  readonly skippedNoRollCall: boolean;
} {
  if (SUBSCRIBER_PAYWALL_RE.test(input.body)) {
    return { rows: [], skippedPaywall: true, skippedStale: false, skippedNoRollCall: false };
  }

  const town = inferSdTownAndKind(`${input.title} ${input.body.slice(0, 400)}`);
  if (town === null) {
    return { rows: [], skippedPaywall: false, skippedStale: false, skippedNoRollCall: true };
  }

  if (
    input.lastElectionDate !== undefined &&
    input.lastElectionDate !== null &&
    input.publishedDate < input.lastElectionDate
  ) {
    return { rows: [], skippedPaywall: false, skippedStale: true, skippedNoRollCall: false };
  }

  const bodyName = town.unitKind === 'city' ? 'City Council' : 'Board of Trustees';
  const directNames = extractSdDirectRollCallNames(input.body);
  let candidateNames: readonly string[] = directNames;

  if (candidateNames.length === 0) {
    const sanitizedBody = sanitizeSdMinutesRollCallBody(input.body);
    const extracted = extractStatutoryNoticeOfficials(
      {
        url: input.sourceUrl,
        title: input.title,
        body: sanitizedBody,
        entityName: town.unitName,
        state: 'SD',
        county: `${town.county ?? input.county} County`,
        publishedDate: input.publishedDate,
      },
      {
        lastElectionDate: input.lastElectionDate ?? null,
        ...(input.knownCandidates !== undefined ? { knownCandidates: input.knownCandidates } : {}),
      },
    );

    if (!extracted.acceptedNotice) {
      return {
        rows: [],
        skippedPaywall: false,
        skippedStale: extracted.noticeRejectionReason === 'stale_before_last_election',
        skippedNoRollCall: extracted.noticeRejectionReason === 'low_signal_notice_type',
      };
    }

    if (
      extracted.noticeType !== 'minutes_roll_call' &&
      extracted.noticeType !== 'organizational_meeting'
    ) {
      return { rows: [], skippedPaywall: false, skippedStale: false, skippedNoRollCall: true };
    }
    candidateNames = extracted.records.map((record) => record.name);
  }

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const rawName of candidateNames) {
    if (SD_NON_BOARD_STAFF_RE.test(rawName) || hasOrganisationWord(rawName)) continue;
    const holder = cleanHolder(rawName);
    if (holder === null) continue;
    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const quote = `${town.unitName} | ${bodyName} | Roll call present: ${holder.full}`;
    const row = directoryRow({
      directory: input.directory,
      unit: {
        state: 'SD',
        name: town.unitName,
        kind: town.unitKind,
        county: town.county ?? input.county,
      },
      officeTitle: bodyName,
      bodyName,
      holder,
      // South Dakota towns may vote in June or November starting in 2026; leave termEnd unset.
      termEnd: null,
      selection: 'elected',
      sourceUrl: input.sourceUrl,
      quote,
      readOn: input.readOn,
      asOf: input.publishedDate,
    });
    if (!rowCarriesContact(row)) {
      rows.push(row);
    }
  }

  return {
    rows,
    skippedPaywall: false,
    skippedStale: false,
    skippedNoRollCall: rows.length === 0,
  };
}

// --- Grant County Review (HTML legals category + article pages) ----------------------------------

export type GrantReviewListingEntry = {
  readonly url: string;
  readonly title: string;
  readonly publishedDate: string | null;
};

/** Parses town/city proceedings links from `https://www.grantcountyreview.com/category/legals`. */
export function parseGrantCountyReviewIndexHtml(
  html: string,
  baseUrl: string = SD_GRANT_COUNTY_REVIEW_URL,
): readonly GrantReviewListingEntry[] {
  const $ = load(html);
  const entries: GrantReviewListingEntry[] = [];
  const seen = new Set<string>();

  $('article, .views-row, .node, li').each((_idx, el) => {
    const $el = $(el);
    const $link = $el.find('h1 a, h2 a, h3 a, .field-title a, a[href*="/content/"]').first();
    const href = $link.attr('href')?.trim() ?? '';
    const title = words($link.text());
    if (href === '' || title === '') return;
    if (!/\b(?:town|city)\b.*\b(?:proceedings|minutes|council|board)\b/iu.test(title)) return;
    if (/\b(?:school|county\s+commissioners?|drainage|watershed)\b/iu.test(title)) return;

    let url: string;
    try {
      url = new URL(href, baseUrl).href;
    } catch {
      return;
    }
    if (seen.has(url)) return;
    seen.add(url);

    const timeAttr = $el.find('time[datetime]').first().attr('datetime')?.trim() ?? '';
    const dateIso = /^(\d{4}-\d{2}-\d{2})/u.exec(timeAttr)?.[1] ?? null;
    entries.push({ url, title, publishedDate: dateIso });
  });

  return entries;
}

/** Extracts title, published date, and article text from one Grant County Review post HTML page. */
export function parseGrantCountyReviewPostHtml(
  html: string,
  fallbackTitle: string,
  fallbackDate: string,
): { readonly title: string; readonly publishedDate: string; readonly body: string } {
  const $ = load(html);
  $('script, style, nav, footer, aside, noscript').remove();
  const title = words($('h1').first().text()) || fallbackTitle;
  const timeAttr =
    $('time[datetime], meta[property="article:published_time"]').first().attr('datetime') ??
    $('meta[property="article:published_time"]').first().attr('content') ??
    '';
  const publishedDate = /^(\d{4}-\d{2}-\d{2})/u.exec(timeAttr.trim())?.[1] ?? fallbackDate;
  const body = words($('article, .field-name-body, .node-content, main, body').first().text());
  return { title, publishedDate, body };
}

async function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Networked reader for `sd-grant-county-review-minutes` (`grantcountyreview.com/category/legals`).
 * Enforces 10-second default inter-request pacing, skips subscriber-only articles, and uses
 * statutory roll-call confirmation to extract town board trustees.
 */
export async function readSdGrantCountyReviewMinutes(
  ctx: RunContext,
  options: { readonly paceMs?: number; readonly lastElectionDate?: string | null } = {},
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  const paceMs = options.paceMs ?? GRANT_COUNTY_REVIEW_PACE_MS;

  const indexRes = await streamTransient(ctx, SD_GRANT_COUNTY_REVIEW_URL, 'SD', DEFAULT_MAX_BYTES);
  if (indexRes.kind !== 'ok') return readFailure(SD_GRANT_COUNTY_REVIEW_MINUTES.key, indexRes);

  let documents = 1;
  const links = parseGrantCountyReviewIndexHtml(indexRes.bytes.toString('utf8'));
  const rows: DirectoryRow[] = [];

  for (let i = 0; i < links.length; i += 1) {
    const link = links[i];
    if (link === undefined) continue;
    if (paceMs > 0) {
      await sleepMs(paceMs);
    }
    const postRes = await streamTransient(ctx, link.url, 'SD', DEFAULT_MAX_BYTES);
    if (postRes.kind !== 'ok') continue;
    documents += 1;

    const post = parseGrantCountyReviewPostHtml(
      postRes.bytes.toString('utf8'),
      link.title,
      link.publishedDate ?? readOn,
    );
    const extracted = extractSdMinutesRollCallRows({
      directory: SD_GRANT_COUNTY_REVIEW_MINUTES.key,
      title: post.title,
      body: post.body,
      county: 'Grant',
      publishedDate: post.publishedDate,
      sourceUrl: link.url,
      readOn,
      lastElectionDate: options.lastElectionDate ?? null,
    });
    rows.push(...extracted.rows);
  }

  const cleaned = cleanRows(rows);
  if (cleaned.rows.length === 0) {
    return {
      kind: 'format',
      directory: SD_GRANT_COUNTY_REVIEW_MINUTES.key,
      url: SD_GRANT_COUNTY_REVIEW_URL,
    };
  }

  return {
    kind: 'ok',
    directory: SD_GRANT_COUNTY_REVIEW_MINUTES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- Clark County Courier (WordPress REST /wp-json/wp/v2/media) ----------------------------------

export type ClarkCourierMediaItem = {
  readonly id?: number;
  readonly date?: string;
  readonly mime_type?: string;
  readonly source_url?: string;
  readonly title?: { readonly rendered?: string };
};

export type ClarkCourierTownFile = {
  readonly townName: string;
  readonly unitKind: 'city' | 'town';
  readonly meetingDateIso: string;
  readonly mimeType: string;
  readonly sourceUrl: string;
  readonly title: string;
};

function parseClarkFileDateIso(raw: string, fallbackWpDate: string | undefined): string | null {
  const mdy = /\b(0?[1-9]|1[0-2])[.-](0?[1-9]|[12]\d|3[01])[.-](20\d{2}|\d{2})\b/u.exec(raw);
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    const year = mdy[3].length === 2 ? 2000 + Number(mdy[3]) : Number(mdy[3]);
    const month = mdy[1].padStart(2, '0');
    const day = mdy[2].padStart(2, '0');
    return `${String(year)}-${month}-${day}`;
  }
  const iso = /^(\d{4}-\d{2}-\d{2})/u.exec(fallbackWpDate ?? '');
  return iso?.[1] ?? null;
}

/**
 * Parses WordPress `/wp-json/wp/v2/media?per_page=100&search=Town` items from the Clark County
 * Courier and selects ONLY the newest minutes file per town (comparing parsed meeting date,
 * falling back to WordPress upload date).
 */
export function selectNewestClarkCourierFiles(
  items: readonly ClarkCourierMediaItem[],
): readonly ClarkCourierTownFile[] {
  const bestByTown = new Map<string, ClarkCourierTownFile>();

  for (const item of items) {
    const sourceUrl = item.source_url?.trim() ?? '';
    const title = words(item.title?.rendered ?? '');
    const mimeType = (item.mime_type ?? '').toLowerCase();
    if (sourceUrl === '') continue;
    if (!/\.(?:pdf|png|jpe?g)$/iu.test(sourceUrl) && !/pdf|image/iu.test(mimeType)) continue;

    const fileName = decodeURIComponent(sourceUrl.split('/').at(-1) ?? '');
    const probe = `${fileName} ${title}`;
    if (!/\b(?:town|board|minutes)\b/iu.test(probe)) continue;
    if (/\b(?:school|county\s+commissioners?)\b/iu.test(probe)) continue;

    const inferred = inferSdTownAndKind(probe);
    if (inferred === null) continue;

    const meetingDateIso = parseClarkFileDateIso(probe, item.date);
    if (meetingDateIso === null) continue;

    const candidate: ClarkCourierTownFile = {
      townName: inferred.unitName,
      unitKind: inferred.unitKind,
      meetingDateIso,
      mimeType:
        mimeType || (sourceUrl.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/png'),
      sourceUrl,
      title: title || fileName,
    };
    const key = inferred.placeName.toLowerCase();
    const existing = bestByTown.get(key);
    if (existing === undefined || candidate.meetingDateIso > existing.meetingDateIso) {
      bestByTown.set(key, candidate);
    }
  }

  return [...bestByTown.values()].sort((a, b) => a.townName.localeCompare(b.townName));
}

function pdfLinesToText(pages: readonly (readonly PdfLine[])[]): string {
  return pages
    .map((page) => page.map((line) => words(line.map((item) => item.str).join(' '))).join('\n'))
    .join('\n');
}

/**
 * Networked reader for `sd-clark-county-courier-minutes` (Clark County Courier WordPress media).
 * Selects the newest town-minutes file per town, reads PDF text layers (or optional OCR hook
 * for PNG scans), enforces election freshness (`lastElectionDate`), and extracts roll-call boards.
 */
export async function readSdClarkCountyCourierMinutes(
  ctx: RunContext,
  options: {
    readonly lastElectionDate?: string | null;
    readonly ocrImage?: (bytes: Buffer, file: ClarkCourierTownFile) => Promise<string | null>;
  } = {},
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  const feedRes = await streamTransient(
    ctx,
    SD_CLARK_COUNTY_COURIER_MEDIA_URL,
    'SD',
    DEFAULT_MAX_BYTES,
  );
  if (feedRes.kind !== 'ok') return readFailure(SD_CLARK_COUNTY_COURIER_MINUTES.key, feedRes);

  let documents = 1;
  let items: readonly ClarkCourierMediaItem[];
  try {
    const parsed: unknown = JSON.parse(feedRes.bytes.toString('utf8'));
    if (!Array.isArray(parsed)) {
      return {
        kind: 'format',
        directory: SD_CLARK_COUNTY_COURIER_MINUTES.key,
        url: SD_CLARK_COUNTY_COURIER_MEDIA_URL,
      };
    }
    items = parsed as readonly ClarkCourierMediaItem[];
  } catch {
    return {
      kind: 'format',
      directory: SD_CLARK_COUNTY_COURIER_MINUTES.key,
      url: SD_CLARK_COUNTY_COURIER_MEDIA_URL,
    };
  }

  const newestFiles = selectNewestClarkCourierFiles(items);
  const rows: DirectoryRow[] = [];

  for (const file of newestFiles) {
    const fileRes = await streamTransient(ctx, file.sourceUrl, 'SD', DEFAULT_MAX_BYTES);
    if (fileRes.kind !== 'ok') continue;
    documents += 1;

    let bodyText: string | null = null;
    if (isPdfBytes(fileRes.bytes)) {
      try {
        const pages = await pdfPageLines(fileRes.bytes);
        bodyText = pdfLinesToText(pages);
      } catch {
        bodyText = null;
      }
    } else if (options.ocrImage !== undefined) {
      bodyText = await options.ocrImage(fileRes.bytes, file);
    }

    if (bodyText === null || bodyText.trim() === '') continue;

    const extracted = extractSdMinutesRollCallRows({
      directory: SD_CLARK_COUNTY_COURIER_MINUTES.key,
      title: `${file.townName} Board Minutes`,
      body: bodyText,
      county: 'Clark',
      publishedDate: file.meetingDateIso,
      sourceUrl: file.sourceUrl,
      readOn,
      lastElectionDate: options.lastElectionDate ?? null,
    });
    rows.push(...extracted.rows);
  }

  const cleaned = cleanRows(rows);
  if (cleaned.rows.length === 0) {
    return {
      kind: 'format',
      directory: SD_CLARK_COUNTY_COURIER_MINUTES.key,
      url: SD_CLARK_COUNTY_COURIER_MEDIA_URL,
    };
  }

  return {
    kind: 'ok',
    directory: SD_CLARK_COUNTY_COURIER_MINUTES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
