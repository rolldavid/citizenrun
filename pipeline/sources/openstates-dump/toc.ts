// The table of contents of the Open States dump (PIPE-records-openstates step 2; PC12B-01): the
// pg_dump custom-format header as `ReadHead`, `ReadToc` and the custom format's `_ReadExtraToc`
// read it, for archive version 1.14 only.

export const DUMP_ARCHIVE_VERSION = '1.14';

export type DumpTocEntry = {
  dumpId: number;
  desc: string;
  tag: string;
  namespace: string | null;
  copyStmt: string | null;
  dataState: 'not_set' | 'set' | 'no_data';
  dataOffset: number | null;
};

export type DumpToc = {
  version: string;
  intSize: number;
  offSize: number;
  format: number;
  compression: number;
  entries: readonly DumpTocEntry[];
  headerBytes: number;
};

/** An archive version other than 1.14, or a format other than custom (`dump_format_changed`). */
export class DumpFormatChanged extends Error {
  override readonly name = 'DumpFormatChanged';
  readonly code = 'dump_format_changed';
  readonly found: string;

  constructor(found: string) {
    super(`dump_format_changed: found ${found}`);
    this.found = found;
  }
}

/** The bytes end inside the header; `needBytes` is how many more the next read must give. */
export class DumpTruncated extends Error {
  override readonly name = 'DumpTruncated';
  readonly needBytes: number;

  constructor(needBytes: number) {
    super(`the dump header needs ${String(needBytes)} more bytes`);
    this.needBytes = needBytes;
  }
}

/** A table the run reads has no data entry in the table of contents (`dump_table_missing`). */
export class DumpTableMissing extends Error {
  override readonly name = 'DumpTableMissing';
  readonly code = 'dump_table_missing';
  readonly table: string;

  constructor(table: string) {
    super(`dump_table_missing: ${table}`);
    this.table = table;
  }
}

/** A header the parser cannot read as the format says. */
export class DumpHeaderInvalid extends Error {
  override readonly name = 'DumpHeaderInvalid';
  readonly offset: number;

  constructor(what: string, offset: number) {
    super(`invalid dump header (${what}) at byte ${String(offset)}`);
    this.offset = offset;
  }
}

const MAGIC = 'PGDMP';
/** archCustom in pg_backup.h. */
const FORMAT_CUSTOM = 1;
/** K_OFFSET_POS_NOT_SET, K_OFFSET_POS_SET and K_OFFSET_NO_DATA of pg_backup_archiver.h. */
const OFFSET_STATES: Readonly<Record<number, DumpTocEntry['dataState']>> = {
  1: 'not_set',
  2: 'set',
  3: 'no_data',
};
/** pg_backup_archiver.c refuses an int wider than 32 bytes. */
const MAX_INT_SIZE = 32;

class Reader {
  readonly #bytes: Uint8Array;
  pos = 0;
  intSize = 4;
  offSize = 8;

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
  }

  #need(n: number): void {
    const short = this.pos + n - this.#bytes.byteLength;
    if (short > 0) {
      throw new DumpTruncated(short);
    }
  }

  byte(): number {
    this.#need(1);
    const value = this.#bytes[this.pos] ?? 0;
    this.pos += 1;
    return value;
  }

  bytes(n: number): Uint8Array {
    this.#need(n);
    const out = this.#bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }

  /** ReadInt: a sign byte, then `intSize` little-endian bytes. */
  int(): number {
    const sign = this.byte();
    let value = 0;
    for (let i = 0; i < this.intSize; i += 1) {
      const b = this.byte();
      if (b !== 0) {
        if (i >= 7) {
          throw new DumpHeaderInvalid('int too large', this.pos);
        }
        value += b * 2 ** (8 * i);
      }
    }
    return sign === 0 ? value : -value;
  }

  /** ReadStr: an int length (−1 for NULL), then that many bytes. */
  str(): string | null {
    const at = this.pos;
    const length = this.int();
    if (length < 0) {
      return null;
    }
    if (!Number.isSafeInteger(length)) {
      throw new DumpHeaderInvalid('string length', at);
    }
    return Buffer.from(this.bytes(length)).toString('utf8');
  }

  /** ReadOffset (version 1.7 and later): a state byte, then `offSize` little-endian bytes. */
  offset(): { state: DumpTocEntry['dataState']; value: number } {
    const at = this.pos;
    const flag = this.byte();
    const state = OFFSET_STATES[flag];
    if (state === undefined) {
      throw new DumpHeaderInvalid('data offset flag', at);
    }
    let value = 0;
    for (let i = 0; i < this.offSize; i += 1) {
      const b = this.byte();
      if (b !== 0) {
        if (i >= 7) {
          throw new DumpHeaderInvalid('offset too large', this.pos);
        }
        value += b * 2 ** (8 * i);
      }
    }
    if (!Number.isSafeInteger(value)) {
      throw new DumpHeaderInvalid('offset too large', at);
    }
    return { state, value };
  }
}

/**
 * Parses the header and table of contents. Throws DumpFormatChanged for any version but 1.14 or
 * a format other than custom, and DumpTruncated when `bytes` ends inside the header.
 */
export function parseToc(bytes: Uint8Array): DumpToc {
  const r = new Reader(bytes);
  const magic = Buffer.from(r.bytes(MAGIC.length)).toString('latin1');
  if (magic !== MAGIC) {
    throw new DumpHeaderInvalid('magic', 0);
  }
  const vmaj = r.byte();
  const vmin = r.byte();
  // vrev is present from 1.1; it is not part of the version compared.
  r.byte();
  const version = `${String(vmaj)}.${String(vmin)}`;
  if (version !== DUMP_ARCHIVE_VERSION) {
    throw new DumpFormatChanged(version);
  }
  const intSize = r.byte();
  if (intSize < 1 || intSize > MAX_INT_SIZE) {
    throw new DumpHeaderInvalid('int size', r.pos - 1);
  }
  r.intSize = intSize;
  const offSize = r.byte();
  if (offSize < 1 || offSize > MAX_INT_SIZE) {
    throw new DumpHeaderInvalid('offset size', r.pos - 1);
  }
  r.offSize = offSize;
  const format = r.byte();
  if (format !== FORMAT_CUSTOM) {
    throw new DumpFormatChanged(`format ${String(format)}`);
  }
  // Before 1.15 the compression level is an int (K_VERS_1_4 and later).
  const compression = r.int();
  // The creation time: seconds, minutes, hours, day, month, year and isdst, seven ints.
  for (let i = 0; i < 7; i += 1) {
    r.int();
  }
  r.str(); // the database name
  r.str(); // the server's version
  r.str(); // pg_dump's version

  const count = r.int();
  if (count < 0) {
    throw new DumpHeaderInvalid('entry count', r.pos);
  }
  const entries: DumpTocEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    const dumpId = r.int();
    if (dumpId <= 0) {
      throw new DumpHeaderInvalid('dump id', r.pos);
    }
    r.int(); // hadDumper
    r.str(); // tableoid
    r.str(); // oid
    const tag = r.str();
    const desc = r.str();
    r.int(); // section
    r.str(); // defn
    r.str(); // dropStmt
    const copyStmt = r.str();
    const namespace = r.str();
    r.str(); // tablespace
    r.str(); // tableam (1.14)
    r.str(); // owner
    r.str(); // the "with oids" flag
    // Dependencies, until a NULL string.
    while (r.str() !== null) {
      // each is a dump id written as text
    }
    const { state, value } = r.offset();
    entries.push({
      dumpId,
      desc: desc ?? '',
      tag: tag ?? '',
      namespace,
      copyStmt,
      dataState: state,
      dataOffset: state === 'set' ? value : null,
    });
  }
  return {
    version,
    intSize,
    offSize,
    format,
    compression,
    entries,
    headerBytes: r.pos,
  };
}

/** The `TABLE DATA` entries, by table name. */
export function tableDataEntries(toc: DumpToc): ReadonlyMap<string, DumpTocEntry> {
  const out = new Map<string, DumpTocEntry>();
  for (const entry of toc.entries) {
    if (entry.desc === 'TABLE DATA') {
      out.set(entry.tag, entry);
    }
  }
  return out;
}

const COPY = /^COPY\s+\S+\s+\(([^)]*)\)\s+FROM\s+stdin;\s*$/s;

/** The column list of `COPY public.<table> (<c1>, <c2>, …) FROM stdin;`, quotes removed. */
export function copyColumns(copyStmt: string): readonly string[] {
  const match = COPY.exec(copyStmt);
  if (match === null) {
    throw new DumpHeaderInvalid('copy statement', 0);
  }
  return (match[1] ?? '')
    .split(',')
    .map((name) => name.trim())
    .map((name) => (name.startsWith('"') && name.endsWith('"') ? name.slice(1, -1) : name))
    .filter((name) => name !== '');
}

/**
 * The byte range of a table's data: from its offset to the next larger offset of any entry with
 * data, or to the end of the file for the last one.
 */
export function dataRange(
  toc: DumpToc,
  tag: string,
  fileSize: number,
): { start: number; endExclusive: number } {
  const entry = tableDataEntries(toc).get(tag);
  if (entry === undefined || entry.dataState !== 'set' || entry.dataOffset === null) {
    throw new DumpTableMissing(tag);
  }
  const start = entry.dataOffset;
  let end = fileSize;
  for (const other of toc.entries) {
    if (other.dataState === 'set' && other.dataOffset !== null && other.dataOffset > start) {
      end = Math.min(end, other.dataOffset);
    }
  }
  return { start, endExclusive: end };
}
