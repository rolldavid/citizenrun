// PDF text-layer extraction and per-page scan detection.
import { extractText, extractTextItems, getDocumentProxy } from 'unpdf';
import { PDF_COLUMN_GAP_PTS, pdfItemPages } from '../records/daily/parsers/native/pdf-lines.ts';
import { actLayout, actPages } from './act-margins.ts';

/** True when the URL pathname ends with `.pdf`. */
export function isPdfUrl(raw: string): boolean {
  try {
    return new URL(raw).pathname.toLowerCase().endsWith('.pdf');
  } catch {
    return false;
  }
}

function startsWithPdfMagic(body: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(body.subarray(0, 1024)).trimStart();
  return head.startsWith('%PDF-');
}

function looksLikeHtmlBody(body: Uint8Array): boolean {
  const head = new TextDecoder('utf-8', { fatal: false })
    .decode(body.subarray(0, 1024))
    .replace(/^\uFEFF/u, '')
    .trimStart()
    .toLowerCase();
  return (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('<head') ||
    head.startsWith('<body') ||
    (head.startsWith('<!--') && (head.includes('<!doctype html') || head.includes('<html')))
  );
}

/**
 * True when a response for a PDF URL (or expected PDF endpoint) returned HTML content instead of
 * PDF bytes (e.g., an HTTP 200 challenge/block page or soft-error HTML shell).
 */
export function isHtmlAtPdfUrl(
  url: string,
  contentType: string | null,
  body: Uint8Array | null,
  expectPdf = false,
): boolean {
  if (!expectPdf && !isPdfUrl(url)) return false;
  if (body !== null && startsWithPdfMagic(body)) return false;
  const media = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (media === 'text/html' || media === 'application/xhtml+xml') return true;
  return body !== null && looksLikeHtmlBody(body);
}

/** Characters a single page needs to count as having its own text layer. */
export const TEXT_LAYER_CHARS_PER_PAGE = 100;

export type PdfText = {
  readonly text: string;
  readonly pages: number;
  readonly hasTextLayer: boolean;
  /** 1-based page numbers whose own trimmed text fell below TEXT_LAYER_CHARS_PER_PAGE. */
  readonly scannedPages: readonly number[];
  /** Trimmed character count of each page in 1-based page order. */
  readonly pageCharCounts: readonly number[];
};

/** A body that the PDF reader cannot open. */
export class PdfUnreadable extends Error {
  override readonly name = 'PdfUnreadable';

  constructor() {
    super('the PDF cannot be read');
  }
}

const PDF_READER_ERROR_NAMES: ReadonlySet<string> = new Set([
  'FormatError',
  'InvalidPDFException',
  'PasswordException',
  'MissingPDFException',
  'UnknownErrorException',
  'UnexpectedResponseException',
  'AbortException',
  'PdfUnreadable',
]);

/** True when an error or late rejection originates inside the PDF parser (`pdfjs` / `unpdf`). */
export function isPdfReaderError(reason: unknown): boolean {
  if (reason === null || typeof reason !== 'object') return false;
  const err = reason as { name?: unknown; message?: unknown; stack?: unknown };
  const name = typeof err.name === 'string' ? err.name : '';
  if (PDF_READER_ERROR_NAMES.has(name)) return true;
  const stack = typeof err.stack === 'string' ? err.stack : '';
  if (/(?:pdfjs|unpdf|pdf\.mjs|pdf\.worker)/iu.test(stack)) return true;
  const message = typeof err.message === 'string' ? err.message : '';
  return /^FormatError:|Illegal character:\s*\d+/u.test(message);
}

let lateGuardInstalled = false;
let lateErrorCount = 0;

function onLatePdfRejection(reason: unknown): void {
  if (!isPdfReaderError(reason)) return;
  lateErrorCount += 1;
}

/**
 * Installs a process-wide guard that absorbs late unhandled rejections emitted by pdf.js internal
 * streams after a malformed PDF fails, while leaving all non-PDF rejections untouched.
 */
export function installPdfLateErrorGuard(): void {
  if (lateGuardInstalled) return;
  lateGuardInstalled = true;
  process.prependListener('unhandledRejection', onLatePdfRejection);
}

/** Count of late PDF reader rejections caught by the guard in this process. */
export function pdfLateErrorCount(): number {
  return lateErrorCount;
}

/** Resets the late PDF error counter (for tests). */
export function resetPdfLateErrorCount(): void {
  lateErrorCount = 0;
}

/**
 * Runs a PDF extraction callback under the late-error guard, draining one turn on failure so any
 * immediate sibling pdf.js rejections settle safely and mapping any PDF error to `PdfUnreadable`.
 */
export async function withPdfLateErrorGuard<T>(fn: () => Promise<T>): Promise<T> {
  installPdfLateErrorGuard();
  try {
    return await fn();
  } catch (error) {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    if (error instanceof PdfUnreadable) throw error;
    throw new PdfUnreadable();
  }
}

/** True when a single page holds at least TEXT_LAYER_CHARS_PER_PAGE trimmed characters. */
export function pageHasTextLayer(pageText: string): boolean {
  return pageText.trim().length >= TEXT_LAYER_CHARS_PER_PAGE;
}

/** 1-based page numbers whose own text falls below TEXT_LAYER_CHARS_PER_PAGE. */
export function scannedPageNumbers(pageTexts: readonly string[]): readonly number[] {
  const scanned: number[] = [];
  for (let i = 0; i < pageTexts.length; i += 1) {
    if (!pageHasTextLayer(pageTexts[i] ?? '')) {
      scanned.push(i + 1);
    }
  }
  return scanned;
}

/**
 * Per-page text layer check: strictly more than half of the PDF's pages must individually carry
 * at least TEXT_LAYER_CHARS_PER_PAGE characters. Catches mixed text+scan PDFs where a single dense
 * cover page would otherwise inflate the whole-file average above 100 chars/page.
 * When passed a plain string without form-feed page breaks and pages > 1, falls back to the
 * average-per-page check.
 */
export function hasTextLayer(textOrPages: string | readonly string[], pages?: number): boolean {
  if (typeof textOrPages !== 'string') {
    const total = pages ?? textOrPages.length;
    if (total <= 0) return false;
    let withText = 0;
    for (let i = 0; i < total; i += 1) {
      if (pageHasTextLayer(textOrPages[i] ?? '')) {
        withText += 1;
      }
    }
    return withText * 2 > total;
  }
  const text = textOrPages;
  const total = pages ?? 1;
  if (total <= 0) return false;
  if (total === 1) {
    return pageHasTextLayer(text);
  }
  if (text.includes('\f')) {
    const split = text.split('\f');
    let withText = 0;
    for (let i = 0; i < total; i += 1) {
      if (pageHasTextLayer(split[i] ?? '')) {
        withText += 1;
      }
    }
    return withText * 2 > total;
  }
  return text.length / total >= TEXT_LAYER_CHARS_PER_PAGE;
}

function buildPdfResult(pageTexts: readonly string[], totalPages: number): PdfText {
  const normalized =
    pageTexts.length < totalPages
      ? [...pageTexts, ...Array.from({ length: totalPages - pageTexts.length }, () => '')]
      : pageTexts.slice(0, totalPages);
  return {
    text: normalized.join('\f'),
    pages: totalPages,
    hasTextLayer: hasTextLayer(normalized, totalPages),
    scannedPages: scannedPageNumbers(normalized),
    pageCharCounts: normalized.map((page) => page.trim().length),
  };
}

/** The text of each page joined with a form feed, the page count and per-page text layer status. */
export async function extractPdfText(bytes: Uint8Array, url?: string): Promise<PdfText> {
  const result = await withPdfLateErrorGuard(async () => {
    // The reader may take over the buffer it is given, so it gets a copy; verbosity 0 keeps the
    // reader's own warnings off the console.
    const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
    try {
      const act = url ? actLayout(url) : undefined;
      if (act) {
        const { items, totalPages } = await extractTextItems(pdf);
        const text = actPages(act, items);
        if (!text) throw new PdfUnreadable();
        return { totalPages, text };
      }
      return await extractText(pdf, { mergePages: false });
    } finally {
      const destroyable = pdf as { destroy?: () => Promise<unknown> };
      if (typeof destroyable.destroy === 'function') {
        try {
          await destroyable.destroy();
        } catch {
          // Ignore teardown errors from an already-failed PDF document.
        }
      }
    }
  });
  return buildPdfResult(result.text, result.totalPages);
}

/**
 * Extracts a PDF's pages with rows rebuilt from item positions via `pdfItemPages` (tab between
 * columns, space between items closer than `joinGapPts`), joined by form feeds with per-page
 * text-layer detection.
 */
export async function extractPdfLines(
  bytes: Uint8Array,
  opts: { readonly joinGapPts?: number } = {},
): Promise<PdfText> {
  const result = await withPdfLateErrorGuard(() =>
    pdfItemPages(bytes, { joinGapPts: opts.joinGapPts ?? PDF_COLUMN_GAP_PTS }),
  );
  return buildPdfResult(result.pageTexts, result.pages);
}
