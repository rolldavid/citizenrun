// PIPE-templates step 3: every cited quote checked against the text of its page, fetched once per
// URL through the fetcher. Grounding never throws for a fetch outcome and never fails the stage
// (P8-18).
import { assertNever } from '@citizenrun/shared';
import { decodeHtml, decodeText } from '../crawlers/text-decode.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { PdfUnreadable, extractPdfText } from '../crawlers/text-pdf.ts';
import { storeText } from '../crawlers/text-store.ts';
import { isQuoteGrounded, textKeys } from '../extract/grounding.ts';
import { RECORD_HOST_CLASSES } from '../lib/fetch/hosts.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { HI_SAVED_AT, isHawaiiReport, readHawaiiSalaryPages } from '../pay/hawaii-salaries.ts';
import { MO_SALARY_ISSUE, savedSalaryText } from '../pay/saved-salary.ts';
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

async function pageText(
  ctx: RunContext,
  result: Extract<FetchResult, { kind: 'ok' }>,
): Promise<PageText> {
  const body = await ctx.bucket.getBytes(result.cacheKey);
  if (body === null) {
    return { kind: 'none', reason: 'fetch_error' };
  }
  switch (mediaType(result.contentType)) {
    case 'text/html':
    case 'application/xhtml+xml':
      return { kind: 'text', text: extractHtmlText(decodeHtml(body, result.contentType)) };
    case 'application/pdf': {
      try {
        const pdf = await extractPdfText(body);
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
    default:
      return { kind: 'none', reason: 'unsupported_type' };
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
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
): Promise<void> {
  const sha = await storeText(ctx.bucket, text);
  const keys = textKeys(text);
  for (const { path, node } of group) {
    marks[path] = isQuoteGrounded(node.quote, keys)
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
  opts: { readonly state: string | null; readonly previous: PreviousMarks | null },
): Promise<Record<string, GroundedMark>> {
  const byUrl = new Map<string, GroundItem[]>();
  for (const item of items) {
    const list = byUrl.get(item.node.source_url);
    if (list === undefined) {
      byUrl.set(item.node.source_url, [item]);
    } else {
      list.push(item);
    }
  }
  const marks: Record<string, GroundedMark> = {};
  const report =
    opts.state === 'HI' && [...byUrl.keys()].some(isHawaiiReport)
      ? await readHawaiiSalaryPages(ctx)
      : null;
  for (const [url, group] of byUrl) {
    if (isHawaiiReport(url)) {
      const text = report?.get(url);
      if (text !== undefined) {
        await markText(ctx, marks, group, text, HI_SAVED_AT);
      } else {
        // A changed or missing manual source must not carry forward a prior match.
        for (const { path } of group) {
          marks[path] = { grounded: false, checked_at: null, text_sha256: null, reason: 'refused' };
        }
      }
      continue;
    }
    let result: FetchResult;
    try {
      result = await ctx.fetcher.fetch({
        url,
        // A records host keeps its registered class (www.senate.gov is an adapter host); others crawl.
        class: RECORD_HOST_CLASSES[new URL(url).hostname.toLowerCase()] ?? 'crawl',
        method: 'GET',
        ...(opts.state === null ? {} : { state: opts.state }),
      });
    } catch (error) {
      // A refused or link-only host leaves its quotes ungrounded, never a failed stage.
      if (!(error instanceof ForbiddenHostError)) {
        throw error;
      }
      result = { kind: 'disallowed', reason: 'blocked_host' };
    }
    let page: PageText;
    let checkedAt = ctx.now.toISOString();
    if (result.kind === 'ok') {
      page = await pageText(ctx, result);
    } else {
      page = { kind: 'none', reason: refusalReason(result) };
      if (
        result.kind === 'disallowed' &&
        result.reason === 'local_only' &&
        url === MO_SALARY_ISSUE
      ) {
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
        const saved = unreadable
          ? null
          : await savedSalaryText(ctx, opts.state, url, lastRead ?? null);
        if (saved) {
          page = { kind: 'text', text: saved.text };
          checkedAt = saved.savedAt;
        }
      }
    }
    if (page.kind === 'text') {
      await markText(ctx, marks, group, page.text, checkedAt);
    } else if (result.kind === 'ok') {
      // The page was read but holds no text to check the quote against.
      for (const { path } of group) {
        marks[path] = { grounded: false, checked_at: null, text_sha256: null, reason: page.reason };
      }
    } else {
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
  return marks;
}
