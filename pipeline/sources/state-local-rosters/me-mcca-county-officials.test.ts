import { describe, expect, it } from 'vitest';
import {
  ME_MCCA_DIRECTORY_PAGE_URL,
  findMeMccaPdfUrl,
  parseMeMccaDirectoryPages,
} from './me-mcca-county-officials.ts';

describe('Maine MCCA county officials adapter', () => {
  it('discovers the complete county directory PDF link on the MCCA directory page', () => {
    const html = `
      <div>
        <a href="/uploads/1/4/3/2/143228552/2026_directory_advertisements.pdf">Ads</a>
        <a href="/uploads/1/4/3/2/143228552/2026_directory_complete.pdf">2026 Directory</a>
      </div>
    `;
    expect(findMeMccaPdfUrl(html, ME_MCCA_DIRECTORY_PAGE_URL)).toBe(
      'https://www.mainecounties.org/uploads/1/4/3/2/143228552/2026_directory_complete.pdf',
    );
  });

  it('parses commissioners, elected county offices, and county websites while excluding deputies and PII', () => {
    const pages = [
      `14 AROOSTOOK COUNTY Incorporated: 1839 County Seat: Houlton
       COUNTY OFFICE Tel: 555-0100 100 Main St. Website: www.aroostook.me.us
       County Commissioners District 1 Jordan K. Mercer Tel: 555-0101 10 Oak St. Email: example1@example.invalid
       2 Casey R. Vance, Chair Tel: 555-0102 20 Elm St. Email: example2@example.invalid`,
      `15 Other County Offices
       County Administrator: Alex Staff Tel: 555-0103
       Sheriff: Morgan L. Ellis Tel: 555-0104
       Chief Deputy: Sam Staff Tel: 555-0105
       Treasurer: Avery T. Quinn Tel: 555-0106
       Deputy Treasurer: Pat Staff Tel: 555-0107
       Register of Deeds North: Jamie B. Rowan Tel: 555-0108
       Register of Deeds South: Robin C. Dale Tel: 555-0109
       Judge of Probate: Dana E. Brooks, Esq. Tel: 555-0110
       Register of Probate: Riley F. Hart Tel: 555-0111
       District Attorney: Devon G. Lane, Esq. Tel: 555-0112`,
      `42 YORK COUNTY Incorporated: 1636 County Seat: Alfred
       COUNTY OFFICE Tel: 555-0200 Website: www.yorkcountymaine.gov
       County Commissioners District 1 Taylor H. Reed, Vice Chair Tel: 555-0201 Email: example3@example.invalid`,
      `43 Other County Offices
       Sheriff: Parker J. Cole Tel: 555-0202
       Register of Deeds : Quinn K. Blake Tel: 555-0203
       Deputy Register of Deeds: Staff Person Tel: 555-0204
       Judge of Probate : Vacant Tel: 555-0205`,
    ];

    const parsed = parseMeMccaDirectoryPages(
      pages,
      { sourceUrl: 'https://www.mainecounties.org/2026.pdf', readOn: '2026-12-23' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.seat,
        r.role,
        r.holder?.full ?? null,
        r.unitSite,
      ]),
    ).toEqual([
      ['Aroostook County', null, null, null, null, 'https://www.aroostook.me.us/'],
      ['Aroostook County', 'County Commissioner', 'District 1', null, 'Jordan K. Mercer', null],
      ['Aroostook County', 'County Commissioner', 'District 2', 'Chair', 'Casey R. Vance', null],
      ['Aroostook County', 'County Treasurer', null, null, 'Avery T. Quinn', null],
      ['Aroostook County', 'District Attorney', null, null, 'Devon G. Lane', null],
      ['Aroostook County', 'Judge of Probate', null, null, 'Dana E. Brooks', null],
      ['Aroostook County', 'Register of Deeds', 'North', null, 'Jamie B. Rowan', null],
      ['Aroostook County', 'Register of Deeds', 'South', null, 'Robin C. Dale', null],
      ['Aroostook County', 'Register of Probate', null, null, 'Riley F. Hart', null],
      ['Aroostook County', 'Sheriff', null, null, 'Morgan L. Ellis', null],
      ['York County', null, null, null, null, 'https://www.yorkcountymaine.gov/'],
      ['York County', 'County Commissioner', 'District 1', 'Vice-Chair', 'Taylor H. Reed', null],
      ['York County', 'Register of Deeds', null, null, 'Quinn K. Blake', null],
      ['York County', 'Sheriff', null, null, 'Parker J. Cole', null],
    ]);
    expect(parsed?.unread).toEqual(['York County Judge of Probate | Vacant']);
  });
});
