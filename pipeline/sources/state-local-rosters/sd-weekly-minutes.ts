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
  failureOf,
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
  /\b(?:finance\s+officer|deputy\s+finance\s+officer|town\s+clerk|city\s+clerk|city\s+attorney|town\s+attorney|utilities?\s+superintendent|maintenance|guests?\s*:|visitors?\s*:)\b/iu;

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
 * Strips guests, visitors, finance officers, and staff segments that appear on the same line
 * as a South Dakota town-minutes roll call before passing the body to the statutory roll-call
 * extractor.
 */
export function sanitizeSdMinutesRollCallBody(rawBody: string): string {
  const cleaned = rawBody
    .replace(/\r\n?/gu, '\n')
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
  return cleaned;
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
      knownCandidates: input.knownCandidates,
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

  const bodyName = town.unitKind === 'city' ? 'City Council' : 'Board of Trustees';
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const record of extracted.records) {
    if (SD_NON_BOARD_STAFF_RE.test(record.name)) continue;
    const holder = cleanHolder(record.name);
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
    return failureOf(SD_GRANT_COUNTY_REVIEW_MINUTES.key, {
      kind: 'format',
      url: SD_GRANT_COUNTY_REVIEW_URL,
      message: 'no open town roll-call minutes parsed from Grant County Review legals',
    });
  }

  return {
    kind: 'ok',
    directory: SD_GRANT_COUNTY_REVIEW_MINUTES.key,
    rows: cleaned.rows,
    documents,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, 0),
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
      return failureOf(SD_CLARK_COUNTY_COURIER_MINUTES.key, {
        kind: 'format',
        url: SD_CLARK_COUNTY_COURIER_MEDIA_URL,
        message: 'Clark County Courier WordPress media feed did not return an array',
      });
    }
    items = parsed as readonly ClarkCourierMediaItem[];
  } catch {
    return failureOf(SD_CLARK_COUNTY_COURIER_MINUTES.key, {
      kind: 'format',
      url: SD_CLARK_COUNTY_COURIER_MEDIA_URL,
      message: 'Clark County Courier WordPress media feed JSON parse failed',
    });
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
    return failureOf(SD_CLARK_COUNTY_COURIER_MINUTES.key, {
      kind: 'format',
      url: SD_CLARK_COUNTY_COURIER_MEDIA_URL,
      message: 'no fresh town roll-call minutes parsed from Clark County Courier media feed',
    });
  }

  return {
    kind: 'ok',
    directory: SD_CLARK_COUNTY_COURIER_MINUTES.key,
    rows: cleaned.rows,
    documents,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, 0),
  };
}
