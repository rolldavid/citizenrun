import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import type { FetchRequest, Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  ND_DPI_BOARD_PRESIDENTS_SHEET,
  ND_DPI_FALL_DIRECTORY_URL,
  ND_DPI_SCHOOL_PRESIDENTS,
  parseNdDpiSchoolPresidentsWorkbook,
  readNdDpiSchoolPresidents,
} from './nd-dpi-school-presidents.ts';
import { rowCarriesContact } from './types.ts';

const READ_ON = '2026-12-29';

async function buildFallDirectoryWorkbook(
  rows: readonly (readonly (string | null)[])[],
  opts?: { readonly sheetName?: string; readonly includeOtherSheet?: boolean },
): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  if (opts?.includeOtherSheet !== false) {
    const other = wb.addWorksheet('Superintendents');
    other.addRow(['District Name', 'Superintendent', 'Email', 'Phone', 'Address']);
    other.addRow([
      'Bismarck 1',
      'Staff Person',
      'superintendent@example.invalid',
      '701-555-0199',
      '123 Main St',
    ]);
  }
  const ws = wb.addWorksheet(opts?.sheetName ?? ND_DPI_BOARD_PRESIDENTS_SHEET);
  ws.addRow([
    'District Name',
    'County',
    'Board President',
    'Email',
    'Phone',
    'Mailing Address',
    'City',
    'Zip',
  ]);
  for (const r of rows) {
    ws.addRow([...r]);
  }
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf);
}

function mockContext(body: Uint8Array): {
  ctx: RunContext;
  requests: FetchRequest[];
  fetchSpy: ReturnType<typeof vi.fn>;
  downloadSpy: ReturnType<typeof vi.fn>;
  bucketPutSpy: ReturnType<typeof vi.fn>;
} {
  const requests: FetchRequest[] = [];
  const fetchSpy = vi.fn();
  const downloadSpy = vi.fn();
  const bucketPutSpy = vi.fn();
  const fetcher: Fetcher = {
    fetch: fetchSpy,
    download: downloadSpy,
    stream: async (req, consume): Promise<StreamResult> => {
      requests.push(req);
      const buf = Buffer.from(body);
      const meta: StreamMeta = {
        status: 200,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: buf.byteLength,
      };
      const outcome = await consume(Readable.from([buf]), meta);
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: buf.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
  const ctx = {
    today: READ_ON,
    now: new Date('2026-12-29T12:00:00Z'),
    fetcher,
    bucket: { put: bucketPutSpy, getBytes: vi.fn() },
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  } as unknown as RunContext;
  return { ctx, requests, fetchSpy, downloadSpy, bucketPutSpy };
}

describe('North Dakota DPI school board presidents reader', () => {
  it('reads only the Board Presidents sheet, strips all emails/phones/mailing addresses, and emits strictly 1 partial President per board', async () => {
    const bytes = await buildFallDirectoryWorkbook([
      [
        'Bismarck 1',
        'Burleigh',
        'Caleb Mercer',
        'caleb.private@example.invalid',
        '701-555-0111',
        '123 Main St',
        'Bismarck',
        '58501',
      ],
      [
        'Devils Lake 1',
        'Ramsey',
        'Bennett, Naomi',
        'naomi.home@example.invalid',
        '(701) 555-0122',
        '123 Main St',
        'Devils Lake',
        '58301',
      ],
      // Duplicate exact row for the same district -> collapsed to 1
      [
        'Devils Lake 1',
        'Ramsey',
        'Naomi Bennett',
        'naomi.home@example.invalid',
        '(701) 555-0122',
        '123 Main St',
        'Devils Lake',
        '58301',
      ],
      // Conflicting second president for the same district -> held (neither emitted)
      [
        'Ashley 9',
        'McIntosh',
        'Jordan Ellis',
        'jordan@example.invalid',
        '701-555-0133',
        '123 Main St',
        'Ashley',
        '58413',
      ],
      [
        'Ashley 9',
        'McIntosh',
        'Devon Brooks',
        'devon@example.invalid',
        '701-555-0134',
        '123 Main St',
        'Ashley',
        '58413',
      ],
      // Vacant / blank -> skipped
      [
        'Garrison 51',
        'McLean',
        'Vacant',
        'none@example.invalid',
        '701-555-0144',
        '123 Main St',
        'Garrison',
        '58540',
      ],
    ]);

    const parsed = await parseNdDpiSchoolPresidentsWorkbook(bytes, {
      sourceUrl: ND_DPI_FALL_DIRECTORY_URL,
      readOn: READ_ON,
    });

    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;

    expect(parsed.directory).toBe(ND_DPI_SCHOOL_PRESIDENTS.key);
    expect(
      parsed.rows.map((r) => [
        r.unit.name,
        r.unit.county,
        r.holder?.full,
        r.role,
        r.bodySize,
        r.partial,
        r.selection,
      ]),
    ).toEqual([
      [
        'Bismarck 1 Public School District',
        'Burleigh',
        'Caleb Mercer',
        'President',
        null,
        true,
        'elected',
      ],
      [
        'Devils Lake 1 Public School District',
        'Ramsey',
        'Naomi Bennett',
        'President',
        null,
        true,
        'elected',
      ],
    ]);

    // Strictly 1 member per board and EVERY row marked partial so unsized boards are never closed.
    const countsByBoard = new Map<string, number>();
    for (const row of parsed.rows) {
      countsByBoard.set(row.unit.name, (countsByBoard.get(row.unit.name) ?? 0) + 1);
      expect(row.partial).toBe(true);
      expect(row.bodySize).toBeNull();
      expect(row.role).toBe('President');
      expect(rowCarriesContact(row)).toBe(false);
    }
    expect([...countsByBoard.values()].every((c) => c === 1)).toBe(true);

    // Zero private email, phone, or mailing address text anywhere in serialized output.
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toMatch(/example\.invalid|555-|123 Main St|58501|58301/iu);
  });

  it('streams strictly in memory via transientStream and rejects missing Board Presidents sheet', async () => {
    const bytes = await buildFallDirectoryWorkbook([
      [
        'Minot 1',
        'Ward',
        'Clara Vance',
        'clara@example.invalid',
        '701-555-0155',
        '123 Main St',
        'Minot',
        '58701',
      ],
    ]);

    const { ctx, requests, fetchSpy, downloadSpy, bucketPutSpy } = mockContext(bytes);
    const read = await readNdDpiSchoolPresidents(ctx);

    expect(read.kind).toBe('ok');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(downloadSpy).not.toHaveBeenCalled();
    expect(bucketPutSpy).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);
    expect(requests[0]?.transientStream).toBe(true);

    const wrongSheet = await buildFallDirectoryWorkbook(
      [['Minot 1', 'Ward', 'Clara Vance', '', '', '', '', '']],
      { sheetName: 'Other Tab', includeOtherSheet: false },
    );
    const bad = await parseNdDpiSchoolPresidentsWorkbook(wrongSheet, {
      sourceUrl: ND_DPI_FALL_DIRECTORY_URL,
      readOn: READ_ON,
    });
    expect(bad).toEqual({
      kind: 'format',
      directory: ND_DPI_SCHOOL_PRESIDENTS.key,
      url: ND_DPI_FALL_DIRECTORY_URL,
    });
  });
});
