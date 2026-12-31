import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { captureLogger } from '../../testing/capture-log.ts';
import { filingsRunContext } from '../../testing/filings.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MONROE_RESULTS_INDEX_URL,
  MONROE_VILLAGES,
  SOURCE_IDS,
  matchMonroeVillageName,
  normalizeMonroeVillageOfficeText,
  nthTuesdayOfMonth,
  nyMonroeVillagesResults,
  parseMonroeVillageLines,
  parseMonroeVillageLinks,
  parseMonroeVillageResults,
} from './ny-monroe-villages.ts';
import { ResultsFormatError } from './types.ts';

async function buildVillagePdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  let y = 750;
  for (const line of lines) {
    page.drawText(line, { x: 40, y, size: 10, font });
    y -= 14;
  }
  return new Uint8Array(await doc.save());
}

describe('ny-monroe-villages', () => {
  it('registers with expected source metadata and covers all 10 Monroe County villages', () => {
    expect(SOURCE_IDS).toEqual(['ny-monroe-villages']);
    expect(nyMonroeVillagesResults).toMatchObject({
      id: 'ny-monroe-villages',
      state: 'NY',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: 'Official',
      countyScoped: true,
      backfillListedDates: true,
    });
    expect(MONROE_VILLAGES).toEqual([
      'Brockport',
      'Churchville',
      'East Rochester',
      'Fairport',
      'Hilton',
      'Honeoye Falls',
      'Pittsford',
      'Scottsville',
      'Spencerport',
      'Webster',
    ]);
    for (const village of MONROE_VILLAGES) {
      expect(matchMonroeVillageName(`Village of ${village} Trustee`)).toBe(village);
    }
    expect(matchMonroeVillageName('E. Rochester Mayor')).toBe('East Rochester');
  });

  it('normalizes known Monroe County typos including Trustree -> Trustee', () => {
    expect(normalizeMonroeVillageOfficeText('Village of Fairport Trustree (Vote for 2)')).toBe(
      'Village of Fairport Trustee (Vote for 2)',
    );
    expect(normalizeMonroeVillageOfficeText('VILLAGE OF WEBSTER TRUSTREES')).toBe(
      'VILLAGE OF WEBSTER Trustees',
    );
    expect(normalizeMonroeVillageOfficeText('Vilage of Pittsford Mayro')).toBe(
      'Village of Pittsford Mayor',
    );
  });

  it('follows March and June village certification links back to 2012 across varying filenames', () => {
    const html = `<html><body>
      <a href="/files/boe/2012_Village_Cert.pdf">2012 March Village Election Certification</a>
      <a href="/files/boe/VillageElections-June-2016.pdf">June 2016 Brockport Village Official Results</a>
      <a href="/files/boe/VillageCertification032018.pdf">2018 Village Certification</a>
      <a href="/files/boe/2020-09-15-Village-Official.pdf">September 15, 2020 Village Election Official Canvass</a>
      <a href="/files/boe/2025-March-Village-Unofficial.pdf">2025 March Village Unofficial Results</a>
      <a href="/files/boe/2025-March-Village-Results.html">March 2025 Village Summary</a>
      <a href="/files/boe/2025-03-18_Village_Certification.pdf">March 18, 2025 Village Election Official Certification (PDF)</a>
      <a href="/files/boe/June_2025_Village_Cert.pdf">June 2025 Village Election Certification</a>
      <a href="/files/boe/2025_Primary_Official.pdf">2025 Primary Official Results</a>
      <a href="https://other.example.org/files/2025-village.pdf">Off-host 2025 Village Certification</a>
    </body></html>`;

    const links = parseMonroeVillageLinks(html, MONROE_RESULTS_INDEX_URL);
    expect(links.get(nthTuesdayOfMonth(2012, 3, 3))).toBe(
      'https://www.monroecounty.gov/files/boe/2012_Village_Cert.pdf',
    );
    expect(links.get(nthTuesdayOfMonth(2016, 6, 3))).toBe(
      'https://www.monroecounty.gov/files/boe/VillageElections-June-2016.pdf',
    );
    expect(links.get(nthTuesdayOfMonth(2018, 3, 3))).toBe(
      'https://www.monroecounty.gov/files/boe/VillageCertification032018.pdf',
    );
    expect(links.get('2020-09-15')).toBe(
      'https://www.monroecounty.gov/files/boe/2020-09-15-Village-Official.pdf',
    );
    // Certified PDF wins over summary HTML, and unofficial link is ignored.
    expect(links.get('2025-03-18')).toBe(
      'https://www.monroecounty.gov/files/boe/2025-03-18_Village_Certification.pdf',
    );
    expect(links.get('2025-06-17')).toBe(
      'https://www.monroecounty.gov/files/boe/June_2025_Village_Cert.pdf',
    );
    expect(links.size).toBe(6);
  });

  it('parses Monroe village certification PDFs, normalizes Trustree, sums NY fusion party lines, and skips ballot propositions', async () => {
    const pdf = await buildVillagePdf([
      'MONROE COUNTY BOARD OF ELECTIONS',
      'OFFICIAL CERTIFICATION OF VILLAGE ELECTIONS - MARCH 18, 2025',
      '',
      'VILLAGE OF FAIRPORT',
      'Trustree - Vote for 2',
      'DEM Avery Hollow 620',
      'WFP Avery Hollow 95',
      'REP Jordan Brook 540',
      'CON Jordan Brook 80',
      'IND Casey Vale 410',
      'Write-In 12',
      'Total Votes Cast 1,757',
      '',
      'Village of Brockport Mayor (Vote for 1)',
      'Avery Hollow (Democratic) 510',
      'Avery Hollow (Brockport First) 130',
      'Morgan Pine (Republican) 480',
      'Morgan Pine (Conservative) 90',
      'Morgan Pine (Neighbors Party) 45',
      'Write-In: Taylor Reed 7',
      'Scattering 8',
      '',
      'Village of Honeoye Falls Trustree',
      'Vote for Two',
      'Casey Vale',
      'Democratic 310',
      'Working Families 45',
      'Total 355',
      'Taylor Reed',
      'Republican 290',
      'Conservative 60',
      'Total 350',
      '',
      'Village of Pittsford Proposition 1',
      'Yes 400',
      'No 200',
    ]);

    const parsed = await parseMonroeVillageResults(pdf, '2025-03-18');
    expect(parsed.official).toBe(true);
    expect(parsed.tallies).toHaveLength(3);

    const fairport = parsed.tallies.find((t) => t.contestName === 'Village of Fairport Trustee');
    expect(fairport).toMatchObject({
      jurisdictionText: 'Monroe County',
      districtText: 'Village of Fairport',
      magnitude: 2,
      writeInTotal: 12,
      candidates: [
        { name: 'Avery Hollow', partyText: 'DEM', votes: 715, writeIn: false },
        { name: 'Casey Vale', partyText: 'IND', votes: 410, writeIn: false },
        { name: 'Jordan Brook', partyText: 'REP', votes: 620, writeIn: false },
      ],
    });

    const brockport = parsed.tallies.find((t) => t.contestName === 'Village of Brockport Mayor');
    expect(brockport).toMatchObject({
      jurisdictionText: 'Monroe County',
      districtText: 'Village of Brockport',
      magnitude: 1,
      writeInTotal: 8,
      candidates: [
        { name: 'Avery Hollow', partyText: 'DEM', votes: 640, writeIn: false },
        { name: 'Morgan Pine', partyText: 'REP', votes: 615, writeIn: false },
        { name: 'Taylor Reed', partyText: null, votes: 7, writeIn: true },
      ],
    });

    const honeoye = parsed.tallies.find(
      (t) => t.contestName === 'Village of Honeoye Falls Trustee',
    );
    expect(honeoye).toMatchObject({
      jurisdictionText: 'Monroe County',
      districtText: 'Village of Honeoye Falls',
      magnitude: 2,
      candidates: [
        { name: 'Casey Vale', partyText: 'DEM', votes: 355, writeIn: false },
        { name: 'Taylor Reed', partyText: 'REP', votes: 350, writeIn: false },
      ],
    });
  });

  it('rejects unofficial and uncertified village reports', () => {
    expect(() =>
      parseMonroeVillageLines([
        'MONROE COUNTY BOARD OF ELECTIONS',
        'UNOFFICIAL ELECTION NIGHT VILLAGE RESULTS',
        'Village of Spencerport Trustee (Vote for 2)',
        'DEM Avery Hollow 300',
      ]),
    ).toThrow(ResultsFormatError);

    expect(() =>
      parseMonroeVillageLines([
        'Village of Churchville Mayor (Vote for 1)',
        'REP Jordan Brook 250',
      ]),
    ).toThrow(ResultsFormatError);
  });

  it('returns null from listDates without throwing when the fetcher is unavailable offline', async () => {
    const bucket = createMemoryBucket();
    const captured = captureLogger();
    const noFetchCtx = filingsRunContext({
      bucket,
      now: new Date('2026-12-30T12:00:00.000Z'),
      log: captured.log,
    });
    await expect(nyMonroeVillagesResults.listDates(noFetchCtx)).resolves.toBeNull();
  });
});
