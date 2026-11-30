// The data block of one table of the Open States dump (`_readBlockHeader` and the zlib data read of
// pg_dump's custom format), inflated and decoded as COPY text rows (PC12B-01).
import { Readable } from 'node:stream';
import { createInflate } from 'node:zlib';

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
