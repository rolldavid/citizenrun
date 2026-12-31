// OCR fallback for scanned Ohio county election result PDFs (`oh-county-ocr`).
//
// Renders image-only PDF pages to 300 DPI PNG via `pdftoppm` and extracts text via `tesseract`
// (`--psm 6`), with an injectable hook for deterministic unit tests and strict cleanup of
// temporary files. Callers MUST verify every OCR-extracted contest against its printed total
// before accepting any winner.
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type OhPdfOcrRunner = (rawPdf: Uint8Array) => Promise<readonly string[]>;

export type OhPdfOcrOptions = {
  /** DPI used by `pdftoppm -png -r <dpi>` (default 300). */
  readonly dpi?: number;
  /** Per-command timeout in milliseconds (default 60_000). */
  readonly timeoutMs?: number;
  /** Injectable test hook bypassing subprocess execution. */
  readonly runner?: OhPdfOcrRunner;
};

export class OhPdfOcrUnavailableError extends Error {
  override readonly name = 'OhPdfOcrUnavailableError';
}

function isMissingBinaryError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { readonly code?: unknown }).code === 'ENOENT'
  );
}

/**
 * Extracts text lines from a scanned Ohio county result PDF using `pdftoppm` + `tesseract`,
 * or invokes `opts.runner` when injected for offline/deterministic testing.
 */
export async function ocrOhCountyPdfLines(
  rawPdf: Uint8Array,
  opts: OhPdfOcrOptions = {},
): Promise<readonly string[]> {
  if (opts.runner !== undefined) {
    return opts.runner(rawPdf);
  }
  if (rawPdf.length === 0) return [];

  const dpi = opts.dpi ?? 300;
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const dir = await mkdtemp(join(tmpdir(), 'oh-county-ocr-'));
  try {
    const pdfPath = join(dir, 'source.pdf');
    const prefix = join(dir, 'page');
    await writeFile(pdfPath, rawPdf);
    try {
      await execFileAsync('pdftoppm', ['-png', '-r', String(dpi), pdfPath, prefix], {
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
      });
    } catch (error) {
      if (isMissingBinaryError(error)) {
        throw new OhPdfOcrUnavailableError('pdftoppm is not installed on PATH');
      }
      throw error;
    }

    const pages = (await readdir(dir))
      .filter((name) => /^page-\d+\.png$/u.test(name))
      .sort((a, b) => {
        const na = Number(/^page-(\d+)\.png$/u.exec(a)?.[1] ?? 0);
        const nb = Number(/^page-(\d+)\.png$/u.exec(b)?.[1] ?? 0);
        return na - nb;
      });

    const lines: string[] = [];
    for (const page of pages) {
      try {
        const { stdout } = await execFileAsync(
          'tesseract',
          [join(dir, page), 'stdout', '--psm', '6'],
          {
            timeout: timeoutMs,
            maxBuffer: 16 * 1024 * 1024,
          },
        );
        for (const rawLine of stdout.split(/\r?\n/u)) {
          const trimmed = rawLine.replace(/\s+/gu, ' ').trim();
          if (trimmed !== '') lines.push(trimmed);
        }
      } catch (error) {
        if (isMissingBinaryError(error)) {
          throw new OhPdfOcrUnavailableError('tesseract is not installed on PATH');
        }
        throw error;
      }
    }
    return lines;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
