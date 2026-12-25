import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MT_OPI_TRUSTEES,
  MT_OPI_TRUSTEES_URL,
  normalizeMtSchoolSystemName,
  parseMtOpiTrusteeRows,
  parseMtOpiTrusteeWorkbook,
  parseOpiDate,
  readMtOpiTrustees,
} from './mt-opi-trustees.ts';

function biffRecord(type: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + payload.length);
  const v = new DataView(out.buffer);
  v.setUint16(0, type, true);
  v.setUint16(2, payload.length, true);
  out.set(payload, 4);
  return out;
}

function biffLabelCell(row: number, col: number, text: string): Uint8Array {
  const ascii = Buffer.from(text, 'latin1');
  const payload = new Uint8Array(6 + 2 + 1 + ascii.length);
  const v = new DataView(payload.buffer);
  v.setUint16(0, row, true);
  v.setUint16(2, col, true);
  v.setUint16(4, 0, true); // xf index
  v.setUint16(6, ascii.length, true);
  payload[8] = 0; // compressed 8-bit string
  payload.set(ascii, 9);
  return biffRecord(0x0204, payload);
}

function biffBof(substreamType: number): Uint8Array {
  const payload = new Uint8Array(16);
  const v = new DataView(payload.buffer);
  v.setUint16(0, 0x0600, true); // BIFF8
  v.setUint16(2, substreamType, true);
  return biffRecord(0x0809, payload);
}

function biffBoundsheet(sheetName: string): Uint8Array {
  const ascii = Buffer.from(sheetName, 'latin1');
  const payload = new Uint8Array(8 + ascii.length);
  const v = new DataView(payload.buffer);
  v.setUint32(0, 0, true);
  payload[6] = ascii.length;
  payload[7] = 0;
  payload.set(ascii, 8);
  return biffRecord(0x0085, payload);
}

/** Builds a minimal valid OLE2/CFB BIFF8 `.xls` workbook containing LABEL (0x204) cells. */
function buildSyntheticBiff8Xls(rows: readonly (readonly string[])[]): Uint8Array {
  const parts: Uint8Array[] = [
    biffBof(0x0005), // Workbook globals
    biffBoundsheet('Trustees'),
    biffRecord(0x000a, new Uint8Array(0)), // EOF globals
    biffBof(0x0010), // Worksheet
  ];
  rows.forEach((row, r) => {
    row.forEach((cell, c) => {
      if (cell !== '') parts.push(biffLabelCell(r, c, cell));
    });
  });
  parts.push(biffRecord(0x000a, new Uint8Array(0))); // EOF worksheet

  const stream = Buffer.concat(parts);
  // Pad Workbook stream to >= 4096 bytes so it stays in the regular FAT (not mini-stream).
  const streamSectors = Math.max(8, Math.ceil(stream.length / 512));
  const paddedStream = new Uint8Array(streamSectors * 512);
  paddedStream.set(stream);

  const sectorSize = 512;
  // Layout: header (0), FAT sector (sector 0), Dir sector (sector 1), Workbook sectors (2..2+streamSectors-1)
  const totalSectors = 2 + streamSectors;
  const out = new Uint8Array((1 + totalSectors) * sectorSize);
  const view = new DataView(out.buffer);

  // CFB Header
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  view.setUint16(0x18, 0x003e, true);
  view.setUint16(0x1a, 0x0003, true);
  view.setUint16(0x1c, 0xfffe, true);
  view.setUint16(0x1e, 9, true); // 512 bytes
  view.setUint16(0x20, 6, true); // 64 bytes mini
  view.setUint32(0x2c, 1, true); // 1 FAT sector
  view.setUint32(0x30, 1, true); // first dir sector = 1
  view.setUint32(0x38, 0, true); // keep Workbook in regular FAT regardless of size
  view.setUint32(0x3c, 0xfffffffe, true); // no mini FAT
  view.setUint32(0x44, 0xfffffffe, true); // no DIFAT
  view.setUint32(0x48, 0, true);
  for (let i = 0; i < 109; i += 1) {
    view.setUint32(0x4c + i * 4, i === 0 ? 0 : 0xffffffff, true);
  }

  // FAT sector (sector 0 -> offset 512)
  const fatOffset = sectorSize;
  for (let i = 0; i < 128; i += 1) view.setUint32(fatOffset + i * 4, 0xffffffff, true);
  view.setUint32(fatOffset + 0 * 4, 0xfffffffd, true); // FAT sector marker
  view.setUint32(fatOffset + 1 * 4, 0xfffffffe, true); // Dir sector end
  for (let i = 0; i < streamSectors; i += 1) {
    const sectorId = 2 + i;
    const next = i + 1 < streamSectors ? sectorId + 1 : 0xfffffffe;
    view.setUint32(fatOffset + sectorId * 4, next, true);
  }

  // Directory sector (sector 1 -> offset 1024)
  const dirOffset = 2 * sectorSize;
  const writeDirEntry = (
    idx: number,
    name: string,
    type: number,
    startSector: number,
    size: number,
  ): void => {
    const base = dirOffset + idx * 128;
    const encoded = Buffer.from(`${name}\0`, 'utf16le');
    out.set(encoded, base);
    view.setUint16(base + 0x40, encoded.length, true);
    out[base + 0x42] = type;
    view.setUint32(base + 0x74, startSector, true);
    view.setUint32(base + 0x78, size, true);
  };
  writeDirEntry(0, 'Root Entry', 5, 0xfffffffe, 0);
  writeDirEntry(1, 'Workbook', 2, 2, stream.length);

  // Workbook stream data (starting at sector 2 -> offset 1536)
  out.set(paddedStream, 3 * sectorSize);
  return out;
}

const SAMPLE_SHEET_ROWS = [
  [
    'School System Name',
    'Website',
    'Trustee Name',
    'Email',
    'Phone',
    'Term Start',
    'Term End',
    'Clerk Name',
    'Clerk Email',
    'Clerk Phone',
  ],
  [
    'Bozeman Public Schools',
    'https://www.bsd7.org/home',
    'Greg Neil',
    'greg.neil@example.org',
    '406-555-0101',
    '05/15/2024',
    '05/15/2027',
    'Mike Waterman',
    'clerk@bsd7.example',
    '406-555-0199',
  ],
  // Duplicate trustee across Elem/HS joint board in same system.
  [
    'Bozeman Elem',
    'https://www.bsd7.org/',
    'Greg Neil',
    'greg.neil@example.org',
    '406-555-0101',
    '05/15/2024',
    '05/15/2027',
    'Mike Waterman',
    'clerk@bsd7.example',
    '406-555-0199',
  ],
  [
    'Bozeman K-12 Schools',
    'https://www.bsd7.org/',
    'Sandra Wilson',
    'sandra@example.org',
    '406-555-0102',
    '05/15/2025',
    '05/15/2028',
    'Mike Waterman',
    'clerk@bsd7.example',
    '406-555-0199',
  ],
  // Expired trustee (must be dropped).
  [
    'Bozeman Public Schools',
    'https://www.bsd7.org/',
    'Expired Member',
    'expired@example.org',
    '406-555-0103',
    '05/15/2022',
    '05/15/2025',
    'Mike Waterman',
    'clerk@bsd7.example',
    '406-555-0199',
  ],
  // Typo year 2528 and 1525 (must be dropped).
  [
    'Missoula Public Schools',
    'https://www.mcpsmt.org',
    'Typo Future',
    'typo1@example.org',
    '406-555-0104',
    '05/15/2025',
    '05/15/2528',
    'Clerk One',
    'c1@mcps.example',
    '406-555-0198',
  ],
  [
    'Missoula Public Schools',
    'https://www.mcpsmt.org',
    'Typo Past',
    'typo2@example.org',
    '406-555-0105',
    '05/15/1525',
    '05/15/1528',
    'Clerk One',
    'c1@mcps.example',
    '406-555-0198',
  ],
  [
    'Missoula H S',
    'https://www.mcpsmt.org/board',
    'Wilena Old Person',
    'wilena@example.org',
    '406-555-0106',
    '05/15/2025',
    '05/15/2028',
    'Clerk One',
    'c1@mcps.example',
    '406-555-0198',
  ],
];

describe('Montana OPI School System Trustees directory reader', () => {
  it('parses valid dates and rejects impossible clerical years', () => {
    expect(parseOpiDate('05/15/2028')).toBe('2028-05-15');
    expect(parseOpiDate('2027-05-15')).toBe('2027-05-15');
    expect(parseOpiDate('05/15/1525')).toBeNull();
    expect(parseOpiDate('05/15/2528')).toBeNull();
    expect(parseOpiDate('02/30/2027')).toBeNull();
    expect(normalizeMtSchoolSystemName('Bozeman K-12 Schools')).toBe('Bozeman');
    expect(normalizeMtSchoolSystemName('Missoula H S')).toBe('Missoula');
  });

  it('parses a real BIFF8 XLS binary with LABEL cells, strips PII columns, drops expired/typo terms, and deduplicates joint boards', () => {
    const xls = buildSyntheticBiff8Xls(SAMPLE_SHEET_ROWS);
    const res = parseMtOpiTrusteeWorkbook(xls, {
      sourceUrl: MT_OPI_TRUSTEES_URL,
      readOn: '2026-12-24',
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(
      res.rows.map((r) => [r.unit.name, r.holder?.full, r.termStart, r.termEnd, r.unitSite]),
    ).toEqual([
      ['Bozeman', 'Greg Neil', '2024-05-15', '2027-05-15', 'https://www.bsd7.org/'],
      ['Bozeman', 'Sandra Wilson', '2025-05-15', '2028-05-15', 'https://www.bsd7.org/'],
      ['Missoula', 'Wilena Old Person', '2025-05-15', '2028-05-15', 'https://www.mcpsmt.org/'],
    ]);

    const serialized = JSON.stringify(res.rows) + JSON.stringify(res.unreadLines);
    expect(serialized).not.toContain('greg.neil@example.org');
    expect(serialized).not.toContain('406-555');
    expect(serialized).not.toContain('Mike Waterman');
    expect(serialized).not.toContain('clerk@bsd7.example');
    expect(serialized).not.toContain('Expired Member');
    expect(serialized).not.toContain('Typo Future');
    expect(serialized).not.toContain('Typo Past');
  });

  it('holds oversized school boards exceeding 9 distinct active trustees', () => {
    const header = SAMPLE_SHEET_ROWS[0] ?? [];
    const tenTrustees = Array.from({ length: 10 }, (_, idx) => [
      'Overcap Public Schools',
      '',
      `Alex ${String.fromCharCode(65 + idx)}member`,
      '',
      '',
      '05/15/2025',
      '05/15/2028',
      '',
      '',
      '',
    ]);
    const res = parseMtOpiTrusteeRows([header, ...tenTrustees, SAMPLE_SHEET_ROWS[1] ?? []], {
      sourceUrl: MT_OPI_TRUSTEES_URL,
      readOn: '2026-12-24',
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => r.unit.name)).toEqual(['Bozeman']);
    expect(res.unreadLines.some((u) => u.includes('Overcap: held oversized board'))).toBe(true);
  });

  it('executes the two-step WebForms postback (Show Report -> Create Excel Spreadsheet) with transientStream: true', async () => {
    const bucket = createMemoryBucket();
    const xlsBytes = buildSyntheticBiff8Xls(SAMPLE_SHEET_ROWS);
    const seen: { method: string; body: string }[] = [];

    const landingHtml = `<html><body><form>
      <input type="hidden" name="__VIEWSTATEFIELDCOUNT" value="2" />
      <input type="hidden" name="__VIEWSTATE" value="PART0" />
      <input type="hidden" name="__VIEWSTATE1" value="PART1" />
      <input type="hidden" name="__EVENTVALIDATION" value="EV0" />
    </form></body></html>`;
    const reportHtml = `<html><body><form>
      <input type="hidden" name="__VIEWSTATE" value="REPORT_VS" />
      <input type="hidden" name="__EVENTVALIDATION" value="REPORT_EV" />
    </form></body></html>`;

    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        expect(req.url).toBe(MT_OPI_TRUSTEES_URL);
        const method = req.method ?? 'GET';
        const body = req.body ? Buffer.from(req.body).toString('utf8') : '';
        seen.push({ method, body });

        let payload: Uint8Array;
        let contentType = 'text/html';
        if (method === 'GET') {
          payload = Buffer.from(landingHtml, 'utf8');
        } else if (body.includes('btnShowReport')) {
          payload = Buffer.from(reportHtml, 'utf8');
        } else {
          payload = xlsBytes;
          contentType = 'application/vnd.ms-excel';
        }
        await consume(Readable.from([payload]), {
          status: 200,
          contentType,
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: payload.length,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: payload.length,
          aborted: false,
        };
      },
    };

    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00Z') });
    const res = await readMtOpiTrustees(ctx);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.directory).toBe(MT_OPI_TRUSTEES.key);
    expect(res.counts.documents).toBe(3);
    expect(seen.map((s) => s.method)).toEqual(['GET', 'POST', 'POST']);
    expect(seen[1]?.body).toContain('__VIEWSTATE1=PART1');
    expect(seen[1]?.body).toContain('btnShowReport=Show+Report');
    expect(seen[2]?.body).toContain('__VIEWSTATE=REPORT_VS');
    expect(seen[2]?.body).toContain('btnExcel=Create+Excel+Spreadsheet');
    expect(res.rows.map((r) => r.holder?.full)).toEqual([
      'Greg Neil',
      'Sandra Wilson',
      'Wilena Old Person',
    ]);
  });
});
