import { writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  MoPdfOcrUnavailableError,
  isMoDirectExportCertified,
  ocrScannedMoCountyPdf,
} from './mo-county-results.ts';
import {
  OcrScanTracker,
  OcrToolUnavailableError,
  OcrZeroScansReadError,
  OhPdfOcrUnavailableError,
  ocrOhCountyPdfLines,
} from './oh-county-ocr.ts';
import type { OcrExecFileFn } from './oh-county-ocr.ts';
import { WiPdfOcrUnavailableError, ocrWiCanvassPdfLines } from './wi-county-canvass.ts';

const SAMPLE_PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]); // %PDF-1.4

function enoent(tool: string): NodeJS.ErrnoException {
  const err = new Error(`spawn ${tool} ENOENT`) as NodeJS.ErrnoException;
  err.code = 'ENOENT';
  return err;
}

function makeExecMissing(missingTool: 'pdftoppm' | 'tesseract'): OcrExecFileFn {
  return async (file, args) => {
    if (file === missingTool) {
      throw enoent(file);
    }
    if (file === 'pdftoppm') {
      // Simulate rendering one PNG page so execution reaches tesseract.
      const prefix = args.at(-1);
      if (prefix !== undefined) {
        await writeFile(`${prefix}-1.png`, new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
      }
      return { stdout: '' };
    }
    return { stdout: 'OFFICIAL RESULTS\nCounty Clerk\nAlice Sample 1200\nTotal Votes 1200\n' };
  };
}

describe('scanned county PDF OCR tool availability and scan-count alarms', () => {
  it('fails loudly when pdftoppm is missing across OH, MO, and WI OCR readers', async () => {
    const execFile = makeExecMissing('pdftoppm');

    await expect(ocrOhCountyPdfLines(SAMPLE_PDF, { execFile })).rejects.toThrow(
      OhPdfOcrUnavailableError,
    );
    await expect(ocrOhCountyPdfLines(SAMPLE_PDF, { execFile })).rejects.toThrow(
      /pdftoppm is not installed/,
    );

    await expect(ocrScannedMoCountyPdf(SAMPLE_PDF, { execFile })).rejects.toThrow(
      MoPdfOcrUnavailableError,
    );
    await expect(ocrScannedMoCountyPdf(SAMPLE_PDF, { execFile })).rejects.toThrow(
      /pdftoppm is not installed/,
    );

    await expect(ocrWiCanvassPdfLines(SAMPLE_PDF, { execFile })).rejects.toThrow(
      WiPdfOcrUnavailableError,
    );
    await expect(ocrWiCanvassPdfLines(SAMPLE_PDF, { execFile })).rejects.toThrow(
      /pdftoppm is not installed/,
    );
  });

  it('fails loudly when tesseract is missing across OH, MO, and WI OCR readers', async () => {
    const execFile = makeExecMissing('tesseract');

    await expect(ocrOhCountyPdfLines(SAMPLE_PDF, { execFile })).rejects.toThrow(
      OhPdfOcrUnavailableError,
    );
    await expect(ocrOhCountyPdfLines(SAMPLE_PDF, { execFile })).rejects.toThrow(
      /tesseract is not installed/,
    );

    await expect(ocrScannedMoCountyPdf(SAMPLE_PDF, { execFile })).rejects.toThrow(
      MoPdfOcrUnavailableError,
    );
    await expect(ocrScannedMoCountyPdf(SAMPLE_PDF, { execFile })).rejects.toThrow(
      /tesseract is not installed/,
    );

    await expect(ocrWiCanvassPdfLines(SAMPLE_PDF, { execFile })).rejects.toThrow(
      WiPdfOcrUnavailableError,
    );
    await expect(ocrWiCanvassPdfLines(SAMPLE_PDF, { execFile })).rejects.toThrow(
      /tesseract is not installed/,
    );
  });

  it('propagates missing-tool errors out of isMoDirectExportCertified instead of returning false silently', async () => {
    const missingOcr = (): Promise<string | null> =>
      Promise.reject(
        new MoPdfOcrUnavailableError('tesseract', 'tesseract is not installed on PATH'),
      );

    await expect(
      isMoDirectExportCertified(
        {
          url: 'https://example.mo.gov/scan-official.pdf',
          objectKey: 'results/mo/2026-11-03/scan-official.pdf',
          date: '2026-11-03',
        },
        SAMPLE_PDF,
        {
          entries: [
            {
              authority: 'Adair County',
              unit_key: 'census:107549',
              county_fips: '29001',
              url: 'https://example.mo.gov/scan-official.pdf',
              kind: 'pdf_scan',
              status: 'official',
              election_date: '2026-11-03',
              as_of: '2026-12-01',
              source_channel: 'direct_county_pdf',
              commit_sha: null,
              scope: 'full_county',
              notes: 'Synthetic scan test entry',
            },
          ],
          ocrPdf: missingOcr,
        },
      ),
    ).rejects.toThrow(OcrToolUnavailableError);
  });

  it('tracks scans asked vs scans read and raises OcrZeroScansReadError when 0 of >0 scans are read', async () => {
    const okExec: OcrExecFileFn = async (file, args) => {
      if (file === 'pdftoppm') {
        const prefix = args.at(-1);
        if (prefix !== undefined) {
          await writeFile(`${prefix}-1.png`, new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
        }
        return { stdout: '' };
      }
      return { stdout: 'OFFICIAL RESULTS\nCounty Clerk\nAlice Sample 500\nTotal Votes 500\n' };
    };

    const emptyExec: OcrExecFileFn = async (file, args) => {
      if (file === 'pdftoppm') {
        const prefix = args.at(-1);
        if (prefix !== undefined) {
          await writeFile(`${prefix}-1.png`, new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
        }
        return { stdout: '' };
      }
      return { stdout: '   \n' };
    };

    const okTracker = new OcrScanTracker();
    const moText = await ocrScannedMoCountyPdf(SAMPLE_PDF, {
      execFile: okExec,
      tracker: okTracker,
    });
    expect(moText).toContain('Alice Sample');
    expect(okTracker.stats()).toEqual({ asked: 1, read: 1, empty: 0 });
    expect(() => {
      okTracker.assertReadIfAsked('MO');
    }).not.toThrow();

    const zeroTracker = new OcrScanTracker();
    const wiLines = await ocrWiCanvassPdfLines(SAMPLE_PDF, {
      execFile: emptyExec,
      tracker: zeroTracker,
    });
    expect(wiLines).toEqual([]);
    expect(zeroTracker.stats()).toEqual({ asked: 1, read: 0, empty: 1 });
    expect(() => {
      zeroTracker.assertReadIfAsked('WI');
    }).toThrow(OcrZeroScansReadError);

    const ohTracker = new OcrScanTracker();
    await ocrOhCountyPdfLines(SAMPLE_PDF, { execFile: emptyExec, tracker: ohTracker });
    expect(ohTracker.stats()).toEqual({ asked: 1, read: 0, empty: 1 });
    expect(() => {
      ohTracker.assertReadIfAsked('OH');
    }).toThrow(/asked for 1 scan\(s\) but read 0/);
  });
});
