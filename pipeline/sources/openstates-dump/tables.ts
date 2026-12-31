// The data block of one table of the Open States dump (`_readBlockHeader` and the zlib data read of
// pg_dump's custom format), inflated and decoded as COPY text rows (PC12B-01).
import { StringDecoder } from 'node:string_decoder';
import { Readable } from 'node:stream';
import { createInflate } from 'node:zlib';
import { DumpTableMissing, copyColumns } from './toc.ts';

export type DumpRow = Readonly<Record<string, string | null>>;

/** BLK_DATA of pg_backup_custom.c. */
const BLOCK_DATA = 1;
/** The int width of the 2026 dumps; `parseToc` reports the archive's own. */
const DEFAULT_INT_SIZE = 4;

/** A data block that is not laid out as the custom format writes it. */
export class DumpBlockInvalid extends Error {
  override readonly name = 'DumpBlockInvalid';
  readonly offset: number;

  constructor(offset: number) {
    super(`invalid dump data block at byte ${String(offset)} of the range`);
    this.offset = offset;
  }
}

/** A COPY row with another number of fields than the table has columns. */
export class DumpRowInvalid extends Error {
  override readonly name = 'DumpRowInvalid';
  readonly row: number;

  constructor(row: number) {
    super(`invalid COPY row ${String(row)}`);
    this.row = row;
  }
}

/** A kept column the table does not have (`dump_column_missing`). */
export class DumpColumnMissing extends Error {
  override readonly name = 'DumpColumnMissing';
  readonly code = 'dump_column_missing';
  readonly column: string;

  constructor(column: string) {
    super(`dump_column_missing: ${column}`);
    this.column = column;
  }
}

/** Reads a byte stream in exact pieces, counting the bytes taken. */
class ByteSource {
  readonly #it: AsyncIterator<unknown>;
  #buf: Buffer = Buffer.alloc(0);
  taken = 0;

  constructor(body: Readable) {
    this.#it = body[Symbol.asyncIterator]();
  }

  async #more(): Promise<boolean> {
    const next = await this.#it.next();
    if (next.done === true) {
      return false;
    }
    const chunk = Buffer.from(next.value as Uint8Array);
    this.#buf = this.#buf.byteLength === 0 ? chunk : Buffer.concat([this.#buf, chunk]);
    return true;
  }

  async take(n: number): Promise<Buffer> {
    while (this.#buf.byteLength < n) {
      if (!(await this.#more())) {
        throw new DumpBlockInvalid(this.taken + this.#buf.byteLength);
      }
    }
    const out = this.#buf.subarray(0, n);
    this.#buf = this.#buf.subarray(n);
    this.taken += n;
    return out;
  }

  /** A sign byte and `intSize` little-endian bytes (ReadInt). */
  async int(intSize: number): Promise<number> {
    const bytes = await this.take(intSize + 1);
    let value = 0;
    for (let i = 1; i <= intSize; i += 1) {
      const b = bytes[i] ?? 0;
      if (b !== 0) {
        if (i > 6) {
          throw new DumpBlockInvalid(this.taken - intSize - 1);
        }
        value += b * 2 ** (8 * (i - 1));
      }
    }
    return bytes[0] === 0 ? value : -value;
  }

  /** `n` bytes in the pieces they arrive in, without joining them. */
  async *pieces(n: number): AsyncGenerator<Buffer> {
    let left = n;
    while (left > 0) {
      if (this.#buf.byteLength === 0 && !(await this.#more())) {
        throw new DumpBlockInvalid(this.taken);
      }
      const piece = this.#buf.subarray(0, Math.min(left, this.#buf.byteLength));
      this.#buf = this.#buf.subarray(piece.byteLength);
      this.taken += piece.byteLength;
      left -= piece.byteLength;
      yield piece;
    }
  }
}

const SIMPLE_ESCAPES: Readonly<Record<string, string>> = {
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
  v: '\v',
};

/**
 * One COPY text field: `\N` is null; `\\`, `\b`, `\f`, `\n`, `\r`, `\t`, `\v`, `\` with one to three
 * octal digits and `\x` with one or two hex digits are decoded; any other backslash keeps the
 * character after it.
 */
export function decodeCopyField(raw: string): string | null {
  if (raw === '\\N') {
    return null;
  }
  if (!raw.includes('\\')) {
    return raw;
  }
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i] ?? '';
    if (c !== '\\' || i + 1 >= raw.length) {
      out += c;
      continue;
    }
    const next = raw[i + 1] ?? '';
    const simple = SIMPLE_ESCAPES[next];
    if (simple !== undefined) {
      out += simple;
      i += 1;
      continue;
    }
    const octal = /^[0-7]{1,3}/.exec(raw.slice(i + 1, i + 4));
    if (octal !== null) {
      out += String.fromCharCode(parseInt(octal[0], 8) & 0xff);
      i += octal[0].length;
      continue;
    }
    if (next === 'x') {
      const hex = /^[0-9a-fA-F]{1,2}/.exec(raw.slice(i + 2, i + 4));
      if (hex !== null) {
        out += String.fromCharCode(parseInt(hex[0], 16));
        i += 1 + hex[0].length;
        continue;
      }
    }
    out += next;
    i += 1;
  }
  return out;
}

/** A PostgreSQL array literal to its elements: `{a,"b c",d}`; `{}` is empty; NULL is dropped. */
export function parseTextArray(value: string): readonly string[] {
  const text = value.trim();
  if (!text.startsWith('{') || !text.endsWith('}')) {
    throw new RangeError('not an array literal');
  }
  const inner = text.slice(1, -1);
  const out: string[] = [];
  let i = 0;
  while (i < inner.length) {
    if (inner[i] === ',') {
      i += 1;
      continue;
    }
    if (inner[i] === '"') {
      let element = '';
      i += 1;
      while (i < inner.length && inner[i] !== '"') {
        if (inner[i] === '\\' && i + 1 < inner.length) {
          i += 1;
        }
        element += inner[i] ?? '';
        i += 1;
      }
      if (i >= inner.length) {
        throw new RangeError('an unterminated quoted array element');
      }
      i += 1;
      out.push(element);
      continue;
    }
    let end = inner.indexOf(',', i);
    if (end === -1) end = inner.length;
    const element = inner.slice(i, end).trim();
    if (element.toUpperCase() !== 'NULL') {
      out.push(element);
    }
    i = end;
  }
  return out;
}

/**
 * Decodes a table's data block: the block type (data), the dump id, then length-prefixed chunks
 * up to a zero length, which together are one zlib stream of COPY text. `wanted` names the
 * columns kept; every other field is split but never decoded. `onRow` may return `'stop'`.
 */
export async function decodeTableData(
  body: Readable,
  expectDumpId: number,
  columns: readonly string[],
  wanted: readonly string[],
  onRow: (row: DumpRow) => 'stop' | undefined,
  intSize: number = DEFAULT_INT_SIZE,
): Promise<{ rows: number; stopped: boolean }> {
  for (const column of wanted) {
    if (!columns.includes(column)) {
      throw new DumpColumnMissing(column);
    }
  }
  const positions = wanted.map((column) => columns.indexOf(column));
  const source = new ByteSource(body);
  const type = (await source.take(1))[0];
  if (type !== BLOCK_DATA) {
    throw new DumpBlockInvalid(0);
  }
  if ((await source.int(intSize)) !== expectDumpId) {
    throw new DumpBlockInvalid(1);
  }

  async function* compressed(): AsyncGenerator<Buffer> {
    for (;;) {
      const at = source.taken;
      const length = await source.int(intSize);
      if (length === 0) {
        return;
      }
      if (length < 0) {
        throw new DumpBlockInvalid(at);
      }
      yield* source.pieces(length);
    }
  }

  const input = Readable.from(compressed(), { objectMode: false });
  const inflate = createInflate();
  input.on('error', (error) => inflate.destroy(error));
  input.pipe(inflate);

  const state = { rows: 0, lineNumber: 0, stopped: false, ended: false };
  let pending = Buffer.alloc(0);
  const handle = (line: Buffer): void => {
    state.lineNumber += 1;
    const text = line.toString('utf8');
    if (text === '\\.') {
      state.ended = true;
      return;
    }
    const fields = text.split('\t');
    if (fields.length !== columns.length) {
      throw new DumpRowInvalid(state.lineNumber);
    }
    const row: Record<string, string | null> = {};
    wanted.forEach((column, i) => {
      row[column] = decodeCopyField(fields[positions[i] ?? 0] ?? '');
    });
    state.rows += 1;
    if (onRow(row) === 'stop') {
      state.stopped = true;
    }
  };
  const done = (): boolean => state.ended || state.stopped;
  try {
    for await (const chunk of inflate) {
      let data =
        pending.byteLength === 0 ? (chunk as Buffer) : Buffer.concat([pending, chunk as Buffer]);
      let newline = data.indexOf(0x0a);
      while (newline !== -1) {
        handle(data.subarray(0, newline));
        if (done()) break;
        data = data.subarray(newline + 1);
        newline = data.indexOf(0x0a);
      }
      if (done()) break;
      pending = Buffer.from(data);
    }
    if (!done() && pending.byteLength > 0) {
      handle(pending);
    }
  } finally {
    input.destroy();
    inflate.destroy();
  }
  return { rows: state.rows, stopped: state.stopped };
}

// --- The tables of PIPE-records-openstates ---

/** The dump tables stage 13 reads. */
export type DumpTableName =
  | 'opencivicdata_jurisdiction'
  | 'opencivicdata_legislativesession'
  | 'opencivicdata_organization'
  | 'opencivicdata_membership'
  | 'opencivicdata_voteevent'
  | 'opencivicdata_votecount'
  | 'opencivicdata_personvote'
  | 'opencivicdata_person'
  | 'opencivicdata_personidentifier'
  | 'opencivicdata_votesource'
  | 'opencivicdata_bill'
  | 'opencivicdata_billabstract'
  | 'opencivicdata_billversion'
  | 'opencivicdata_billsponsorship'
  | 'opencivicdata_billsource'
  | 'opencivicdata_searchablebill'
  | 'opencivicdata_billaction';

export type DumpTableSpec = {
  readonly table: DumpTableName;
  /** The columns decoded; every other column is split and dropped. */
  readonly columns: readonly string[];
  /** Optional columns decoded when present in the dump's COPY header (never required). */
  readonly optionalColumns?: readonly string[];
  /** False for a table whose presence is verified and whose rows are never read. */
  readonly readsRows: boolean;
};

/**
 * Every table PIPE-records-openstates reads, with the columns read, in the order a run reads them: each filter has the
 * ids it needs from the tables before it. Column positions always come from the table's own COPY
 * statement. The person table yields `id` only; no contact column is ever decoded.
 */
export const DUMP_TABLES: readonly DumpTableSpec[] = [
  { table: 'opencivicdata_jurisdiction', columns: ['id', 'classification'], readsRows: true },
  {
    table: 'opencivicdata_legislativesession',
    columns: ['id', 'identifier', 'start_date', 'end_date', 'jurisdiction_id'],
    readsRows: true,
  },
  {
    table: 'opencivicdata_organization',
    columns: ['id', 'name', 'classification', 'jurisdiction_id'],
    readsRows: true,
  },
  {
    table: 'opencivicdata_membership',
    columns: ['person_id', 'organization_id', 'start_date', 'end_date'],
    readsRows: true,
  },
  {
    table: 'opencivicdata_voteevent',
    columns: [
      'id',
      'motion_text',
      'motion_classification',
      'start_date',
      'result',
      'organization_id',
      'legislative_session_id',
      'bill_id',
    ],
    optionalColumns: ['identifier', 'dedupe_key'],
    readsRows: true,
  },
  {
    table: 'opencivicdata_votecount',
    columns: ['vote_event_id', 'option', 'value'],
    readsRows: true,
  },
  {
    table: 'opencivicdata_personvote',
    columns: ['vote_event_id', 'option', 'voter_name', 'voter_id'],
    readsRows: true,
  },
  {
    table: 'opencivicdata_person',
    columns: ['id'],
    optionalColumns: ['name', 'given_name', 'family_name'],
    readsRows: true,
  },
  { table: 'opencivicdata_personidentifier', columns: [], readsRows: false },
  {
    table: 'opencivicdata_votesource',
    columns: ['id', 'vote_event_id', 'url'],
    readsRows: true,
  },
  {
    table: 'opencivicdata_bill',
    columns: [
      'id',
      'identifier',
      'title',
      'classification',
      'subject',
      'legislative_session_id',
      'from_organization_id',
      'first_action_date',
    ],
    optionalColumns: ['latest_action_description', 'latest_action_date', 'latest_passage_date'],
    readsRows: true,
  },
  {
    table: 'opencivicdata_billabstract',
    columns: ['id', 'bill_id', 'abstract'],
    readsRows: true,
  },
  { table: 'opencivicdata_billversion', columns: ['bill_id', 'note', 'date'], readsRows: true },
  {
    table: 'opencivicdata_billsponsorship',
    columns: ['bill_id', 'primary', 'classification', 'person_id', 'entity_type'],
    readsRows: true,
  },
  { table: 'opencivicdata_billsource', columns: ['id', 'bill_id', 'url'], readsRows: true },
  {
    table: 'opencivicdata_searchablebill',
    columns: ['bill_id', 'raw_text', 'is_error'],
    readsRows: true,
  },
];

/**
 * The bill actions table, read for executive actions only (PIPE-records-executive). The 2026-11
 * dump's COPY statement lists its columns as `id, description, date, classification, "order",
 * bill_id, organization_id`. It is kept apart from DUMP_TABLES, every table of which the votes
 * ingest requires and reads; a run reads it by name through the same decoder.
 */
export const BILL_ACTION_TABLE: DumpTableSpec = {
  table: 'opencivicdata_billaction',
  columns: ['id', 'bill_id', 'organization_id', 'description', 'date', 'classification', 'order'],
  readsRows: true,
};

/** The dump tables PIPE-records-executive reads beyond those of DUMP_TABLES. */
export const EXECUTIVE_DUMP_TABLES: readonly DumpTableSpec[] = [BILL_ACTION_TABLE];

/**
 * The action classifications an executive action may carry; a bill action row holding none of
 * them is dropped while the table streams.
 */
export const EXECUTIVE_ACTION_CLASSIFICATIONS = [
  'executive-signature',
  'executive-veto',
  'executive-veto-line-item',
  'became-law',
  'veto-override-passage',
] as const;
export type ExecutiveActionClassification = (typeof EXECUTIVE_ACTION_CLASSIFICATIONS)[number];

const SPEC_BY_TABLE: ReadonlyMap<DumpTableName, DumpTableSpec> = new Map(
  [...DUMP_TABLES, ...EXECUTIVE_DUMP_TABLES].map((spec) => [spec.table, spec]),
);

/** The columns stage 13 decodes from `table` (DUMP_TABLES or EXECUTIVE_DUMP_TABLES). */
export function dumpTableColumns(table: DumpTableName): readonly string[] {
  return SPEC_BY_TABLE.get(table)?.columns ?? [];
}

/** Optional columns decoded from `table` when present in the dump's COPY statement. */
export function dumpTableOptionalColumns(table: DumpTableName): readonly string[] {
  return SPEC_BY_TABLE.get(table)?.optionalColumns ?? [];
}

function selectWantedColumns(table: DumpTableName, columns: readonly string[]): readonly string[] {
  const required = dumpTableColumns(table);
  requireColumns(table, columns, required);
  const optional = dumpTableOptionalColumns(table).filter(
    (col) => !required.includes(col) && columns.includes(col),
  );
  return optional.length === 0 ? required : [...required, ...optional];
}

/**
 * Throws DumpTableMissing naming `<table>.<column>` for the first column of `wanted` the table's
 * COPY statement does not list.
 */
export function requireColumns(
  table: string,
  columns: readonly string[],
  wanted: readonly string[],
): void {
  for (const column of wanted) {
    if (!columns.includes(column)) {
      throw new DumpTableMissing(`${table}.${column}`);
    }
  }
}

/**
 * A PostgreSQL array literal to its elements: `{bill,"joint resolution",NULL}` gives
 * `['bill', 'joint resolution']`. A quoted element keeps the characters its backslashes escape;
 * an unquoted NULL is left out.
 */
export function parsePgTextArray(value: string): string[] {
  return [...parseTextArray(value)];
}

/**
 * One COPY text line split into its fields: only `wanted` are decoded and kept, each from its
 * position in `columns` (the order of the table's COPY statement, `copyColumns`). `lineNumber`
 * names the line when its field count is wrong.
 */
export function decodeCopyLine(
  line: string,
  columns: readonly string[],
  wanted: readonly string[],
  lineNumber = 0,
): DumpRow {
  const fields = line.split('\t');
  if (fields.length !== columns.length) {
    throw new DumpRowInvalid(lineNumber);
  }
  const row: Record<string, string | null> = {};
  for (const column of wanted) {
    row[column] = decodeCopyField(fields[columns.indexOf(column)] ?? '');
  }
  return row;
}

/**
 * A kept row with each value copied out of the decoded text it was cut from. A field cut from a
 * line is a slice that keeps the whole decoded chunk alive, so a few kept rows of a large table
 * would otherwise hold most of the table in memory.
 */
function detachRow(row: DumpRow): DumpRow {
  const out: Record<string, string | null> = {};
  for (const [column, value] of Object.entries(row)) {
    out[column] = value === null ? null : Buffer.from(value, 'utf8').toString('utf8');
  }
  return out;
}

/**
 * The lines of a UTF-8 byte stream without their newlines, up to a `\.` line when `endMarker` is
 * true. Only the line being read is held.
 */
async function* splitLines(
  stream: AsyncIterable<unknown>,
  endMarker: boolean,
): AsyncGenerator<string> {
  const decoder = new StringDecoder('utf8');
  let pending = '';
  for await (const chunk of stream) {
    const data = pending + decoder.write(chunk as Buffer);
    let from = 0;
    let newline = data.indexOf('\n', from);
    while (newline !== -1) {
      const line = data.slice(from, newline);
      if (endMarker && line === '\\.') {
        return;
      }
      yield line;
      from = newline + 1;
      newline = data.indexOf('\n', from);
    }
    pending = data.slice(from);
  }
  pending += decoder.end();
  if (pending !== '' && !(endMarker && pending === '\\.')) {
    yield pending;
  }
}

export type InflateTableOptions = {
  /** The table data entry's dump id, which the block repeats; absent: read and not checked. */
  readonly dumpId?: number;
  /** The archive's int width (`parseToc`); 4 when absent. */
  readonly intSize?: number;
};

/**
 * The COPY text lines of a table's data block, inflated as they stream: the block type (data),
 * the dump id, then length-prefixed zlib chunks up to a zero length. Each line comes exactly as
 * inflated, without its newline and with no escape decoded, up to the `\.` end marker (not
 * yielded) or the end of the data. Only the line being read is held.
 */
export async function* inflateTableLines(
  range: Readable,
  opts: InflateTableOptions = {},
): AsyncGenerator<string> {
  const intSize = opts.intSize ?? DEFAULT_INT_SIZE;
  const source = new ByteSource(range);
  const type = (await source.take(1))[0];
  if (type !== BLOCK_DATA) {
    throw new DumpBlockInvalid(0);
  }
  const dumpId = await source.int(intSize);
  if (opts.dumpId !== undefined && dumpId !== opts.dumpId) {
    throw new DumpBlockInvalid(1);
  }

  async function* compressed(): AsyncGenerator<Buffer> {
    for (;;) {
      const at = source.taken;
      const length = await source.int(intSize);
      if (length === 0) {
        return;
      }
      if (length < 0) {
        throw new DumpBlockInvalid(at);
      }
      yield* source.pieces(length);
    }
  }

  const input = Readable.from(compressed(), { objectMode: false });
  const inflate = createInflate();
  input.on('error', (error) => inflate.destroy(error));
  input.pipe(inflate);
  try {
    yield* splitLines(inflate, true);
  } finally {
    input.destroy();
    inflate.destroy();
  }
}

export type DecodeTableOptions = {
  /** The table, which names the columns kept (DUMP_TABLES). */
  readonly table: DumpTableName;
  /** The table data entry's dump id, which the block repeats. */
  readonly dumpId: number;
  readonly intSize?: number;
};

/**
 * Decodes a table's byte range as it streams. `columns` is the order of the table's COPY
 * statement; each row holds only the columns DUMP_TABLES names for the table, and only rows
 * `keep` accepts are yielded. A kept column the statement lacks throws DumpTableMissing
 * (`<table>.<column>`) before a byte is read. No table is held in memory or written to disk.
 */
export async function* decodeTable(
  range: Readable,
  columns: readonly string[],
  keep: (row: DumpRow) => boolean,
  opts: DecodeTableOptions,
): AsyncGenerator<DumpRow> {
  const wanted = selectWantedColumns(opts.table, columns);
  let lineNumber = 0;
  const inflate: InflateTableOptions =
    opts.intSize === undefined
      ? { dumpId: opts.dumpId }
      : { dumpId: opts.dumpId, intSize: opts.intSize };
  for await (const line of inflateTableLines(range, inflate)) {
    lineNumber += 1;
    const row = decodeCopyLine(line, columns, wanted, lineNumber);
    if (keep(row)) {
      yield detachRow(row);
    }
  }
}

/**
 * Decodes a table restored with `pg_restore --data-only --table <table> --file <file>`: lines
 * before `COPY public.<table> (<columns>) FROM stdin;` are skipped, the columns are that line's,
 * and the rows run to the `\.` line. A file with no COPY line throws DumpTableMissing.
 */
export async function* decodeRestoredTable(
  file: AsyncIterable<unknown>,
  table: DumpTableName,
  keep: (row: DumpRow) => boolean,
): AsyncGenerator<DumpRow> {
  let wanted: readonly string[] = dumpTableColumns(table);
  let columns: readonly string[] | null = null;
  let lineNumber = 0;
  for await (const line of splitLines(file, false)) {
    if (columns === null) {
      if (line.startsWith('COPY ')) {
        columns = copyColumns(line);
        wanted = selectWantedColumns(table, columns);
      }
      continue;
    }
    if (line === '\\.') {
      return;
    }
    lineNumber += 1;
    const row = decodeCopyLine(line, columns, wanted, lineNumber);
    if (keep(row)) {
      yield detachRow(row);
    }
  }
  if (columns === null) {
    throw new DumpTableMissing(table);
  }
}

// --- The bill actions table, filtered to executive actions ---

/**
 * The executive classifications a bill action row's `classification` array holds, in the order of
 * EXECUTIVE_ACTION_CLASSIFICATIONS; empty when it holds none or is not an array literal.
 */
export function executiveClassesOf(row: DumpRow): ExecutiveActionClassification[] {
  const value = row['classification'];
  if (value === null || value === undefined) return [];
  let classes: readonly string[];
  try {
    classes = parseTextArray(value);
  } catch {
    return [];
  }
  return EXECUTIVE_ACTION_CLASSIFICATIONS.filter((name) => classes.includes(name));
}

/** True for a bill action row that holds one of EXECUTIVE_ACTION_CLASSIFICATIONS. */
export function isExecutiveBillAction(row: DumpRow): boolean {
  const value = row['classification'];
  if (value === null || value === undefined) return false;
  // A cheap test first: most rows name no executive class at all.
  if (!value.includes('executive-') && !value.includes('became-law') && !value.includes('veto-')) {
    return false;
  }
  return executiveClassesOf(row).length > 0;
}

/**
 * The bill actions table's byte range decoded as it streams, yielding only the rows that hold an
 * executive classification and that `keep` accepts. `columns` is the order of the table's COPY
 * statement. Nothing else of the table is held in memory or written to disk.
 */
export async function* decodeExecutiveBillActions(
  range: Readable,
  columns: readonly string[],
  opts: { readonly dumpId: number; readonly intSize?: number },
  keep: (row: DumpRow) => boolean = () => true,
): AsyncGenerator<DumpRow> {
  yield* decodeTable(range, columns, (row) => isExecutiveBillAction(row) && keep(row), {
    table: BILL_ACTION_TABLE.table,
    dumpId: opts.dumpId,
    ...(opts.intSize === undefined ? {} : { intSize: opts.intSize }),
  });
}
