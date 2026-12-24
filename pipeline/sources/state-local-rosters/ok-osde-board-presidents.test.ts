import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  OK_OSDE_BOARD_PRESIDENTS,
  OK_OSDE_BOARD_PRESIDENTS_URL,
  SOURCE_IDS,
  parseOkOsdeBoardPresidentsWorkbook,
} from './ok-osde-board-presidents.ts';

async function buildSampleWorkbook(rows: readonly (readonly string[])[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Districts');
  ws.addRow(['Oklahoma State Department of Education']);
  ws.addRow([
    'County Name',
    'Code',
    'District Name',
    'Physical Address',
    'Phone',
    'Web Site URL',
    'Superintendent',
    "Superintendent's Email",
    'Board President',
  ]);
  for (const row of rows) {
    ws.addRow([...row]);
  }
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf);
}

describe('ok-osde-board-presidents', () => {
  it('declares matching SOURCE_IDS and directory metadata', () => {
    expect(SOURCE_IDS).toEqual(['ok-osde-board-presidents']);
    expect(OK_OSDE_BOARD_PRESIDENTS.key).toBe('ok-osde-board-presidents');
    expect(OK_OSDE_BOARD_PRESIDENTS.state).toBe('OK');
  });

  it('extracts sitting board presidents while dropping contact columns and blank/vacant rows', async () => {
    const bytes = await buildSampleWorkbook([
      [
        'ADAIR',
        '01-C019',
        'PINECREST',
        '100 Main St, Example OK 74960',
        '(918) 555-0100',
        'https://pinecrest.example.edu',
        'Casey Admin',
        'admin@pinecrest.example.edu',
        'Jordan Mercer',
      ],
      [
        'MCINTOSH',
        '46-I001',
        'REDWOOD VALLEY PUBLIC SCHOOLS',
        '200 Oak Ave, Example OK 74432',
        '(918) 555-0199',
        'https://redwood.example.edu',
        'Taylor Admin',
        'super@redwood.example.edu',
        'Dr. MORGAN HALE, Ed.D.',
      ],
      [
        'TULSA',
        '72-I001',
        'OAKRIDGE',
        '300 Elm Rd',
        '(918) 555-0122',
        'https://oakridge.example.edu',
        'Pat Admin',
        'pat@oakridge.example.edu',
        'VACANT',
      ],
      [
        'OKLAHOMA',
        '55-I089',
        '(ILC) CENTRAL INTERLOCAL',
        '400 Pine St',
        '(405) 555-0155',
        '',
        'Sam Admin',
        '',
        'Alex Rivera',
      ],
    ]);

    const read = await parseOkOsdeBoardPresidentsWorkbook(bytes, {
      sourceUrl: OK_OSDE_BOARD_PRESIDENTS_URL,
      readOn: '2026-12-23',
    });

    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.counts.unread).toBe(1);
    expect(read.rows).toHaveLength(2);
    expect(read.rows.map((r) => [r.unit.county, r.unit.name, r.holder?.full, r.role])).toEqual([
      ['Adair', 'Pinecrest Public Schools', 'Jordan Mercer', 'Board President'],
      ['McIntosh', 'Redwood Valley Public Schools', 'Morgan Hale', 'Board President'],
    ]);
    for (const row of read.rows) {
      expect(row.quote).not.toMatch(/555-|@|Main St|Oak Ave/u);
    }
  });

  it('returns format error when workbook lacks expected headers', async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Bad').addRow(['Wrong', 'Headers']);
    const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
    const read = await parseOkOsdeBoardPresidentsWorkbook(bytes, {
      sourceUrl: OK_OSDE_BOARD_PRESIDENTS_URL,
      readOn: '2026-12-23',
    });
    expect(read.kind).toBe('format');
  });
});
