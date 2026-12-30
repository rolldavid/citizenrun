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
  parseIlCountyCsv,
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
  it('registers all verified official county result URLs from data/county-result-files.yaml for April 2023 and April 2025', async () => {
    expect(await ilCountyPdfResults.listDates({} as never)).toEqual(['2023-04-04', '2025-04-01']);

    const machine2025 = ilCountyPdfEntriesForDate('2025-04-01').map((e) => e.slug);
    expect(machine2025).toEqual([
      'st-clair',
      'clinton',
      'wayne',
      'menard',
      'fulton',
      'jasper',
      'mclean',
      'iroquois',
      'lee',
      'jackson',
      'white',
      'richland',
      'douglas',
      'logan',
      'vermilion',
    ]);
    const all2025 = ilCountyPdfEntriesForDate('2025-04-01', { includeScans: true }).map(
      (e) => e.slug,
    );
    expect(all2025).toContain('crawford');
    expect(all2025).toContain('jo-daviess');
    expect(all2025).toContain('effingham');

    const machine2023 = ilCountyPdfEntriesForDate('2023-04-04').map((e) => e.slug);
    expect(machine2023).toEqual([
      'st-clair',
      'fulton',
      'jasper',
      'lee',
      'douglas',
      'logan',
      'vermilion',
      'stephenson',
      'lasalle',
      'adams',
    ]);
    const all2023 = ilCountyPdfEntriesForDate('2023-04-04', { includeScans: true }).map(
      (e) => e.slug,
    );
    expect(all2023).toContain('effingham');
    expect(all2023).toContain('stark');

    expect(IL_OFFICIAL_COUNTY_PDFS).toHaveLength(30);
    for (const entry of IL_OFFICIAL_COUNTY_PDFS) {
      expect(assertAllowedIlCountyPdfUrl(entry.url)).toEqual(entry);
      expect(entry.countyFips).toMatch(/^17\d{3}$/u);
    }
  });

  it('parses McLean County CSV exports and two-column Dominion county PDFs cleanly', async () => {
    const mcleanEntry = IL_OFFICIAL_COUNTY_PDFS.find(
      (e) => e.slug === 'mclean' && e.date === '2025-04-01',
    );
    expect(mcleanEntry).toBeDefined();
    if (mcleanEntry === undefined) return;

    const csv = [
      'Contest,Candidate,Party,Vote For,Votes',
      'Town of Normal Mayor,Chris Koos,NP,1,4210',
      'Town of Normal Mayor,Kathleen Lorenz,NP,1,3890',
      'Town of Normal Mayor,TotalVotes,,1,8100',
      'Bloomington Public Library District Trustee,Nora Grant,NP,2,1950',
      'Bloomington Public Library District Trustee,Paul Davis,NP,2,1740',
      'School Tax Referendum,YES,,1,2000',
      'School Tax Referendum,NO,,1,1500',
    ].join('\n');

    const csvTallies = parseIlCountyCsv(csv, mcleanEntry);
    expect(csvTallies).toHaveLength(2);
    const lib = csvTallies.find((t) => t.contestName.includes('Library'));
    expect(lib?.magnitude).toBe(2);
    expect(lib?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Nora Grant', 1950],
      ['Paul Davis', 1740],
    ]);

    const loganEntry = IL_OFFICIAL_COUNTY_PDFS.find(
      (e) => e.slug === 'logan' && e.date === '2025-04-01',
    );
    expect(loganEntry?.columns).toEqual([0, 306]);
    if (loganEntry === undefined) return;

    // Build a synthetic two-column Dominion summary PDF (left: Park, right: Library)
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([612, 792]);
    const leftLines = [
      'FINAL RESULTS - Logan County, Illinois',
      'Lincoln Park District Commissioner',
      'Vote For 2',
      'Alice Grant 412 55.0%',
      'Brian Cole 337 45.0%',
      'Total Votes Cast 749',
    ];
    const rightLines = [
      '2025 Consolidated Election',
      'Lincoln Public Library District Trustee',
      'Vote For 1',
      'Clara Reed 510 60.0%',
      'David Park 340 40.0%',
      'Total Votes Cast 850',
    ];
    leftLines.forEach((line, i) => {
      page.drawText(line, { x: 30, y: 740 - i * 14, size: 8, font });
    });
    rightLines.forEach((line, i) => {
      page.drawText(line, { x: 330, y: 740 - i * 14, size: 8, font });
    });
    const twoColBytes = new Uint8Array(await doc.save());

    const parsed = await parseIlCountyAbstractPdf(twoColBytes, loganEntry);
    expect(parsed.tallies).toHaveLength(2);
    const park = parsed.tallies.find((t) => t.contestName.includes('Park'));
    expect(park?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Alice Grant', 412],
      ['Brian Cole', 337],
    ]);
    const library = parsed.tallies.find((t) => t.contestName.includes('Library'));
    expect(library?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Clara Reed', 510],
      ['David Park', 340],
    ]);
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
    const clinton2025 = IL_OFFICIAL_COUNTY_PDFS.find((e) => e.slug === 'clinton');
    if (clinton2025 === undefined) throw new Error('missing Clinton 2025 entry');

    const unofficialPdf = await buildSyntheticPdf([
      'UNOFFICIAL SUMMARY REPORT - Clinton County, Illinois',
      '2025 Consolidated Election',
      'City of Carlyle Mayor',
      'Vote For 1',
      'George Barber 610',
      'Total Votes Cast 610',
    ]);

    const stored = {
      date: '2025-04-01',
      objectKey: 'datasets/il-county-results-20250401/2025-04-02/17027-clinton-2025-04-01.pdf',
      url: clinton2025.url,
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
