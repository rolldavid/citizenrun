// Builds small legacy Excel workbooks (BIFF8 in an OLE2 compound file) for the Kentucky adapters'
// tests: one worksheet of text cells held in the shared string table, and number cells written as
// NUMBER, RK or MULRK records. The tests use it to build export bodies, so no real export is
// committed; the reader (xls.ts) is the code under test.

export type XlsCell = string | number;

export type XlsWriteOptions = {
  /** How number cells are written; default NUMBER. With `mulrk`, a row's numbers are one MULRK from its first number cell. */
  readonly numbers?: 'number' | 'rk' | 'mulrk';
  /** The largest record body before the shared strings continue in a CONTINUE record; default 8224. */
  readonly maxRecord?: number;
  /** Store the workbook stream in the mini stream (it must then be under 4096 bytes). */
  readonly mini?: boolean;
};

const SECTOR = 512;
const MINI_SECTOR = 64;
const MINI_CUTOFF = 4096;
const END_OF_CHAIN = 0xfffffffe;
const FREE_SECTOR = 0xffffffff;
const FAT_SECTOR = 0xfffffffd;
const NO_STREAM = 0xffffffff;

function u16(n: number): number[] {
  return [n & 0xff, (n >> 8) & 0xff];
}
function u32(n: number): number[] {
  return [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
}
function record(type: number, body: readonly number[]): number[] {
  return [...u16(type), ...u16(body.length), ...body];
}
function utf16(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    out.push(...u16(text.charCodeAt(i)));
  }
  return out;
}

/** The SST record and its CONTINUE records; a string is split between records with a new option byte. */
function sstRecords(strings: readonly string[], maxRecord: number): number[] {
  const parts: number[][] = [[...u32(strings.length), ...u32(strings.length)]];
  const room = (): number => maxRecord - (parts.at(-1)?.length ?? 0);
  for (const text of strings) {
    if (room() < 5) {
      parts.push([]);
    }
    parts.at(-1)?.push(...u16(text.length), 0x01);
    let i = 0;
    while (i < text.length) {
      const take = Math.min(text.length - i, Math.floor(room() / 2));
      if (take === 0) {
        parts.push([0x01]);
        continue;
      }
      parts.at(-1)?.push(...utf16(text.slice(i, i + take)));
      i += take;
    }
  }
  return parts.flatMap((body, index) => record(index === 0 ? 0x00fc : 0x003c, body));
}

function rk(n: number): number {
  if (!Number.isInteger(n) || n < -(2 ** 29) || n >= 2 ** 29) {
    throw new RangeError('an RK number here is a 30-bit integer');
  }
  return ((n << 2) | 0x02) >>> 0;
}

function float64(n: number): number[] {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n, true);
  return [...new Uint8Array(view.buffer)];
}

/** The workbook stream: globals (BOF, BOUNDSHEET, SST, EOF), then the sheet (BOF, cells, EOF). */
function workbookStream(rows: readonly (readonly XlsCell[])[], opts: XlsWriteOptions): number[] {
  const strings: string[] = [];
  const index = new Map<string, number>();
  for (const row of rows) {
    for (const cell of row) {
      if (typeof cell === 'string' && cell !== '' && !index.has(cell)) {
        index.set(cell, strings.length);
        strings.push(cell);
      }
    }
  }
  const bof = (type: number): number[] =>
    record(0x0809, [
      ...u16(0x0600),
      ...u16(type),
      ...u16(0x0dbb),
      ...u16(0x07cc),
      ...u32(0),
      ...u32(6),
    ]);
  const name = 'Sheet1';
  const boundsheet = (offset: number): number[] =>
    record(0x0085, [
      ...u32(offset),
      ...u16(0),
      name.length,
      0x00,
      ...Array.from({ length: name.length }, (_, i) => name.charCodeAt(i)),
    ]);
  const head = [...bof(0x0005), ...boundsheet(0)];
  const globals = [...head, ...sstRecords(strings, opts.maxRecord ?? 8224), ...record(0x000a, [])];
  const sheet: number[] = [...bof(0x0010)];
  rows.forEach((row, r) => {
    const numbers = row
      .map((cell, c) => ({ cell, c }))
      .filter((x): x is { cell: number; c: number } => typeof x.cell === 'number');
    if (opts.numbers === 'mulrk' && numbers.length > 0) {
      const first = numbers[0]?.c ?? 0;
      const body = [...u16(r), ...u16(first)];
      for (const { cell } of numbers) {
        body.push(...u16(0), ...u32(rk(cell)));
      }
      body.push(...u16(first + numbers.length - 1));
      sheet.push(...record(0x00bd, body));
    }
    row.forEach((cell, c) => {
      if (typeof cell === 'string') {
        if (cell !== '') {
          sheet.push(
            ...record(0x00fd, [...u16(r), ...u16(c), ...u16(0), ...u32(index.get(cell) ?? 0)]),
          );
        }
      } else if (opts.numbers === 'rk') {
        sheet.push(...record(0x027e, [...u16(r), ...u16(c), ...u16(0), ...u32(rk(cell))]));
      } else if (opts.numbers !== 'mulrk') {
        sheet.push(...record(0x0203, [...u16(r), ...u16(c), ...u16(0), ...float64(cell)]));
      }
    });
  });
  sheet.push(...record(0x000a, []));
  // The BOUNDSHEET record's first field is the sheet's offset in the stream.
  const offset = globals.length;
  globals.splice(head.length - boundsheet(0).length, boundsheet(0).length, ...boundsheet(offset));
  return [...globals, ...sheet];
}

function dirEntry(input: {
  name: string;
  type: number;
  child: number;
  start: number;
  size: number;
}): number[] {
  const out = new Array<number>(128).fill(0);
  const name = utf16(input.name);
  name.forEach((byte, i) => {
    out[i] = byte;
  });
  const set = (at: number, bytes: number[]): void => {
    bytes.forEach((byte, i) => {
      out[at + i] = byte;
    });
  };
  set(0x40, u16(input.name === '' ? 0 : name.length + 2));
  out[0x42] = input.type;
  out[0x43] = 1;
  set(0x44, u32(NO_STREAM));
  set(0x48, u32(NO_STREAM));
  set(0x4c, u32(input.child));
  set(0x74, u32(input.start));
  set(0x78, u32(input.size));
  return out;
}

/** A workbook of one worksheet holding `rows`. */
export function writeXls(
  rows: readonly (readonly XlsCell[])[],
  opts: XlsWriteOptions = {},
): Uint8Array {
  let stream = workbookStream(rows, opts);
  const mini = opts.mini === true;
  if (mini && stream.length >= MINI_CUTOFF) {
    throw new RangeError('a mini-stream workbook is under 4096 bytes');
  }
  if (!mini && stream.length < MINI_CUTOFF) {
    stream = [...stream, ...new Array<number>(MINI_CUTOFF - stream.length).fill(0)];
  }
  const pad = (bytes: number[], unit: number): number[] =>
    bytes.length % unit === 0
      ? bytes
      : [...bytes, ...new Array<number>(unit - (bytes.length % unit)).fill(0)];
  // Sectors after the FAT: the directory, then the stream (regular), or the mini FAT and the mini stream.
  const miniStream = mini ? pad(stream, MINI_SECTOR) : [];
  const miniSectors = miniStream.length / MINI_SECTOR;
  const miniFat = mini
    ? pad(
        Array.from({ length: miniSectors }, (_, i) =>
          u32(i === miniSectors - 1 ? END_OF_CHAIN : i + 1),
        ).flat(),
        SECTOR,
      )
    : [];
  const body = mini ? pad(miniStream, SECTOR) : pad(stream, SECTOR);
  const dataSectors = 1 + body.length / SECTOR + miniFat.length / SECTOR;
  let fatSectors = 1;
  while (fatSectors * (SECTOR / 4) < fatSectors + dataSectors) {
    fatSectors += 1;
  }
  const dirSector = fatSectors;
  const bodyStart = dirSector + 1;
  const bodySectors = body.length / SECTOR;
  const miniFatStart = bodyStart + bodySectors;
  const fat = new Array<number>(fatSectors * (SECTOR / 4)).fill(FREE_SECTOR);
  for (let i = 0; i < fatSectors; i += 1) fat[i] = FAT_SECTOR;
  fat[dirSector] = END_OF_CHAIN;
  for (let i = 0; i < bodySectors; i += 1) {
    fat[bodyStart + i] = i === bodySectors - 1 ? END_OF_CHAIN : bodyStart + i + 1;
  }
  const miniFatSectors = miniFat.length / SECTOR;
  for (let i = 0; i < miniFatSectors; i += 1) {
    fat[miniFatStart + i] = i === miniFatSectors - 1 ? END_OF_CHAIN : miniFatStart + i + 1;
  }
  const header = new Array<number>(SECTOR).fill(0);
  const set = (at: number, bytes: number[]): void => {
    bytes.forEach((byte, i) => {
      header[at + i] = byte;
    });
  };
  set(0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  set(0x18, u16(0x003e));
  set(0x1a, u16(0x0003));
  set(0x1c, u16(0xfffe));
  set(0x1e, u16(9));
  set(0x20, u16(6));
  set(0x2c, u32(fatSectors));
  set(0x30, u32(dirSector));
  set(0x38, u32(MINI_CUTOFF));
  set(0x3c, u32(mini ? miniFatStart : END_OF_CHAIN));
  set(0x40, u32(miniFatSectors));
  set(0x44, u32(END_OF_CHAIN));
  for (let i = 0; i < 109; i += 1) {
    set(0x4c + i * 4, u32(i < fatSectors ? i : FREE_SECTOR));
  }
  const root = dirEntry({
    name: 'Root Entry',
    type: 5,
    child: 1,
    start: mini ? bodyStart : END_OF_CHAIN,
    size: mini ? miniStream.length : 0,
  });
  const workbook = dirEntry({
    name: 'Workbook',
    type: 2,
    child: NO_STREAM,
    start: mini ? 0 : bodyStart,
    size: stream.length,
  });
  const empty = dirEntry({ name: '', type: 0, child: NO_STREAM, start: 0, size: 0 });
  const dir = [...root, ...workbook, ...empty, ...empty];
  const fatBytes = fat.flatMap((entry) => u32(entry));
  return new Uint8Array([...header, ...fatBytes, ...dir, ...body, ...miniFat]);
}
