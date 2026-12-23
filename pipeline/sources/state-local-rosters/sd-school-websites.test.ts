import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  findSdEduDirWorkbookUrl,
  officialSdSchoolUrl,
  parseSdSchoolWebsitesWorkbook,
  SD_EDUDIR_URL,
  SD_SCHOOL_WEBSITES,
} from './sd-school-websites.ts';

async function makeWorkbook(rows: readonly (readonly string[])[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  for (const row of rows) ws.addRow([...row]);
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf);
}

describe('South Dakota DOE public school district websites', () => {
  it('discovers the current SupsAdmin workbook link on the educational directory page', () => {
    const html = `<html><body><a href="documents/1126-SupsAdmin.xlsx">Superintendents</a></body></html>`;
    expect(findSdEduDirWorkbookUrl(html, SD_EDUDIR_URL)).toBe(
      'https://doe.sd.gov/ofm/documents/1126-SupsAdmin.xlsx',
    );
    expect(findSdEduDirWorkbookUrl('<html><body>No link</body></html>')).toBeNull();
  });

  it('extracts public school district websites and ignores non-public types and contact columns', async () => {
    const bytes = await makeWorkbook([
      ['Last updated November 10, 2026'],
      ['District Name', 'District Number', 'District Type', 'Mailing Address', 'District Website'],
      [
        'Meadow 10-1',
        '10001',
        'Public School District',
        '100 Main St, Oakridge, SD 57001',
        'http://www.meadow.k12.sd.us/about',
      ],
      [
        'Riverbend 20-2',
        '20002',
        'Public School District',
        'PO Box 12, Clearview, SD 57002',
        'https://www.riverbendschools.org/',
      ],
      [
        'Private Academy',
        '99001',
        'Non-Public School',
        '500 Elm St',
        'https://www.private.example/',
      ],
      [
        'Social District 30-3',
        '30003',
        'Public School District',
        '600 Pine Rd',
        'https://facebook.com/socialdistrict',
      ],
    ]);

    const res = await parseSdSchoolWebsitesWorkbook(
      bytes,
      'https://doe.sd.gov/ofm/documents/1126-SupsAdmin.xlsx',
      '2026-12-22',
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.counts.rows).toBe(2);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.counts.unread).toBe(1);
    expect(res.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Meadow 10-1 School District', 'https://www.meadow.k12.sd.us/'],
      ['Riverbend 20-2 School District', 'https://www.riverbendschools.org/'],
    ]);
    expect(JSON.stringify(res.rows)).not.toContain('100 Main St');
    expect(officialSdSchoolUrl('https://doe.sd.gov/foo')).toBeNull();
  });

  it('returns format on invalid workbook bytes', async () => {
    expect(
      await parseSdSchoolWebsitesWorkbook(
        new Uint8Array([1, 2, 3]),
        'https://doe.sd.gov/ofm/documents/1126-SupsAdmin.xlsx',
        '2026-12-22',
      ),
    ).toEqual({
      kind: 'format',
      directory: SD_SCHOOL_WEBSITES.key,
      url: 'https://doe.sd.gov/ofm/documents/1126-SupsAdmin.xlsx',
    });
  });
});
