import { describe, expect, it } from 'vitest';
import { CfbUnreadable, isCfbBuffer, parseCfb } from './text-cfb.ts';
import {
  LegacyOfficeUnreadable,
  classifyRosterHeader,
  extractDocText,
  extractXlsText,
  extractXlsWorkbook,
  mapSpreadsheetRosterRows,
} from './text-legacy-office.ts';

// --- Minimal spec-compliant OLE2/CFB writer for unit test fixtures --------------------------

const SECTOR_SIZE = 512;
const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const FATSECT = 0xfffffffd;

function writeUtf16Fixed(target: Uint8Array, offset: number, name: string): number {
  const bytes = Buffer.from(`${name}\0`, 'utf16le');
  target.set(bytes.subarray(0, Math.min(bytes.byteLength, 64)), offset);
  return Math.min(bytes.byteLength, 64);
}

/** Builds a valid v3 OLE2/CFB container holding one or more named regular-FAT streams. */
function buildCfb(
  streams: readonly { readonly name: string; readonly data: Uint8Array }[],
): Uint8Array {
  // Layout:
  // Sector 0: FAT
  // Sector 1: Directory
  // Sector 2+: Stream sectors (padded to 512-byte boundary; force miniCutoff = 0 so all use FAT)
  const streamSectors: { readonly start: number; readonly count: number; readonly size: number }[] =
    [];
  let nextSector = 2;
  for (const s of streams) {
    const count = Math.max(1, Math.ceil(s.data.byteLength / SECTOR_SIZE));
    streamSectors.push({ start: nextSector, count, size: s.data.byteLength });
    nextSector += count;
  }

  const totalSectors = nextSector;
  const out = new Uint8Array((totalSectors + 1) * SECTOR_SIZE);
  const view = new DataView(out.buffer);

  // Header
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  view.setUint16(0x18, 0x003e, true); // minor version
  view.setUint16(0x1a, 0x0003, true); // major version 3
  view.setUint16(0x1c, 0xfffe, true); // little-endian
  view.setUint16(0x1e, 9, true); // 512-byte sectors
  view.setUint16(0x20, 6, true); // 64-byte mini sectors
  view.setUint32(0x2c, 1, true); // 1 FAT sector
  view.setUint32(0x30, 1, true); // first dir sector = 1
  view.setUint32(0x38, 0, true); // miniStreamCutoff = 0 (all streams in regular FAT)
  view.setUint32(0x3c, ENDOFCHAIN, true);
  view.setUint32(0x44, ENDOFCHAIN, true);
  view.setUint32(0x4c, 0, true); // DIFAT[0] = sector 0
  for (let i = 1; i < 109; i += 1) {
    view.setUint32(0x4c + i * 4, FREESECT, true);
  }

  // FAT sector (sector 0 -> file offset 512)
  const fatOff = SECTOR_SIZE;
  for (let i = 0; i < 128; i += 1) {
    view.setUint32(fatOff + i * 4, FREESECT, true);
  }
  view.setUint32(fatOff + 0 * 4, FATSECT, true);
  view.setUint32(fatOff + 1 * 4, ENDOFCHAIN, true);
  for (const meta of streamSectors) {
    for (let k = 0; k < meta.count; k += 1) {
      const sid = meta.start + k;
      view.setUint32(fatOff + sid * 4, k + 1 < meta.count ? sid + 1 : ENDOFCHAIN, true);
    }
  }

  // Directory sector (sector 1 -> file offset 1024)
  const dirOff = 2 * SECTOR_SIZE;
  const rootNameLen = writeUtf16Fixed(out, dirOff, 'Root Entry');
  view.setUint16(dirOff + 0x40, rootNameLen, true);
  out[dirOff + 0x42] = 5; // Root
  view.setUint32(dirOff + 0x74, ENDOFCHAIN, true);
  view.setUint32(dirOff + 0x78, 0, true);

  for (let i = 0; i < streams.length; i += 1) {
    const entryOff = dirOff + (i + 1) * 128;
    const s = streams[i];
    const meta = streamSectors[i];
    if (s === undefined || meta === undefined) continue;
    const nameLen = writeUtf16Fixed(out, entryOff, s.name);
    view.setUint16(entryOff + 0x40, nameLen, true);
    out[entryOff + 0x42] = 2; // Stream
    view.setUint32(entryOff + 0x74, meta.start, true);
    view.setUint32(entryOff + 0x78, meta.size, true);

    out.set(s.data, (meta.start + 1) * SECTOR_SIZE);
  }

  return out;
}

// --- Minimal BIFF8 (.xls) builder -----------------------------------------------------------

function biffRecord(id: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + payload.byteLength);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, id, true);
  dv.setUint16(2, payload.byteLength, true);
  out.set(payload, 4);
  return out;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}

function buildSampleXls(): Uint8Array {
  const bofGlobals = biffRecord(0x0809, new Uint8Array(16));
  const codepage = biffRecord(0x0042, new Uint8Array([0xe4, 0x04])); // 1252

  // SST with 6 shared strings, splitting string #5 ("District 4 — North") across a CONTINUE boundary
  // from compressed Latin-1 into UTF-16LE!
  const s0 = Buffer.from([4, 0, 0, ...Buffer.from('Name', 'latin1')]);
  const s1 = Buffer.from([5, 0, 0, ...Buffer.from('Title', 'latin1')]);
  const s2 = Buffer.from([6, 0, 0, ...Buffer.from('County', 'latin1')]);
  const s3 = Buffer.from([12, 0, 0, ...Buffer.from('Home Address', 'latin1')]);
  const s4 = Buffer.from([10, 0, 0, ...Buffer.from('Jane Adams', 'latin1')]);
  // String #5 has 18 chars: first 9 compressed ("District "), remaining 9 UTF-16LE ("4 \u2014 North")
  const s5Head = Buffer.from([18, 0, 0, ...Buffer.from('District ', 'latin1')]);
  const s5Tail = Buffer.from([0x01, ...Buffer.from('4 \u2014 North', 'utf16le')]);

  const sstHeader = new Uint8Array(8);
  new DataView(sstHeader.buffer).setUint32(0, 6, true);
  new DataView(sstHeader.buffer).setUint32(4, 6, true);

  const sstRec = biffRecord(0x00fc, concatBytes([sstHeader, s0, s1, s2, s3, s4, s5Head]));
  const contRec = biffRecord(0x003c, s5Tail);
  const eofGlobals = biffRecord(0x000a, new Uint8Array(0));

  // Build BOUNDSHEET placeholder with exact length for "Officials" (9 chars)
  const sheetNameBytes = Buffer.from('Officials', 'latin1');
  const makeBoundSheet = (bofOffset: number): Uint8Array => {
    const p = new Uint8Array(8 + sheetNameBytes.byteLength);
    const dv = new DataView(p.buffer);
    dv.setUint32(0, bofOffset, true);
    p[4] = 0; // visible
    p[5] = 0; // worksheet
    p[6] = sheetNameBytes.byteLength;
    p[7] = 0; // compressed
    p.set(sheetNameBytes, 8);
    return biffRecord(0x0085, p);
  };

  const globalsPrefix = concatBytes([
    bofGlobals,
    codepage,
    makeBoundSheet(0),
    sstRec,
    contRec,
    eofGlobals,
  ]);
  const sheetBofOffset = globalsPrefix.byteLength;
  const globals = concatBytes([
    bofGlobals,
    codepage,
    makeBoundSheet(sheetBofOffset),
    sstRec,
    contRec,
    eofGlobals,
  ]);

  const makeLabelSst = (row: number, col: number, idx: number): Uint8Array => {
    const p = new Uint8Array(10);
    const dv = new DataView(p.buffer);
    dv.setUint16(0, row, true);
    dv.setUint16(2, col, true);
    dv.setUint32(6, idx, true);
    return biffRecord(0x00fd, p);
  };

  const makeRkInt = (row: number, col: number, intVal: number): Uint8Array => {
    const p = new Uint8Array(10);
    const dv = new DataView(p.buffer);
    dv.setUint16(0, row, true);
    dv.setUint16(2, col, true);
    dv.setUint32(6, ((intVal << 2) | 0x02) >>> 0, true);
    return biffRecord(0x027e, p);
  };

  const makeFormulaString = (row: number, col: number, cached: string): Uint8Array => {
    const fp = new Uint8Array(20);
    const fdv = new DataView(fp.buffer);
    fdv.setUint16(0, row, true);
    fdv.setUint16(2, col, true);
    fp[6] = 0x00; // cached string
    fp[12] = 0xff;
    fp[13] = 0xff;
    const sp = new Uint8Array(3 + cached.length);
    new DataView(sp.buffer).setUint16(0, cached.length, true);
    sp[2] = 0;
    sp.set(Buffer.from(cached, 'latin1'), 3);
    return concatBytes([biffRecord(0x0006, fp), biffRecord(0x0207, sp)]);
  };

  const sheetStream = concatBytes([
    biffRecord(0x0809, new Uint8Array(16)),
    // Row 0: Name | Title | County | Home Address | Term End
    makeLabelSst(0, 0, 0),
    makeLabelSst(0, 1, 1),
    makeLabelSst(0, 2, 2),
    makeLabelSst(0, 3, 3),
    makeFormulaString(0, 4, 'Term End'),
    // Row 1: Jane Adams | District 4 — North | Madison | 123 Oak St | 2028
    makeLabelSst(1, 0, 4),
    makeLabelSst(1, 1, 5),
    makeFormulaString(1, 2, 'Madison'),
    makeFormulaString(1, 3, '123 Oak St'),
    makeRkInt(1, 4, 2028),
    biffRecord(0x000a, new Uint8Array(0)),
  ]);

  return buildCfb([{ name: 'Workbook', data: concatBytes([globals, sheetStream]) }]);
}

// --- Minimal Word Binary (.doc) builder -----------------------------------------------------

function buildSampleDoc(): Uint8Array {
  // Piece 0 (compressed CP-1252): "Section 4. Term of office.\r"
  // Piece 1 (uncompressed UTF-16LE): "Mayor \x13 HYPERLINK \"https://example.gov\" \x14John Doe\x15\x07four years\x07\x07"
  const piece0Str = 'Section 4. Term of office.\r';
  const piece1Str =
    'Mayor \u0013 HYPERLINK "https://example.gov" \u0014John Doe\u0015\u0007four years\u0007\u0007';
  const piece0Bytes = Buffer.from(piece0Str, 'latin1');
  const piece1Bytes = Buffer.from(piece1Str, 'utf16le');

  const textOffset0 = 0x0400; // even byte offset for compressed piece
  const textOffset1 = 0x0500;
  const wordDoc = new Uint8Array(0x0700);
  const wv = new DataView(wordDoc.buffer);
  wv.setUint16(0x0000, 0xa5ec, true); // Word FIB magic
  wv.setUint16(0x000a, 0x0200, true); // fWhichTblStm = 1Table
  wv.setUint32(0x004c, piece0Str.length + piece1Str.length, true); // ccpText

  // Build Clx in 1Table: Pcdt (0x02) + lcb (4 + 2*4 + 2*8 = 28)
  const plcLen = 4 + 2 * 4 + 2 * 8;
  const tableStream = new Uint8Array(5 + plcLen);
  const tv = new DataView(tableStream.buffer);
  tableStream[0] = 0x02;
  tv.setUint32(1, plcLen, true);
  // 3 CP entries: 0, len(p0), len(p0)+len(p1)
  tv.setUint32(5, 0, true);
  tv.setUint32(9, piece0Str.length, true);
  tv.setUint32(13, piece0Str.length + piece1Str.length, true);
  // 2 PCD entries (8 bytes each, fc at +2)
  // Piece 0 compressed: fc = (textOffset0 * 2) | 0x40000000
  tv.setUint32(17 + 2, ((textOffset0 * 2) | 0x40000000) >>> 0, true);
  // Piece 1 uncompressed UTF-16LE: fc = textOffset1
  tv.setUint32(25 + 2, textOffset1, true);

  wv.setUint32(0x01a2, 0, true); // fcClx = 0
  wv.setUint32(0x01a6, tableStream.byteLength, true); // lcbClx

  wordDoc.set(piece0Bytes, textOffset0);
  wordDoc.set(piece1Bytes, textOffset1);

  return buildCfb([
    { name: 'WordDocument', data: wordDoc },
    { name: '1Table', data: tableStream },
  ]);
}

describe('OLE2 / CFB container reader', () => {
  it('detects magic signature and reads named streams', () => {
    const payload = Buffer.from('hello world', 'utf8');
    const cfb = buildCfb([{ name: 'TestStream', data: payload }]);
    expect(isCfbBuffer(cfb)).toBe(true);
    expect(isCfbBuffer(new Uint8Array([0x50, 0x4b, 0x03, 0x04]))).toBe(false);

    const parsed = parseCfb(cfb);
    expect(parsed.majorVersion).toBe(3);
    expect(Buffer.from(parsed.getStream('teststream') ?? []).toString('utf8')).toBe('hello world');
    expect(parsed.getStream('missing')).toBeNull();
  });

  it('rejects non-CFB or truncated buffers cleanly', () => {
    expect(() => parseCfb(new Uint8Array(64))).toThrow(CfbUnreadable);
  });
});

describe('legacy .xls (BIFF8) extraction and roster column mapping', () => {
  it('extracts multi-cell BIFF8 worksheets including CONTINUE-split SST strings and RK/FORMULA values', () => {
    const xls = buildSampleXls();
    const workbook = extractXlsWorkbook(xls);
    expect(workbook.sheets).toHaveLength(1);
    expect(workbook.sheets[0]?.name).toBe('Officials');
    expect(workbook.sheets[0]?.rows).toEqual([
      ['Name', 'Title', 'County', 'Home Address', 'Term End'],
      ['Jane Adams', 'District 4 \u2014 North', 'Madison', '123 Oak St', '2028'],
    ]);

    const plain = extractXlsText(xls);
    expect(plain).toContain('Jane Adams\tDistrict 4 \u2014 North\tMadison');
    expect(plain).toContain('2028');
  });

  it('maps official roster columns without a model and strips personal contact columns', () => {
    expect(classifyRosterHeader('Home Address')).toBe('pii_drop');
    expect(classifyRosterHeader('Email Address')).toBe('pii_drop');
    expect(classifyRosterHeader('Cell Phone')).toBe('pii_drop');
    expect(classifyRosterHeader('Official Name')).toBe('full_name');
    expect(classifyRosterHeader('Term Expires')).toBe('term_end');

    const wb = extractXlsWorkbook(buildSampleXls());
    const mapped = mapSpreadsheetRosterRows(wb.sheets);
    expect(mapped).toEqual([
      {
        sheetName: 'Officials',
        rowIndex: 1,
        fullName: 'Jane Adams',
        title: 'District 4 \u2014 North',
        body: null,
        unit: null,
        county: 'Madison',
        seat: null,
        termStart: null,
        termEnd: '2028',
        party: null,
      },
    ]);
  });

  it('decodes compressed 1-byte Latin-1 SST strings in BIFF8 Unicode (codepage 1200) workbooks', () => {
    const xls = buildSampleXls();
    // Flip CODEPAGE record payload from 1252 (0x04e4) to 1200 (0x04b0) as emitted by Excel 2003+
    // for BIFF8 Unicode workbooks whose compressed strings are 1-byte ISO-8859-1.
    const patched = new Uint8Array(xls);
    let replaced = 0;
    for (let i = 0; i + 5 < patched.length; i += 1) {
      if (
        patched[i] === 0x42 &&
        patched[i + 1] === 0x00 &&
        patched[i + 2] === 0x02 &&
        patched[i + 3] === 0x00 &&
        patched[i + 4] === 0xe4 &&
        patched[i + 5] === 0x04
      ) {
        patched[i + 4] = 0xb0;
        patched[i + 5] = 0x04;
        replaced += 1;
      }
    }
    expect(replaced).toBe(1);
    const workbook = extractXlsWorkbook(patched);
    expect(workbook.sheets[0]?.name).toBe('Officials');
    expect(workbook.sheets[0]?.rows[0]).toEqual([
      'Name',
      'Title',
      'County',
      'Home Address',
      'Term End',
    ]);
    expect(workbook.sheets[0]?.rows[1]?.[0]).toBe('Jane Adams');
  });

  it('throws LegacyOfficeUnreadable on invalid .xls bytes', () => {
    expect(() => extractXlsText(Buffer.from('not an xls'))).toThrow(LegacyOfficeUnreadable);
  });
});

describe('legacy .doc (Word binary) extraction', () => {
  it('decodes mixed CP-1252 and UTF-16LE pieces, keeps field display text, and formats table cells', () => {
    const doc = buildSampleDoc();
    const text = extractDocText(doc);
    expect(text).toBe('Section 4. Term of office.\nMayor John Doe\tfour years');
    expect(text).not.toContain('HYPERLINK');
  });

  it('rejects encrypted Word documents cleanly', () => {
    const doc = buildSampleDoc();
    // Flip fEncrypted bit in WordDocument sector (sector 2 -> offset 3 * 512)
    const dv = new DataView(doc.buffer);
    const flags = dv.getUint16(3 * 512 + 0x000a, true);
    dv.setUint16(3 * 512 + 0x000a, flags | 0x0100, true);
    expect(() => extractDocText(doc)).toThrow(LegacyOfficeUnreadable);
  });
});
