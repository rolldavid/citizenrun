import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  MO_ARCHIVE_URL,
  MO_CERTIFIED_LABEL,
  SOURCE,
  SOURCE_IDS,
  moElections,
  parseEnglishDate,
  parseMoPdf,
} from './mo.ts';
import { ResultsFormatError } from './types.ts';

async function buildPdf(rows: readonly (readonly [number, string])[][]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  rows.forEach((cells, rowIdx) => {
    const y = 740 - rowIdx * 16;
    for (const [x, text] of cells) {
      page.drawText(text, { x, y, size: 9, font });
    }
  });
  return doc.save();
}

const SYNTHETIC_ARCHIVE_HTML = `<!DOCTYPE html>
<html>
<body>
<ul>
  <li>General Election - November 3, 2026
    <ul>
      <li><a href="https://www.sos.mo.gov/CMSImages/ElectionResultsStatistics/ActualResults-November32026.pdf">Results by County</a></li>
    </ul>
  </li>
  <li>General Election - November 5, 2024
    <ul>
      <li><a href="https://www.sos.mo.gov/CMSImages/ElectionResultsStatistics/2024GeneralElection.pdf">Grand Totals</a></li>
      <li><a href="https://www.sos.mo.gov/CMSImages/ElectionResultsStatistics/ActualResults-November52024.pdf">Results by County</a></li>
    </ul>
  </li>
  <li>General Election - November 8, 2016
    <ul>
      <li><a href="https://www.sos.mo.gov/CMSImages/ElectionResultsStatistics/2016GeneralElection.pdf">Grand Totals</a></li>
    </ul>
  </li>
</ul>
</body>
</html>`;

describe('mo-sos-results', () => {
  it('registers as an active certified source matching sources.yaml', async () => {
    expect(SOURCE_IDS).toEqual(['mo-sos-results']);
    const entry = (await loadSources()).find((s) => s.id === SOURCE.id);
    expect(entry).toMatchObject({
      state: 'MO',
      results_host: true,
      certified_label: MO_CERTIFIED_LABEL,
    });
    expect(entry?.hosts).toContain('www.sos.mo.gov');
    expect(SOURCE).toMatchObject({
      id: 'mo-sos-results',
      state: 'MO',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: MO_CERTIFIED_LABEL,
      parserVersion: 2,
    });
  });

  it('parses election dates and prefers Grand Totals over Results by County', () => {
    expect(parseEnglishDate('General Election - November 5, 2024')).toBe('2024-11-05');
    expect(parseEnglishDate('No date here')).toBeNull();
    const list = moElections(SYNTHETIC_ARCHIVE_HTML, MO_ARCHIVE_URL);
    expect(list).toEqual([
      {
        date: '2024-11-05',
        label: 'General Election - November 5, 2024',
        pdfUrl:
          'https://www.sos.mo.gov/CMSImages/ElectionResultsStatistics/2024GeneralElection.pdf',
      },
      {
        date: '2026-11-03',
        label: 'General Election - November 3, 2026',
        pdfUrl:
          'https://www.sos.mo.gov/CMSImages/ElectionResultsStatistics/ActualResults-November32026.pdf',
      },
    ]);
  });

  it('parses the Grand Totals PDF layout including write-ins, retentions, and primaries', async () => {
    const generalPdf = await buildPdf([
      [[40, 'Election Results']],
      [[40, 'Official Election Returns']],
      [[40, 'State of Missouri - General Election, November 05, 2024']],
      [
        [40, 'Office/Candidate Name/Ballot Issue'],
        [274, 'Party'],
        [394, 'Votes'],
        [443, '% of Votes'],
      ],
      [
        [50, 'U.S. Senator'],
        [341, '(3572 of 3572 Precincts Reported)'],
      ],
      [
        [55, 'Candidate Alpha'],
        [261, 'Republican'],
        [376, '1,650,000'],
        [462, '55.5%'],
      ],
      [
        [55, 'Candidate Beta'],
        [261, 'Democratic'],
        [376, '1,240,000'],
        [462, '41.7%'],
      ],
      [
        [55, 'Writein Gamma'],
        [269, 'Write-in'],
        [410, '25'],
        [468, '0.0%'],
      ],
      [
        [260, 'Total Votes'],
        [376, '2,890,025'],
      ],
      [
        [50, 'Missouri Supreme Court'],
        [341, '(3572 of 3572 Precincts Reported)'],
      ],
      [
        [55, 'Judge Delta'],
        [264, 'Yes Votes'],
        [376, '1,600,000'],
        [462, '63.0%'],
      ],
      [
        [266, 'No Votes'],
        [385, '940,000'],
        [462, '37.0%'],
      ],
      [
        [260, 'Total Votes'],
        [376, '2,540,000'],
      ],
    ]);
    const tallies = await parseMoPdf(generalPdf);
    expect(tallies).toEqual([
      {
        contestName: 'Missouri Supreme Court - Judge Delta',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: 'State of Missouri - General Election, November 05, 2024',
        magnitude: null,
        candidates: [
          { name: 'NO', partyText: null, votes: 940000, writeIn: false },
          { name: 'YES', partyText: null, votes: 1600000, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        contestName: 'U.S. Senator',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: 'State of Missouri - General Election, November 05, 2024',
        magnitude: null,
        candidates: [
          { name: 'Candidate Alpha', partyText: 'Republican', votes: 1650000, writeIn: false },
          { name: 'Candidate Beta', partyText: 'Democratic', votes: 1240000, writeIn: false },
          { name: 'Writein Gamma', partyText: null, votes: 25, writeIn: true },
        ],
        writeInTotal: 0,
      },
    ]);

    const primaryPdf = await buildPdf([
      [[40, 'Official Election Returns']],
      [[40, 'State of Missouri - Primary Election, August 06, 2024']],
      [
        [50, 'Governor'],
        [341, '(3572 of 3572 Precincts Reported)'],
      ],
      [
        [55, 'Primary Rep'],
        [261, 'Republican'],
        [376, '280,000'],
        [462, '60.0%'],
      ],
      [
        [55, 'Primary Dem'],
        [261, 'Democratic'],
        [376, '210,000'],
        [462, '75.0%'],
      ],
    ]);
    const primary = await parseMoPdf(primaryPdf);
    expect(primary).toHaveLength(2);
    expect(primary.map((t) => [t.contestName, t.partyText])).toEqual([
      ['Governor', 'Republican'],
      ['Governor', 'Democratic'],
    ]);
  });

  it('parses the Results by County PDF layout (`OFFICIAL RESULTS`)', async () => {
    const countyPdf = await buildPdf([
      [[313, 'Missouri Office of Secretary of State']],
      [[355, 'OFFICIAL RESULTS']],
      [[312, 'General Election - November 3, 2026']],
      [
        [53, 'U.S. Representative'],
        [167, 'Republican'],
        [239, 'Democratic'],
      ],
      [
        [53, 'District 1'],
        [163, 'Candidate Rep'],
        [239, 'Candidate Dem'],
        [455, 'Total'],
      ],
      [
        [53, 'Fixture County'],
        [196, '20000'],
        [267, '80000'],
        [450, '100000'],
      ],
      [
        [53, 'Total'],
        [196, '20000'],
        [267, '80000'],
        [450, '100000'],
      ],
    ]);
    const tallies = await parseMoPdf(countyPdf);
    expect(tallies).toEqual([
      {
        contestName: 'U.S. Representative - District 1',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: 'General Election - November 3, 2026',
        magnitude: null,
        candidates: [
          { name: 'Candidate Dem', partyText: 'Democratic', votes: 80000, writeIn: false },
          { name: 'Candidate Rep', partyText: 'Republican', votes: 20000, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
  });

  it('lists dates, fetches the PDF, and confirms certifiedStored', async () => {
    const samplePdf = await buildPdf([
      [[40, 'Official Election Returns']],
      [[40, 'State of Missouri - General Election, November 05, 2024']],
    ]);
    const pdfUrl =
      'https://www.sos.mo.gov/CMSImages/ElectionResultsStatistics/2024GeneralElection.pdf';
    const { ctx } = scriptedRun((url) => {
      if (url === MO_ARCHIVE_URL) {
        return { kind: 'body', contentType: 'text/html', body: SYNTHETIC_ARCHIVE_HTML };
      }
      if (url === pdfUrl) {
        return { kind: 'body', contentType: 'application/pdf', body: Buffer.from(samplePdf) };
      }
      return undefined;
    });
    await expect(SOURCE.listDates(ctx)).resolves.toEqual(['2024-11-05', '2026-11-03']);
    const stored = await SOURCE.fetchDate(ctx, '2024-11-05', null);
    expect(stored?.url).toBe(pdfUrl);
    if (stored !== null) {
      await expect(SOURCE.certifiedStored?.(stored, samplePdf)).resolves.toBe(true);
    }
  });

  it('rejects non-PDF or unrecognized PDF files with ResultsFormatError', async () => {
    await expect(SOURCE.parse(new TextEncoder().encode('not-a-pdf'), '2024-11-05')).rejects.toThrow(
      ResultsFormatError,
    );
    const blankPdf = await buildPdf([[[40, 'Unrelated Document']]]);
    await expect(SOURCE.parse(blankPdf, '2024-11-05')).rejects.toThrow(ResultsFormatError);
  });
});
