import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixturePdf } from '../__fixtures__/s06/zz-pdf.ts';
import {
  PdfUnreadable,
  extractPdfLines,
  extractPdfText,
  hasTextLayer,
  isPdfReaderError,
  pageHasTextLayer,
  pdfLateErrorCount,
  resetPdfLateErrorCount,
  scannedPageNumbers,
  withPdfLateErrorGuard,
} from './text-pdf.ts';

// A hand-written one-page statute section PDF in the ZZ fixture world (D-876).
const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 's03');

describe('extractPdfText', () => {
  it('reads the text layer of the fixture statute PDF', async () => {
    const bytes = new Uint8Array(await readFile(join(FIXTURES, 'zz-statute-section.pdf')));
    const pdf = await extractPdfText(bytes);
    expect(pdf.pages).toBe(1);
    expect(pdf.text).toContain('ZZ Fixture Code 24.050');
    expect(pdf.hasTextLayer).toBe(true);
    expect(pdf.scannedPages).toEqual([]);
    expect(pdf.pageCharCounts).toHaveLength(1);
    expect(pdf.text.replace(/\s+/g, ' ')).toContain(
      'beginning the first Monday in May and ending the following Friday',
    );
    expect(pdf.text.split('\f')).toHaveLength(pdf.pages);
  });

  it('throws PdfUnreadable on bytes that are not a PDF', async () => {
    await expect(extractPdfText(new Uint8Array(randomBytes(256)))).rejects.toBeInstanceOf(
      PdfUnreadable,
    );
  });

  it('catches late pdf.js FormatError rejections cleanly without crashing the process', async () => {
    resetPdfLateErrorCount();
    const formatErr = Object.assign(new Error('Illegal character: 41'), { name: 'FormatError' });
    expect(isPdfReaderError(formatErr)).toBe(true);
    expect(isPdfReaderError(new Error('ordinary application bug'))).toBe(false);

    await expect(
      withPdfLateErrorGuard(async () => {
        // Simulate a late unawaited internal pdfjs FormatError rejection alongside parse failure.
        queueMicrotask(() => {
          process.emit('unhandledRejection', formatErr, Promise.resolve());
        });
        await Promise.resolve();
        throw formatErr;
      }),
    ).rejects.toBeInstanceOf(PdfUnreadable);
    expect(pdfLateErrorCount()).toBeGreaterThanOrEqual(1);
  });
});

describe('extractPdfLines', () => {
  it('rebuilds lines from item positions and detects mixed text+scan PDFs page by page', async () => {
    const bytes = new Uint8Array(await readFile(join(FIXTURES, 'zz-statute-section.pdf')));
    const pdf = await extractPdfLines(bytes);
    expect(pdf.pages).toBe(1);
    expect(pdf.hasTextLayer).toBe(true);
    expect(pdf.text).toContain('ZZ Fixture Code 24.050');

    // A 12-page PDF with 1 text cover (2,100 chars across lines) and 11 scanned blank pages
    // averages >174 chars/page overall, yet per-page detection flags it as scanned.
    const coverText = Array.from({ length: 35 }, () => 'A'.repeat(60)).join('\n');
    const mixedBytes = fixturePdf([coverText, ...Array.from({ length: 11 }, () => '')]);
    const mixed = await extractPdfLines(mixedBytes);
    expect(mixed.pages).toBe(12);
    expect(mixed.hasTextLayer).toBe(false);
    expect(mixed.scannedPages).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });
});

describe('hasTextLayer', () => {
  it('tests each page individually when page boundaries are present', () => {
    expect(pageHasTextLayer('x'.repeat(99))).toBe(false);
    expect(pageHasTextLayer('x'.repeat(100))).toBe(true);
    // 1 cover page of 2,088 chars + 11 empty pages = 174 chars/page average, but fails per-page.
    const mixedPages = ['x'.repeat(2088), ...Array.from({ length: 11 }, () => '')];
    expect(hasTextLayer(mixedPages)).toBe(false);
    expect(hasTextLayer(mixedPages.join('\f'), 12)).toBe(false);
    expect(scannedPageNumbers(mixedPages)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    // 1 text page + 1 scanned page (50% scanned) also fails.
    expect(hasTextLayer(['x'.repeat(500), ''])).toBe(false);
    // 2 of 3 pages with text passes.
    expect(hasTextLayer(['x'.repeat(150), 'x'.repeat(150), ''])).toBe(true);
    // Plain un-delimited string fallback still works.
    expect(hasTextLayer('x'.repeat(199), 2)).toBe(false);
    expect(hasTextLayer('x'.repeat(200), 2)).toBe(true);
    expect(hasTextLayer('', 0)).toBe(false);
  });
});
