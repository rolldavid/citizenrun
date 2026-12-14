// Test support: synthetic pg_dump custom-format data blocks and whole dumps of fixture tables, and
// a fake-transport handler that answers byte-range requests on them. Nothing here is real data.
import { deflateSync } from 'node:zlib';
import type { Handler, Scripted } from '../../lib/fetch/test-fakes.ts';
import { robotsAnswer } from '../../lib/fetch/test-fakes.ts';

const INT_SIZE = 4;
const OFF_SIZE = 8;

function int(value: number): Buffer {
  const out = Buffer.alloc(INT_SIZE + 1);
  out[0] = value < 0 ? 1 : 0;
  let rest = Math.abs(value);
  for (let i = 1; i <= INT_SIZE; i += 1) {
    out[i] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  return out;
}

function str(value: string | null): Buffer {
  if (value === null) return int(-1);
  const bytes = Buffer.from(value, 'utf8');
  return Buffer.concat([int(bytes.byteLength), bytes]);
}

function offset(state: 1 | 2 | 3, value: number): Buffer {
  const out = Buffer.alloc(OFF_SIZE + 1);
  out[0] = state;
  let rest = value;
  for (let i = 1; i <= OFF_SIZE; i += 1) {
    out[i] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  return out;
}

/** A COPY text field as pg_dump writes it. */
export function encodeCopyField(value: string | null): string {
  if (value === null) return '\\N';
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\t/g, '\\t')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r');
}

export type FixtureRow = readonly (string | null)[];

/** The COPY text of `rows`, one line each, with the `\.` end marker unless `endMarker` is false. */
export function copyText(rows: readonly FixtureRow[], endMarker = true): string {
  const lines = rows.map((row) => row.map(encodeCopyField).join('\t'));
  return `${[...lines, ...(endMarker ? ['\\.'] : [])].join('\n')}\n`;
}

/**
 * A table's data block: the data block type, the dump id, then the zlib stream of the COPY text
 * in chunks of at most `chunkSize` bytes, each with its length, and a zero length.
 */
export function buildDataBlock(
  dumpId: number,
  rows: readonly FixtureRow[],
  chunkSize: number,
  opts: { endMarker?: boolean } = {},
): Uint8Array {
  return buildDataBlockFromText(dumpId, copyText(rows, opts.endMarker ?? true), chunkSize);
}

/** A data block of COPY text written as given. */
export function buildDataBlockFromText(
  dumpId: number,
  text: string,
  chunkSize: number,
): Uint8Array {
  const compressed = deflateSync(Buffer.from(text, 'utf8'));
  const parts: Buffer[] = [Buffer.from([1]), int(dumpId)];
  for (let at = 0; at < compressed.byteLength; at += chunkSize) {
    const chunk = compressed.subarray(at, at + chunkSize);
    parts.push(int(chunk.byteLength), chunk);
  }
  parts.push(int(0));
  return new Uint8Array(Buffer.concat(parts));
}

export type FixtureTable = {
  readonly name: string;
  readonly columns: readonly string[];
  readonly rows: readonly FixtureRow[];
};

type Entry = {
  dumpId: number;
  tag: string;
  desc: string;
  copyStmt: string | null;
  namespace: string | null;
  state: 1 | 2 | 3;
  offset: number;
};

function header(entries: readonly Entry[], version: { major: number; minor: number }): Buffer {
  const parts: Buffer[] = [
    Buffer.from('PGDMP', 'latin1'),
    Buffer.from([version.major, version.minor, 0, INT_SIZE, OFF_SIZE, 1]),
    int(-1),
    ...[0, 0, 0, 1, 10, 126, 0].map(int),
    str('fixturedb'),
    str('15.0'),
    str('15.0'),
    int(entries.length),
  ];
  for (const entry of entries) {
    parts.push(
      int(entry.dumpId),
      int(entry.state === 2 ? 1 : 0),
      str('0'),
      str('0'),
      str(entry.tag),
      str(entry.desc),
      int(entry.state === 2 ? 3 : 1),
      str(''),
      str(''),
      str(entry.copyStmt),
      str(entry.namespace),
      str(''),
      str(''),
      str('fixture'),
      str('false'),
      str(null),
      offset(entry.state, entry.offset),
    );
  }
  return Buffer.concat(parts);
}

/**
 * A whole custom-format dump of `tables` (archive version 1.14 unless `version` says otherwise):
 * an ENCODING entry without data, then one TABLE DATA entry per table, the data blocks after the
 * header in table order. Each table's dump id is 100 plus its index.
 */
export function buildDump(
  tables: readonly FixtureTable[],
  opts: { chunkSize?: number; version?: { major: number; minor: number } } = {},
): Uint8Array {
  const version = opts.version ?? { major: 1, minor: 14 };
  const blocks = tables.map((table, i) =>
    buildDataBlock(100 + i, table.rows, opts.chunkSize ?? 64),
  );
  const entries: Entry[] = [
    {
      dumpId: 1,
      tag: 'ENCODING',
      desc: 'ENCODING',
      copyStmt: null,
      namespace: null,
      state: 3,
      offset: 0,
    },
    ...tables.map((table, i): Entry => ({
      dumpId: 100 + i,
      tag: table.name,
      desc: 'TABLE DATA',
      copyStmt: `COPY public.${table.name} (${table.columns.map((c) => (c === 'order' ? '"order"' : c)).join(', ')}) FROM stdin;\n`,
      namespace: 'public',
      state: 2,
      offset: 0,
    })),
  ];
  // Offsets are fixed width, so the header's length does not depend on them.
  let at = header(entries, version).byteLength;
  blocks.forEach((block, i) => {
    const entry = entries[i + 1];
    if (entry !== undefined) {
      entry.offset = at;
    }
    at += block.byteLength;
  });
  return new Uint8Array(Buffer.concat([header(entries, version), ...blocks]));
}

export type CopyTextTable = {
  readonly name: string;
  /** The table's COPY statement, as the table of contents gives it. */
  readonly copyStmt: string;
  /** The COPY text lines, written as given. */
  readonly lines: readonly string[];
};

/**
 * A whole custom-format dump whose tables hold COPY text lines exactly as given (a saved excerpt's
 * rows), each block ending with the `\.` marker. Each table's dump id is 100 plus its index.
 */
export function buildDumpFromCopyText(
  tables: readonly CopyTextTable[],
  opts: { chunkSize?: number; version?: { major: number; minor: number } } = {},
): Uint8Array {
  const version = opts.version ?? { major: 1, minor: 14 };
  const blocks = tables.map((table, i) =>
    buildDataBlockFromText(
      100 + i,
      `${[...table.lines, '\\.'].join('\n')}\n`,
      opts.chunkSize ?? 4096,
    ),
  );
  const entries: Entry[] = [
    {
      dumpId: 1,
      tag: 'ENCODING',
      desc: 'ENCODING',
      copyStmt: null,
      namespace: null,
      state: 3,
      offset: 0,
    },
    ...tables.map((table, i): Entry => ({
      dumpId: 100 + i,
      tag: table.name,
      desc: 'TABLE DATA',
      copyStmt: `${table.copyStmt.trimEnd()}\n`,
      namespace: 'public',
      state: 2,
      offset: 0,
    })),
  ];
  let at = header(entries, version).byteLength;
  blocks.forEach((block, i) => {
    const entry = entries[i + 1];
    if (entry !== undefined) {
      entry.offset = at;
    }
    at += block.byteLength;
  });
  return new Uint8Array(Buffer.concat([header(entries, version), ...blocks]));
}

/**
 * Answers `Range: bytes=a-b` requests on `files` (by URL) with 206 and `Content-Range`; a URL
 * the table does not hold is a 404. `ignoreRange` answers 200 with the whole file instead.
 */
export function rangeHandler(
  files: Readonly<Record<string, Uint8Array>>,
  opts: { ignoreRange?: boolean; wrongRange?: boolean } = {},
): Handler {
  return (req, url) => {
    if (url.pathname === '/robots.txt') {
      return robotsAnswer(url);
    }
    const file = files[url.href];
    if (file === undefined) {
      return { status: 404, body: 'not found' };
    }
    const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers['Range'] ?? '');
    if (range === null || opts.ignoreRange === true) {
      return { status: 200, headers: { 'content-length': String(file.byteLength) }, body: file };
    }
    const start = Number(range[1]);
    const end = Math.min(Number(range[2]), file.byteLength - 1);
    const shift = opts.wrongRange === true ? 1 : 0;
    const answer: Scripted = {
      status: 206,
      headers: {
        'content-range': `bytes ${String(start + shift)}-${String(end + shift)}/${String(file.byteLength)}`,
        'content-length': String(end - start + 1),
        'last-modified': 'Sun, 01 Nov 2026 01:37:31 GMT',
      },
      body: file.subarray(start + shift, end + shift + 1),
    };
    return answer;
  };
}
