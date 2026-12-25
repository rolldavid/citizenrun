// A local browser can finish an exact queued legal citation for a cloud
// reader. Use the direct response only for this reviewed collection of laws.
// A new jurisdiction needs its own origin, path and document identity checks.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { BrowserManifestRowSchema } from '../lib/fetch/browser-manifest.ts';
import type { BrowserManifestRow } from '../lib/fetch/types.ts';
import { UNTRUSTED_PAGE_MAX_BYTES } from '../lib/fetch/untrusted.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { PdfUnreadable, extractPdfText } from '../crawlers/text-pdf.ts';

import { nevadaLegal } from './nevada-legal.ts';

const SAVED_CITATION_PDF_MAX_BYTES = 50_000_000;

function key(url: string) {
  return bucketKeys.citationPage(createHash('sha256').update(url).digest('hex'));
}

function normalizedDocumentUrl(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  parsed.hash = '';
  return parsed.href;
}

function mediaType(contentType: string | null): string {
  return (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

export async function indexCitationPages(bucket: DataBucket, rows: readonly BrowserManifestRow[]) {
  // Record the last attempt even if it failed. Do not copy redirect targets,
  // cookies, or form data to this lookup. The original manifest is unchanged.
  const last = new Map<string, BrowserManifestRow>();
  for (const row of rows) {
    if (row.via !== 'browser_local') continue;
    const nv = nevadaLegal(row.url);
    if (nv !== null) {
      if (nv.document === row.url) last.set(row.url, row);
      continue;
    }
    const normalized = normalizedDocumentUrl(row.url);
    if (normalized !== null && normalized === row.url) {
      last.set(row.url, row);
    }
  }
  for (const [url, row] of last) {
    const previous = await bucket.readIndexFile(key(url), BrowserManifestRowSchema);
    if (previous && Date.parse(previous.fetched_at) > Date.parse(row.fetched_at)) continue;
    await bucket.putJson(
      key(url),
      row.final_url === url
        ? row
        : { ...row, final_url: url, status: null, key: null, bytes: null, sha256: null },
      BrowserManifestRowSchema,
    );
  }
}

export type CitationTextOptions = {
  /**
   * When true, allows reading a verified hash-checked saved citation for any state's HTTPS URL,
   * supporting HTML, PDF, and plain-text captures in addition to the Nevada chapter index.
   */
  readonly allowSavedCitation?: boolean;
};

/** Use only after the normal reader explicitly returned browser-local (or allowSavedCitation is set).
 * Direct evidence lasts seven days at most. Never date it to a replay. */
export async function citationText(
  ctx: Pick<RunContext, 'now' | 'bucket'>,
  state: string | null,
  url: string,
  lastRead: string | null,
  opts: CitationTextOptions = {},
) {
  const nv = nevadaLegal(url);
  if (nv !== null) {
    if (state !== 'NV') return null;
    const row = await ctx.bucket.readIndexFile(key(nv.document), BrowserManifestRowSchema);
    if (
      !row ||
      row.url !== nv.document ||
      row.final_url !== nv.document ||
      row.via !== 'browser_local' ||
      row.capture !== null ||
      row.status !== 200 ||
      row.content_type !== 'text/html' ||
      !row.sha256 ||
      !row.bytes ||
      row.bytes > UNTRUSTED_PAGE_MAX_BYTES ||
      row.key !== bucketKeys.rawCache(row.sha256, 'html')
    )
      return null;
    const when = Date.parse(row.fetched_at);
    const age = ctx.now.getTime() - when;
    if (
      !Number.isFinite(age) ||
      age < 0 ||
      age >= 7 * 86400000 ||
      (lastRead !== null && !(when >= Date.parse(lastRead)))
    )
      return null;
    if ((await ctx.bucket.head(row.key))?.size !== row.bytes) return null;
    const bytes = await ctx.bucket.getBytes(row.key);
    if (
      !bytes ||
      bytes.length !== row.bytes ||
      createHash('sha256').update(bytes).digest('hex') !== row.sha256
    )
      return null;
    const html = new TextDecoder('utf-8').decode(bytes);
    if (html.includes('\uFFFD')) return null;
    const text = extractHtmlText(html);
    if (!nv.identifies(text.slice(0, 8192).replace(/\s+/gu, ' ').trim())) return null;
    if (nv.section) {
      // A link to a numbered section must resolve on the captured chapter.
      // A table of contents link alone is insufficient.
      const $ = load(html, { sourceCodeLocationInfo: true });
      const anchors = $('a[name],a[id]').toArray();
      let start: number | null = null;
      let end = html.length;
      for (const a of anchors) {
        const id = $(a).attr('name') ?? $(a).attr('id');
        if (!id || !/^NRS[0-9]{1,3}[A-Z]?Sec[0-9]{3,6}$/u.test(id)) continue;
        const at = a.sourceCodeLocation?.startOffset;
        if (at == null) return null;
        if (id === nv.section) {
          if (
            start !== null ||
            $(a).closest('[hidden],[aria-hidden=true],template,nav,aside,header,footer').length
          )
            return null;
          start = at;
        } else if (start !== null && end === html.length) end = at;
      }
      if (start === null) return null;
      return { text: extractHtmlText(html.slice(start, end)), savedAt: row.fetched_at };
    }
    return { text, savedAt: row.fetched_at };
  }

  if (opts.allowSavedCitation !== true || state === null) return null;
  const documentUrl = normalizedDocumentUrl(url);
  if (documentUrl === null) return null;
  const row = await ctx.bucket.readIndexFile(key(documentUrl), BrowserManifestRowSchema);
  if (
    !row ||
    row.url !== documentUrl ||
    row.final_url !== documentUrl ||
    row.via !== 'browser_local' ||
    row.capture !== null ||
    row.status !== 200 ||
    !row.sha256 ||
    !row.bytes ||
    !row.key
  )
    return null;
  const media = mediaType(row.content_type);
  const maxBytes =
    media === 'application/pdf' ? SAVED_CITATION_PDF_MAX_BYTES : UNTRUSTED_PAGE_MAX_BYTES;
  if (row.bytes > maxBytes) return null;
  const when = Date.parse(row.fetched_at);
  const age = ctx.now.getTime() - when;
  if (
    !Number.isFinite(age) ||
    age < 0 ||
    age >= 7 * 86400000 ||
    (lastRead !== null && !(when >= Date.parse(lastRead)))
  )
    return null;
  if ((await ctx.bucket.head(row.key))?.size !== row.bytes) return null;
  const bytes = await ctx.bucket.getBytes(row.key);
  if (
    !bytes ||
    bytes.length !== row.bytes ||
    createHash('sha256').update(bytes).digest('hex') !== row.sha256
  )
    return null;

  if (media === 'text/html' || media === 'application/xhtml+xml') {
    const html = new TextDecoder('utf-8').decode(bytes);
    if (html.includes('\uFFFD')) return null;
    const text = extractHtmlText(html);
    return text.trim().length > 0 ? { text, savedAt: row.fetched_at } : null;
  }
  if (media === 'application/pdf') {
    try {
      const pdf = await extractPdfText(bytes, documentUrl);
      return pdf.hasTextLayer ? { text: pdf.text, savedAt: row.fetched_at } : null;
    } catch (error) {
      if (error instanceof PdfUnreadable) return null;
      throw error;
    }
  }
  if (media === 'text/plain') {
    const text = new TextDecoder('utf-8').decode(bytes).normalize('NFC');
    if (text.includes('\uFFFD') || text.trim().length === 0) return null;
    return { text, savedAt: row.fetched_at };
  }
  return null;
}
