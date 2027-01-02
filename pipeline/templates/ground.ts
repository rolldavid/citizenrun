// PIPE-templates step 3: every cited quote checked against the text of its page, fetched once per
// URL through the fetcher. Grounding never throws for a fetch outcome and never fails the stage
// (P8-18).
import { citationText } from '../collect/citation-pages.ts';
import { AL_GRAPHQL_URL, alabamaCodeSection, fetchAlabamaSection } from './al-law.ts';
import { groundCaliforniaCodeItems, isCaliforniaCodeUrl } from './ca-code-zip.ts';
import { fetchGaCharterFallback, gaCharterFallbackRoute } from './ga-charters.ts';
import { groundIndianaCodeItems, isIndianaCodeUrl } from './in-code-zip.ts';
import {
  NJ_STATUTES_ZIP_URL,
  fetchNjStatutesText,
  isNjStatuteGatewayUrl,
  type NjStatutesFetch,
} from './nj-law.ts';
import { nyOpenPdfUrl } from './ny-law.ts';
import { templateTransport } from './transport.ts';
import { statuteHtml } from './il-law.ts';
import { assertNever } from '@citizenrun/shared';
import { decodeHtml, decodeText } from '../crawlers/text-decode.ts';
import { DocxUnreadable, extractDocxText } from '../crawlers/text-docx.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { isCfbBuffer } from '../crawlers/text-cfb.ts';
import {
  LegacyOfficeUnreadable,
  extractDocText,
  extractXlsText,
} from '../crawlers/text-legacy-office.ts';
import { PdfUnreadable, extractPdfText, isHtmlAtPdfUrl, isPdfUrl } from '../crawlers/text-pdf.ts';
import { extractRtfText } from '../crawlers/text-rtf.ts';
import { storeText } from '../crawlers/text-store.ts';
import { isQuoteGrounded, textKeys, tightKey } from '../extract/grounding.ts';
import {
  loadSecondPublisherCorpus,
  matchSecondPublisherQuote,
  SECOND_PUBLISHER_STATES,
} from './second-publisher.ts';
import type { SecondPublisherCorpus, SecondPublisherLookup } from './second-publisher.ts';
import { RECORD_HOST_CLASSES } from '../lib/fetch/hosts.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { HI_SAVED_AT, isHawaiiReport, readHawaiiSalaryPages } from '../pay/hawaii-salaries.ts';
import { MO_SALARY_ISSUE, savedSalaryText } from '../pay/saved-salary.ts';
import {
  MA_COMPTROLLER_HOST,
  MA_SENATE_AGGREGATE,
  MA_SENATE_QUOTE,
  MA_SENATE_PERIOD,
  verifiedSenateAggregate,
} from '../pay/massachusetts-senate.ts';
import type { CitedNode } from './cited.ts';

export type QuoteReason =
  | 'grounded'
  | 'carried'
  | 'not_found'
  | 'refused'
  | 'challenge'
  | 'fetch_error'
  | 'not_https'
  | 'unsupported_type'
  | 'no_text_layer'
  | 'pdf_unreadable';

export const QUOTE_REASONS = [
  'grounded',
  'carried',
  'not_found',
  'refused',
  'challenge',
  'fetch_error',
  'not_https',
  'unsupported_type',
  'no_text_layer',
  'pdf_unreadable',
] as const satisfies readonly QuoteReason[];

export type GroundedMark = {
  readonly grounded: boolean;
  readonly checked_at: string | null;
  readonly text_sha256: string | null;
  readonly reason: QuoteReason;
};

export type GroundItem = { readonly path: string; readonly node: CitedNode };

export type PreviousMarks = Readonly<
  Record<string, GroundedMark & { readonly source_url: string; readonly quote: string }>
>;

/** Minimum age in years before a constitution or statute URL edition year triggers a warning. */
export const STALE_EDITION_AGE_YEARS = 3;

export type StaleEditionWarning = {
  readonly url: string;
  readonly editionYear: number;
  readonly currentYear: number;
  readonly quotes: number;
};

const STATUTE_OR_CONSTITUTION_URL_RE =
  /(?:^|[/_.-])(?:const(?:itution)?|statutes?|codes?|laws?|cencode|revisor|joint-features-document-library)(?:[/_.-]|$)/iu;
const STATUTE_OR_CONSTITUTION_CITATION_RE =
  /\b(?:const\.?|constitution|o\.c\.g\.a\.?|stat\.?|code|c\.r\.s\.?|u\.s\.c\.?|rev\.?\s*stat\.?|gen\.?\s*stat\.?|election\s+law)\b/iu;
const NON_CODIFIED_URL_RE =
  /(?:^|[/_.-])(?:bills?|signed-legislation|session|acts?|guide|handbook|manual|report|salary|calendar|charter|ordinance|hb-?\d+|sb-?\d+)(?:[/_.-]|$)/iu;
const UPLOAD_DATE_SEGMENT_RE =
  /\/(?:wp-content\/uploads|uploads|sites\/default\/files)\/\d{4}(?:\/\d{2})?\//giu;
const EDITION_YEAR_RE = /(?<!\d)(20\d{2})(?!\d)/gu;

/**
 * Extracts the edition year embedded in a constitution or codified statute URL path (for example,
 * `2ga-const-(v2)-2016-pdf.pdf` or `/statutes/2022/cite/204C.33`), or null when the URL is not a
 * versioned constitution/statute edition. When `maxYear` is given, years above it (such as section
 * numbers) are ignored.
 */
export function extractStatuteEditionYear(
  url: string,
  citation?: string,
  maxYear = 2099,
): number | null {
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(url).pathname);
  } catch {
    return null;
  }
  if (NON_CODIFIED_URL_RE.test(pathname)) {
    return null;
  }
  const isLegalCode =
    STATUTE_OR_CONSTITUTION_URL_RE.test(pathname) ||
    (citation !== undefined && STATUTE_OR_CONSTITUTION_CITATION_RE.test(citation));
  if (!isLegalCode) {
    return null;
  }
  const cleanedPath = pathname.replace(UPLOAD_DATE_SEGMENT_RE, '/');
  let latest: number | null = null;
  for (const match of cleanedPath.matchAll(EDITION_YEAR_RE)) {
    const year = Number(match[1]);
    if (year <= maxYear && (latest === null || year > latest)) {
      latest = year;
    }
  }
  return latest;
}

/**
 * Flags quoted constitution or statute URLs carrying an edition year older than `maxAgeYears`
 * relative to `currentYear`, so outdated editions that still pass text matching are surfaced.
 */
export function staleEditionWarnings(
  items: readonly GroundItem[],
  currentYear: number,
  maxAgeYears = STALE_EDITION_AGE_YEARS,
): readonly StaleEditionWarning[] {
  const byUrl = new Map<string, GroundItem[]>();
  for (const item of items) {
    const list = byUrl.get(item.node.source_url);
    if (list === undefined) {
      byUrl.set(item.node.source_url, [item]);
    } else {
      list.push(item);
    }
  }
  const warnings: StaleEditionWarning[] = [];
  for (const [url, group] of byUrl) {
    let editionYear: number | null = null;
    for (const item of group) {
      const candidate = extractStatuteEditionYear(url, item.node.citation, currentYear);
      if (candidate !== null) {
        editionYear = candidate;
        break;
      }
    }
    if (editionYear !== null && currentYear - editionYear >= maxAgeYears) {
      warnings.push({ url, editionYear, currentYear, quotes: group.length });
    }
  }
  return warnings;
}

/**
 * Official documents over the fetcher's 20 MB page limit that have no smaller official copy, each
 * read whole with its own cap. Waterbury's charter as amended in 2024 is a 29.8 MB PDF.
 */
export const LARGE_DOCUMENT_MAX_BYTES: ReadonlyMap<string, number> = new Map([
  ['https://waterburyct.org/filestorage/103431/106697/106738/2025_Charter.pdf', 40_000_000],
]);

/** The outcome of reading one page: its text, or why it has none. */
type PageText =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'none'; readonly reason: QuoteReason };

/** A fetch outcome that gives no page: the reason a quote of that page stays ungrounded. */
function refusalReason(result: Exclude<FetchResult, { kind: 'ok' }>): QuoteReason {
  switch (result.kind) {
    case 'disallowed':
      return result.reason === 'not_https' ? 'not_https' : 'refused';
    case 'challenge':
      return 'challenge';
    case 'error':
    case 'not_modified':
      return 'fetch_error';
    default:
      return assertNever(result);
  }
}

function mediaType(contentType: string | null): string {
  return (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

const MIN_BROWSER_HTML_TEXT_CHARS = 120;
const LOADING_SHELL_PATTERN = /^(?:loading(?:\.{3})?|please wait(?:\.{3})?)$/iu;

function isHtmlMedia(contentType: string | null): boolean {
  const media = mediaType(contentType);
  return media === 'text/html' || media === 'application/xhtml+xml';
}

function isSparseBrowserShell(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length < MIN_BROWSER_HTML_TEXT_CHARS || LOADING_SHELL_PATTERN.test(trimmed);
}

function isIncompleteBrowserHtml(
  result: FetchResult,
  page: PageText,
  group: readonly GroundItem[],
): boolean {
  if (result.kind !== 'ok' || result.via !== 'browser' || !isHtmlMedia(result.contentType)) {
    return false;
  }
  if (page.kind === 'none') {
    return true;
  }
  const trimmed = page.text.trim();
  if (trimmed.length === 0) {
    return true;
  }
  if (!isSparseBrowserShell(trimmed)) {
    return false;
  }
  const keys = textKeys(page.text);
  return group.every(({ node }) => !isQuoteGrounded(node.quote, keys));
}

function hasUrlExtension(raw: string, ext: string): boolean {
  try {
    return new URL(raw).pathname.toLowerCase().endsWith(ext);
  } catch {
    return false;
  }
}

async function pageText(
  ctx: RunContext,
  result: Extract<FetchResult, { kind: 'ok' }>,
  allowStructuredText = false,
): Promise<PageText> {
  const body = await ctx.bucket.getBytes(result.cacheKey);
  if (body === null) {
    return { kind: 'none', reason: 'fetch_error' };
  }
  const media = mediaType(result.contentType);
  if (
    media === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    ((media === 'application/zip' || media === 'application/octet-stream' || media === '') &&
      hasUrlExtension(result.finalUrl, '.docx'))
  ) {
    try {
      const text = await extractDocxText(body);
      return text.trim().length > 0
        ? { kind: 'text', text }
        : { kind: 'none', reason: 'unsupported_type' };
    } catch (error) {
      if (error instanceof DocxUnreadable) {
        return { kind: 'none', reason: 'unsupported_type' };
      }
      throw error;
    }
  }
  if (
    media === 'application/msword' ||
    ((media === 'application/octet-stream' || media === '') &&
      hasUrlExtension(result.finalUrl, '.doc') &&
      isCfbBuffer(body))
  ) {
    try {
      const text = extractDocText(body);
      return text.trim().length > 0
        ? { kind: 'text', text }
        : { kind: 'none', reason: 'unsupported_type' };
    } catch (error) {
      if (error instanceof LegacyOfficeUnreadable) {
        return { kind: 'none', reason: 'unsupported_type' };
      }
      throw error;
    }
  }
  if (
    media === 'application/vnd.ms-excel' ||
    ((media === 'application/octet-stream' || media === '') &&
      hasUrlExtension(result.finalUrl, '.xls') &&
      isCfbBuffer(body))
  ) {
    try {
      const text = extractXlsText(body);
      return text.trim().length > 0
        ? { kind: 'text', text }
        : { kind: 'none', reason: 'unsupported_type' };
    } catch (error) {
      if (error instanceof LegacyOfficeUnreadable) {
        return { kind: 'none', reason: 'unsupported_type' };
      }
      throw error;
    }
  }
  switch (media) {
    case 'text/html':
    case 'application/xhtml+xml':
      return {
        kind: 'text',
        text: extractHtmlText(statuteHtml(result.finalUrl, decodeHtml(body, result.contentType))),
      };
    case 'application/pdf': {
      try {
        const pdf = await extractPdfText(body, result.finalUrl);
        return pdf.hasTextLayer
          ? { kind: 'text', text: pdf.text }
          : { kind: 'none', reason: 'no_text_layer' };
      } catch (error) {
        if (error instanceof PdfUnreadable) {
          return { kind: 'none', reason: 'pdf_unreadable' };
        }
        throw error;
      }
    }
    case 'text/plain':
      return { kind: 'text', text: decodeText(body, result.contentType).normalize('NFC') };
    case 'application/rtf':
    case 'text/rtf':
      return { kind: 'text', text: extractRtfText(body) };
    case 'text/csv':
    case 'application/csv':
    case 'application/text':
    case 'application/json':
      return allowStructuredText
        ? { kind: 'text', text: decodeText(body, result.contentType).normalize('NFC') }
        : { kind: 'none', reason: 'unsupported_type' };
    default:
      if (
        allowStructuredText &&
        (media === 'application/octet-stream' || media === 'binary/octet-stream' || media === '') &&
        (hasUrlExtension(result.finalUrl, '.csv') || hasUrlExtension(result.finalUrl, '.json'))
      ) {
        return { kind: 'text', text: decodeText(body, result.contentType).normalize('NFC') };
      }
      return { kind: 'none', reason: 'unsupported_type' };
  }
}

/** Body limit for official template PDFs such as municipal charters. */
export const TEMPLATE_PDF_MAX_BYTES = 50_000_000;

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return 'invalid';
  }
}

function pathnameOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return 'invalid';
  }
}

async function markText(
  ctx: RunContext,
  marks: Record<string, GroundedMark>,
  group: readonly GroundItem[],
  text: string,
  checkedAt: string,
  strict?: ReadonlySet<string>,
  direct = false,
): Promise<void> {
  const sha = await storeText(ctx.bucket, text);
  const keys = textKeys(text);
  for (const { path, node } of group) {
    // For calendar rules preserve punctuation, decimal points and signs. A manual copy,
    // a changed address or a carried template value cannot give a new check date.
    const verified = strict?.has(path)
      ? direct && keys.tight.includes(tightKey(node.quote))
      : isQuoteGrounded(node.quote, keys);
    marks[path] = verified
      ? { grounded: true, checked_at: checkedAt, text_sha256: sha, reason: 'grounded' }
      : { grounded: false, checked_at: checkedAt, text_sha256: sha, reason: 'not_found' };
  }
}

/**
 * One mark per item, keyed by its path. A page that cannot be fetched carries forward an earlier
 * grounding of the same path, URL and quote with its own `checked_at` (reason `carried`), so the
 * 180-day freshness counts from the last successful check; any other quote of it is ungrounded.
 */
export async function groundCited(
  ctx: RunContext,
  items: readonly GroundItem[],
  opts: {
    readonly state: string | null;
    readonly previous: PreviousMarks | null;
    readonly rulePaths?: ReadonlySet<string>;
    // Identity-bound evidence for this invocation. Generic carried marks or
    // earlier serialized template receipts can never populate this map.
    readonly browserRules?: Map<GroundItem, GroundedMark>;
    /** A policy refusal, redirect, missing page or unreadable response never qualifies. */
    readonly outages?: Set<string>;
    /** Optional second law publisher corpus loader for the 9 covered states when primary fetch fails. */
    readonly secondPublisher?: SecondPublisherLookup;
    /**
     * When true, allows falling back to verified saved citations or owner saves for any state
     * when the live source cannot be read directly from CI.
     */
    readonly allowSavedCitation?: boolean;
    /**
     * When true, also decodes official structured text exports (CSV and JSON, including S3/CDN
     * `octet-stream` responses for `.csv`/`.json` URLs and `application/text` CSV endpoints) for
     * quote grounding. Kept off by default for statutory templates.
     */
    readonly allowStructuredText?: boolean;
  },
): Promise<Record<string, GroundedMark>> {
  const marks: Record<string, GroundedMark> = {};
  const transport =
    ctx.isCi && opts.rulePaths && opts.outages
      ? templateTransport(ctx.now, opts.previous, opts.rulePaths)
      : null;

  const byUrl = new Map<string, GroundItem[]>();
  const caCodeItems: GroundItem[] = [];
  for (const item of items) {
    if (isCaliforniaCodeUrl(item.node.source_url)) {
      caCodeItems.push(item);
      continue;
    }
    const list = byUrl.get(item.node.source_url);
    if (list === undefined) {
      byUrl.set(item.node.source_url, [item]);
    } else {
      list.push(item);
    }
  }
  if (caCodeItems.length > 0) {
    const caToGround: GroundItem[] = [];
    const caByUrl = new Map<string, GroundItem[]>();
    for (const item of caCodeItems) {
      const list = caByUrl.get(item.node.source_url);
      if (list === undefined) {
        caByUrl.set(item.node.source_url, [item]);
      } else {
        list.push(item);
      }
    }
    for (const [url, group] of caByUrl) {
      if (transport?.retain(url, group, marks)) continue;
      caToGround.push(...group);
    }
    if (caToGround.length > 0) {
      Object.assign(
        marks,
        await groundCaliforniaCodeItems(ctx, caToGround, {
          state: opts.state,
          previous: opts.previous,
          ...(opts.rulePaths === undefined ? {} : { rulePaths: opts.rulePaths }),
          ...(opts.outages === undefined ? {} : { outages: opts.outages }),
        }),
      );
    }
  }
  const report =
    opts.state === 'HI' && [...byUrl.keys()].some(isHawaiiReport)
      ? await readHawaiiSalaryPages(ctx)
      : null;
  let njStatutesCache: Promise<NjStatutesFetch> | null = null;
  const indianaItems: GroundItem[] = [];
  let secondCorpusLoaded = false;
  let secondCorpus: SecondPublisherCorpus | null = null;
  const getSecondCorpus = async (): Promise<SecondPublisherCorpus | null> => {
    if (secondCorpusLoaded) return secondCorpus;
    secondCorpusLoaded = true;
    if (opts.state === null || !SECOND_PUBLISHER_STATES.has(opts.state.toUpperCase())) {
      return null;
    }
    const loader = opts.secondPublisher ?? loadSecondPublisherCorpus;
    secondCorpus = await loader(ctx, opts.state);
    return secondCorpus;
  };
  for (const [url, group] of byUrl) {
    if (isHawaiiReport(url)) {
      const text = report?.get(url);
      if (text !== undefined) {
        await markText(ctx, marks, group, text, HI_SAVED_AT, opts.rulePaths);
      } else {
        // A changed or missing manual source must not carry forward a prior match.
        for (const { path } of group) {
          marks[path] = { grounded: false, checked_at: null, text_sha256: null, reason: 'refused' };
        }
      }
      continue;
    }
    // The payroll portal is allowed here only for one aggregate. Never
    // request raw rows, follow redirects or carry an old check on failure.
    const senate = hostOf(url) === MA_COMPTROLLER_HOST;
    const day = ctx.now.toISOString().slice(0, 10);
    if (
      senate &&
      (opts.state !== 'MA' ||
        url !== MA_SENATE_AGGREGATE ||
        day < MA_SENATE_PERIOD.from ||
        day > MA_SENATE_PERIOD.through ||
        !group.every(
          ({ path, node }) => path === 'legislature.0.pay' && node.quote === MA_SENATE_QUOTE,
        ))
    ) {
      for (const { path } of group)
        marks[path] = { grounded: false, checked_at: null, text_sha256: null, reason: 'refused' };
      continue;
    }
    if (!senate && transport?.retain(url, group, marks)) continue;
    if (!senate && isIndianaCodeUrl(url)) {
      indianaItems.push(...group);
      continue;
    }
    const alSection = senate ? null : alabamaCodeSection(url);
    const njGateway = !senate && alSection === null && isNjStatuteGatewayUrl(url);
    const nyPdfUrl = !senate && alSection === null && !njGateway ? nyOpenPdfUrl(url) : null;
    const gaCharter =
      !senate && alSection === null && !njGateway && nyPdfUrl === null
        ? gaCharterFallbackRoute(url)
        : null;
    const directUrl = nyPdfUrl ?? url;
    const rulesOnly = group.every(({ path }) => opts.rulePaths?.has(path));
    const request = { redirected: false };
    const maxBytes = LARGE_DOCUMENT_MAX_BYTES.get(url);
    const effectiveMaxBytes =
      maxBytes ?? (isPdfUrl(directUrl) || nyPdfUrl !== null ? TEMPLATE_PDF_MAX_BYTES : undefined);
    const fetchDirect = async (): Promise<FetchResult> => {
      try {
        return await ctx.fetcher.fetch({
          url: directUrl,
          // A records host keeps its registered class (www.senate.gov is an adapter host); others crawl.
          class: senate
            ? 'api'
            : (RECORD_HOST_CLASSES[new URL(directUrl).hostname.toLowerCase()] ?? 'crawl'),
          method: 'GET',
          ...(effectiveMaxBytes === undefined ? {} : { maxBytes: effectiveMaxBytes }),
          ...(transport ||
          rulesOnly ||
          (opts.outages && group.some(({ path }) => opts.rulePaths?.has(path)))
            ? {
                followRedirect: (next: string) => {
                  request.redirected = true;
                  return !rulesOnly || new URL(next).origin === new URL(directUrl).origin;
                },
              }
            : {}),
          ...(senate ? { followRedirect: () => false } : {}),
          ...(opts.state === 'NV' || opts.allowSavedCitation
            ? { checkCitation: true as const }
            : {}),
          ...(opts.state === null ? {} : { state: opts.state }),
        });
      } catch (error) {
        // A refused or link-only host leaves its quotes ungrounded, never a failed stage.
        if (!(error instanceof ForbiddenHostError)) {
          throw error;
        }
        return { kind: 'disallowed', reason: 'blocked_host' };
      }
    };
    let result: FetchResult;
    let prefetchedPage: PageText | null = null;
    let usedAlGraphql = false;
    let usedNjZip = false;
    if (alSection !== null) {
      const alRead = await fetchAlabamaSection(ctx, alSection, opts.state);
      result = alRead.result;
      if (alRead.page?.kind === 'text') {
        prefetchedPage = alRead.page;
        usedAlGraphql = true;
      } else {
        prefetchedPage = alRead.page;
        if (
          result.kind !== 'disallowed' &&
          result.kind !== 'challenge' &&
          alRead.page?.reason !== 'unsupported_type'
        ) {
          const fallback = await fetchDirect();
          if (fallback.kind === 'ok') {
            const fallbackPage = await pageText(ctx, fallback);
            if (
              fallbackPage.kind === 'text' &&
              fallbackPage.text.trim().length > 0 &&
              (fallback.via === 'browser' || !isSparseBrowserShell(fallbackPage.text))
            ) {
              result = fallback;
              prefetchedPage = fallbackPage;
            }
          } else if (fallback.kind === 'disallowed' || fallback.kind === 'challenge') {
            result = fallback;
            prefetchedPage = null;
          }
        }
      }
    } else if (njGateway) {
      njStatutesCache ??= fetchNjStatutesText(ctx, opts.state);
      const njRead = await njStatutesCache;
      result = njRead.result;
      if (njRead.page?.kind === 'text') {
        prefetchedPage = njRead.page;
        usedNjZip = true;
      } else {
        prefetchedPage = njRead.page;
        if (result.kind !== 'disallowed' && result.kind !== 'challenge') {
          const fallback = await fetchDirect();
          if (fallback.kind === 'ok') {
            result = fallback;
            prefetchedPage = null;
          }
        }
      }
    } else {
      result = await fetchDirect();
      if (result.kind !== 'ok' && gaCharter !== null) {
        const gaFallback = await fetchGaCharterFallback(
          ctx,
          gaCharter,
          opts.state,
          TEMPLATE_PDF_MAX_BYTES,
        );
        if (gaFallback.kind === 'ok') {
          result = gaFallback;
        }
      }
    }
    if (result.kind === 'ok' && !senate) {
      const expectPdf =
        isPdfUrl(url) || isPdfUrl(directUrl) || isPdfUrl(result.finalUrl) || nyPdfUrl !== null;
      if (expectPdf) {
        const rawBody = await ctx.bucket.getBytes(result.cacheKey);
        if (isHtmlAtPdfUrl(directUrl, result.contentType, rawBody, true)) {
          // A PDF address answering HTTP 200 with HTML is a refusal/block page; keep prior proof.
          result = { kind: 'disallowed', reason: 'blocked_host' };
          prefetchedPage = null;
        }
      }
    }
    if (senate) {
      const raw =
        result.kind === 'ok' &&
        result.status === 200 &&
        result.finalUrl === url &&
        mediaType(result.contentType) === 'text/csv' &&
        result.bytes <= 1024
          ? await ctx.bucket.getBytes(result.cacheKey)
          : null;
      const text = raw && raw.byteLength <= 1024 ? new TextDecoder().decode(raw) : '';
      if (verifiedSenateAggregate(text, day)) {
        await markText(ctx, marks, group, text, ctx.now.toISOString());
      } else {
        for (const { path } of group)
          marks[path] = {
            grounded: false,
            checked_at: null,
            text_sha256: null,
            reason: result.kind === 'ok' ? 'not_found' : refusalReason(result),
          };
      }
      continue;
    }
    transport?.observe(url, result, request.redirected);
    if (
      !request.redirected &&
      result.kind === 'error' &&
      (((result.reason === 'network' || result.reason === 'timeout') && result.status === null) ||
        (result.reason === 'http_status' &&
          result.status !== null &&
          [500, 502, 503, 504].includes(result.status)))
    ) {
      for (const { path } of group) if (opts.rulePaths?.has(path)) opts.outages?.add(path);
    }
    let page: PageText;
    let checkedAt = ctx.now.toISOString();
    let localDirect = false;
    if (result.kind === 'ok') {
      page = prefetchedPage ?? (await pageText(ctx, result, opts.allowStructuredText === true));
      if (!usedAlGraphql && isIncompleteBrowserHtml(result, page, group)) {
        const retryResult = await fetchDirect();
        if (retryResult.kind === 'ok') {
          const retryPage = await pageText(ctx, retryResult, opts.allowStructuredText === true);
          if (
            retryPage.kind === 'text' &&
            (page.kind !== 'text' || retryPage.text.trim().length > page.text.trim().length)
          ) {
            result = retryResult;
            page = retryPage;
          }
        }
        if (
          result.via === 'browser' &&
          isHtmlMedia(result.contentType) &&
          page.kind === 'text' &&
          page.text.trim().length === 0
        ) {
          page = { kind: 'none', reason: 'fetch_error' };
        }
      }
    } else {
      page = { kind: 'none', reason: refusalReason(result) };
      const allowSavedCitation = opts.allowSavedCitation === true;
      const localBrowser =
        result.kind === 'disallowed' &&
        result.reason === 'local_only' &&
        result.localBrowser === true;
      const canFallbackToSaved = allowSavedCitation
        ? (result.kind === 'disallowed' &&
            (result.reason === 'local_only' || result.reason === 'blocked_host')) ||
          result.kind === 'challenge'
        : result.kind === 'disallowed' &&
          result.reason === 'local_only' &&
          (url === MO_SALARY_ISSUE || localBrowser);
      if (canFallbackToSaved) {
        const earlier = Object.values(opts.previous ?? {}).filter(
          (mark) => mark.source_url === url,
        );
        const lastRead = earlier
          .flatMap((mark) => mark.checked_at ?? [])
          .sort()
          .at(-1);
        // A readable response without checkable text cannot be dated by its template mark.
        const unreadable = earlier.some((mark) =>
          ['unsupported_type', 'no_text_layer', 'pdf_unreadable'].includes(mark.reason),
        );
        let saved: { readonly text: string; readonly savedAt: string } | null = null;
        if (!unreadable) {
          if (localBrowser || allowSavedCitation) {
            saved = await citationText(ctx, opts.state, url, lastRead ?? null, {
              allowSavedCitation,
            });
          }
          if (saved === null && (url === MO_SALARY_ISSUE || allowSavedCitation)) {
            saved = await savedSalaryText(ctx, opts.state, url, lastRead ?? null);
          }
        }
        if (saved) {
          page = { kind: 'text', text: saved.text };
          checkedAt = saved.savedAt;
          localDirect = localBrowser;
        }
      }
    }
    if (page.kind === 'text') {
      const direct =
        result.kind === 'ok' &&
        result.status === 200 &&
        (usedAlGraphql
          ? result.finalUrl === AL_GRAPHQL_URL && result.via !== 'browser'
          : usedNjZip
            ? result.finalUrl === NJ_STATUTES_ZIP_URL && result.via !== 'browser'
            : result.finalUrl.split('#')[0] === directUrl.split('#')[0]);
      await markText(
        ctx,
        marks,
        group,
        page.text,
        checkedAt,
        opts.rulePaths,
        direct || localDirect,
      );
      if (localDirect && opts.browserRules) {
        for (const item of group) {
          const mark = marks[item.path];
          if (opts.rulePaths?.has(item.path) && mark?.grounded && mark.reason === 'grounded') {
            opts.browserRules.set(item, mark);
          }
        }
      }
    } else if (result.kind === 'ok') {
      // The page was read but holds no text to check the quote against.
      for (const { path } of group) {
        marks[path] = { grounded: false, checked_at: null, text_sha256: null, reason: page.reason };
      }
    } else {
      const corpus = await getSecondCorpus();
      for (const { path, node } of group) {
        const earlier = opts.previous?.[path];
        // Keep a negative check across outages so a second refusal cannot revive an older issue.
        if (
          url === MO_SALARY_ISSUE &&
          earlier?.source_url === url &&
          earlier.quote === node.quote &&
          !earlier.grounded &&
          ['not_found', 'unsupported_type', 'no_text_layer', 'pdf_unreadable'].includes(
            earlier.reason,
          )
        ) {
          marks[path] = {
            grounded: false,
            checked_at: earlier.checked_at,
            text_sha256: earlier.text_sha256,
            reason: earlier.reason,
          };
          continue;
        }
        // When the primary official host could not be opened, check the verified second law
        // publisher inside the cited in-force section (never for strict calendar rulePaths, and
        // never overwriting a newer official checked_at date with an older edition date).
        if (corpus !== null && !opts.rulePaths?.has(path)) {
          const fallbackMatch = matchSecondPublisherQuote(corpus, node);
          if (fallbackMatch !== null) {
            const hasNewerEarlier =
              earlier !== undefined &&
              earlier.grounded &&
              earlier.source_url === node.source_url &&
              earlier.quote === node.quote &&
              earlier.checked_at !== null &&
              earlier.checked_at > fallbackMatch.editionAt;
            if (hasNewerEarlier) {
              marks[path] = {
                grounded: true,
                checked_at: earlier.checked_at,
                text_sha256: earlier.text_sha256,
                reason: 'carried',
              };
            } else {
              const sha = await storeText(ctx.bucket, fallbackMatch.sectionText);
              marks[path] = {
                grounded: true,
                checked_at: fallbackMatch.editionAt,
                text_sha256: sha,
                reason: 'grounded',
              };
            }
            continue;
          }
        }
        marks[path] =
          earlier !== undefined &&
          earlier.grounded &&
          earlier.source_url === node.source_url &&
          earlier.quote === node.quote
            ? {
                grounded: true,
                checked_at: earlier.checked_at,
                text_sha256: earlier.text_sha256,
                reason: 'carried',
              }
            : { grounded: false, checked_at: null, text_sha256: null, reason: page.reason };
      }
    }
    ctx.log.info('templates.ground', {
      host: hostOf(url),
      result: result.kind,
      quotes: group.length,
    });
  }
  if (indianaItems.length > 0) {
    const indianaMarks = await groundIndianaCodeItems(ctx, indianaItems, { state: opts.state });
    for (const { path, node } of indianaItems) {
      const mark = indianaMarks[path];
      if (mark === undefined) continue;
      if (mark.grounded || mark.reason === 'not_found') {
        marks[path] = mark;
        continue;
      }
      const earlier = opts.previous?.[path];
      marks[path] =
        earlier !== undefined &&
        earlier.grounded &&
        earlier.source_url === node.source_url &&
        earlier.quote === node.quote
          ? {
              grounded: true,
              checked_at: earlier.checked_at,
              text_sha256: earlier.text_sha256,
              reason: 'carried',
            }
          : mark;
    }
  }
  for (const counts of transport?.report() ?? []) {
    ctx.log.info('templates.transport', { state: opts.state, ...counts });
  }
  for (const warning of staleEditionWarnings(items, ctx.now.getUTCFullYear())) {
    ctx.log.warn('templates.stale_edition', {
      state: opts.state,
      host: hostOf(warning.url),
      pathname: pathnameOf(warning.url),
      edition_year: warning.editionYear,
      current_year: warning.currentYear,
      quotes: warning.quotes,
    });
  }
  return marks;
}
