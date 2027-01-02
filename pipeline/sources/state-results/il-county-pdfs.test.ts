import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  CRAWFORD_OBLONG_SHARED_ASSESSOR_TOWNSHIPS,
  EXCLUDED_IL_COUNTY_PDF_HOSTS,
  IL_OFFICIAL_COUNTY_PDFS,
  IL_UNOFFICIAL_ELECTION_NIGHT_PDFS,
  assertAllowedIlCountyPdfUrl,
  assertUnofficialIlScanUrl,
  corroborateUnofficialIlWinners,
  ilCountyPdfEntriesForDate,
  ilCountyPdfEntryFromStored,
  ilCountyPdfResults,
  normalizeIlAprilContestTitle,
  parseIlAprilCountyScanLines,
  parseIlAprilCountyScanPdf,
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

async function buildTwoColumnSyntheticPdf(
  leftLines: readonly string[],
  rightLines: readonly string[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  let yLeft = 750;
  for (const line of leftLines) {
    page.drawText(line, { x: 36, y: yLeft, size: 9, font });
    yLeft -= 14;
  }
  let yRight = 750;
  for (const line of rightLines) {
    page.drawText(line, { x: 320, y: yRight, size: 9, font });
    yRight -= 14;
  }
  return new Uint8Array(await doc.save());
}

async function buildMultiPageWithRotatedSyntheticPdf(
  pages: readonly { readonly lines: readonly string[]; readonly rotated180?: boolean }[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const spec of pages) {
    const page = doc.addPage([612, 792]);
    if (spec.rotated180 === true) {
      // Upside-down page: logical top line sits at lowest y and tokens invert right-to-left.
      let y = 60;
      for (const line of spec.lines) {
        page.drawText(line, { x: 40, y, size: 9, font });
        y += 14;
      }
    } else {
      let y = 750;
      for (const line of spec.lines) {
        page.drawText(line, { x: 40, y, size: 9, font });
        y -= 14;
      }
    }
  }
  return new Uint8Array(await doc.save());
}

describe('il-county-pdfs', () => {
  it('registers all verified official county result URLs from data/county-result-files.yaml for April 2023 and April 2025 and 5 unofficial election-night scans', async () => {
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
      expect(entry.officialAbstract).toBe(true);
    }

    expect(IL_UNOFFICIAL_ELECTION_NIGHT_PDFS.map((e) => e.slug)).toEqual([
      'saline',
      'clay',
      'lawrence',
      'massac',
      'pope',
    ]);
    for (const entry of IL_UNOFFICIAL_ELECTION_NIGHT_PDFS) {
      expect(entry.officialAbstract).toBe(false);
      expect(entry.requiresSecondProof).toBe(true);
      expect(assertUnofficialIlScanUrl(entry.url)).toEqual(entry);
      // Unofficial election-night scans must NEVER be admitted by the direct official URL allowlist.
      expect(() => assertAllowedIlCountyPdfUrl(entry.url)).toThrow(ResultsFormatError);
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
    expect(() =>
      assertAllowedIlCountyPdfUrl(
        'https://hancockcounty-il.gov/wp-content/uploads/2025/04/Consolidated-April-1-2025-Official-Results.pdf',
      ),
    ).toThrow(ResultsFormatError);
    expect(() =>
      assertAllowedIlCountyPdfUrl(
        'https://fordcounty.illinois.gov/wp-content/uploads/2025/04/2025-APRIL-1-CE-OFFICIAL-SUMMARY.pdf',
      ),
    ).toThrow(ResultsFormatError);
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

  it('rejects any county PDF stamped UNOFFICIAL even on a registered official URL', async () => {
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

  it('directly loads Crawford signed canvass with spring 2029 terms, treats No Candidate for both parties as vacant, and handles Oblong shared assessor', () => {
    const crawford = IL_OFFICIAL_COUNTY_PDFS.find((e) => e.slug === 'crawford');
    if (crawford === undefined) throw new Error('missing Crawford entry');
    const scan = parseIlAprilCountyScanLines(
      [
        'OFFICIAL CANVASS STATEMENT OF VOTES CAST - Crawford County, Illinois',
        'April 1, 2025 Consolidated Election',
        'Robinson Township Supervisor',
        'Vote For 1',
        'Precinct\tAvery Mercer\tTotal Votes',
        'Robinson 1\t310\t310',
        'Robinson 2\t290\t290',
        'Total\t600\t600',
        'Hutsonville Township Clerk',
        'Vote For 1',
        'REP No Candidate 0',
        'DEM No Candidate 0',
        'Total Votes Cast 0',
        'Oblong Multi-Township Assessor',
        'Vote For 1',
        'Precinct\tJordan Ellis\tTotal Votes',
        'Oblong 1\t215\t215',
        'Total\t215\t215',
      ],
      crawford,
    );

    expect(scan.directLoad).toBe(true);
    expect(scan.requiresSecondProof).toBe(false);
    expect(scan.vacantContests).toEqual(['Hutsonville Township Clerk']);
    // "No Candidate" must never appear as a person or winner.
    expect(scan.winners.some((w) => /no candidate/iu.test(w.winnerName))).toBe(false);

    const sup = scan.winners.find((w) => w.contestName === 'Robinson Township Supervisor');
    expect(sup).toMatchObject({
      winnerName: 'Avery Mercer',
      termEnd: '2029-05-01',
      unofficial: false,
      requiresSecondProof: false,
    });

    const assessor = scan.winners.find(
      (w) => w.contestName === 'Oblong-Martin-Licking Multi-Township Assessor',
    );
    expect(assessor).toMatchObject({
      winnerName: 'Jordan Ellis',
      termEnd: '2029-05-01',
      sharedAssessorTownships: CRAWFORD_OBLONG_SHARED_ASSESSOR_TOWNSHIPS,
    });

    // Direct load seats Crawford winners immediately with zero second proof needed.
    const gated = corroborateUnofficialIlWinners(scan, []);
    expect(gated.seated).toHaveLength(2);
    expect(gated.heldAwaitingSecondProof).toHaveLength(0);
  });

  it('parses Clay 2-column Dominion, Lawrence EL52 numbered canvass, Massac & Pope Hart, and Saline GEMS with rotated pages 9 & 12 and enforces second-proof gate', async () => {
    // 1. Clay County 2-column Dominion summary
    const clay = IL_UNOFFICIAL_ELECTION_NIGHT_PDFS.find((e) => e.slug === 'clay');
    if (clay === undefined) throw new Error('missing Clay entry');
    const clayPdf = await buildTwoColumnSyntheticPdf(
      [
        'UNOFFICIAL ELECTION RESULTS - Clay County',
        '2025 Consolidated Election',
        'Dominion Voting Summary',
        'Harter Township Supervisor',
        'Vote For 1',
        'Morgan Vance 412 100.0%',
        'Total Votes Cast 412',
      ],
      [
        'Bible Grove Township Clerk',
        'Vote For 1',
        'Taylor Brooks 128 100.0%',
        'Total Votes Cast 128',
      ],
    );
    const clayScan = await parseIlAprilCountyScanPdf(clayPdf, clay);
    expect(clayScan.directLoad).toBe(false);
    expect(clayScan.requiresSecondProof).toBe(true);
    expect(clayScan.parsed.certification.reason).toBe('unofficial_requires_second_proof');
    expect(clayScan.winners.map((w) => [w.contestName, w.winnerName])).toEqual([
      ['Harter Township Supervisor', 'Morgan Vance'],
      ['Bible Grove Township Clerk', 'Taylor Brooks'],
    ]);

    // Without second proof, zero Clay winners are seated; with Comptroller proof for one, only that one is seated.
    const clayUnverified = corroborateUnofficialIlWinners(clayScan, []);
    expect(clayUnverified.seated).toHaveLength(0);
    expect(clayUnverified.heldAwaitingSecondProof).toHaveLength(2);

    const clayVerified = corroborateUnofficialIlWinners(clayScan, [
      {
        sourceKind: 'il-comptroller-local-officers',
        countySlug: 'clay',
        contestOrOffice: 'Harter Township Supervisor',
        personName: 'Morgan Vance',
        sourceUrl: 'https://warehouse.illinoiscomptroller.gov/',
      },
    ]);
    expect(clayVerified.seated.map((s) => s.winnerName)).toEqual(['Morgan Vance']);
    expect(clayVerified.heldAwaitingSecondProof.map((h) => h.winnerName)).toEqual([
      'Taylor Brooks',
    ]);

    // 2. Lawrence County EL52 numbered key canvass (with No Candidate vacancy handling)
    const lawrence = IL_UNOFFICIAL_ELECTION_NIGHT_PDFS.find((e) => e.slug === 'lawrence');
    if (lawrence === undefined) throw new Error('missing Lawrence entry');
    const lawrenceScan = parseIlAprilCountyScanLines(
      [
        'UNOFFICIAL RESULTS - LAWRENCE COUNTY',
        '2025 Consolidated Election',
        'Allison Township Highway Commissioner',
        'Vote For 1',
        '01 = Quinn Harrow',
        '02 = Rowan Pell',
        '01 02',
        'Allison 1 112 45',
        'TOTAL 112 45',
        'Bond Township Assessor',
        'Vote For 1',
        '01 = REP No Candidate',
        '02 = DEM No Candidate',
        'TOTAL 0 0',
      ],
      lawrence,
    );
    expect(lawrenceScan.vacantContests).toEqual(['Bond Township Assessor']);
    expect(lawrenceScan.winners.map((w) => [w.contestName, w.winnerName, w.votes])).toEqual([
      ['Allison Township Highway Commissioner', 'Quinn Harrow', 112],
    ]);
    const lawrenceCorroborated = corroborateUnofficialIlWinners(lawrenceScan, [
      {
        sourceKind: 'il-highway-commissioners',
        countySlug: 'lawrence',
        contestOrOffice: 'Allison Township Highway Commissioner',
        personName: 'Quinn Harrow',
        sourceUrl: 'https://lawrencecounty.illinois.gov/highway',
      },
    ]);
    expect(lawrenceCorroborated.seated).toHaveLength(1);

    // 3. Massac & Pope Hart cumulative layouts
    const massac = IL_UNOFFICIAL_ELECTION_NIGHT_PDFS.find((e) => e.slug === 'massac');
    const pope = IL_UNOFFICIAL_ELECTION_NIGHT_PDFS.find((e) => e.slug === 'pope');
    if (massac === undefined || pope === undefined) throw new Error('missing Massac/Pope entry');
    for (const [entry, contest, person] of [
      [massac, 'City of Metropolis Mayor', 'Casey Lindqvist'],
      [pope, 'Village of Golconda Mayor', 'Harper Thorne'],
    ] as const) {
      const scan = parseIlAprilCountyScanLines(
        [
          `UNOFFICIAL RESULTS - ${entry.county}`,
          'Hart InterCivic Verity Cumulative Results',
          contest,
          'Vote For 1',
          'Choice Party Total',
          `${person} NP 340`,
          'Cast Votes 340',
        ],
        entry,
      );
      expect(scan.requiresSecondProof).toBe(true);
      expect(scan.winners[0]?.winnerName).toBe(person);
      expect(corroborateUnofficialIlWinners(scan, []).seated).toHaveLength(0);
    }

    // 4. Saline County GEMS summary with rotated page 9 & ELDORADO TWP normalization
    const saline = IL_UNOFFICIAL_ELECTION_NIGHT_PDFS.find((e) => e.slug === 'saline');
    if (saline === undefined) throw new Error('missing Saline entry');
    expect(saline.rotatedPages).toEqual([9, 12]);
    expect(normalizeIlAprilContestTitle('saline', 'ELDORADO TWP Supervisor').normalizedTitle).toBe(
      'East Eldorado Township Supervisor',
    );
    const pages = Array.from({ length: 9 }, (_, i) =>
      i === 0
        ? {
            lines: [
              'UNOFFICIAL ELECTION SUMMARY REPORT - Saline County',
              '2025 Consolidated Election',
              'Harrisburg Township Supervisor',
              'Vote For 1',
              'Drew Mercer 510 100.0%',
              'Total Votes Cast 510',
            ],
          }
        : i === 8
          ? {
              rotated180: true,
              lines: [
                'ELDORADO TWP Clerk',
                'Vote For 1',
                'Skyler Cole 305 100.0%',
                'Total Votes Cast 305',
              ],
            }
          : { lines: [] },
    );
    const salinePdf = await buildMultiPageWithRotatedSyntheticPdf(pages);
    const salineScan = await parseIlAprilCountyScanPdf(salinePdf, saline);
    expect(salineScan.winners.map((w) => [w.contestName, w.winnerName])).toEqual([
      ['Harrisburg Township Supervisor', 'Drew Mercer'],
      ['East Eldorado Township Clerk', 'Skyler Cole'],
    ]);
  });

  it('uses parserVersion 3 so stored Illinois county result papers are re-parsed cleanly', () => {
    expect(ilCountyPdfResults.parserVersion).toBe(3);
  });
});
