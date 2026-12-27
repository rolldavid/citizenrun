// Legacy Microsoft Office (`.xls` BIFF8 and `.doc` Word Binary) text extraction plus a
// zero-model column-header mapper for official government roster spreadsheets. Built on the pure
// TypeScript OLE2/CFB reader in `./text-cfb.ts` with no external dependencies.
import { looksPersonal } from '@citizenrun/shared';
import { CfbUnreadable, parseCfb } from './text-cfb.ts';

export class LegacyOfficeUnreadable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LegacyOfficeUnreadable';
  }
}

export type XlsSheet = {
  readonly name: string;
  readonly rows: readonly (readonly string[])[];
};

export type XlsWorkbook = {
  readonly sheets: readonly XlsSheet[];
};

// --- BIFF8 (.xls) constants & helpers -------------------------------------------------------

const REC_EOF = 0x000a;
const REC_CONTINUE = 0x003c;
const REC_CODEPAGE = 0x0042;
const REC_BOUNDSHEET = 0x0085;
const REC_MULRK = 0x00bd;
const REC_RSTRING = 0x00d6;
const REC_SST = 0x00fc;
const REC_LABELSST = 0x00fd;
const REC_FORMULA = 0x0006;
const REC_NUMBER = 0x0203;
const REC_LABEL = 0x0204;
const REC_BOOLERR = 0x0205;
const REC_STRING = 0x0207;
const REC_RK = 0x027e;
const REC_BOF = 0x0809;

const MAX_SHEET_ROWS = 100_000;
const MAX_SHEET_COLS = 512;

type BiffRecord = {
  readonly id: number;
  readonly offset: number;
  readonly dataOffset: number;
  readonly length: number;
};

function scanBiffRecords(stream: Uint8Array): BiffRecord[] {
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const records: BiffRecord[] = [];
  let pos = 0;
  while (pos + 4 <= stream.byteLength) {
    const id = view.getUint16(pos, true);
    const length = view.getUint16(pos + 2, true);
    const dataOffset = pos + 4;
    if (dataOffset + length > stream.byteLength) break;
    records.push({ id, offset: pos, dataOffset, length });
    pos = dataOffset + length;
  }
  return records;
}

function decodeRkValue(rk: number): number {
  const div100 = (rk & 0x01) !== 0;
  const isInt = (rk & 0x02) !== 0;
  let value: number;
  if (isInt) {
    // Signed 30-bit integer in upper 30 bits.
    value = rk >> 2;
  } else {
    const buf = new ArrayBuffer(8);
    const dv = new DataView(buf);
    dv.setUint32(0, 0, true);
    dv.setUint32(4, rk & 0xfffffffc, true);
    value = dv.getFloat64(0, true);
  }
  return div100 ? value / 100 : value;
}

function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return '';
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toPrecision(12)));
}

function decodeByteString(bytes: Uint8Array, encoding: string): string {
  try {
    return new TextDecoder(encoding).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function codepageEncoding(codepage: number): string {
  switch (codepage) {
    case 1200:
      // In BIFF8 Unicode workbooks (codepage 1200), uncompressed strings carry the UTF-16 flag
      // (0x01) and are decoded directly as utf-16le; compressed 1-byte strings omit the high
      // zero byte of each UTF-16 code unit and are ISO-8859-1.
      return 'iso-8859-1';
    case 65001:
      return 'utf-8';
    case 10000:
      return 'macintosh';
    case 28591:
      return 'iso-8859-1';
    default:
      return 'windows-1252';
  }
}

function readXlUnicodeString(
  stream: Uint8Array,
  offset: number,
  end: number,
  shortCount: boolean,
  encoding: string,
): string {
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const countBytes = shortCount ? 1 : 2;
  if (offset + countBytes + 1 > end) return '';
  const charCount = shortCount ? (stream[offset] ?? 0) : view.getUint16(offset, true);
  const flags = stream[offset + countBytes] ?? 0;
  let pos = offset + countBytes + 1;
  const isUtf16 = (flags & 0x01) !== 0;
  const hasExtended = (flags & 0x04) !== 0;
  const hasRichText = (flags & 0x08) !== 0;
  if (hasRichText) pos += 2;
  if (hasExtended) pos += 4;
  const byteLen = isUtf16 ? charCount * 2 : charCount;
  if (pos + byteLen > end) {
    const avail = Math.max(0, end - pos);
    const slice = stream.subarray(pos, pos + (isUtf16 ? avail - (avail % 2) : avail));
    return isUtf16 ? new TextDecoder('utf-16le').decode(slice) : decodeByteString(slice, encoding);
  }
  const slice = stream.subarray(pos, pos + byteLen);
  return isUtf16 ? new TextDecoder('utf-16le').decode(slice) : decodeByteString(slice, encoding);
}

/**
 * Reads the BIFF8 Shared String Table (`SST` + following `CONTINUE` records), faithfully handling
 * strings split across `CONTINUE` record boundaries where the first byte of each continuation
 * carries the compression flag for the resumed segment.
 */
function parseSst(
  stream: Uint8Array,
  records: readonly BiffRecord[],
  sstIndex: number,
  encoding: string,
): string[] {
  const segments: Uint8Array[] = [];
  const first = records[sstIndex];
  if (first === undefined || first.length < 8) return [];
  segments.push(stream.subarray(first.dataOffset, first.dataOffset + first.length));
  for (let i = sstIndex + 1; i < records.length; i += 1) {
    const rec = records[i];
    if (rec === undefined || rec.id !== REC_CONTINUE) break;
    segments.push(stream.subarray(rec.dataOffset, rec.dataOffset + rec.length));
  }

  let segIdx = 0;
  let segPos = 0;

  const ensureBytes = (n: number): boolean => {
    while (segIdx < segments.length) {
      const seg = segments[segIdx];
      if (seg !== undefined && segPos < seg.byteLength) {
        return segPos + n <= seg.byteLength;
      }
      segIdx += 1;
      segPos = 0;
    }
    return false;
  };

  const readByte = (): number | null => {
    while (segIdx < segments.length) {
      const seg = segments[segIdx];
      if (seg !== undefined && segPos < seg.byteLength) {
        const val = seg[segPos] ?? 0;
        segPos += 1;
        return val;
      }
      segIdx += 1;
      segPos = 0;
    }
    return null;
  };

  const readU16Seg = (): number | null => {
    const b0 = readByte();
    const b1 = readByte();
    if (b0 === null || b1 === null) return null;
    return b0 | (b1 << 8);
  };

  const readU32Seg = (): number | null => {
    const lo = readU16Seg();
    const hi = readU16Seg();
    if (lo === null || hi === null) return null;
    return (lo | (hi << 16)) >>> 0;
  };

  const skipRawBytes = (count: number): void => {
    let remaining = count;
    while (remaining > 0 && segIdx < segments.length) {
      const seg = segments[segIdx];
      if (seg === undefined) break;
      const avail = seg.byteLength - segPos;
      if (avail <= 0) {
        segIdx += 1;
        segPos = 0;
        continue;
      }
      const take = Math.min(avail, remaining);
      segPos += take;
      remaining -= take;
    }
  };

  // Skip cstTotal (4 bytes), read cstUnique (4 bytes).
  if (!ensureBytes(8)) return [];
  skipRawBytes(4);
  const uniqueCount = readU32Seg();
  if (uniqueCount === null) return [];

  const strings: string[] = [];
  for (let s = 0; s < uniqueCount; s += 1) {
    const charCount = readU16Seg();
    const flags = readByte();
    if (charCount === null || flags === null) break;
    let isUtf16 = (flags & 0x01) !== 0;
    const hasExtended = (flags & 0x04) !== 0;
    const hasRichText = (flags & 0x08) !== 0;
    const richRuns = hasRichText ? (readU16Seg() ?? 0) : 0;
    const extBytes = hasExtended ? (readU32Seg() ?? 0) : 0;

    let remainingChars = charCount;
    let text = '';
    while (remainingChars > 0 && segIdx < segments.length) {
      const seg = segments[segIdx];
      if (seg === undefined) break;
      if (segPos >= seg.byteLength) {
        segIdx += 1;
        segPos = 0;
        const contSeg = segments[segIdx];
        if (contSeg === undefined || contSeg.byteLength === 0) break;
        const contFlags = contSeg[0] ?? 0;
        isUtf16 = (contFlags & 0x01) !== 0;
        segPos = 1;
        continue;
      }
      const bytesPerChar = isUtf16 ? 2 : 1;
      const availChars = Math.floor((seg.byteLength - segPos) / bytesPerChar);
      if (availChars <= 0) {
        segIdx += 1;
        segPos = 0;
        continue;
      }
      const takeChars = Math.min(availChars, remainingChars);
      const takeBytes = takeChars * bytesPerChar;
      const slice = seg.subarray(segPos, segPos + takeBytes);
      text += isUtf16
        ? new TextDecoder('utf-16le').decode(slice)
        : decodeByteString(slice, encoding);
      segPos += takeBytes;
      remainingChars -= takeChars;
    }

    if (richRuns > 0) skipRawBytes(richRuns * 4);
    if (extBytes > 0) skipRawBytes(extBytes);
    strings.push(text.normalize('NFC'));
  }

  return strings;
}

type BoundSheet = {
  readonly name: string;
  readonly bofOffset: number;
};

function parseWorksheetRows(
  stream: Uint8Array,
  records: readonly BiffRecord[],
  startRecordIdx: number,
  sst: readonly string[],
  encoding: string,
): string[][] {
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const grid = new Map<number, Map<number, string>>();
  let maxRow = -1;

  const setCell = (row: number, col: number, value: string): void => {
    if (row < 0 || row >= MAX_SHEET_ROWS || col < 0 || col >= MAX_SHEET_COLS) return;
    const trimmed = value.replace(/\r\n?/gu, ' ').trim();
    if (trimmed === '') return;
    let rowMap = grid.get(row);
    if (rowMap === undefined) {
      rowMap = new Map<number, string>();
      grid.set(row, rowMap);
    }
    rowMap.set(col, trimmed);
    if (row > maxRow) maxRow = row;
  };

  let pendingFormulaCell: { readonly row: number; readonly col: number } | null = null;

  for (let i = startRecordIdx; i < records.length; i += 1) {
    const rec = records[i];
    if (rec === undefined) break;
    if (i > startRecordIdx && rec.id === REC_BOF) break;
    if (rec.id === REC_EOF) break;

    const d = rec.dataOffset;
    const end = d + rec.length;

    switch (rec.id) {
      case REC_LABELSST: {
        pendingFormulaCell = null;
        if (rec.length < 10) break;
        const row = view.getUint16(d, true);
        const col = view.getUint16(d + 2, true);
        const idx = view.getUint32(d + 6, true);
        const val = sst[idx];
        if (val !== undefined) setCell(row, col, val);
        break;
      }
      case REC_LABEL:
      case REC_RSTRING: {
        pendingFormulaCell = null;
        if (rec.length < 9) break;
        const row = view.getUint16(d, true);
        const col = view.getUint16(d + 2, true);
        setCell(row, col, readXlUnicodeString(stream, d + 6, end, false, encoding));
        break;
      }
      case REC_RK: {
        pendingFormulaCell = null;
        if (rec.length < 10) break;
        const row = view.getUint16(d, true);
        const col = view.getUint16(d + 2, true);
        const rk = view.getUint32(d + 6, true);
        setCell(row, col, formatNumber(decodeRkValue(rk)));
        break;
      }
      case REC_MULRK: {
        pendingFormulaCell = null;
        if (rec.length < 6) break;
        const row = view.getUint16(d, true);
        const firstCol = view.getUint16(d + 2, true);
        const lastCol = view.getUint16(end - 2, true);
        let pos = d + 4;
        for (let col = firstCol; col <= lastCol && pos + 6 <= end - 2; col += 1) {
          const rk = view.getUint32(pos + 2, true);
          setCell(row, col, formatNumber(decodeRkValue(rk)));
          pos += 6;
        }
        break;
      }
      case REC_NUMBER: {
        pendingFormulaCell = null;
        if (rec.length < 14) break;
        const row = view.getUint16(d, true);
        const col = view.getUint16(d + 2, true);
        const val = view.getFloat64(d + 6, true);
        setCell(row, col, formatNumber(val));
        break;
      }
      case REC_BOOLERR: {
        pendingFormulaCell = null;
        if (rec.length < 8) break;
        const row = view.getUint16(d, true);
        const col = view.getUint16(d + 2, true);
        const val = stream[d + 6] ?? 0;
        const isErr = (stream[d + 7] ?? 0) !== 0;
        if (!isErr) setCell(row, col, val !== 0 ? 'TRUE' : 'FALSE');
        break;
      }
      case REC_FORMULA: {
        pendingFormulaCell = null;
        if (rec.length < 14) break;
        const row = view.getUint16(d, true);
        const col = view.getUint16(d + 2, true);
        const marker0 = stream[d + 12] ?? 0;
        const marker1 = stream[d + 13] ?? 0;
        if (marker0 === 0xff && marker1 === 0xff) {
          const kind = stream[d + 6] ?? 0;
          if (kind === 0) {
            // Cached string follows in the immediately next STRING (0x0207) record.
            pendingFormulaCell = { row, col };
          } else if (kind === 1) {
            setCell(row, col, (stream[d + 8] ?? 0) !== 0 ? 'TRUE' : 'FALSE');
          }
        } else {
          const val = view.getFloat64(d + 6, true);
          setCell(row, col, formatNumber(val));
        }
        break;
      }
      case REC_STRING: {
        if (pendingFormulaCell !== null && rec.length >= 3) {
          const val = readXlUnicodeString(stream, d, end, false, encoding);
          setCell(pendingFormulaCell.row, pendingFormulaCell.col, val);
        }
        pendingFormulaCell = null;
        break;
      }
      default:
        break;
    }
  }

  if (maxRow < 0) return [];
  const rows: string[][] = [];
  const sortedRows = [...grid.keys()].sort((a, b) => a - b);
  for (const r of sortedRows) {
    const rowMap = grid.get(r);
    if (rowMap === undefined || rowMap.size === 0) continue;
    let maxCol = 0;
    for (const c of rowMap.keys()) {
      if (c > maxCol) maxCol = c;
    }
    const line: string[] = [];
    for (let c = 0; c <= maxCol; c += 1) {
      line.push(rowMap.get(c) ?? '');
    }
    rows.push(line);
  }
  return rows;
}

/** Extracts structured worksheet tables from a legacy binary `.xls` (BIFF8/OLE2) buffer. */
export function extractXlsWorkbook(bytes: Uint8Array): XlsWorkbook {
  let archive;
  try {
    archive = parseCfb(bytes);
  } catch (error) {
    if (error instanceof CfbUnreadable) {
      throw new LegacyOfficeUnreadable(`invalid xls container: ${error.message}`);
    }
    throw error;
  }

  const stream = archive.getStream('Workbook') ?? archive.getStream('Book');
  if (stream === null || stream.byteLength < 8) {
    throw new LegacyOfficeUnreadable('Workbook stream not found in xls container');
  }

  const records = scanBiffRecords(stream);
  if (records.length === 0) {
    throw new LegacyOfficeUnreadable('no BIFF records found in xls stream');
  }

  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  let encoding = 'windows-1252';
  const boundSheets: BoundSheet[] = [];
  let sstIndex = -1;

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (rec === undefined) break;
    if (rec.id === REC_EOF) break;
    if (rec.id === REC_CODEPAGE && rec.length >= 2) {
      encoding = codepageEncoding(view.getUint16(rec.dataOffset, true));
    } else if (rec.id === REC_BOUNDSHEET && rec.length >= 8) {
      const bofOffset = view.getUint32(rec.dataOffset, true);
      const sheetType = stream[rec.dataOffset + 5] ?? 0;
      if (sheetType === 0) {
        const name = readXlUnicodeString(
          stream,
          rec.dataOffset + 6,
          rec.dataOffset + rec.length,
          true,
          encoding,
        );
        boundSheets.push({ name: name || `Sheet${String(boundSheets.length + 1)}`, bofOffset });
      }
    } else if (rec.id === REC_SST && sstIndex < 0) {
      sstIndex = i;
    }
  }

  const sst = sstIndex >= 0 ? parseSst(stream, records, sstIndex, encoding) : [];
  const recByOffset = new Map<number, number>();
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (rec !== undefined) recByOffset.set(rec.offset, i);
  }

  const sheets: XlsSheet[] = [];
  for (const sheet of boundSheets) {
    const startIdx = recByOffset.get(sheet.bofOffset);
    if (startIdx === undefined) continue;
    const rows = parseWorksheetRows(stream, records, startIdx, sst, encoding);
    sheets.push({ name: sheet.name, rows });
  }

  if (sheets.length === 0) {
    throw new LegacyOfficeUnreadable('no readable worksheets in xls container');
  }

  return { sheets };
}

/** Extracts normalized plain text from a legacy binary `.xls` workbook. */
export function extractXlsText(bytes: Uint8Array): string {
  const wb = extractXlsWorkbook(bytes);
  const parts: string[] = [];
  for (const sheet of wb.sheets) {
    if (sheet.rows.length === 0) continue;
    const lines = sheet.rows.map((row) => row.join('\t').trimEnd()).filter((line) => line !== '');
    if (lines.length === 0) continue;
    parts.push(wb.sheets.length > 1 ? `[${sheet.name}]\n${lines.join('\n')}` : lines.join('\n'));
  }
  return parts.join('\n\n').normalize('NFC');
}

// --- MS-DOC (.doc) binary Word extractor ----------------------------------------------------

const WORD_FIB_MAGIC = 0xa5ec;
const FIB_FLAG_ENCRYPTED = 0x0100;
const FIB_FLAG_WHICH_TBL_STM = 0x0200;

function cleanWordText(raw: string): string {
  // Strip Word field codes (\x13 instruction \x14 display \x15): keep display result only.
  let out = '';
  const stack: ('instruction' | 'result')[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i] ?? '';
    const code = raw.charCodeAt(i);
    if (code === 0x13) {
      stack.push('instruction');
      continue;
    }
    if (code === 0x14) {
      if (stack.length > 0) stack[stack.length - 1] = 'result';
      continue;
    }
    if (code === 0x15) {
      stack.pop();
      continue;
    }
    if (stack.some((state) => state === 'instruction')) continue;
    if (code === 0x07) {
      // Table cell or row mark.
      const nextCode = raw.charCodeAt(i + 1);
      if (nextCode === 0x07) {
        out += '\n';
        i += 1;
      } else {
        out += '\t';
      }
      continue;
    }
    if (code === 0x0d || code === 0x0b || code === 0x0c) {
      out += '\n';
      continue;
    }
    if (code === 0x1e) {
      out += '-';
      continue;
    }
    if (code === 0x1f || code < 0x09 || (code >= 0x0e && code < 0x20)) {
      continue;
    }
    out += ch;
  }

  return out
    .replace(/\u00a0/gu, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/gu, (ws) => (ws.includes('\t') ? '\t' : ' ')).trim())
    .filter((line) => line !== '')
    .join('\n')
    .normalize('NFC');
}

/** Extracts plain text from a legacy binary Word `.doc` (Word 97-2003 / OLE2) buffer. */
export function extractDocText(bytes: Uint8Array): string {
  let archive;
  try {
    archive = parseCfb(bytes);
  } catch (error) {
    if (error instanceof CfbUnreadable) {
      throw new LegacyOfficeUnreadable(`invalid doc container: ${error.message}`);
    }
    throw error;
  }

  const wordDoc = archive.getStream('WordDocument');
  if (wordDoc === null || wordDoc.byteLength < 0x01aa) {
    throw new LegacyOfficeUnreadable('WordDocument stream missing or truncated');
  }

  const view = new DataView(wordDoc.buffer, wordDoc.byteOffset, wordDoc.byteLength);
  const wIdent = view.getUint16(0x0000, true);
  if (wIdent !== WORD_FIB_MAGIC) {
    throw new LegacyOfficeUnreadable('invalid WordDocument FIB signature');
  }

  const flags = view.getUint16(0x000a, true);
  if ((flags & FIB_FLAG_ENCRYPTED) !== 0) {
    throw new LegacyOfficeUnreadable('encrypted WordDocument is not supported');
  }

  const tableStreamName = (flags & FIB_FLAG_WHICH_TBL_STM) !== 0 ? '1Table' : '0Table';
  const tableStream = archive.getStream(tableStreamName);
  if (tableStream === null) {
    throw new LegacyOfficeUnreadable(`${tableStreamName} stream missing in doc container`);
  }

  const ccpText = view.getUint32(0x004c, true);
  const fcClx = view.getUint32(0x01a2, true);
  const lcbClx = view.getUint32(0x01a6, true);
  if (lcbClx === 0 || fcClx + lcbClx > tableStream.byteLength) {
    throw new LegacyOfficeUnreadable('invalid Clx piece table bounds in doc');
  }

  const tblView = new DataView(tableStream.buffer, tableStream.byteOffset, tableStream.byteLength);
  let pos = fcClx;
  const clxEnd = fcClx + lcbClx;

  // Skip optional Prc (0x01) property modifiers to reach Pcdt (0x02).
  while (pos < clxEnd && tableStream[pos] === 0x01) {
    if (pos + 3 > clxEnd) throw new LegacyOfficeUnreadable('truncated Prc in doc Clx');
    const cbGrpprl = tblView.getUint16(pos + 1, true);
    pos += 3 + cbGrpprl;
  }

  if (pos + 5 > clxEnd || tableStream[pos] !== 0x02) {
    throw new LegacyOfficeUnreadable('Pcdt piece table not found in doc Clx');
  }
  const pcdtLen = tblView.getUint32(pos + 1, true);
  const plcStart = pos + 5;
  if (pcdtLen < 16 || plcStart + pcdtLen > clxEnd || (pcdtLen - 4) % 12 !== 0) {
    throw new LegacyOfficeUnreadable('invalid PlcPcd size in doc Clx');
  }

  const pieceCount = (pcdtLen - 4) / 12;
  const pcdBase = plcStart + (pieceCount + 1) * 4;
  const cp1252 = new TextDecoder('windows-1252');
  const utf16 = new TextDecoder('utf-16le');

  let raw = '';
  for (let i = 0; i < pieceCount; i += 1) {
    const cpStart = tblView.getUint32(plcStart + i * 4, true);
    const cpEnd = tblView.getUint32(plcStart + (i + 1) * 4, true);
    if (cpEnd <= cpStart) continue;
    // Stop once past the main document text span when ccpText is populated.
    if (ccpText > 0 && cpStart >= ccpText) break;
    const effectiveEnd = ccpText > 0 ? Math.min(cpEnd, ccpText) : cpEnd;
    const charCount = effectiveEnd - cpStart;

    const pcdOffset = pcdBase + i * 8;
    const fcValue = tblView.getUint32(pcdOffset + 2, true);
    const isCompressed = (fcValue & 0x40000000) !== 0;
    if (isCompressed) {
      const byteStart = (fcValue & 0x3fffffff) >>> 1;
      const byteEnd = Math.min(wordDoc.byteLength, byteStart + charCount);
      if (byteStart < wordDoc.byteLength && byteEnd > byteStart) {
        raw += cp1252.decode(wordDoc.subarray(byteStart, byteEnd));
      }
    } else {
      const byteStart = fcValue;
      const byteEnd = Math.min(wordDoc.byteLength, byteStart + charCount * 2);
      if (byteStart < wordDoc.byteLength && byteEnd > byteStart) {
        const evenLen = byteEnd - byteStart - ((byteEnd - byteStart) % 2);
        if (evenLen > 0) {
          raw += utf16.decode(wordDoc.subarray(byteStart, byteStart + evenLen));
        }
      }
    }
  }

  const text = cleanWordText(raw);
  if (text === '') {
    throw new LegacyOfficeUnreadable('doc piece table produced no text');
  }
  return text;
}

// --- Zero-LLM spreadsheet column-header roster mapper ---------------------------------------

export type RosterColumnRole =
  | 'full_name'
  | 'first_name'
  | 'middle_name'
  | 'last_name'
  | 'title'
  | 'body'
  | 'unit'
  | 'county'
  | 'seat'
  | 'term_start'
  | 'term_end'
  | 'party'
  | 'pii_drop';

export type MappedRosterRow = {
  readonly sheetName: string;
  readonly rowIndex: number;
  readonly fullName: string;
  readonly title: string | null;
  readonly body: string | null;
  readonly unit: string | null;
  readonly county: string | null;
  readonly seat: string | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly party: string | null;
};

const PII_HEADER =
  /\b(?:address|street|mailing|residence|home|phone|tel(?:ephone)?|cell|mobile|fax|e-?mail|zip|postal|ssn|dob|birth)\b/iu;

const COLUMN_PATTERNS: readonly (readonly [RosterColumnRole, RegExp])[] = [
  ['pii_drop', PII_HEADER],
  ['first_name', /^(?:first|given)(?:\s+name)?$/iu],
  ['middle_name', /^(?:middle|mi|m\.?i\.?)(?:\s+(?:name|initial))?$/iu],
  ['last_name', /^(?:last|sur|family)(?:\s+name)?$/iu],
  [
    'full_name',
    /^(?:(?:full\s+)?name|official(?:\s+name)?|officeholder|incumbent|member(?:\s+name)?|trustee|director|commissioner|supervisor|council\s*member|representative|senator|judge)$/iu,
  ],
  ['title', /^(?:title|office(?:\s+(?:title|held|name))?|position(?:\s+title)?|role|post)$/iu],
  ['body', /^(?:board|body|governing\s+body|council|commission|committee|agency|department)$/iu],
  [
    'unit',
    /^(?:jurisdiction|municipality|city|town|village|township|borough|district(?:\s+name)?|school\s+district|local\s+government|unit|entity|organization)$/iu,
  ],
  ['county', /^(?:county|parish|borough\s+county)$/iu],
  [
    'seat',
    /^(?:seat|ward|zone|precinct|division|place|subdistrict|district\s*(?:#|no\.?|num(?:ber)?))$/iu,
  ],
  [
    'term_start',
    /^(?:term\s*(?:start|begin|began|from)|start\s+date|sworn|elected\s+date|date\s+elected)$/iu,
  ],
  [
    'term_end',
    /^(?:term\s*(?:end|expir\w*|to)|expir\w*(?:\s+date)?|end\s+date|next\s+election)$/iu,
  ],
  ['party', /^(?:party|political\s+party|affiliation)$/iu],
];

/** Classifies a spreadsheet column header into a canonical roster role or `pii_drop`. */
export function classifyRosterHeader(header: string): RosterColumnRole | null {
  const clean = header.replace(/[_/]+/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (clean === '') return null;
  for (const [role, pattern] of COLUMN_PATTERNS) {
    if (pattern.test(clean)) return role;
  }
  return null;
}

function cleanOptional(value: string | undefined): string | null {
  const trimmed = (value ?? '').replace(/\s+/gu, ' ').trim();
  if (trimmed === '' || looksPersonal(trimmed)) return null;
  return trimmed;
}

/**
 * Maps spreadsheet tables whose header row matches standard government roster columns without
 * calling a model. Personal contact columns (address, phone, email) are dropped at column-map time.
 */
export function mapSpreadsheetRosterRows(sheets: readonly XlsSheet[]): MappedRosterRow[] {
  const results: MappedRosterRow[] = [];

  for (const sheet of sheets) {
    // Search first 10 rows for a recognizable header row containing a name column and at least
    // one office/unit/title column.
    let headerIdx = -1;
    let roleMap = new Map<RosterColumnRole, number>();

    const scanLimit = Math.min(sheet.rows.length, 10);
    for (let r = 0; r < scanLimit; r += 1) {
      const row = sheet.rows[r] ?? [];
      const candidate = new Map<RosterColumnRole, number>();
      for (let c = 0; c < row.length; c += 1) {
        const role = classifyRosterHeader(row[c] ?? '');
        if (role !== null && role !== 'pii_drop' && !candidate.has(role)) {
          candidate.set(role, c);
        }
      }
      const hasName =
        candidate.has('full_name') || (candidate.has('first_name') && candidate.has('last_name'));
      const hasContext =
        candidate.has('title') ||
        candidate.has('unit') ||
        candidate.has('body') ||
        candidate.has('county') ||
        candidate.has('seat');
      if (hasName && hasContext) {
        headerIdx = r;
        roleMap = candidate;
        break;
      }
    }

    if (headerIdx < 0) continue;

    const getField = (row: readonly string[], role: RosterColumnRole): string | undefined => {
      const idx = roleMap.get(role);
      return idx === undefined ? undefined : row[idx];
    };

    for (let r = headerIdx + 1; r < sheet.rows.length; r += 1) {
      const row = sheet.rows[r] ?? [];
      const explicitFull = cleanOptional(getField(row, 'full_name'));
      const first = cleanOptional(getField(row, 'first_name'));
      const middle = cleanOptional(getField(row, 'middle_name'));
      const last = cleanOptional(getField(row, 'last_name'));

      const fullName =
        explicitFull ??
        [first, middle, last].filter((part): part is string => part !== null).join(' ');
      if (fullName === '' || /^(?:vacant|open|tbd|none|n\/a)$/iu.test(fullName)) continue;
      if (looksPersonal(fullName)) continue;

      results.push({
        sheetName: sheet.name,
        rowIndex: r,
        fullName,
        title: cleanOptional(getField(row, 'title')),
        body: cleanOptional(getField(row, 'body')),
        unit: cleanOptional(getField(row, 'unit')),
        county: cleanOptional(getField(row, 'county')),
        seat: cleanOptional(getField(row, 'seat')),
        termStart: cleanOptional(getField(row, 'term_start')),
        termEnd: cleanOptional(getField(row, 'term_end')),
        party: cleanOptional(getField(row, 'party')),
      });
    }
  }

  return results;
}
