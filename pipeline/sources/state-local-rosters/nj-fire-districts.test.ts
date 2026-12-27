import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  NJ_FIRE_COUNTY_FILES,
  NJ_FIRE_DISTRICTS,
  SOURCE_IDS,
  buildNjFireDistrictRead,
  cleanNjCandidateName,
  firstTuesdayOfMonth,
  njFireDistrictTerm,
  normalizeNjFireDistrictName,
  parseBurlingtonFirePdfPages,
  parseCamdenFirePdfPages,
  parseCapeMayFireIndexLinks,
  parseCapeMayFirePdfPages,
  parseCumberlandFireWorkbook,
  parseHunterdonFirePdfPages,
  parseNjFireTermSpec,
  parseSalemFireXml,
  pickFireWinners,
} from './nj-fire-districts.ts';
import type { PdfItem } from './va.ts';

function makePage(lines: readonly string[]): PdfItem[] {
  return lines.map((str, idx) => ({
    x: 50,
    y: 740 - idx * 14,
    width: 0,
    str,
  }));
}

describe('New Jersey fire district election results (6 counties)', () => {
  it('declares source id and covers all six verified counties', () => {
    expect(SOURCE_IDS).toEqual(['nj-fire-district-results']);
    expect(NJ_FIRE_DISTRICTS.key).toBe('nj-fire-district-results');
    const counties = [...new Set(NJ_FIRE_COUNTY_FILES.map((f) => f.county))].sort();
    expect(counties).toEqual([
      'Burlington County',
      'Camden County',
      'Cape May County',
      'Cumberland County',
      'Hunterdon County',
      'Salem County',
    ]);
  });

  it('computes statutory N.J.S.A. 40A:14-70 handover dates for February and November fire districts', () => {
    expect(firstTuesdayOfMonth(2024, 3)).toBe('2024-03-05');
    expect(firstTuesdayOfMonth(2027, 3)).toBe('2027-03-02');
    expect(firstTuesdayOfMonth(2026, 12)).toBe('2026-12-01');
    expect(firstTuesdayOfMonth(2029, 12)).toBe('2029-12-04');

    // February 2024 3-year term ends first Tuesday in March 2027 (2027-03-02).
    expect(njFireDistrictTerm('2024-02-17', 'full')).toEqual({
      termStart: '2024-03-05',
      termEnd: '2027-03-02',
      electionMonth: 2,
    });
    // February 2025 1-year unexpired term ended first Tuesday in March 2026 (2026-03-03).
    expect(njFireDistrictTerm('2025-02-15', 'unexpired_1yr')).toEqual({
      termStart: '2025-03-04',
      termEnd: '2026-03-03',
      electionMonth: 2,
    });
    // February 2026 2-year unexpired term ends first Tuesday in March 2028 (2028-03-07).
    expect(njFireDistrictTerm('2026-02-21', 'unexpired_2yr')).toEqual({
      termStart: '2026-03-03',
      termEnd: '2028-03-07',
      electionMonth: 2,
    });
    // November 2026 3-year term takes office first Tuesday in December 2026 and ends December 2029.
    expect(njFireDistrictTerm('2026-11-03', 'full')).toEqual({
      termStart: '2026-12-01',
      termEnd: '2029-12-04',
      electionMonth: 11,
    });
    // Generic unexpired term without explicit year length leaves termEnd null.
    expect(njFireDistrictTerm('2026-11-03', 'unexpired_unknown')).toEqual({
      termStart: '2026-12-01',
      termEnd: null,
      electionMonth: 11,
    });
  });

  it('normalizes district names, term specs, and candidate names while stripping contacts', () => {
    expect(
      normalizeNjFireDistrictName('COMMERCIAL TOWNSHIP FIRE DISTRICT #1- PORT NORRIS FIRE HALL'),
    ).toBe('Commercial Township Fire District No. 1');
    expect(
      normalizeNjFireDistrictName(
        'District Commissioner - 3 Year Term - Norma Fire District No. 1',
      ),
    ).toBe('Norma Fire District No. 1');
    expect(
      normalizeNjFireDistrictName(
        'Bordentown Township Fire District No. 2 Board of Fire Commissioners (Vote for 2)',
      ),
    ).toBe('Bordentown Township Fire District No. 2');
    expect(parseNjFireTermSpec('2 Year Unexpired Term')).toBe('unexpired_2yr');
    expect(parseNjFireTermSpec('1-Year Term')).toBe('unexpired_1yr');
    expect(parseNjFireTermSpec('Board of Fire Commissioners Unexpired (Vote for 1)')).toBe(
      'unexpired_unknown',
    );
    expect(cleanNjCandidateName('Thomas A. CUSHANE')?.full).toBe('Thomas A. Cushane');
    expect(cleanNjCandidateName('Alex (Ace) Mercer 555-0101')?.full).toBe('Alex Mercer');
    expect(cleanNjCandidateName('No Nomination Made')).toBeNull();
    expect(cleanNjCandidateName('NO PETITION FILED')).toBeNull();
  });

  it('excludes write-in-beaten candidates and cutoff ties in pickFireWinners', () => {
    // Write-ins (80) outvote second candidate (60), so only top candidate (120) seats.
    const wiBlocked = pickFireWinners(
      [
        { name: 'Jordan Mills', votes: 120 },
        { name: 'Casey Shaw', votes: 60 },
      ],
      2,
      80,
    );
    expect(wiBlocked.map((w) => w.holder.full)).toEqual(['Jordan Mills']);

    // Tie at the 2-seat cutoff drops both tied candidates and keeps only clear leader.
    const tied = pickFireWinners(
      [
        { name: 'Jordan Mills', votes: 200 },
        { name: 'Casey Shaw', votes: 150 },
        { name: 'Morgan Blake', votes: 150 },
      ],
      2,
      5,
    );
    expect(tied.map((w) => w.holder.full)).toEqual(['Jordan Mills']);
  });

  it('parses Camden official Canvasser Summary pages and stops before District Table / Write-in pages', () => {
    const pages: PdfItem[][] = [
      makePage([
        'OFFICIAL RESULTS',
        'Summary Results Report',
        '2026 General Election',
        'Members of Board of Fire Commissioner Cherry Hill Fire District No. 13',
        'Vote For 2',
        'Jordan Miller, Jr. 16,044 1,502 8,069 6,151 322',
        'Morgan Rivers 15,029 1,525 6,826 6,357 321',
        'Taylor Brooks 13,376 1,290 6,744 5,045 297',
        'Write-In Totals 382 49 134 186 13',
        'Total Votes Cast 44,831 4,366 21,773 17,739 953',
      ]),
      makePage([
        'District Table Report 2026 General Election',
        'Members of Board of Fire Commissioner Cherry Hill Fire District No. 13',
        'Bogus Precinct 99,999 0 0 0 0',
      ]),
      makePage([
        'Write-in Names Report',
        'Members of Board of Fire Commissioner Cherry Hill Fire District No. 13',
        'Fake Writein 1 0 0 0 0',
      ]),
    ];

    const parsed = parseCamdenFirePdfPages(pages, {
      electionDate: '2026-11-03',
      sourceUrl:
        'https://www.camdencounty.com/wp-content/elections/general2026/2026_General_Election_Canvasser.pdf',
    });
    expect(parsed.official).toBe(true);
    expect(parsed.winners.map((w) => [w.districtName, w.holder.full, w.votes])).toEqual([
      ['Cherry Hill Fire District No. 13', 'Jordan Miller, Jr.', 16044],
      ['Cherry Hill Fire District No. 13', 'Morgan Rivers', 15029],
    ]);
  });

  it('parses Burlington wrapped fire headings, skips public questions and write-in-only contests', () => {
    const pages: PdfItem[][] = [
      makePage([
        'Page: 19 of 178 11/18/2026 12:32:58 PM',
        'Bordentown Township Fire District No. 1 Board of Fire Commissioners (Vote',
        'for 1)',
        'Total',
        'Times Cast 1,661 / 3,616 45.93%',
        'Candidate Party Total',
        'Devon Parker 1,107',
        'Total Votes 1,115',
        'Total',
        'Random Writein WRITE-IN 1',
        'BORDENTOWN TOWNSHIP - FIRE DISTRICT NO. 1 PUBLIC QUESTION (Vote',
        'for 1)',
        'Candidate Party Total',
        'YES 1,214',
        'NO 297',
        'Total Votes 1,511',
      ]),
      makePage([
        'Chesterfield Township Fire District No. 1 Board of Fire Commissioners (Vote',
        'for 1)',
        'Candidate Party Total',
        'Total Votes 132',
        'Writein Person WRITE-IN 45',
        'Delran Township Fire District No. 1 Board of Fire Commissioners Unexpired',
        '(Vote for 1)',
        'Candidate Party Total',
        'Avery Shaw 3,963',
        'Total Votes 3,981',
      ]),
    ];

    const parsed = parseBurlingtonFirePdfPages(pages, {
      electionDate: '2026-11-03',
      sourceUrl:
        'https://www.burlingtoncountynj.gov/DocumentCenter/View/26254/2026-General-Election-Election-Summary-Report-PDF',
    });
    expect(parsed.official).toBe(true);
    expect(parsed.winners.map((w) => [w.districtName, w.holder.full, w.termSpec])).toEqual([
      ['Bordentown Township Fire District No. 1', 'Devon Parker', 'full'],
      ['Delran Township Fire District No. 1', 'Avery Shaw', 'unexpired_unknown'],
    ]);
  });

  it('rejects Hunterdon UNOFFICIAL PDFs and accepts official certified Hunterdon PDFs', () => {
    const unofficialPages: PdfItem[][] = [
      makePage([
        'Summary Results Report UNOFFICIAL RESULTS',
        'FOR MEMBERSHIP TO THE BOARD OF FIRE COMMISSIONERS East Amwell Township',
        'Vote For 2',
        'PAUL CARTER 1,337 620 396 321 0',
        'NO PETITION FILED 0 0 0 0 0',
      ]),
    ];
    const rejected = parseHunterdonFirePdfPages(unofficialPages, {
      electionDate: '2026-11-03',
      sourceUrl: 'https://www.co.hunterdon.nj.us/DocumentCenter/View/21135/unofficial.pdf',
    });
    expect(rejected.official).toBe(false);
    expect(rejected.winners).toEqual([]);

    const officialPages: PdfItem[][] = [
      makePage([
        'Summary Results Report OFFICIAL RESULTS',
        'FOR MEMBERSHIP TO THE BOARD OF FIRE COMMISSIONERS East Amwell Township',
        'Vote For 2',
        'PAUL CARTER 1,337 620 396 321 0',
        'NO PETITION FILED 0 0 0 0 0',
        'Write-In Totals 14 5 4 5 0',
        'Total Votes Cast 1,351 625 400 326 0',
      ]),
    ];
    const accepted = parseHunterdonFirePdfPages(officialPages, {
      electionDate: '2026-11-03',
      sourceUrl: 'https://www.co.hunterdon.nj.us/DocumentCenter/View/99999/official.pdf',
    });
    expect(accepted.official).toBe(true);
    expect(accepted.winners.map((w) => [w.districtName, w.holder.full])).toEqual([
      ['East Amwell Township Fire District No. 1', 'Paul Carter'],
    ]);
  });

  it('parses Salem LiveVoterTurnout XML, skipping ballot questions and write-in rows', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
      <NewDataSet>
        <Table>
          <RaceID>1</RaceID>
          <RaceName>District Commissioner - 3 Year Term - Norma Fire District No. 1</RaceName>
          <VoteFor>2</VoteFor>
          <NumPositions>2</NumPositions>
          <ContestWithdrawn>N</ContestWithdrawn>
          <ContestantName>Thomas A. CUSHANE</ContestantName>
          <TotalVotes>32</TotalVotes>
          <ContestantWithdrawn>N</ContestantWithdrawn>
          <ContestantWriteIn>N</ContestantWriteIn>
        </Table>
        <Table>
          <RaceID>1</RaceID>
          <RaceName>District Commissioner - 3 Year Term - Norma Fire District No. 1</RaceName>
          <VoteFor>2</VoteFor>
          <NumPositions>2</NumPositions>
          <ContestWithdrawn>N</ContestWithdrawn>
          <ContestantName>Rachel V. GRANT</ContestantName>
          <TotalVotes>29</TotalVotes>
          <ContestantWithdrawn>N</ContestantWithdrawn>
          <ContestantWriteIn>N</ContestantWriteIn>
        </Table>
        <Table>
          <RaceID>1</RaceID>
          <RaceName>District Commissioner - 3 Year Term - Norma Fire District No. 1</RaceName>
          <VoteFor>2</VoteFor>
          <NumPositions>2</NumPositions>
          <ContestWithdrawn>N</ContestWithdrawn>
          <ContestantName>Write-In</ContestantName>
          <TotalVotes>3</TotalVotes>
          <ContestantWithdrawn>N</ContestantWithdrawn>
          <ContestantWriteIn>Y</ContestantWriteIn>
        </Table>
        <Table>
          <RaceID>2</RaceID>
          <RaceName>Ballot Question No. 1 - Norma Fire District No. 1</RaceName>
          <VoteFor>1</VoteFor>
          <ContestantName>YES</ContestantName>
          <TotalVotes>40</TotalVotes>
          <ContestantWriteIn>N</ContestantWriteIn>
        </Table>
      </NewDataSet>
    `;

    const parsed = parseSalemFireXml(xml, {
      electionDate: '2026-02-21',
      sourceUrl: 'https://www.livevoterturnout.com/ENR/salemnjenr/11/summary_11.xml',
    });
    expect(parsed.official).toBe(true);
    expect(parsed.winners.map((w) => [w.districtName, w.holder.full, w.termSpec])).toEqual([
      ['Norma Fire District No. 1', 'Thomas A. Cushane', 'full'],
      ['Norma Fire District No. 1', 'Rachel V. Grant', 'full'],
    ]);
  });

  it('parses Cumberland certified XLSX workbook handling shifted columns, typos, and write-ins', async () => {
    const wb = new ExcelJS.Workbook();
    const ws1 = wb.addWorksheet('COMMERCIAL-1');
    ws1.addRow(['COMMERCIAL TOWNSHIP FIRE DISTRICT #1- PORT NORRIS FIRE HALL']);
    ws1.addRow(['ELECTION RESULTS-CERTIFIED']);
    ws1.addRow(['SATURDAY, FEBRUARY 21, 2026']);
    // Sparse row with empty leading cells matching real ExcelJS worksheet loading.
    ws1.getCell('E4').value = 'POLL VOTES';
    ws1.getCell('F4').value = 'MAIL-IN VOTES';
    ws1.getCell('G4').value = 'WRITE-IN VOTES';
    ws1.getCell('I4').value = 'TOTAL';
    ws1.addRow(['COMMISSIONER-VOTE FOR TWO']);
    ws1.addRow(['ROBERT GOODWIN', '', '', '', '18', '33', '', '', '51']);
    ws1.addRow(['GUY DARROW', '', '', '', '17', '33', '', '', '50']);
    ws1.addRow(['LUKE WRITEIN', '', '', '', '', '', '1', '', '1']);
    ws1.addRow(['ANNUAL APPROPRIATION:']);
    ws1.addRow(['YES', '', '', '', '18', '23', '', '', '41']);

    const ws2 = wb.addWorksheet('DOWNE-2');
    ws2.addRow(['DOWNE TOWNSHIP FIRE DISTRICT #2- DIVIDING CREEK FIRE HALL']);
    ws2.addRow(['ELECTION RESULTS-CERTIFIED']);
    ws2.addRow(['SATURDAY, FEBRUARY 21, 2026']);
    ws2.addRow(['', '', 'POLL VOTES', 'MAIL-IN VOTES', 'WRITE-IN VOTES', '', 'TOTAL']);
    ws2.addRow(['COMMISSIONER-VOTE FOR FOR THREE']);
    ws2.addRow(['VICKI RYAN', '', '15', '2', '', '', '17']);
    ws2.addRow(['REBECCA WARD', '', '14', '2', '', '', '16']);
    ws2.addRow(['JOHN LEWIS, JR.', '', '15', '2', '', '', '17']);

    const rawBytes = new Uint8Array(await wb.xlsx.writeBuffer());
    const parsed = await parseCumberlandFireWorkbook(rawBytes, {
      electionDate: '2026-02-21',
      sourceUrl:
        'https://cumberlandcountyclerknj.gov/wp-content/uploads/2026/03/FIRE-ELECTION-OFFICIAL-RESULTS-2026-FINAL.xlsx',
    });

    expect(parsed.official).toBe(true);
    expect(parsed.winners.map((w) => [w.districtName, w.holder.full])).toEqual([
      ['Commercial Township Fire District No. 1', 'Robert Goodwin'],
      ['Commercial Township Fire District No. 1', 'Guy Darrow'],
      ['Downe Township Fire District No. 2', 'John Lewis, Jr.'],
      ['Downe Township Fire District No. 2', 'Vicki Ryan'],
      ['Downe Township Fire District No. 2', 'Rebecca Ward'],
    ]);
  });

  it('parses Cape May official Fire Tally PDFs and index links, enforcing March 2027 expiration', () => {
    const indexHtml = `
      <a href="/wp-content/uploads/2026/02/Dennis-Fire-Dist-1-Official.pdf">Dennis Fire District #1 Official</a>
      <a href="/wp-content/uploads/2026/02/Dennis-Fire-Sample-Ballot.pdf">Sample Ballot</a>
      <a href="/wp-content/uploads/2026/02/Upper-Fire-Dist-2-Unofficial.pdf">Unofficial</a>
      <a href="/wp-content/uploads/2026/02/Lower-Fire-Dist-2-Final.pdf">Lower Fire District #2 Final</a>
    `;
    expect(
      parseCapeMayFireIndexLinks(
        indexHtml,
        'https://www.capemaycountyvotes.com/election-information/2026-election-results/',
      ),
    ).toEqual([
      'https://www.capemaycountyvotes.com/wp-content/uploads/2026/02/Dennis-Fire-Dist-1-Official.pdf',
      'https://www.capemaycountyvotes.com/wp-content/uploads/2026/02/Lower-Fire-Dist-2-Final.pdf',
    ]);

    const pages2024: PdfItem[][] = [
      makePage([
        'Cape May County Official Results',
        'Dennis Township Fire District No. 1',
        'Board of Fire Commissioners 3 Year Term Vote for 2',
        'Elena Vance 120 40 160',
        'Marcus Webb 110 35 145',
        'Personal Choice 4',
        'Budget Question',
        'Yes 210',
        'No 50',
      ]),
    ];
    const parsed2024 = parseCapeMayFirePdfPages(pages2024, {
      electionDate: '2024-02-17',
      sourceUrl:
        'https://www.capemaycountyvotes.com/wp-content/uploads/2024/02/2024-Fire-Tally-Final-Results.pdf',
    });
    expect(parsed2024.official).toBe(true);
    expect(parsed2024.winners).toHaveLength(2);

    // On January 15, 2027, Feb 2024 winners are still seated (expire 2027-03-02).
    const activeJan = buildNjFireDistrictRead(parsed2024.winners, {
      readOn: '2027-01-15',
      pagesRead: 1,
    });
    expect(activeJan.kind).toBe('ok');
    if (activeJan.kind === 'ok') {
      expect(activeJan.rows).toHaveLength(2);
      expect(activeJan.rows[0]?.termStart).toBe('2024-03-05');
      expect(activeJan.rows[0]?.termEnd).toBe('2027-03-02');
      expect(activeJan.rows[0]?.electionMonth).toBe(2);
    }

    // On March 2, 2027 (first Tuesday in March), Feb 2024 3-year terms have expired.
    const expiredMar = buildNjFireDistrictRead(parsed2024.winners, {
      readOn: '2027-03-02',
      pagesRead: 1,
    });
    expect(expiredMar.kind).toBe('format');
  });

  it('deduplicates re-elected commissioners and holds boards exceeding 5 statutory seats', () => {
    const requireHolder = (raw: string) => {
      const parsed = cleanNjCandidateName(raw);
      if (parsed === null) throw new Error(`Expected valid holder for ${raw}`);
      return parsed;
    };
    const winners = [
      // Same person won 1-year unexpired in 2025 (expired) and 3-year full in 2026 (active).
      {
        county: 'Salem County',
        districtName: 'Norma Fire District No. 1',
        electionDate: '2025-02-15',
        holder: requireHolder('Thomas Cushane'),
        votes: 40,
        termSpec: 'unexpired_1yr' as const,
        sourceUrl: 'https://www.livevoterturnout.com/ENR/salemnjenr/8/summary_8.xml',
      },
      {
        county: 'Salem County',
        districtName: 'Norma Fire District No. 1',
        electionDate: '2026-02-21',
        holder: requireHolder('Thomas Cushane'),
        votes: 45,
        termSpec: 'full' as const,
        sourceUrl: 'https://www.livevoterturnout.com/ENR/salemnjenr/11/summary_11.xml',
      },
      // Oversized district with 6 active winners must be held.
      ...['Alpha One', 'Beta Two', 'Gamma Three', 'Delta Four', 'Epsilon Five', 'Zeta Six'].map(
        (name) => ({
          county: 'Camden County',
          districtName: 'Oversized Fire District No. 1',
          electionDate: '2026-11-03',
          holder: requireHolder(name),
          votes: 100,
          termSpec: 'full' as const,
          sourceUrl:
            'https://www.camdencounty.com/wp-content/elections/general2026/2026_General_Election_Canvasser.pdf',
        }),
      ),
    ];

    const read = buildNjFireDistrictRead(winners, { readOn: '2026-12-26', pagesRead: 2 });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.rows).toHaveLength(1);
    expect(read.rows[0]?.holder?.full).toBe('Thomas Cushane');
    expect(read.rows[0]?.termStart).toBe('2026-03-03');
    expect(read.rows[0]?.termEnd).toBe('2029-03-06');
    expect(read.unreadLines.some((l) => l.includes('held oversized board'))).toBe(true);
  });
});
