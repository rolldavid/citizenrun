import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  MI_PARTY_BATCH15_SOURCES,
  SOURCE_IDS,
  extractJacksonPdfLink,
  extractLenaweePdfLink,
  extractMontcalmXlsxLinks,
  extractMuskegonPdfLink,
  extractStClairPdfLinks,
  extractWaynePdfLinks,
  miPartyBatch15Period,
  parseDominionDelegatePages,
  parseMontcalmDelegateWorkbook,
  parseMuskegonDelegatePages,
  parseStClairDelegatePages,
  parseWayneDelegatePages,
} from './mi-party-batch15.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

describe('mi-party-batch15', () => {
  it('declares 12 distinct MI delegate sources and validates the 2026-2028 term window', () => {
    expect(SOURCE_IDS).toHaveLength(12);
    expect(MI_PARTY_BATCH15_SOURCES).toHaveLength(12);
    expect(new Set(MI_PARTY_BATCH15_SOURCES.map((s) => s.key)).size).toBe(12);
    expect(miPartyBatch15Period('2026-12-23')).toBe(true);
    expect(miPartyBatch15Period('2026-08-14')).toBe(false);
    expect(miPartyBatch15Period('2028-09-01')).toBe(false);
  });

  it('extracts official PDF and XLSX links from county clerk pages', () => {
    const wayneHtml = `
      <a href="/files/assets/mainsite/v/1/clerk/documents/elections/official-elected-delegates-dem-080426-1.pdf">Official Democratic Precinct Delegate Results (PDF)</a>
      <a href="/files/assets/mainsite/v/1/clerk/documents/official-elected-delegates-rep-080426update.pdf">Official Republican Precinct Delegate Results (PDF)</a>
    `;
    expect(extractWaynePdfLinks(wayneHtml)).toEqual({
      democratic:
        'https://www.waynecountymi.gov/files/assets/mainsite/v/1/clerk/documents/elections/official-elected-delegates-dem-080426-1.pdf',
      republican:
        'https://www.waynecountymi.gov/files/assets/mainsite/v/1/clerk/documents/official-elected-delegates-rep-080426update.pdf',
    });

    const stClairHtml = `
      <a href="/Public/File/2026_elected_precinct_delegates_democrats_pdf">2026 Elected Precinct Delegates - Democrats</a>
      <a href="/Public/File/2026_elected_precinct_delegates_republicans_pdf">2026 Elected Precinct Delegates - Republicans</a>
    `;
    expect(extractStClairPdfLinks(stClairHtml)).toEqual({
      democratic:
        'https://stclaircountyclerk.org/Public/File/2026_elected_precinct_delegates_democrats_pdf',
      republican:
        'https://stclaircountyclerk.org/Public/File/2026_elected_precinct_delegates_republicans_pdf',
    });

    const montcalmHtml = `
      <a href="/DocumentCenter/View/6184">Elected Democratic Precinct Delegates</a>
      <a href="/DocumentCenter/View/6181">Elected Republican Precinct Delegates</a>
    `;
    expect(extractMontcalmXlsxLinks(montcalmHtml)).toEqual({
      democratic: 'https://www.montcalm.us/DocumentCenter/View/6184',
      republican: 'https://www.montcalm.us/DocumentCenter/View/6181',
    });

    const jacksonHtml = `<a href="/DocumentCenter/View/23908/August-4-2026-Official-Election-Summary-Report">August 4, 2026 Official Election Summary Report</a>`;
    expect(extractJacksonPdfLink(jacksonHtml)).toBe(
      'https://www.mijackson.org/DocumentCenter/View/23908/August-4-2026-Official-Election-Summary-Report',
    );

    const muskegonHtml = `<a href="/DocumentCenter/View/22407/2026-08-04_Cumulative_Results"></a>`;
    expect(extractMuskegonPdfLink(muskegonHtml)).toBe(
      'https://co.muskegon.mi.us/DocumentCenter/View/22407/2026-08-04_Cumulative_Results',
    );

    const lenaweeHtml = `<a href="/app/download/14996536830/OFFICIAL_ElectionSummaryReportRPT.pdf?t=1">Download</a>`;
    expect(extractLenaweePdfLink(lenaweeHtml)).toBe(
      'https://www.electionlenawee.com/app/download/14996536830/OFFICIAL_ElectionSummaryReportRPT.pdf?t=1',
    );
  });

  it('parses Wayne County elected rows only and drops street addresses by x-coordinate', () => {
    const page: PdfItem[] = [
      item(5, 592, 'OFFICE OF THE WAYNE COUNTY CLERK'),
      item(389, 592, 'AUGUST 4, 2026 PRIMARY ELECTION'),
      item(779, 592, 'DEMOCRATIC PRECINCT DELEGATES'),
      item(6, 523, 'JURISDICTION'),
      item(156, 523, 'DISTRICT'),
      item(208, 523, 'PCT.'),
      item(249, 523, 'FOR'),
      item(289, 523, 'W/I'),
      item(387, 523, 'NAME'),
      item(563, 523, 'ADDRESS'),
      item(724, 523, 'CITY'),
      item(794, 523, 'STATE'),
      item(842, 523, 'ZIP'),
      item(879, 523, 'VOTES'),
      item(924, 523, 'ELECTED'),
      item(6, 496, 'SAMPLE CITY'),
      item(172, 496, '13'),
      item(216, 496, '1'),
      item(257, 496, '2'),
      item(314, 496, 'Jordan A. Rivera'),
      item(493, 496, '101 Maple St.'),
      item(714, 496, 'Sample City'),
      item(803, 496, 'MI'),
      item(837, 496, '48101'),
      item(888, 496, '215'),
      item(942, 496, 'E'),
      // Not elected row must be skipped
      item(172, 482, '13'),
      item(216, 482, '1'),
      item(257, 482, '2'),
      item(314, 482, 'Morgan B. Ellis'),
      item(493, 482, '202 Cedar Ave.'),
      item(714, 482, 'Sample City'),
      item(803, 482, 'MI'),
      item(837, 482, '48101'),
      item(888, 482, '90'),
      item(938, 482, 'NE'),
      // Vacant row
      item(172, 468, '13'),
      item(216, 468, '2'),
      item(257, 468, '2'),
      item(4, 53, '8/14/2026'),
    ];
    const res = parseWayneDelegatePages({
      pages: [page],
      party: 'democratic',
      bodyPage: 'https://www.waynecountymi.gov/files/assets/sample.pdf',
      day: '2026-12-23',
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(1);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows[0]?.holder?.full).toBe('Jordan A. Rivera');
    expect(res.rows[0]?.seat).toBe('Sample City Precinct 1');
    expect(res.rows[0]?.asOf).toBe('2026-08-14');
    expect(res.rows[0]?.quote).not.toContain('Maple');
  });

  it('parses St. Clair County PDF by x-coordinate while dropping addresses', () => {
    const page: PdfItem[] = [
      item(3, 547, 'First Name'),
      item(120, 547, 'Last Name'),
      item(265, 547, 'Street Address'),
      item(396, 547, 'City, State, Zip'),
      item(541, 547, 'Jurisdiction'),
      item(658, 547, 'Pct'),
      item(3, 532, 'Taylor M.'),
      item(120, 532, 'Keller'),
      item(265, 532, '555 Oak Blvd'),
      item(396, 532, 'Port Huron, MI 48060'),
      item(541, 532, 'Sample Township'),
      item(681, 532, '2'),
    ];
    const res = parseStClairDelegatePages({
      pages: [page],
      party: 'republican',
      bodyPage: 'https://stclaircountyclerk.org/Public/File/sample',
      day: '2026-12-23',
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(1);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows[0]?.holder?.full).toBe('Taylor M. Keller');
    expect(res.rows[0]?.seat).toBe('Sample Township Precinct 2');
    expect(res.rows[0]?.quote).not.toContain('555 Oak');
  });

  it('parses Montcalm County XLSX while skipping ex-officio rows and dropping contact columns', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    ws.addRow([
      null,
      'Allotment',
      'First Name',
      'Middle',
      'Last Name',
      'Address',
      'City',
      'State',
      'Zip',
      'Phone',
      'Email',
    ]);
    ws.addRow([
      'MAPLE TWP',
      2,
      'Avery',
      'J.',
      'Coleman',
      '123 Pine Rd',
      'Stanton',
      'MI',
      48888,
      '989-555-0101',
      'avery@example.invalid',
    ]);
    ws.addRow([
      'State Senate',
      null,
      'Casey',
      null,
      'Nominee',
      '456 Elm Rd',
      'Stanton',
      'MI',
      48888,
      '989-555-0102',
      'casey@example.invalid',
    ]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const res = await parseMontcalmDelegateWorkbook({
      buffer: buf,
      party: 'republican',
      bodyPage: 'https://www.montcalm.us/DocumentCenter/View/6181',
      day: '2026-12-23',
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(1);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows[0]?.holder?.full).toBe('Avery J. Coleman');
    expect(res.rows[0]?.seat).toBe('Maple Twp Precinct 1');
    expect(res.rows[0]?.quote).not.toContain('example.invalid');
  });

  it('parses Dominion Election Summary PDFs (Jackson / Lenawee) with tie and write-in guards', () => {
    const page: PdfItem[] = [
      item(20, 763, 'Page: 1 of 5'),
      item(515, 763, '8/11/2026 3:00:00 PM'),
      item(20, 745, 'Jackson County, Michigan'),
      item(20, 730, 'Precincts Reported: 56 of 56 (100.00%)'),
      item(20, 700, 'Delegate to County Convention for Cedar Township, Precinct 1'),
      item(20, 685, '(DEM) (Vote for 1)'),
      item(20, 670, 'DEM'),
      item(20, 655, 'Precincts Reported: 1 of 1 (100.00%)'),
      item(20, 635, 'Candidate'),
      item(414, 635, 'Total'),
      item(20, 620, 'Robin L. Hayes'),
      item(414, 620, '142'),
      item(20, 605, 'Write-in'),
      item(414, 605, '4'),
      item(20, 590, 'Total Votes'),
      item(414, 590, '146'),
      // Tied contest must be omitted
      item(
        20,
        550,
        'Delegate to County Convention for Cedar Township, Precinct 2 (DEM) (Vote for 1)',
      ),
      item(20, 535, 'Precincts Reported: 1 of 1 (100.00%)'),
      item(20, 520, 'Candidate'),
      item(414, 520, 'Total'),
      item(20, 505, 'Alex P. Grant'),
      item(414, 505, '50'),
      item(20, 490, 'Jamie R. Brooks'),
      item(414, 490, '50'),
      item(20, 475, 'Total Votes'),
      item(414, 475, '100'),
    ];
    const res = parseDominionDelegatePages({
      pages: [page],
      county: 'Jackson',
      key: 'mi-jackson-democratic-delegates',
      sourceUrl: 'https://www.mijackson.org/1798/Election-Results-Archive',
      party: 'democratic',
      bodyPage: 'https://www.mijackson.org/DocumentCenter/View/23908/sample',
      day: '2026-12-23',
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]?.holder?.full).toBe('Robin L. Hayes');
    expect(res.rows[0]?.seat).toBe('Cedar Township Precinct 1');
  });

  it('parses Muskegon County ElectionWare Cumulative Results PDF', () => {
    const page: PdfItem[] = [
      item(22, 581, 'Cumulative Results'),
      item(329, 581, 'Muskegon County, Michigan'),
      item(700, 581, 'Official Results'),
      item(701, 516, '52 of 52 = 100.00%'),
      item(376, 508, '8/4/2026'),
      item(20, 491, 'Run Date'),
      item(125, 491, '08/11/2026'),
      item(
        20,
        319,
        'Pine Twp Pct 2 Delegate to County Convention - Democratic Party - Vote for not more than 2',
      ),
      item(20, 296, 'Choice'),
      item(657, 296, 'Total'),
      item(20, 275, 'Samira N. Patel'),
      item(628, 275, '195'),
      item(653, 275, '65.00%'),
      item(20, 260, 'Devon K. Shaw'),
      item(628, 260, '105'),
      item(653, 260, '35.00%'),
      item(170, 245, 'Cast Votes:'),
      item(628, 245, '300'),
    ];
    const res = parseMuskegonDelegatePages({
      pages: [page],
      party: 'democratic',
      bodyPage: 'https://co.muskegon.mi.us/DocumentCenter/View/22407/sample',
      day: '2026-12-23',
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(2);
    expect(res.rows.map((r) => r.holder?.full)).toEqual(['Samira N. Patel', 'Devon K. Shaw']);
    expect(res.rows[0]?.seat).toBe('Pine Twp Precinct 2');
    expect(res.rows[0]?.asOf).toBe('2026-08-11');
  });
});
