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

export type OcrExecFileFn = (
  file: string,
  args: readonly string[],
  options: { readonly timeout?: number; readonly maxBuffer?: number },
) => Promise<{ readonly stdout: string; readonly stderr?: string }>;

export type OhPdfOcrOptions = {
  /** DPI used by `pdftoppm -png -r <dpi>` (default 300). */
  readonly dpi?: number;
  /** Per-command timeout in milliseconds (default 60_000). */
  readonly timeoutMs?: number;
  /** Injectable test hook bypassing subprocess execution. */
  readonly runner?: OhPdfOcrRunner;
  /** Injectable subprocess runner for testing missing-binary (`ENOENT`) failures deterministically. */
  readonly execFile?: OcrExecFileFn;
  /** Optional scan counter recording scans asked vs scans read. */
  readonly tracker?: OcrScanTracker;
};

/** Raised when `pdftoppm` or `tesseract` is missing from PATH during scanned-PDF OCR. */
export class OcrToolUnavailableError extends Error {
  override readonly name: string = 'OcrToolUnavailableError';
  readonly tool: 'pdftoppm' | 'tesseract';

  constructor(tool: 'pdftoppm' | 'tesseract', message?: string) {
    super(message ?? `${tool} is not installed on PATH`);
    this.tool = tool;
  }
}

export class OhPdfOcrUnavailableError extends OcrToolUnavailableError {
  override readonly name = 'OhPdfOcrUnavailableError';
}

/** Raised when OCR was requested for one or more scanned PDFs and zero produced readable text. */
export class OcrZeroScansReadError extends Error {
  override readonly name = 'OcrZeroScansReadError';
  readonly asked: number;
  readonly read: number;

  constructor(scope: string, asked: number, read: number) {
    super(`${scope}: OCR asked for ${String(asked)} scan(s) but read ${String(read)}`);
    this.asked = asked;
    this.read = read;
  }
}

export type OcrScanStats = {
  readonly asked: number;
  readonly read: number;
  readonly empty: number;
};

/** Tracks scanned-PDF OCR attempts vs readable outputs and alarms when 0 of >0 scans are read. */
export class OcrScanTracker {
  private askedCount = 0;
  private readCount = 0;
  private emptyCount = 0;

  record(readText: boolean): void {
    this.askedCount += 1;
    if (readText) {
      this.readCount += 1;
    } else {
      this.emptyCount += 1;
    }
  }

  stats(): OcrScanStats {
    return { asked: this.askedCount, read: this.readCount, empty: this.emptyCount };
  }

  reset(): void {
    this.askedCount = 0;
    this.readCount = 0;
    this.emptyCount = 0;
  }

  /** Throws `OcrZeroScansReadError` if at least one scan was requested and zero were read. */
  assertReadIfAsked(scope: string): void {
    if (this.askedCount > 0 && this.readCount === 0) {
      throw new OcrZeroScansReadError(scope, this.askedCount, this.readCount);
    }
  }
}

export function isMissingBinaryError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { readonly code?: unknown }).code === 'ENOENT'
  );
}

const ohOcrScanTracker = new OcrScanTracker();

export function getOhOcrScanStats(): OcrScanStats {
  return ohOcrScanTracker.stats();
}

export function resetOhOcrScanStats(): void {
  ohOcrScanTracker.reset();
}

/**
 * Extracts text lines from a scanned Ohio county result PDF using `pdftoppm` + `tesseract`,
 * or invokes `opts.runner` when injected for offline/deterministic testing.
 */
export async function ocrOhCountyPdfLines(
  rawPdf: Uint8Array,
  opts: OhPdfOcrOptions = {},
): Promise<readonly string[]> {
  const tracker = opts.tracker ?? ohOcrScanTracker;
  if (opts.runner !== undefined) {
    const lines = await opts.runner(rawPdf);
    tracker.record(lines.length > 0);
    return lines;
  }
  if (rawPdf.length === 0) return [];

  const runExec: OcrExecFileFn =
    opts.execFile ?? ((file, args, options) => execFileAsync(file, [...args], options));
  const dpi = opts.dpi ?? 300;
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const dir = await mkdtemp(join(tmpdir(), 'oh-county-ocr-'));
  try {
    const pdfPath = join(dir, 'source.pdf');
    const prefix = join(dir, 'page');
    await writeFile(pdfPath, rawPdf);
    try {
      await runExec('pdftoppm', ['-png', '-r', String(dpi), pdfPath, prefix], {
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
      });
    } catch (error) {
      if (isMissingBinaryError(error)) {
        throw new OhPdfOcrUnavailableError('pdftoppm', 'pdftoppm is not installed on PATH');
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
        const { stdout } = await runExec('tesseract', [join(dir, page), 'stdout', '--psm', '6'], {
          timeout: timeoutMs,
          maxBuffer: 16 * 1024 * 1024,
        });
        for (const rawLine of stdout.split(/\r?\n/u)) {
          const trimmed = rawLine.replace(/\s+/gu, ' ').trim();
          if (trimmed !== '') lines.push(trimmed);
        }
      } catch (error) {
        if (isMissingBinaryError(error)) {
          throw new OhPdfOcrUnavailableError('tesseract', 'tesseract is not installed on PATH');
        }
        throw error;
      }
    }
    tracker.record(lines.length > 0);
    return lines;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
