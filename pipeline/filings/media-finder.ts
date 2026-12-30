// Reusable WordPress media API, eGov document-center, and civic sitemap candidate-file finder.
//
// Discovers newly uploaded candidate/qualifying lists on county and municipal sites running
// WordPress (`/wp-json/wp/v2/media?search=cand`, plus `qualif` in MS and GA), eGov document
// centers (`/egov/apps/document/center.egov?eGov_searchTitle=candidate` or by department), or
// civic sitemaps (`https://<host>/sitemap`).
//
// Strict operational and privacy rules:
// - Always open the normal public page first and stop at the first refusal (401/403/challenge).
// - Match candidate/qualifying keywords case-insensitively (e.g. `CAND25G.pdf`).
// - Mark files not linked from any public page as `unofficial: true` until linked or certified.
// - Strip any personal contact data from titles/labels in memory and flag contact-bearing files.
import { load } from 'cheerio';
import { SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import { PAGE_MAX_BYTES } from '../lib/fetch/fetcher.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';

/** Default WordPress media search terms for candidate lists. */
export const WP_MEDIA_DEFAULT_SEARCH_TERMS: readonly string[] = ['cand'];

/** Additional search terms for states whose local offices label candidate filings "qualifying". */
export const WP_MEDIA_QUALIFYING_STATES: ReadonlySet<string> = new Set(['GA', 'MS']);

const CANDIDATE_FILE_RE = /\b(?:cand\w*|qualif\w*|filing\w*|ballot\w*|nominee\w*)\b/iu;
const CANDIDATE_SUBSTRING_RE = /(?:cand|qualif|filing|ballot|nominee)/iu;
const DOCUMENT_EXT_RE = /\.(?:pdf|xlsx?|csv|docx?|jpe?g|png)(?:$|\?)/iu;
const CONTACT_FILE_RE = /\b(?:contact|address|phone|email)\b/iu;
const EGOV_DOC_RE = /\/egov\/documents\/(\d{9,11})_\d+\.[a-z0-9]+/iu;
const EGOV_ITEM_RE = /\/egov\/apps\/document\/center\.egov\?[^"'<>]*view=item&(?:amp;)?id=(\d+)/iu;

export type MediaDiscoverySource = 'wp_media' | 'egov_index' | 'civic_sitemap';

export type DiscoveredCandidateFile = {
  readonly url: string;
  readonly title: string;
  readonly uploadedOn: string | null;
  readonly source: MediaDiscoverySource;
  /** True when the file was discovered in a media/document index without a public page link. */
  readonly unofficial: boolean;
  /** True when the filename or title suggests embedded personal contact info to drop in memory. */
  readonly containsContactWarning: boolean;
  readonly itemId: string | null;
};

export type MediaDiscoveryResult =
  | {
      readonly kind: 'ok';
      readonly siteUrl: string;
      readonly files: readonly DiscoveredCandidateFile[];
      readonly requestsMade: number;
    }
  | {
      readonly kind: 'refused';
      readonly siteUrl: string;
      readonly status: number | null;
      readonly reason: string;
      readonly requestsMade: number;
    };

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function originOf(siteUrl: string): string | null {
  try {
    const parsed = new URL(siteUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    parsed.protocol = 'https:';
    return parsed.origin;
  } catch {
    return null;
  }
}

function cleanTitle(raw: string): string {
  const collapsed = raw
    .replace(/<[^>]+>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (collapsed === '' || looksPersonal(collapsed)) return '';
  return collapsed.slice(0, 240);
}

function normaliseHttpsUrl(raw: string, baseUrl: string): string | null {
  try {
    const parsed = new URL(raw.trim(), baseUrl);
    if (parsed.protocol === 'http:') parsed.protocol = 'https:';
    if (parsed.protocol !== 'https:') return null;
    parsed.hash = '';
    const href = parsed.href;
    if (looksPersonal(href)) return null;
    return SafeUrlSchema.safeParse(href).success ? href : null;
  } catch {
    return null;
  }
}

function isoDateFromValue(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2})/u.exec(value.trim());
  return match?.[1] ?? null;
}

function isoDateFromUnixSeconds(secondsText: string): string | null {
  const seconds = Number(secondsText);
  if (!Number.isFinite(seconds) || seconds < 946_684_800 || seconds > 4_102_444_800) return null;
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

/** WordPress media search terms for `state`: `cand`, plus `qualif` for MS and GA. */
export function wpMediaSearchTermsForState(state?: string | null): readonly string[] {
  const upper = state?.toUpperCase() ?? '';
  return WP_MEDIA_QUALIFYING_STATES.has(upper) ? ['cand', 'qualif'] : WP_MEDIA_DEFAULT_SEARCH_TERMS;
}

/** Builds WordPress `/wp-json/wp/v2/media` search URLs for a county or municipal site. */
export function buildWpMediaSearchUrls(siteUrl: string, state?: string | null): readonly string[] {
  const origin = originOf(siteUrl);
  if (origin === null) return [];
  return wpMediaSearchTermsForState(state).map(
    (term) =>
      `${origin}/wp-json/wp/v2/media?search=${encodeURIComponent(term)}&per_page=40&_fields=date,title,link,source_url`,
  );
}

/** Builds eGov document-center search URLs by title and optional department id. */
export function buildEgovDocumentSearchUrls(
  siteUrl: string,
  opts: { readonly departmentId?: string | number | null; readonly searchTitle?: string } = {},
): readonly string[] {
  const origin = originOf(siteUrl);
  if (origin === null) return [];
  const urls: string[] = [];
  if (
    opts.departmentId !== undefined &&
    opts.departmentId !== null &&
    String(opts.departmentId).trim() !== ''
  ) {
    urls.push(
      `${origin}/egov/apps/document/center.egov?eGov_searchDepartment=${encodeURIComponent(String(opts.departmentId).trim())}`,
    );
  }
  const title = opts.searchTitle ?? 'candidate';
  urls.push(
    `${origin}/egov/apps/document/center.egov?eGov_searchTitle=${encodeURIComponent(title)}`,
  );
  return urls;
}

/** Builds the civic `/sitemap` URL for discovering election and candidate pages. */
export function buildCivicSitemapUrl(siteUrl: string): string | null {
  const origin = originOf(siteUrl);
  return origin === null ? null : `${origin}/sitemap`;
}

/**
 * Parses a WordPress `/wp-json/wp/v2/media` JSON array into normalized candidate file pointers.
 * Compares names case-insensitively (`CAND25G.pdf` matches `cand`), flags unlinked uploads as
 * `unofficial: true`, and drops personal contact tokens in memory.
 */
export function parseWpMediaCandidateFiles(
  jsonText: string,
  opts: {
    readonly siteUrl: string;
    readonly linkedUrls?: ReadonlySet<string>;
    readonly electionYear?: number;
  },
): readonly DiscoveredCandidateFile[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const out: DiscoveredCandidateFile[] = [];
  const yearStr = opts.electionYear === undefined ? null : String(opts.electionYear);
  const shortYearStr = yearStr === null ? null : yearStr.slice(2);

  for (const item of parsed) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    const rawUrl =
      typeof rec['source_url'] === 'string'
        ? rec['source_url']
        : typeof rec['link'] === 'string'
          ? rec['link']
          : null;
    if (rawUrl === null) continue;
    const url = normaliseHttpsUrl(rawUrl, opts.siteUrl);
    if (url === null || seen.has(url)) continue;

    const titleField = rec['title'];
    const rawTitle =
      typeof titleField === 'string'
        ? titleField
        : typeof titleField === 'object' &&
            titleField !== null &&
            typeof (titleField as Record<string, unknown>)['rendered'] === 'string'
          ? String((titleField as Record<string, unknown>)['rendered'])
          : '';
    const title = cleanTitle(rawTitle);
    const haystack = `${url} ${rawTitle}`.toLowerCase();
    if (!CANDIDATE_SUBSTRING_RE.test(haystack) && !CANDIDATE_FILE_RE.test(haystack)) continue;
    if (!DOCUMENT_EXT_RE.test(url) && !CANDIDATE_FILE_RE.test(haystack)) continue;
    if (
      yearStr !== null &&
      shortYearStr !== null &&
      !haystack.includes(yearStr) &&
      !haystack.includes(shortYearStr) &&
      !(isoDateFromValue(rec['date'])?.startsWith(yearStr) ?? false)
    ) {
      continue;
    }

    seen.add(url);
    const uploadedOn = isoDateFromValue(rec['date']);
    const linked = opts.linkedUrls?.has(url) ?? false;
    out.push({
      url,
      title,
      uploadedOn,
      source: 'wp_media',
      unofficial: !linked,
      containsContactWarning: CONTACT_FILE_RE.test(haystack),
      itemId:
        typeof rec['id'] === 'number' || typeof rec['id'] === 'string' ? String(rec['id']) : null,
    });
  }

  return out.sort(
    (a, b) => byteOrder(b.uploadedOn ?? '', a.uploadedOn ?? '') || byteOrder(a.url, b.url),
  );
}

/**
 * Parses an eGov document-center index HTML page for candidate filing PDFs and item links,
 * deriving upload dates from Unix-timestamp filenames (`/egov/documents/<unix>_<id>.pdf`).
 */
export function parseEgovDocumentIndexFiles(
  html: string,
  baseUrl: string,
  opts: {
    readonly linkedUrls?: ReadonlySet<string>;
    readonly electionYear?: number;
  } = {},
): readonly DiscoveredCandidateFile[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: DiscoveredCandidateFile[] = [];
  const yearStr = opts.electionYear === undefined ? null : String(opts.electionYear);

  $('a[href]').each((_, element) => {
    const href = $(element).attr('href');
    if (href === undefined) return;
    const url = normaliseHttpsUrl(href, baseUrl);
    if (url === null || seen.has(url)) return;

    const docMatch = EGOV_DOC_RE.exec(url);
    const itemMatch = EGOV_ITEM_RE.exec(url);
    if (docMatch === null && itemMatch === null && !DOCUMENT_EXT_RE.test(url)) return;

    const anchorRaw = $(element).text().replace(/\s+/gu, ' ').trim();
    const haystack = `${url} ${anchorRaw}`.toLowerCase();
    if (!CANDIDATE_SUBSTRING_RE.test(haystack)) return;
    const uploadedOn = docMatch?.[1] !== undefined ? isoDateFromUnixSeconds(docMatch[1]) : null;
    if (
      yearStr !== null &&
      !haystack.includes(yearStr) &&
      !(uploadedOn?.startsWith(yearStr) ?? false)
    ) {
      return;
    }

    seen.add(url);
    const title = cleanTitle(anchorRaw);
    const linked = opts.linkedUrls?.has(url) ?? false;
    out.push({
      url,
      title,
      uploadedOn,
      source: 'egov_index',
      unofficial: !linked,
      containsContactWarning: CONTACT_FILE_RE.test(haystack),
      itemId: itemMatch?.[1] ?? null,
    });
  });

  return out.sort(
    (a, b) => byteOrder(b.uploadedOn ?? '', a.uploadedOn ?? '') || byteOrder(a.url, b.url),
  );
}

/**
 * Parses a civic `/sitemap` HTML page for hidden or nested election and candidate page links.
 */
export function parseCivicSitemapCandidatePages(
  html: string,
  baseUrl: string,
): readonly DiscoveredCandidateFile[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: DiscoveredCandidateFile[] = [];

  $('a[href]').each((_, element) => {
    const href = $(element).attr('href');
    if (href === undefined) return;
    const url = normaliseHttpsUrl(href, baseUrl);
    if (url === null || seen.has(url)) return;
    const anchorRaw = $(element).text().replace(/\s+/gu, ' ').trim();
    const haystack = `${url} ${anchorRaw}`.toLowerCase();
    if (!CANDIDATE_SUBSTRING_RE.test(haystack) && !/\belection/iu.test(haystack)) return;
    seen.add(url);
    out.push({
      url,
      title: cleanTitle(anchorRaw),
      uploadedOn: null,
      source: 'civic_sitemap',
      unofficial: false,
      containsContactWarning: CONTACT_FILE_RE.test(haystack),
      itemId: null,
    });
  });

  return out.sort((a, b) => byteOrder(a.url, b.url));
}

function isHostRefusal(
  result: FetchResult,
): { readonly status: number | null; readonly reason: string } | null {
  if (result.kind === 'challenge') {
    return { status: result.status, reason: 'challenge' };
  }
  if (result.kind === 'disallowed') {
    return { status: null, reason: result.reason };
  }
  if (result.kind === 'error' && (result.status === 401 || result.status === 403)) {
    return { status: result.status, reason: `http_${String(result.status)}` };
  }
  return null;
}

async function fetchTextInMemory(
  ctx: RunContext,
  url: string,
  state?: string,
): Promise<{ readonly result: FetchResult; readonly text: string | null }> {
  const chunks: Buffer[] = [];
  const streamed = await ctx.fetcher.stream(
    {
      url,
      class: 'crawl',
      maxBytes: PAGE_MAX_BYTES,
      ...(state === undefined ? {} : { state }),
    },
    async (body) => {
      for await (const chunk of body) {
        chunks.push(Buffer.from(chunk as Uint8Array));
      }
      return 'done';
    },
  );
  if (streamed.kind !== 'streamed') {
    return { result: streamed, text: null };
  }
  const text = chunks.length === 0 ? '' : new TextDecoder('utf-8').decode(Buffer.concat(chunks));
  return {
    result: {
      kind: 'ok',
      finalUrl: streamed.finalUrl,
      status: streamed.status,
      contentType: null,
      etag: null,
      lastModified: null,
      sha256: '0'.repeat(64),
      bytes: text.length,
      cacheKey: '',
    },
    text,
  };
}

/**
 * Queries WordPress media API and/or eGov document index (and optionally civic `/sitemap`) for
 * candidate filing lists on a county or municipal host. Always opens the normal page first (unless
 * `normalPageChecked` is true) and stops immediately on the first host refusal.
 */
export async function discoverCandidateMediaFiles(
  ctx: RunContext,
  input: {
    readonly siteUrl: string;
    readonly state?: string;
    readonly systems: readonly MediaDiscoverySource[];
    readonly egovDepartmentId?: string | number | null;
    readonly linkedUrls?: ReadonlySet<string>;
    readonly electionYear?: number;
    readonly normalPageChecked?: boolean;
  },
): Promise<MediaDiscoveryResult> {
  let requestsMade = 0;
  const linked = new Set<string>(input.linkedUrls ?? []);

  if (input.normalPageChecked !== true) {
    requestsMade += 1;
    const normal = await fetchTextInMemory(ctx, input.siteUrl, input.state);
    const refused = isHostRefusal(normal.result);
    if (refused !== null) {
      return {
        kind: 'refused',
        siteUrl: input.siteUrl,
        status: refused.status,
        reason: refused.reason,
        requestsMade,
      };
    }
    if (normal.text !== null) {
      const $ = load(normal.text);
      $('a[href]').each((_, el) => {
        const href = $(el).attr('href');
        if (href === undefined) return;
        const abs = normaliseHttpsUrl(href, input.siteUrl);
        if (abs !== null) linked.add(abs);
      });
    }
  }

  const byUrl = new Map<string, DiscoveredCandidateFile>();

  if (input.systems.includes('wp_media')) {
    for (const queryUrl of buildWpMediaSearchUrls(input.siteUrl, input.state)) {
      requestsMade += 1;
      const fetched = await fetchTextInMemory(ctx, queryUrl, input.state);
      const refused = isHostRefusal(fetched.result);
      if (refused !== null) {
        return {
          kind: 'refused',
          siteUrl: input.siteUrl,
          status: refused.status,
          reason: refused.reason,
          requestsMade,
        };
      }
      if (fetched.text === null) continue;
      for (const file of parseWpMediaCandidateFiles(fetched.text, {
        siteUrl: input.siteUrl,
        linkedUrls: linked,
        ...(input.electionYear === undefined ? {} : { electionYear: input.electionYear }),
      })) {
        if (!byUrl.has(file.url)) byUrl.set(file.url, file);
      }
    }
  }

  if (input.systems.includes('egov_index')) {
    for (const queryUrl of buildEgovDocumentSearchUrls(input.siteUrl, {
      departmentId: input.egovDepartmentId ?? null,
    })) {
      requestsMade += 1;
      const fetched = await fetchTextInMemory(ctx, queryUrl, input.state);
      const refused = isHostRefusal(fetched.result);
      if (refused !== null) {
        return {
          kind: 'refused',
          siteUrl: input.siteUrl,
          status: refused.status,
          reason: refused.reason,
          requestsMade,
        };
      }
      if (fetched.text === null) continue;
      for (const file of parseEgovDocumentIndexFiles(fetched.text, queryUrl, {
        linkedUrls: linked,
        ...(input.electionYear === undefined ? {} : { electionYear: input.electionYear }),
      })) {
        if (!byUrl.has(file.url)) byUrl.set(file.url, file);
      }
    }
  }

  if (input.systems.includes('civic_sitemap')) {
    const sitemapUrl = buildCivicSitemapUrl(input.siteUrl);
    if (sitemapUrl !== null) {
      requestsMade += 1;
      const fetched = await fetchTextInMemory(ctx, sitemapUrl, input.state);
      const refused = isHostRefusal(fetched.result);
      if (refused !== null) {
        return {
          kind: 'refused',
          siteUrl: input.siteUrl,
          status: refused.status,
          reason: refused.reason,
          requestsMade,
        };
      }
      if (fetched.text !== null) {
        for (const page of parseCivicSitemapCandidatePages(fetched.text, sitemapUrl)) {
          if (!byUrl.has(page.url)) byUrl.set(page.url, page);
        }
      }
    }
  }

  const files = [...byUrl.values()].sort(
    (a, b) => byteOrder(b.uploadedOn ?? '', a.uploadedOn ?? '') || byteOrder(a.url, b.url),
  );
  return {
    kind: 'ok',
    siteUrl: input.siteUrl,
    files,
    requestsMade,
  };
}
