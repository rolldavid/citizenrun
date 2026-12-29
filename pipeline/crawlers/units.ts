// A kept page's text and its text units (PIPE-text-extract steps 1 to 4 and 6; D-285, D-286): the
// exact strings the AI is sent and grounding reads, stored under `cache/text/`, and one pass A queue
// entry for each unit that has no findings yet.
import { estimateExtractionTokens } from '@citizenrun/ai';
import type { ExtractionField, ExtractionPage } from '@citizenrun/ai';
import { hasOfficerNames } from '../extract/escalation.ts';
import { findingsExist } from '../extract/queue.ts';
import type { QueueEntry, QueueRef } from '../extract/queue.ts';
import { UnitRowSchema } from '../extract/stage6-files.ts';
import type { UnitRow } from '../extract/stage6-files.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { rawBodyKey } from './discover.ts';
import { decodeHtml } from './text-decode.ts';
import { extractHtmlText } from './text-html.ts';
import { PdfUnreadable, extractPdfLines } from './text-pdf.ts';
import { storeText } from './text-store.ts';
import { CHUNK_TOKEN_LIMIT, chunkText, windowText } from './window.ts';

/** A PDF with no text layer is sent as a document up to this many pages (D-285 rule 4). */
export const NATIVE_PDF_MAX_PAGES = 8;
/** Characters a token stands for in the estimate (PIPE-text-extract step 6). */
const CHARS_PER_TOKEN = 2.5;

export type KeptPage = {
  readonly url: string;
  readonly state: string;
  readonly jurisdictionKey: string;
  readonly pageKind: 'site' | 'notice' | 'calendar' | 'roster';
  readonly kind: 'html' | 'pdf';
  readonly rawSha256: string;
  readonly refs: readonly QueueRef[];
  readonly fields: readonly ExtractionField[];
  readonly urgencyDays: number | null;
  readonly population: number | null;
};

export type SkipReason =
  'scanned_too_long' | 'pdf_unreadable' | 'window_empty' | 'unsupported_type' | 'body_missing';

export type PageText =
  | { readonly kind: 'text'; readonly text: string; readonly textSha256: string }
  | { readonly kind: 'pdf_native'; readonly pages: number; readonly rawSha256: string }
  | { readonly kind: 'skip'; readonly reason: SkipReason };

/**
 * The page's text from its cached body. HTML: the cleaned main text. PDF: the text layer per page;
 * without one, a PDF of at most 8 pages is sent natively and a longer one is skipped. The full text
 * is stored and its hash is the page's `text_sha256`.
 */
export async function pageText(bucket: DataBucket, page: KeptPage): Promise<PageText> {
  const key = await rawBodyKey(bucket, page.rawSha256, page.kind);
  const bytes = key === null ? null : await bucket.getBytes(key);
  if (bytes === null) {
    return { kind: 'skip', reason: 'body_missing' };
  }
  if (page.kind === 'html') {
    // The cached body keeps the response's Content-Type, whose charset names the encoding.
    const contentType = key === null ? null : ((await bucket.head(key))?.contentType ?? null);
    const text = extractHtmlText(decodeHtml(bytes, contentType));
    return { kind: 'text', text, textSha256: await storeText(bucket, text) };
  }
  let pdf;
  try {
    pdf = await extractPdfLines(bytes);
  } catch (error) {
    if (error instanceof PdfUnreadable) {
      return { kind: 'skip', reason: 'pdf_unreadable' };
    }
    throw error;
  }
  if (pdf.hasTextLayer) {
    return { kind: 'text', text: pdf.text, textSha256: await storeText(bucket, pdf.text) };
  }
  if (pdf.pages < 1) {
    return { kind: 'skip', reason: 'pdf_unreadable' };
  }
  if (pdf.pages > NATIVE_PDF_MAX_PAGES) {
    return { kind: 'skip', reason: 'scanned_too_long' };
  }
  return { kind: 'pdf_native', pages: pdf.pages, rawSha256: page.rawSha256 };
}

function extractionPage(
  ctx: RunContext,
  page: KeptPage,
  content: ExtractionPage['content'],
): ExtractionPage {
  return {
    url: page.url,
    state: page.state,
    retrievedOn: ctx.today,
    content,
    refs: page.refs.map(({ ref, kind, label }) => ({ ref, kind, label })),
    fields: page.fields,
  };
}

/**
 * The characters of page text one chunk may hold so that its estimate stays at most 55,000 tokens:
 * `floor((55,000 − overhead) × 2.5)`, where the overhead is the estimate of the page with no text.
 */
export function maxChunkChars(ctx: RunContext, page: KeptPage): number {
  const overhead = estimateExtractionTokens(extractionPage(ctx, page, { kind: 'text', text: '' }));
  return Math.floor((CHUNK_TOKEN_LIMIT - overhead) * CHARS_PER_TOKEN);
}

/**
 * The page's units and the pass A entries of those with no findings yet. A unit whose findings
 * exist is not queued: the facts build re-grounds them against the same text, and the page index's
 * `checked_at` refresh is the re-check (`rechecked`). `windowEmpty` is true when windowing kept no
 * page or segment.
 */
export async function unitsForPage(
  ctx: RunContext,
  page: KeptPage,
  text: PageText,
): Promise<{
  readonly units: readonly UnitRow[];
  readonly entries: readonly QueueEntry[];
  readonly rechecked: number;
  readonly windowEmpty: boolean;
}> {
  if (text.kind === 'skip') {
    return { units: [], entries: [], rechecked: 0, windowEmpty: false };
  }
  const base = {
    url: page.url,
    jurisdiction_key: page.jurisdictionKey,
    page_kind: page.pageKind,
  };
  const pieces: { sha: string; content: 'text' | 'pdf'; estimate: number; hasNames?: boolean }[] =
    [];
  let pageTextSha: string;
  if (text.kind === 'pdf_native') {
    pageTextSha = text.rawSha256;
    pieces.push({
      sha: text.rawSha256,
      content: 'pdf',
      estimate: estimateExtractionTokens(
        extractionPage(ctx, page, { kind: 'pdf', base64: '', pages: text.pages }),
      ),
    });
  } else {
    pageTextSha = text.textSha256;
    const windowed = windowText(text.text, page.kind);
    if (windowed.text.trim() === '') {
      return { units: [], entries: [], rechecked: 0, windowEmpty: true };
    }
    const maxChars = maxChunkChars(ctx, page);
    if (maxChars < 1) {
      return { units: [], entries: [], rechecked: 0, windowEmpty: false };
    }
    const checkNames = page.fields.includes('holder_name') || page.pageKind === 'roster';
    for (const chunk of chunkText(windowed.text, page.kind, maxChars)) {
      pieces.push({
        sha: await storeText(ctx.bucket, chunk),
        content: 'text',
        estimate: estimateExtractionTokens(
          extractionPage(ctx, page, { kind: 'text', text: chunk }),
        ),
        ...(checkNames ? { hasNames: hasOfficerNames(chunk) } : {}),
      });
    }
  }
  const units: UnitRow[] = [];
  const entries: QueueEntry[] = [];
  let rechecked = 0;
  for (const [index, piece] of pieces.entries()) {
    units.push(
      UnitRowSchema.parse({
        unit_sha256: piece.sha,
        page_text_sha256: pageTextSha,
        ...base,
        content: piece.content,
        part: index + 1,
        parts: pieces.length,
      }),
    );
    if (page.refs.length === 0) {
      continue;
    }
    if (await findingsExist(ctx.bucket, piece.sha, 'A')) {
      rechecked += 1;
      continue;
    }
    entries.push({
      text_sha256: piece.sha,
      pass: 'A',
      url: page.url,
      state: page.state,
      jurisdiction_keys: [page.jurisdictionKey],
      refs: [...page.refs],
      fields: [...page.fields],
      urgency_days: page.urgencyDays,
      population: page.population,
      est_input_tokens: piece.estimate,
      enqueued_at: ctx.now.toISOString(),
      content: piece.content,
      ...(piece.hasNames === undefined ? {} : { has_names: piece.hasNames }),
    });
  }
  return { units, entries, rechecked, windowEmpty: false };
}
