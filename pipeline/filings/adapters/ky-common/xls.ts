// A reader of the first worksheet of a legacy Excel workbook (BIFF8 in an OLE2 compound file), the
// format of the Kentucky Secretary of State's "Excel spreadsheet of All Candidates" exports. It
// reads the compound file's directory and allocation tables, the workbook stream's shared strings
// and the first worksheet's cells, and returns every row as text cells in column order. Only what
// those exports use is read: shared and inline strings, numbers (NUMBER, RK and MULRK) and the
// string results of formulas; every other record is skipped. A body that is not such a workbook
// throws XlsFormatError.

export class XlsFormatError extends Error {
  override readonly name = 'XlsFormatError';
}

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;
const END_OF_CHAIN = 0xfffffffe;
const FREE_SECTOR = 0xffffffff;
const MAX_SECTORS = 1 << 20;

/** True when the body starts with the compound file signature. */
export function isCompoundFile(body: Uint8Array): boolean {
  return body.length >= 512 && SIGNATURE.every((byte, i) => body[i] === byte);
}

type DirEntry = {
  readonly name: string;
  readonly type: number;
  readonly start: number;
  readonly size: number;
};

function view(body: Uint8Array): DataView {
  return new DataView(body.buffer, body.byteOffset, body.byteLength);
}

/** The bytes of the named stream of a compound file (`Workbook`, or `Book` in older files). */
export function compoundStream(body: Uint8Array, names: readonly string[]): Uint8Array {
  if (!isCompoundFile(body)) {
    throw new XlsFormatError('not a compound file');
  }
  const dv = view(body);
  const sectorSize = 1 << dv.getUint16(0x1e, true);
  const miniSectorSize = 1 << dv.getUint16(0x20, true);
  if (sectorSize !== 512 && sectorSize !== 4096) {
    throw new XlsFormatError('unexpected sector size');
  }
  const fatSectors = dv.getUint32(0x2c, true);
  const firstDirSector = dv.getUint32(0x30, true);
  const miniCutoff = dv.getUint32(0x38, true);
  const firstMiniFat = dv.getUint32(0x3c, true);
  let difatSector = dv.getUint32(0x44, true);
  const sectorCount = Math.floor((body.length - sectorSize) / sectorSize);

  const sectorOffset = (sector: number): number => {
    if (sector >= sectorCount) {
      throw new XlsFormatError('sector out of range');
    }
    return sectorSize + sector * sectorSize;
  };

  // The allocation table's sectors: 109 in the header, the rest in DIFAT sectors.
  const fatList: number[] = [];
  for (let i = 0; i < 109 && fatList.length < fatSectors; i += 1) {
    fatList.push(dv.getUint32(0x4c + i * 4, true));
  }
  const perDifat = sectorSize / 4 - 1;
  let guard = 0;
  while (
    fatList.length < fatSectors &&
    difatSector !== END_OF_CHAIN &&
    difatSector !== FREE_SECTOR
  ) {
    const off = sectorOffset(difatSector);
    for (let i = 0; i < perDifat && fatList.length < fatSectors; i += 1) {
      fatList.push(dv.getUint32(off + i * 4, true));
    }
    difatSector = dv.getUint32(off + perDifat * 4, true);
    guard += 1;
    if (guard > MAX_SECTORS) throw new XlsFormatError('DIFAT loop');
  }
  const perSector = sectorSize / 4;
  const fat = new Uint32Array(fatList.length * perSector);
  fatList.forEach((sector, i) => {
    const off = sectorOffset(sector);
    for (let j = 0; j < perSector; j += 1) {
      fat[i * perSector + j] = dv.getUint32(off + j * 4, true);
    }
  });

  const chain = (start: number, table: Uint32Array): number[] => {
    const out: number[] = [];
    let sector = start;
    while (sector !== END_OF_CHAIN) {
      if (sector >= table.length || out.length > MAX_SECTORS) {
        throw new XlsFormatError('broken sector chain');
      }
      out.push(sector);
      sector = table[sector] ?? END_OF_CHAIN;
    }
    return out;
  };
  const readChain = (start: number, size: number | null): Uint8Array => {
    const sectors = chain(start, fat);
    const out = new Uint8Array(sectors.length * sectorSize);
    sectors.forEach((sector, i) => {
      const off = sectorOffset(sector);
      out.set(body.subarray(off, off + sectorSize), i * sectorSize);
    });
    return size === null ? out : out.subarray(0, size);
  };

  const dir = readChain(firstDirSector, null);
  const ddv = view(dir);
  const entries: DirEntry[] = [];
  for (let off = 0; off + 128 <= dir.length; off += 128) {
    const nameLength = ddv.getUint16(off + 0x40, true);
    const chars: string[] = [];
    for (let i = 0; i + 2 < nameLength && i < 64; i += 2) {
      chars.push(String.fromCharCode(ddv.getUint16(off + i, true)));
    }
    entries.push({
      name: chars.join(''),
      type: ddv.getUint8(off + 0x42),
      start: ddv.getUint32(off + 0x74, true),
      size: ddv.getUint32(off + 0x78, true),
    });
  }
  const root = entries[0];
  const entry = entries.find((e) => e.type === 2 && names.includes(e.name));
  if (root === undefined || root.type !== 5 || entry === undefined) {
    throw new XlsFormatError('no workbook stream');
  }
  if (entry.size >= miniCutoff) {
    return readChain(entry.start, entry.size);
  }
  // A small stream lives in the mini stream (the root entry's stream), by the mini allocation table.
  const miniStream = readChain(root.start, root.size);
  const miniFatBytes =
    firstMiniFat === END_OF_CHAIN ? new Uint8Array(0) : readChain(firstMiniFat, null);
  const mdv = view(miniFatBytes);
  const miniFat = new Uint32Array(miniFatBytes.length / 4);
  for (let i = 0; i < miniFat.length; i += 1) miniFat[i] = mdv.getUint32(i * 4, true);
  const out = new Uint8Array(entry.size);
  let written = 0;
  for (const sector of chain(entry.start, miniFat)) {
    const off = sector * miniSectorSize;
    const take = Math.min(miniSectorSize, entry.size - written);
    if (off + take > miniStream.length) throw new XlsFormatError('mini sector out of range');
    out.set(miniStream.subarray(off, off + take), written);
    written += take;
    if (written >= entry.size) break;
  }
  return out;
}

type BiffRecord = { readonly type: number; readonly data: Uint8Array };

function records(stream: Uint8Array): BiffRecord[] {
  const dv = view(stream);
  const out: BiffRecord[] = [];
  let off = 0;
  while (off + 4 <= stream.length) {
    const type = dv.getUint16(off, true);
    const length = dv.getUint16(off + 2, true);
    if (off + 4 + length > stream.length) {
      throw new XlsFormatError('truncated record');
    }
    out.push({ type, data: stream.subarray(off + 4, off + 4 + length) });
    off += 4 + length;
  }
  return out;
}

const BOF = 0x0809;
const EOF = 0x000a;
const BOUNDSHEET = 0x0085;
const SST = 0x00fc;
const CONTINUE = 0x003c;
const LABELSST = 0x00fd;
const LABEL = 0x0204;
const NUMBER = 0x0203;
const RK = 0x027e;
const MULRK = 0x00bd;
const FORMULA = 0x0006;
const STRING = 0x0207;

/** Reads the shared string table from an SST record and its CONTINUE records. */
function sharedStrings(parts: readonly Uint8Array[]): string[] {
  const out: string[] = [];
  let part = 0;
  let pos = 8; // total and unique counts
  const unique = parts[0] === undefined ? 0 : view(parts[0]).getUint32(4, true);
  const cur = (): Uint8Array => {
    const p = parts[part];
    if (p === undefined) throw new XlsFormatError('truncated shared strings');
    return p;
  };
  const ensure = (): void => {
    while (pos >= cur().length) {
      part += 1;
      pos = 0;
    }
  };
  const u8 = (): number => {
    ensure();
    const v = cur()[pos] ?? 0;
    pos += 1;
    return v;
  };
  const u16 = (): number => u8() | (u8() << 8);
  const u32 = (): number => (u16() | (u16() << 16)) >>> 0;
  const skip = (n: number): void => {
    let left = n;
    while (left > 0) {
      ensure();
      const take = Math.min(left, cur().length - pos);
      pos += take;
      left -= take;
    }
  };
  for (let s = 0; s < unique; s += 1) {
    const cch = u16();
    let flags = u8();
    const runs = (flags & 0x08) !== 0 ? u16() : 0;
    const ext = (flags & 0x04) !== 0 ? u32() : 0;
    const chars: string[] = [];
    while (chars.length < cch) {
      if (pos + ((flags & 0x01) !== 0 ? 2 : 1) > cur().length) {
        // Characters continue in the next record, which starts with a new option byte; a record
        // ends early rather than split a character.
        part += 1;
        pos = 0;
        flags = u8();
      }
      const high = (flags & 0x01) !== 0;
      const available = Math.floor((cur().length - pos) / (high ? 2 : 1));
      const take = Math.min(cch - chars.length, available);
      const bytes = cur();
      for (let i = 0; i < take; i += 1) {
        const code = high
          ? (bytes[pos + i * 2] ?? 0) | ((bytes[pos + i * 2 + 1] ?? 0) << 8)
          : (bytes[pos + i] ?? 0);
        chars.push(String.fromCharCode(code));
      }
      pos += take * (high ? 2 : 1);
      if (take === 0 && pos < cur().length) throw new XlsFormatError('bad shared string');
    }
    skip(runs * 4 + ext);
    out.push(chars.join(''));
  }
  return out;
}

function inlineString(data: Uint8Array, offset: number): string {
  const dv = view(data);
  const cch = dv.getUint16(offset, true);
  const flags = dv.getUint8(offset + 2);
  const high = (flags & 0x01) !== 0;
  const chars: string[] = [];
  for (let i = 0; i < cch; i += 1) {
    const at = offset + 3 + i * (high ? 2 : 1);
    chars.push(String.fromCharCode(high ? dv.getUint16(at, true) : dv.getUint8(at)));
  }
  return chars.join('');
}

function rkValue(rk: number): number {
  let value: number;
  if ((rk & 0x02) !== 0) {
    value = rk >> 2;
  } else {
    const buf = new DataView(new ArrayBuffer(8));
    buf.setUint32(4, rk & 0xfffffffc, true);
    buf.setUint32(0, 0, true);
    value = buf.getFloat64(0, true);
  }
  return (rk & 0x01) !== 0 ? value / 100 : value;
}

/** A number cell's text as JavaScript writes the number (`17`, `45992`, `1.5`). */
function numberText(value: number): string {
  return String(value);
}

/** Every row of the workbook's first worksheet, as text cells; missing cells are empty strings. */
export function readXlsRows(body: Uint8Array): string[][] {
  const stream = compoundStream(body, ['Workbook', 'Book']);
  const all = records(stream);
  const first = all[0];
  if (first?.type !== BOF || view(first.data).getUint16(2, true) !== 0x0005) {
    throw new XlsFormatError('not a BIFF8 workbook');
  }
  let strings: string[] = [];
  let sheetOffset: number | null = null;
  for (let i = 0; i < all.length; i += 1) {
    const rec = all[i];
    if (rec === undefined || rec.type === EOF) break;
    if (rec.type === BOUNDSHEET && sheetOffset === null) {
      sheetOffset = view(rec.data).getUint32(0, true);
    }
    if (rec.type === SST) {
      const parts = [rec.data];
      for (let j = i + 1; all[j]?.type === CONTINUE; j += 1)
        parts.push(all[j]?.data ?? new Uint8Array(0));
      strings = sharedStrings(parts);
    }
  }
  if (sheetOffset === null || sheetOffset >= stream.length) {
    throw new XlsFormatError('no worksheet');
  }
  const sheet = records(stream.subarray(sheetOffset));
  const cells = new Map<number, Map<number, string>>();
  const put = (row: number, col: number, text: string): void => {
    let r = cells.get(row);
    if (r === undefined) {
      r = new Map();
      cells.set(row, r);
    }
    r.set(col, text);
  };
  let pendingFormula: { row: number; col: number } | null = null;
  for (const rec of sheet) {
    const dv = view(rec.data);
    if (rec.type === EOF) break;
    switch (rec.type) {
      case LABELSST: {
        const text = strings[dv.getUint32(6, true)];
        if (text === undefined) throw new XlsFormatError('shared string out of range');
        put(dv.getUint16(0, true), dv.getUint16(2, true), text);
        break;
      }
      case LABEL:
        put(dv.getUint16(0, true), dv.getUint16(2, true), inlineString(rec.data, 6));
        break;
      case NUMBER:
        put(dv.getUint16(0, true), dv.getUint16(2, true), numberText(dv.getFloat64(6, true)));
        break;
      case RK:
        put(
          dv.getUint16(0, true),
          dv.getUint16(2, true),
          numberText(rkValue(dv.getUint32(6, true))),
        );
        break;
      case MULRK: {
        const row = dv.getUint16(0, true);
        const firstCol = dv.getUint16(2, true);
        const count = (rec.data.length - 6) / 6;
        for (let k = 0; k < count; k += 1) {
          put(row, firstCol + k, numberText(rkValue(dv.getUint32(4 + k * 6 + 2, true))));
        }
        break;
      }
      case FORMULA: {
        const row = dv.getUint16(0, true);
        const col = dv.getUint16(2, true);
        const isSpecial = dv.getUint16(12, true) === 0xffff;
        if (!isSpecial) {
          put(row, col, numberText(dv.getFloat64(6, true)));
        } else if (dv.getUint8(6) === 0) {
          pendingFormula = { row, col };
        }
        break;
      }
      case STRING:
        if (pendingFormula !== null) {
          put(pendingFormula.row, pendingFormula.col, inlineString(rec.data, 0));
          pendingFormula = null;
        }
        break;
      default:
        break;
    }
  }
  const rowIndexes = [...cells.keys()].sort((a, b) => a - b);
  const last = rowIndexes[rowIndexes.length - 1];
  if (last === undefined) return [];
  const out: string[][] = [];
  for (let r = 0; r <= last; r += 1) {
    const row = cells.get(r);
    if (row === undefined) {
      out.push([]);
      continue;
    }
    const width = Math.max(...row.keys()) + 1;
    out.push(Array.from({ length: width }, (_, c) => row.get(c) ?? ''));
  }
  return out;
}
