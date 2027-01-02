// Step 10 of the bundle writer: byte-identical files. The same rows give the same bytes.
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createGzip, gzipSync } from 'node:zlib';
import { KIND_MANIFEST_MAX_BYTES } from '@citizenrun/shared/kinds';
import { z } from 'zod';

/** The gzip header's operating-system byte, fixed because zlib writes another value on macOS than on Linux. */
const GZIP_OS_BYTE = 0x03;
const BATCH_CHARS = 256 * 1024;

/** What is wrong with a money or records manifest the loader would not read for its size; null when it would. */
export function manifestOverLimit(manifest: unknown): { bytes: number; detail: string } | null {
  const bytes = Buffer.byteLength(JSON.stringify(manifest));
  return bytes <= KIND_MANIFEST_MAX_BYTES
    ? null
    : {
        bytes,
        detail: `${String(bytes)} bytes; the loader reads ${String(KIND_MANIFEST_MAX_BYTES)}`,
      };
}

/** A row that fails its bundle schema: a defect of the writer. Names the file and the key only. */
export class BundleRowInvalid extends Error {
  override readonly name = 'BundleRowInvalid';
  readonly file: string;
  readonly key: string;

  constructor(file: string, key: string) {
    super(`a ${file} row fails its schema: ${key}`);
    this.file = file;
    this.key = key;
  }
}

function hasHighCodeUnit(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) >= 0xd800) return true;
  }
  return false;
}

function byteOrder(a: string, b: string): number {
  if (a === b) return 0;
  if (!hasHighCodeUnit(a) && !hasHighCodeUnit(b)) {
    return a < b ? -1 : 1;
  }
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** `value` rebuilt with object keys in its schema's declaration order and record keys in byte order. */
function ordered(schema: z.ZodType, value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (schema instanceof z.ZodNullable || schema instanceof z.ZodOptional) {
    return ordered(schema.unwrap() as z.ZodType, value);
  }
  if (schema instanceof z.ZodDefault) {
    return ordered(schema.unwrap() as z.ZodType, value);
  }
  if (schema instanceof z.ZodObject) {
    const shape = schema.shape as Record<string, z.ZodType>;
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(shape)) {
      if (source[key] !== undefined) {
        out[key] = ordered(inner, source[key]);
      }
    }
    return out;
  }
  if (schema instanceof z.ZodArray) {
    return (value as unknown[]).map((item) => ordered(schema.element as z.ZodType, item));
  }
  if (schema instanceof z.ZodTuple) {
    const items = schema.def.items as readonly z.ZodType[];
    return (value as unknown[]).map((item, i) => {
      const inner = items[i];
      return inner === undefined ? item : ordered(inner, item);
    });
  }
  if (schema instanceof z.ZodRecord) {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort(byteOrder)) {
      out[key] = ordered(schema.valueType as z.ZodType, source[key]);
    }
    return out;
  }
  return value;
}

function normaliseGzipHeader(bytes: Buffer): Uint8Array {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b || bytes[2] !== 0x08 || bytes[3] !== 0x00) {
    throw new Error('gzip output does not start with a plain header');
  }
  bytes.fill(0, 4, 8);
  bytes[9] = GZIP_OS_BYTE;
  return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Gzip at level 9 with MTIME 0, no file name and the fixed operating-system byte. */
export function gzipFixed(input: string | Uint8Array): Uint8Array {
  return normaliseGzipHeader(gzipSync(input, { level: 9 }));
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function parseAndSortRows<T>(
  rows: readonly T[],
  schema: z.ZodType<T>,
  file: string,
): (T & { source_key: string })[] {
  const parsed = rows.map((row) => {
    const result = schema.safeParse(row);
    if (!result.success) {
      const key = (row as { source_key?: unknown }).source_key;
      throw new BundleRowInvalid(file, typeof key === 'string' ? key : '(no key)');
    }
    return result.data as T & { source_key: string };
  });
  parsed.sort((a, b) => byteOrder(a.source_key, b.source_key));
  return parsed;
}

/**
 * Validates every row with its B- schema, sorts by `source_key` in byte order, writes each row on
 * one line with keys in the schema's order, and gzips at level 9 with a fixed header. Batches into
 * UTF-8 buffers so large files never cross V8's string length limit.
 */
export function encodeFile<T>(
  rows: readonly T[],
  schema: z.ZodType<T>,
  file = 'bundle',
): { bytes: Uint8Array; sha256: string; rows: number } {
  const parsed = parseAndSortRows(rows, schema, file);
  const chunks: Buffer[] = [];
  let batch = '';
  for (const row of parsed) {
    batch += `${JSON.stringify(ordered(schema, row))}\n`;
    if (batch.length >= BATCH_CHARS) {
      chunks.push(Buffer.from(batch, 'utf8'));
      batch = '';
    }
  }
  if (batch.length > 0) {
    chunks.push(Buffer.from(batch, 'utf8'));
  }
  const bytes = gzipFixed(Buffer.concat(chunks));
  return { bytes, sha256: sha256Hex(bytes), rows: parsed.length };
}

/**
 * Streaming variant of `encodeFile`: sorts row references by `source_key`, validates each row
 * lazily as it streams batches into `createGzip({ level: 9 })` so large tables never duplicate
 * their full parsed object graph in memory, and produces byte-identical output.
 * When `opts.onInvalidRow` is supplied, schema-invalid rows are reported and skipped inline rather
 * than throwing `BundleRowInvalid`, eliminating the need for a separate full-table Zod clone pass.
 */
export async function encodeFileAsync<T>(
  rows: readonly T[],
  schema: z.ZodType<T>,
  file = 'bundle',
  opts?: { readonly onInvalidRow?: (row: unknown, error: z.ZodError) => void },
): Promise<{ bytes: Uint8Array; sha256: string; rows: number }> {
  const onInvalidRow = opts?.onInvalidRow;
  if (onInvalidRow === undefined) {
    for (const row of rows) {
      const key = (row as { source_key?: unknown } | null | undefined)?.source_key;
      if (typeof key !== 'string') {
        const result = schema.safeParse(row);
        if (!result.success) {
          throw new BundleRowInvalid(file, '(no key)');
        }
      }
    }
  }
  const sorted = [...rows];
  sorted.sort((a, b) => {
    const ka = (a as { source_key?: unknown } | null | undefined)?.source_key;
    const kb = (b as { source_key?: unknown } | null | undefined)?.source_key;
    return byteOrder(typeof ka === 'string' ? ka : '', typeof kb === 'string' ? kb : '');
  });

  const gzip = createGzip({ level: 9 });
  const compressed: Buffer[] = [];
  const collected = new Promise<Buffer>((resolve, reject) => {
    gzip.on('data', (chunk: Buffer) => {
      compressed.push(chunk);
    });
    gzip.on('end', () => {
      resolve(Buffer.concat(compressed));
    });
    gzip.on('error', reject);
  });

  let batch = '';
  let written = 0;
  const total = sorted.length;
  for (let i = 0; i < total; i += 1) {
    const raw = sorted[i];
    sorted[i] = undefined as never;
    const result = schema.safeParse(raw);
    if (!result.success) {
      if (onInvalidRow !== undefined) {
        onInvalidRow(raw, result.error);
        continue;
      }
      const key = (raw as { source_key?: unknown } | null | undefined)?.source_key;
      gzip.removeAllListeners();
      gzip.destroy();
      throw new BundleRowInvalid(file, typeof key === 'string' ? key : '(no key)');
    }
    written += 1;
    batch += `${JSON.stringify(ordered(schema, result.data))}\n`;
    if (batch.length >= BATCH_CHARS) {
      const ok = gzip.write(Buffer.from(batch, 'utf8'));
      batch = '';
      if (!ok) {
        await once(gzip, 'drain');
      }
    }
  }
  if (batch.length > 0) {
    gzip.write(Buffer.from(batch, 'utf8'));
  }
  gzip.end();

  const bytes = normaliseGzipHeader(await collected);
  return { bytes, sha256: sha256Hex(bytes), rows: written };
}
