// Saves public records as parser fixtures, through the pipeline's fetcher with every rule of the
// crawl policy (D-562). A file is stored unchanged with its sidecar `<name>.meta.json`; a per-
// Congress Voteview file is stored as an excerpt, the header and the rows a case needs byte for
// byte, with a sidecar that adds the original's SHA-256 and the cut (TEST-pipeline-parsers).
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Readable } from 'node:stream';
import type { FetchClass, StreamMeta, StreamResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { writeSavedSample } from './saved-sample.ts';

/** The type a sidecar records when the answer named none. */
const UNNAMED_TYPE = 'application/octet-stream';
const MAX_TRANSFORMATION = 200;
const BOM = '﻿';

/** An answer that is not saved: a refusal, an error, or a body that is not the file asked for. */
export class RecordCaptureError extends Error {
  override readonly name = 'RecordCaptureError';
  readonly kind: string;
  readonly status: number | null;

  constructor(kind: string, status: number | null) {
    super(`not saved: ${kind}${status === null ? '' : ` (HTTP ${String(status)})`}`);
    this.kind = kind;
    this.status = status;
  }
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function statusOf(result: Exclude<StreamResult, { kind: 'streamed' }>): number | null {
  return result.kind === 'challenge' || result.kind === 'error' ? result.status : null;
}

function refusal(result: Exclude<StreamResult, { kind: 'streamed' }>): RecordCaptureError {
  const kind =
    result.kind === 'error' || result.kind === 'disallowed'
      ? `${result.kind}:${result.reason}`
      : result.kind;
  return new RecordCaptureError(kind, statusOf(result));
}

/**
 * True for a body that reads as an XML document: after an optional byte-order mark and white
 * space it opens with an XML declaration or an element, and it is neither an HTML page nor the
 * House Clerk's answer for a roll call that does not exist yet (`<xml>Error sanitizing file`).
 */
export function looksLikeXml(bytes: Uint8Array): boolean {
  const head = Buffer.from(bytes.subarray(0, 512)).toString('utf8').replace(BOM, '').trimStart();
  if (!/^<(\?xml\s|[A-Za-z_])/.test(head)) {
    return false;
  }
  if (/^<(!doctype\s+html|html[\s>])/i.test(head)) {
    return false;
  }
  return !/^<xml>\s*Error sanitizing file/i.test(head);
}

async function readAll(body: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of body) {
    chunks.push(Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

/**
 * Fetches `url` through PIPE-fetch and writes the body unchanged to `dest`, with the sidecar
 * `<dest>.meta.json` `{ url, fetchedAt, sha256, contentType }`. Nothing is written for a refusal,
 * a challenge, an error status, or, for a `.xml` destination, a body that is not XML.
 */
export async function captureRecordFixture(
  ctx: RunContext,
  req: { url: string; class: FetchClass; dest: string },
): Promise<{ sha256: string; bytes: number }> {
  const got: { body: Buffer | null; meta: StreamMeta | null } = { body: null, meta: null };
  const result = await ctx.fetcher.stream(
    { url: req.url, class: req.class },
    async (body, meta) => {
      got.body = await readAll(body);
      got.meta = meta;
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    throw refusal(result);
  }
  const { body, meta } = got;
  if (body === null || meta === null || result.aborted) {
    throw new RecordCaptureError('incomplete', result.status);
  }
  if (req.dest.endsWith('.xml') && !looksLikeXml(body)) {
    throw new RecordCaptureError('not_xml', result.status);
  }
  await mkdir(dirname(req.dest), { recursive: true });
  await writeSavedSample(req.dest, body, {
    url: result.finalUrl,
    fetchedAt: ctx.now.toISOString(),
    contentType: meta.contentType ?? UNNAMED_TYPE,
  });
  return { sha256: sha256Hex(body), bytes: body.length };
}

/** The fields of one CSV record (RFC 4180: quoted fields, doubled quotes, no line end). */
export function csvFields(record: string): string[] {
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < record.length; i += 1) {
    const char = record.charAt(i);
    if (quoted) {
      if (char === '"' && record[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      fields.push(field);
      field = '';
    } else {
      field += char;
    }
  }
  fields.push(field);
  return fields;
}

/** A record's text without its line end (`\n` or `\r\n`). */
function recordText(bytes: Buffer): string {
  let end = bytes.length;
  if (end > 0 && bytes[end - 1] === 0x0a) end -= 1;
  if (end > 0 && bytes[end - 1] === 0x0d) end -= 1;
  return bytes.subarray(0, end).toString('utf8').replace(BOM, '');
}

/** The number of `"` bytes in `bytes`. */
function quoteCount(bytes: Buffer): number {
  let count = 0;
  for (const byte of bytes) {
    if (byte === 0x22) count += 1;
  }
  return count;
}

/**
 * Splits a streamed CSV body into records, each kept as its exact bytes with its line end. A
 * record ends at a line feed outside quotes, so a quoted field holding a line break stays whole.
 */
async function* csvRecords(
  body: Readable,
  hash: ReturnType<typeof createHash>,
): AsyncIterable<Buffer> {
  let pending: Buffer[] = [];
  let quotes = 0;
  let rest = Buffer.alloc(0);
  for await (const chunk of body) {
    const bytes = Buffer.from(chunk as Uint8Array);
    hash.update(bytes);
    rest = rest.length === 0 ? bytes : Buffer.concat([rest, bytes]);
    let start = 0;
    let newline = rest.indexOf(0x0a, start);
    while (newline !== -1) {
      const line = rest.subarray(start, newline + 1);
      pending.push(line);
      quotes += quoteCount(line);
      if (quotes % 2 === 0) {
        yield Buffer.concat(pending);
        pending = [];
        quotes = 0;
      }
      start = newline + 1;
      newline = rest.indexOf(0x0a, start);
    }
    rest = Buffer.from(rest.subarray(start));
  }
  if (rest.length > 0) {
    pending.push(rest);
  }
  if (pending.length > 0) {
    yield Buffer.concat(pending);
  }
}

/** The one transformation sentence of an excerpt; throws when it is longer than a sidecar allows. */
export function excerptSentence(rowsKept: number, filter: string | undefined): string {
  const rows = rowsKept === 1 ? 'the 1 row' : `the ${String(rowsKept)} rows`;
  const sentence =
    filter === undefined
      ? `kept the header and ${rows} the capture chose, byte for byte`
      : `kept the header and ${rows} where ${filter}`;
  if (sentence.length > MAX_TRANSFORMATION) {
    throw new RangeError('the filter description is too long for a sidecar');
  }
  return sentence;
}

/**
 * Streams a CSV file through `Fetcher.stream` and writes its header line and the rows `keep`
 * accepts, byte for byte, to `dest`, with the sidecar of TEST-pipeline-parsers rule 2: `url`,
 * `fetchedAt`, `sha256` of the excerpt, `contentType`, `originalSha256` (the whole original,
 * hashed while streaming) and one `transformations` sentence naming the filter and the rows kept.
 * `filter` describes the row filter in words, such as `rollnumber is 323 or 324`.
 */
export async function captureCsvExcerpt(
  ctx: RunContext,
  req: {
    url: string;
    class: FetchClass;
    dest: string;
    keep: (row: Readonly<Record<string, string>>) => boolean;
    filter?: string;
  },
): Promise<{ originalSha256: string; rowsKept: number }> {
  excerptSentence(0, req.filter);
  const hash = createHash('sha256');
  const got: { kept: Buffer[] | null; meta: StreamMeta | null } = { kept: null, meta: null };
  const result = await ctx.fetcher.stream(
    { url: req.url, class: req.class },
    async (body, meta) => {
      const kept: Buffer[] = [];
      let header: string[] | null = null;
      for await (const record of csvRecords(body, hash)) {
        if (header === null) {
          header = csvFields(recordText(record));
          kept.push(record);
          continue;
        }
        const text = recordText(record);
        if (text === '') {
          continue;
        }
        const values = csvFields(text);
        const row: Record<string, string> = {};
        header.forEach((name, i) => {
          row[name] = values[i] ?? '';
        });
        if (req.keep(row)) {
          kept.push(record);
        }
      }
      got.kept = kept;
      got.meta = meta;
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    throw refusal(result);
  }
  const { kept, meta } = got;
  if (kept === null || meta === null || result.aborted || kept.length === 0) {
    throw new RecordCaptureError('incomplete', result.status);
  }
  // Only the file's last record can lack a line end, so the kept records join byte for byte.
  const rowsKept = kept.length - 1;
  const originalSha256 = hash.digest('hex');
  await mkdir(dirname(req.dest), { recursive: true });
  await writeSavedSample(req.dest, Buffer.concat(kept), {
    url: result.finalUrl,
    fetchedAt: ctx.now.toISOString(),
    contentType: meta.contentType ?? UNNAMED_TYPE,
    originalSha256,
    transformations: [excerptSentence(rowsKept, req.filter)],
  });
  return { originalSha256, rowsKept };
}
