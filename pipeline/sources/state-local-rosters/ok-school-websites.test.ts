import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  findOkDistrictWorkbookUrl,
  OK_SCHOOL_DIR_URL,
  OK_SCHOOL_WEBSITES,
  officialOkSchoolUrl,
  parseOkSchoolWebsitesWorkbook,
} from './ok-school-websites.ts';

async function makeWorkbook(rows: readonly (readonly string[])[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('OnlineDirectoryDistrictList');
  for (const row of rows) ws.addRow([...row]);
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf);
}

describe('Oklahoma OSDE public school district websites', () => {
  it('selects the latest fiscal year and EOY workbook from the state directory page', () => {
    const html = `<html><body>
      <a href="/content/dam/ok/en/osde/documents/resources/state-directory/FY25OnlineDirectoryDistrictList.xlsx">FY25</a>
      <a href="/content/dam/ok/en/osde/documents/services/school-personnel-records/FY26OnlineDirectoryDistrictList.xlsx">FY26</a>
      <a href="/content/dam/ok/en/osde/documents/resources/state-directory/FY26EOYOnlineDirectoryDistrictList.xlsx">FY26 EOY</a>
    </body></html>`;
    expect(findOkDistrictWorkbookUrl(html, OK_SCHOOL_DIR_URL)).toBe(
      'https://oklahoma.gov/content/dam/ok/en/osde/documents/resources/state-directory/FY26EOYOnlineDirectoryDistrictList.xlsx',
    );
  });

  it('extracts public school districts, counties, and root websites while excluding ILCs and contact columns', async () => {
    const bytes = await makeWorkbook([
      ['Oklahoma State Department of Education'],
      ['County Name', 'Code', 'District Name', 'Physical Address', 'Phone', 'Web Site URL'],
      [
        'MEADOW',
        '01-C001',
        'OAKRIDGE',
        '100 Main St',
        '405-555-0100',
        'http://www.oakridge.k12.ok.us/home',
      ],
      [
        'RIVERBEND',
        '02-I005',
        'CLEARVIEW',
        '200 Elm Ave',
        '405-555-0101',
        'https://clearviewps.org',
      ],
      [
        'RIVERBEND',
        '02-X001',
        '(ILC) REGIONAL COOP',
        '300 Oak St',
        '405-555-0102',
        'https://coop.example',
      ],
      ['MEADOW', '01-C002', 'SUNRIDGE', '400 Pine Rd', '405-555-0103', 'N/A'],
    ]);

    const workbookUrl =
      'https://oklahoma.gov/content/dam/ok/en/osde/documents/resources/state-directory/FY26EOYOnlineDirectoryDistrictList.xlsx';
    const res = await parseOkSchoolWebsitesWorkbook(bytes, workbookUrl, '2026-12-22');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.counts.rows).toBe(2);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.counts.unread).toBe(1);
    expect(res.rows.map((r) => [r.unit.name, r.unit.county, r.unitSite])).toEqual([
      ['Clearview Public Schools', 'Riverbend County', 'https://clearviewps.org/'],
      ['Oakridge Public Schools', 'Meadow County', 'https://www.oakridge.k12.ok.us/'],
    ]);
    expect(JSON.stringify(res.rows)).not.toContain('405-555-0100');
    expect(JSON.stringify(res.rows)).not.toContain('100 Main St');
    expect(officialOkSchoolUrl('https://oklahoma.gov/education')).toBeNull();
  });

  it('returns format on corrupted workbook bytes', async () => {
    expect(
      await parseOkSchoolWebsitesWorkbook(
        new Uint8Array([9, 8, 7]),
        OK_SCHOOL_DIR_URL,
        '2026-12-22',
      ),
    ).toEqual({
      kind: 'format',
      directory: OK_SCHOOL_WEBSITES.key,
      url: OK_SCHOOL_DIR_URL,
    });
  });
});
