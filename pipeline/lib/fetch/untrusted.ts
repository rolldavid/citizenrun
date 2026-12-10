// Downloads are untrusted bytes (PIPE-browser, D-1005). They are read into memory up to a limit
// and never opened by a program. Their type is read from their magic bytes and checked against the
// declared type, a ZIP is listed without extraction, and a table whose header has a voter-file
// column is refused: no voter file is ever requested, saved or loaded. A suggested file name is
// never used, as a path or otherwise.
import { createHash } from 'node:crypto';
import { constants, inflateRawSync } from 'node:zlib';
import type { Logger } from '@citizenrun/shared';
import type { DataBucket } from '../bucket.ts';

/** The most bytes a rendered page may hold (PIPE-fetch's page limit). */
export const UNTRUSTED_PAGE_MAX_BYTES = 20_000_000;
/** The most bytes a downloaded file may hold (PIPE-fetch's download limit). */
export const UNTRUSTED_FILE_MAX_BYTES = 200_000_000;
/** A ZIP with more entries than this is refused. */
export const ZIP_MAX_ENTRIES = 10_000;
/** A ZIP whose entries expand to more than this many times its own size is refused. */
export const ZIP_MAX_RATIO = 20;

/** The voter-file columns (D-1005): a table whose header holds one is refused. */
export const VOTER_FILE_COLUMNS: readonly string[] = [
  'voter id',
  'voterid',
  'voter_id',
  'sos voter id',
  'date of birth',
  'birth date',
  'dob',
];

/** The kinds a file's magic bytes can show. */
export type SniffedKind = 'pdf' | 'zip' | 'xlsx' | 'gzip' | 'html' | 'json' | 'text' | 'binary';
/** The kinds a response or a key can declare. */
export type DeclaredKind = 'pdf' | 'zip' | 'xlsx' | 'gzip' | 'html' | 'json' | 'csv' | 'text';

const DECLARED_BY_TYPE: Readonly<Record<string, DeclaredKind>> = {
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/gzip': 'gzip',
  'application/x-gzip': 'gzip',
  'text/html': 'html',
  'application/xhtml+xml': 'html',
  'application/json': 'json',
  'text/json': 'json',
  'text/csv': 'csv',
  'application/csv': 'csv',
  'text/plain': 'text',
};

const DECLARED_BY_EXT: Readonly<Record<string, DeclaredKind>> = {
  pdf: 'pdf',
  zip: 'zip',
  xlsx: 'xlsx',
  gz: 'gzip',
  html: 'html',
  htm: 'html',
  json: 'json',
  csv: 'csv',
  txt: 'text',
};

/** The content type a file of each kind is stored with. */
const CONTENT_TYPE: Readonly<Record<DeclaredKind, string>> = {
  pdf: 'application/pdf',
  zip: 'application/zip',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  gzip: 'application/gzip',
  html: 'text/html',
  json: 'application/json',
  csv: 'text/csv',
  text: 'text/plain',
};

/** The sniffed kinds each declared kind accepts. */
const ACCEPTS: Readonly<Record<DeclaredKind, readonly SniffedKind[]>> = {
  pdf: ['pdf'],
  zip: ['zip', 'xlsx'],
  xlsx: ['xlsx'],
  gzip: ['gzip'],
  html: ['html', 'text'],
  json: ['json'],
  csv: ['text'],
  text: ['text', 'json', 'html'],
};

const BINARY = 'application/octet-stream';

/** What a response's content type, else the storage key's extension, says the file is; null when neither says. */
export function declaredKind(contentType: string | null, key: string): DeclaredKind | null {
  const type = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  const byType = DECLARED_BY_TYPE[type];
  if (byType !== undefined) {
    return byType;
  }
  const ext = /\.([a-z0-9]{1,8})$/i.exec(key)?.[1]?.toLowerCase();
  return ext === undefined ? null : (DECLARED_BY_EXT[ext] ?? null);
}

function startsWith(bytes: Uint8Array, magic: readonly number[]): boolean {
  return magic.every((byte, index) => bytes[index] === byte);
}

/** True when the first 8 KiB hold no NUL byte and decode as UTF-8. */
function looksLikeText(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 8192);
  if (head.includes(0)) {
    return false;
  }
  try {
    // A multi-byte character cut at the end of the head is not an error.
    new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true });
    return true;
  } catch {
    return false;
  }
}

/** The text of the first `max` bytes, without a byte-order mark. */
function headText(bytes: Uint8Array, max: number): string {
  return Buffer.from(bytes.subarray(0, max))
    .toString('utf8')
    .replace(/^\uFEFF/u, '');
}

/** One entry of a ZIP's central directory. */
export type ZipEntry = {
  readonly name: string;
  readonly method: number;
  readonly compressedBytes: number;
  readonly uncompressedBytes: number;
  readonly localOffset: number;
};

/** A ZIP's listing, read from its central directory without extracting anything. */
export type ZipListing = {
  /** The entries counted, at most ZIP_MAX_ENTRIES + 1. */
  readonly entries: number;
  /** The sum of the counted entries' uncompressed sizes. */
  readonly uncompressedBytes: number;
  readonly list: readonly ZipEntry[];
};

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX32 = 0xffffffff;

/** The ZIP64 extra field's first value: the uncompressed size when the header's is 0xFFFFFFFF. */
function zip64Size(buffer: Buffer, start: number, length: number): number | null {
  let at = start;
  while (at + 4 <= start + length) {
    const id = buffer.readUInt16LE(at);
    const size = buffer.readUInt16LE(at + 2);
    if (id === 0x0001 && size >= 8 && at + 12 <= buffer.length) {
      return Number(buffer.readBigUInt64LE(at + 4));
    }
    at += 4 + size;
  }
  return null;
}

/**
 * Lists a ZIP from its central directory, stopping after ZIP_MAX_ENTRIES + 1 entries; null when
 * the bytes hold no readable central directory.
 */
export function listZip(bytes: Uint8Array): ZipListing | null {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let at = buffer.length - 22; at >= Math.max(0, buffer.length - 22 - 65_535); at -= 1) {
    if (buffer.readUInt32LE(at) === EOCD) {
      eocd = at;
      break;
    }
  }
  if (eocd < 0) {
    return null;
  }
  let offset = buffer.readUInt32LE(eocd + 16);
  if (offset === MAX32) {
    const locator = eocd - 20;
    if (locator < 0 || buffer.readUInt32LE(locator) !== ZIP64_LOCATOR) {
      return null;
    }
    const record = Number(buffer.readBigUInt64LE(locator + 8));
    if (record + 56 > buffer.length || buffer.readUInt32LE(record) !== ZIP64_EOCD) {
      return null;
    }
    offset = Number(buffer.readBigUInt64LE(record + 48));
  }
  const list: ZipEntry[] = [];
  let uncompressed = 0;
  let at = offset;
  while (at + 46 <= buffer.length && buffer.readUInt32LE(at) === CENTRAL) {
    const method = buffer.readUInt16LE(at + 10);
    const compressedBytes = buffer.readUInt32LE(at + 20);
    let uncompressedBytes = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const localOffset = buffer.readUInt32LE(at + 42);
    const nameStart = at + 46;
    if (nameStart + nameLength + extraLength > buffer.length) {
      return null;
    }
    if (uncompressedBytes === MAX32) {
      uncompressedBytes =
        zip64Size(buffer, nameStart + nameLength, extraLength) ?? Number.MAX_SAFE_INTEGER;
    }
    list.push({
      name: buffer.toString('utf8', nameStart, nameStart + nameLength),
      method,
      compressedBytes,
      uncompressedBytes,
      localOffset,
    });
    uncompressed += uncompressedBytes;
    if (list.length > ZIP_MAX_ENTRIES) {
      break;
    }
    at = nameStart + nameLength + extraLength + commentLength;
  }
  return { entries: list.length, uncompressedBytes: uncompressed, list };
}

/** The first `maxCompressed` bytes of an entry, inflated as far as they go; null when unreadable. */
function entryHead(bytes: Uint8Array, entry: ZipEntry, maxCompressed: number): string | null {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = entry.localOffset;
  if (at + 30 > buffer.length || buffer.readUInt32LE(at) !== LOCAL) {
    return null;
  }
  const start = at + 30 + buffer.readUInt16LE(at + 26) + buffer.readUInt16LE(at + 28);
  const data = buffer.subarray(
    start,
    Math.min(buffer.length, start + Math.min(entry.compressedBytes, maxCompressed)),
  );
  try {
    if (entry.method === 0) {
      return data.toString('utf8');
    }
    if (entry.method === 8) {
      // A cut stream is read as far as it goes; nothing past the head is inflated.
      return inflateRawSync(data, {
        finishFlush: constants.Z_SYNC_FLUSH,
        maxOutputLength: 8_000_000,
      }).toString('utf8');
    }
  } catch {
    return null;
  }
  return null;
}

/** What a file's magic bytes show it is. */
export function sniffKind(bytes: Uint8Array, listing?: ZipListing | null): SniffedKind {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return 'pdf';
  }
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) {
    const names = (listing === undefined ? listZip(bytes) : listing)?.list.map((e) => e.name) ?? [];
    return names.includes('[Content_Types].xml') && names.some((name) => name.startsWith('xl/'))
      ? 'xlsx'
      : 'zip';
  }
  if (startsWith(bytes, [0x1f, 0x8b])) {
    return 'gzip';
  }
  if (!looksLikeText(bytes)) {
    return 'binary';
  }
  const head = headText(bytes, 2048).trimStart();
  if (head.startsWith('{') || head.startsWith('[')) {
    return 'json';
  }
  if (/^<(!doctype html|html|head|body)\b/i.test(head)) {
    return 'html';
  }
  return 'text';
}

/** A header cell as the voter-file check compares it: lower case, letters and digits only. */
function normaliseColumn(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

const VOTER_COLUMNS: ReadonlySet<string> = new Set(VOTER_FILE_COLUMNS.map(normaliseColumn));

/** True when one of the header's cells is a voter-file column. */
export function hasVoterFileColumn(header: readonly string[]): boolean {
  return header.some((cell) => VOTER_COLUMNS.has(normaliseColumn(cell)));
}

/** The cells of a delimited line, quotes removed; the delimiter is the commonest of , tab ; |. */
function splitHeaderLine(line: string): string[] {
  const delimiters = [',', '\t', ';', '|'];
  const count = (d: string) => line.split(d).length;
  const delimiter = delimiters.reduce((best, d) => (count(d) > count(best) ? d : best), ',');
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (const char of line) {
    if (char === '"') {
      quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      cells.push(cell);
      cell = '';
    } else {
      cell += char;
    }
  }
  cells.push(cell);
  return cells.map((value) => value.trim());
}

function decodeXml(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_m, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** The text of every `<t>` inside `xml`, joined. */
function textRuns(xml: string): string {
  return [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)]
    .map((match) => decodeXml(match[1] ?? ''))
    .join('');
}

/** The first row of an XLSX's first worksheet, as text; empty when it cannot be read. */
function xlsxHeader(bytes: Uint8Array, listing: ZipListing): string[] {
  const sheets = listing.list.filter((entry) => /^xl\/worksheets\/[^/]+\.xml$/.test(entry.name));
  const sheet = sheets.find((entry) => entry.name === 'xl/worksheets/sheet1.xml') ?? sheets[0];
  if (sheet === undefined) {
    return [];
  }
  const sheetXml = entryHead(bytes, sheet, 1_000_000);
  const row = sheetXml === null ? undefined : /<row\b[^>]*>([\s\S]*?)<\/row>/.exec(sheetXml)?.[1];
  if (row === undefined) {
    return [];
  }
  const sharedEntry = listing.list.find((entry) => entry.name === 'xl/sharedStrings.xml');
  const sharedXml = sharedEntry === undefined ? null : entryHead(bytes, sharedEntry, 1_000_000);
  const shared = [...(sharedXml ?? '').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) =>
    textRuns(match[1] ?? ''),
  );
  const cells: string[] = [];
  for (const match of row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const attributes = match[1] ?? '';
    const body = match[2] ?? '';
    const type = /\bt="([^"]*)"/.exec(attributes)?.[1];
    const value = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
    if (type === 's' && value !== undefined) {
      cells.push(shared[Number(value)] ?? '');
    } else if (type === 'inlineStr') {
      cells.push(textRuns(body));
    } else if (value !== undefined) {
      cells.push(decodeXml(value));
    }
  }
  return cells;
}

/** The header of a table answer: a CSV's first line, an XLSX's first row, a JSON array's first keys. */
export function tableHeader(
  bytes: Uint8Array,
  kind: SniffedKind,
  listing: ZipListing | null,
): string[] {
  switch (kind) {
    case 'text': {
      const line = headText(bytes, 65_536).split(/\r?\n/, 1)[0] ?? '';
      return splitHeaderLine(line);
    }
    case 'xlsx':
      return listing === null ? [] : xlsxHeader(bytes, listing);
    case 'json': {
      let parsed: unknown;
      try {
        parsed = JSON.parse(headText(bytes, bytes.byteLength));
      } catch {
        return [];
      }
      const first: unknown = Array.isArray(parsed) ? parsed[0] : undefined;
      return typeof first === 'object' && first !== null && !Array.isArray(first)
        ? Object.keys(first)
        : [];
    }
    case 'pdf':
    case 'zip':
    case 'gzip':
    case 'html':
    case 'binary':
      return [];
  }
}

/** Why untrusted bytes were refused. */
export type UntrustedRefusal =
  'too_large' | 'zip_unreadable' | 'zip_entries' | 'zip_ratio' | 'voter_file';

export type UntrustedVerdict =
  | {
      readonly action: 'store';
      /** The kind the magic bytes show. */
      readonly sniffed: SniffedKind;
      /** The declared kind, or null when nothing declared one. */
      readonly declared: DeclaredKind | null;
      /** True when the bytes are not what was declared: the file is stored as `bin`. */
      readonly mismatch: boolean;
      readonly contentType: string;
    }
  | { readonly action: 'refuse'; readonly reason: UntrustedRefusal };

/** The checks of PIPE-browser for one download, without writing anything. */
export function checkUntrusted(
  bytes: Uint8Array,
  declared: DeclaredKind | null,
  maxBytes: number = UNTRUSTED_FILE_MAX_BYTES,
): UntrustedVerdict {
  if (bytes.byteLength > maxBytes) {
    return { action: 'refuse', reason: 'too_large' };
  }
  const zipMagic =
    startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06]);
  const listing = zipMagic ? listZip(bytes) : null;
  if (zipMagic) {
    if (listing === null) {
      return { action: 'refuse', reason: 'zip_unreadable' };
    }
    if (listing.entries > ZIP_MAX_ENTRIES) {
      return { action: 'refuse', reason: 'zip_entries' };
    }
    if (listing.uncompressedBytes > ZIP_MAX_RATIO * Math.max(1, bytes.byteLength)) {
      return { action: 'refuse', reason: 'zip_ratio' };
    }
  }
  const sniffed = sniffKind(bytes, listing);
  if (hasVoterFileColumn(tableHeader(bytes, sniffed, listing))) {
    return { action: 'refuse', reason: 'voter_file' };
  }
  const mismatch = declared !== null && !ACCEPTS[declared].includes(sniffed);
  return {
    action: 'store',
    sniffed,
    declared,
    mismatch,
    contentType: mismatch || declared === null ? BINARY : CONTENT_TYPE[declared],
  };
}

/** `key` with its extension replaced by `bin` (a file that is not what it was declared to be). */
export function binKey(key: string): string {
  const slash = key.lastIndexOf('/');
  const dot = key.lastIndexOf('.');
  return dot > slash ? `${key.slice(0, dot)}.bin` : `${key}.bin`;
}

export type StoredUntrusted =
  | {
      readonly kind: 'stored';
      readonly key: string;
      readonly sha256: string;
      readonly bytes: number;
      readonly contentType: string;
    }
  | { readonly kind: 'refused'; readonly reason: UntrustedRefusal };

/**
 * Checks a download and stores it under `key` (or its `bin` form on a type mismatch). A refused
 * file writes nothing. The log lines carry the host and the kinds, never a name, a path or a body.
 */
export async function storeUntrusted(
  bucket: DataBucket,
  log: Logger,
  opts: {
    readonly key: string;
    readonly bytes: Uint8Array;
    readonly contentType: string | null;
    readonly host: string;
    readonly maxBytes?: number;
  },
): Promise<StoredUntrusted> {
  const declared = declaredKind(opts.contentType, opts.key);
  const verdict = checkUntrusted(opts.bytes, declared, opts.maxBytes);
  if (verdict.action === 'refuse') {
    if (verdict.reason === 'voter_file') {
      log.warn('browser.voter_file_refused', { host: opts.host });
    } else {
      log.warn('browser.download_refused', { host: opts.host, reason: verdict.reason });
    }
    return { kind: 'refused', reason: verdict.reason };
  }
  let key = opts.key;
  if (verdict.mismatch) {
    key = binKey(opts.key);
    log.warn('browser.type_mismatch', {
      host: opts.host,
      declared: verdict.declared,
      found: verdict.sniffed,
    });
  }
  const sha256 = createHash('sha256').update(opts.bytes).digest('hex');
  await bucket.putBytes(key, opts.bytes, verdict.contentType);
  return {
    kind: 'stored',
    key,
    sha256,
    bytes: opts.bytes.byteLength,
    contentType: verdict.contentType,
  };
}
