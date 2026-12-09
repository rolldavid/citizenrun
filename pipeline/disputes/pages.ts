// The one way the dispute loop reads a cited page: the host rule first (INV-88: nothing off the
// list is ever requested), then PIPE-fetch with class `crawl`, then PIPE-text-extract for HTML and
// PDF, and the text of every element for XML. A refused, challenged or failed request, and a page
// with no text to read, is `unreachable`.
import { hostAllowed } from '@citizenrun/shared/record';
import type { HostPattern } from '@citizenrun/shared/record';
import { decodeHtml, decodeText } from '../crawlers/text-decode.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { PdfUnreadable, extractPdfText } from '../crawlers/text-pdf.ts';
import type { RunContext } from '../lib/runner.ts';
import { parseXml } from '../lib/xml.ts';

export type PageRead =
  | { readonly kind: 'host_not_allowed' }
  | { readonly kind: 'unreachable' }
  | {
      readonly kind: 'ok';
      readonly url: string;
      readonly contentType: string | null;
      readonly body: Uint8Array;
      readonly text: string;
    };

function startsWith(body: Uint8Array, text: string): boolean {
  // A UTF-8 byte order mark is skipped.
  const bom = body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf ? 3 : 0;
  const head = Buffer.from(body.subarray(bom, bom + 64)).toString('latin1');
  return head.trimStart().startsWith(text);
}

/** Every element's text of a parsed XML document, in document order, one per line. */
function xmlText(node: unknown, out: string[]): void {
  if (typeof node === 'string') {
    if (node.trim() !== '') out.push(node.trim());
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) xmlText(item, out);
    return;
  }
  if (typeof node === 'object' && node !== null) {
    for (const [key, value] of Object.entries(node)) {
      if (!key.startsWith('@_') && !key.startsWith('?')) xmlText(value, out);
    }
  }
}

function isXml(contentType: string, body: Uint8Array): boolean {
  if (contentType.includes('html')) return false;
  return contentType.includes('xml') || (contentType === '' && startsWith(body, '<?xml'));
}

/** The page's text as PIPE-text-extract reads it; null when it has none. */
export async function pageText(
  body: Uint8Array,
  contentType: string | null,
): Promise<string | null> {
  const type = (contentType ?? '').toLowerCase();
  let text: string;
  if (type.includes('pdf') || startsWith(body, '%PDF')) {
    try {
      text = (await extractPdfText(body)).text;
    } catch (error) {
      if (error instanceof PdfUnreadable) return null;
      throw error;
    }
  } else if (isXml(type, body)) {
    const raw = decodeText(body, contentType);
    try {
      const out: string[] = [];
      xmlText(parseXml(raw), out);
      text = out.join('\n');
    } catch {
      text = raw;
    }
  } else if (type.includes('html') || startsWith(body, '<')) {
    text = extractHtmlText(decodeHtml(body, contentType));
  } else {
    text = decodeText(body, contentType);
  }
  return text.trim() === '' ? null : text;
}

/**
 * Reads `url` when its host is on `allowed`: `host_not_allowed` (and no request) when it is not,
 * `unreachable` when the fetch does not answer with a page or the page has no text.
 */
export async function readAllowedPage(
  ctx: RunContext,
  url: string,
  allowed: readonly HostPattern[],
): Promise<PageRead> {
  if (!hostAllowed(url, allowed)) {
    return { kind: 'host_not_allowed' };
  }
  const fetched = await ctx.fetcher.fetch({ url, class: 'crawl' });
  if (fetched.kind !== 'ok') {
    return { kind: 'unreachable' };
  }
  const body = await ctx.bucket.getBytes(fetched.cacheKey);
  if (body === null) {
    return { kind: 'unreachable' };
  }
  const text = await pageText(body, fetched.contentType);
  if (text === null) {
    return { kind: 'unreachable' };
  }
  return { kind: 'ok', url, contentType: fetched.contentType, body, text };
}
