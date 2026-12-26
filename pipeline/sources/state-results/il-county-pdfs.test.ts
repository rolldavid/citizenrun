import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  EXCLUDED_IL_COUNTY_PDF_HOSTS,
  IL_OFFICIAL_COUNTY_PDFS,
  assertAllowedIlCountyPdfUrl,
  ilCountyPdfEntriesForDate,
  ilCountyPdfEntryFromStored,
  ilCountyPdfResults,
  parseIlCountyAbstractPdf,
} from './il-county-pdfs.ts';
import { ResultsFormatError } from './types.ts';

async function buildSyntheticPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  let y = 750;
  for (const line of lines) {
    page.drawText(line, { x: 40, y, size: 9, font });
    y -= 14;
  }
  return new Uint8Array(await doc.save());
}

describe('il-county-pdfs', () => {
  it('registers all verified machine-readable official county abstract URLs for April 2023 and April 2025', async () => {
    expect(await ilCountyPdfResults.listDates({} as never)).toEqual(['2023-04-04', '2025-04-01']);

    const counties2025 = ilCountyPdfEntriesForDate('2025-04-01').map((e) => e.slug);
    expect(counties2025).toEqual([
      'st-clair',
      'clinton',
      'wayne',
      'bond',
      'montgomery',
      'menard',
      'fulton',
      'jasper',
    ]);

    const counties2023 = ilCountyPdfEntriesForDate('2023-04-04').map((e) => e.slug);
    expect(counties2023).toEqual(['st-clair', 'montgomery', 'fulton']);

    expect(IL_OFFICIAL_COUNTY_PDFS).toHaveLength(11);
    for (const entry of IL_OFFICIAL_COUNTY_PDFS) {
      expect(assertAllowedIlCountyPdfUrl(entry.url)).toEqual(entry);
      expect(entry.countyFips).toMatch(/^17\d{3}$/u);
    }
  });

  it('strictly rejects Hancock PDF, Ford County, McDonough County, and unregistered URLs', () => {
    expect(Object.keys(EXCLUDED_IL_COUNTY_PDF_HOSTS).sort()).toEqual([
      'fordcounty.illinois.gov',
      'hancockcounty-il.gov',
      'mcg.mcdonough.il.us',
    ]);
    // Hancock April 2025 PDF was printed on election night (132/149 contests differ from feed).
    expect(() =>
      assertAllowedIlCountyPdfUrl(
        'https://hancockcounty-il.gov/wp-content/uploads/2025/04/Consolidated-April-1-2025-Official-Results.pdf',
      ),
    ).toThrow(ResultsFormatError);
    // Ford County refuses automated requests.
    expect(() =>
      assertAllowedIlCountyPdfUrl(
        'https://fordcounty.illinois.gov/wp-content/uploads/2025/04/2025-APRIL-1-CE-OFFICIAL-SUMMARY.pdf',
      ),
    ).toThrow(ResultsFormatError);
    // McDonough County printed 7 days after election day (inside mail-ballot window).
    expect(() =>
      assertAllowedIlCountyPdfUrl(
        'http://mcg.mcdonough.il.us/images/documents/elections/consolidated/Consolidated%20Election%202025.pdf',
      ),
    ).toThrow(ResultsFormatError);
  });

  it('parses Dominion, ES&S, and Hart official county abstract PDFs and verifies certification', async () => {
    const fulton2023 = IL_OFFICIAL_COUNTY_PDFS.find(
      (e) => e.slug === 'fulton' && e.date === '2023-04-04',
    );
    if (fulton2023 === undefined) throw new Error('missing Fulton 2023 entry');

    const pdf = await buildSyntheticPdf([
      'OFFICIAL RESULTS - Fulton County, Illinois',
      '2023 Consolidated Election',
      'Hart InterCivic Verity Cumulative Results',
      'City of Canton Mayor',
      'Vote For 1',
      'Choice Party Total',
      'Kent McDowell NP 1,412',
      'Brenda Adams NP 889',
      'Cast Votes 2,301',
      'Village of Cuba Trustees',
      'Vote For Three',
      'Choice Party Total',
      'Laura Vance NP 210',
      'David Brooks NP 195',
      'Steven Hall NP 188',
      'Martin Cole NP 92',
      'Cast Votes 685',
    ]);

    const parsed = await parseIlCountyAbstractPdf(pdf, fulton2023);
    expect(parsed.vendor).toBe('hart');
    expect(parsed.certification.certified).toBe(true);
    expect(parsed.tallies).toHaveLength(2);

    const mayor = parsed.tallies.find((t) => t.contestName === 'City of Canton Mayor');
    expect(mayor?.jurisdictionText).toBe('Fulton County');
    expect(mayor?.magnitude).toBe(1);
    expect(mayor?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Brenda Adams', 889],
      ['Kent McDowell', 1412],
    ]);

    const trustees = parsed.tallies.find((t) => t.contestName === 'Village of Cuba Trustees');
    expect(trustees?.magnitude).toBe(3);

    const stored = {
      date: '2023-04-04',
      objectKey: 'datasets/il-county-results-20230404/2023-05-01/17057-fulton-2023-04-04.pdf',
      url: fulton2023.url,
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2023-05-01T12:00:00.000Z',
    };
    expect(ilCountyPdfEntryFromStored(stored)?.county).toBe('Fulton County');
    expect(await ilCountyPdfResults.certifiedStored?.(stored, pdf)).toBe(true);
  });

  it('rejects any county PDF stamped UNOFFICIAL even on a registered URL', async () => {
    const bond2025 = IL_OFFICIAL_COUNTY_PDFS.find((e) => e.slug === 'bond');
    if (bond2025 === undefined) throw new Error('missing Bond 2025 entry');

    const unofficialPdf = await buildSyntheticPdf([
      'UNOFFICIAL SUMMARY REPORT - Bond County, Illinois',
      '2025 Consolidated Election',
      'City of Greenville Mayor',
      'Vote For 1',
      'George Barber 610',
      'Total Votes Cast 610',
    ]);

    const stored = {
      date: '2025-04-01',
      objectKey: 'datasets/il-county-results-20250401/2025-04-02/17005-bond-2025-04-01.pdf',
      url: bond2025.url,
      sha256: 'b'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2025-04-02T03:00:00.000Z',
    };

    await expect(ilCountyPdfResults.parseStored?.(stored, unofficialPdf)).rejects.toThrow(
      ResultsFormatError,
    );
    expect(await ilCountyPdfResults.certifiedStored?.(stored, unofficialPdf)).toBe(false);
  });
});
