import { describe, expect, it } from 'vitest';
import { storedZip } from '../../lib/zip.fixtures.ts';
import { matchDirectoryUnit, matchPartyOffice } from '../../stages/local/directory-match.ts';
import type { DirectoryUnitRef } from '../../stages/local/directory-match.ts';
import { inCommitteemanCandidateKey } from '../state-results/in.ts';
import {
  buildInPrecinctCommitteemenRows,
  IN_PRECINCT_COMMITTEEMEN,
  parseIn2024CandidateListPdfItems,
  parseIn2026CandidateListXlsx,
} from './in-precinct-committeemen.ts';
import type { PdfItem } from './va.ts';

function buildMinimalXlsx(rows: readonly (readonly string[])[]): Buffer {
  const strings: string[] = [];
  const stringIndex = new Map<string, number>();
  const intern = (s: string): number => {
    const existing = stringIndex.get(s);
    if (existing !== undefined) return existing;
    const idx = strings.length;
    strings.push(s);
    stringIndex.set(s, idx);
    return idx;
  };
  const xmlEscape = (s: string): string =>
    s.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;');
  const colLetter = (i: number): string => String.fromCharCode(65 + i);

  const rowXml = rows
    .map((cells, rIdx) => {
      const cellXml = cells
        .map((val, cIdx) => {
          const ref = `${colLetter(cIdx)}${String(rIdx + 1)}`;
          return `<c r="${ref}" t="s"><v>${String(intern(val))}</v></c>`;
        })
        .join('');
      return `<row r="${String(rIdx + 1)}">${cellXml}</row>`;
    })
    .join('');

  const sharedXml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${String(strings.length)}" uniqueCount="${String(strings.length)}">` +
    strings.map((s) => `<si><t>${xmlEscape(s)}</t></si>`).join('') +
    '</sst>';

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets><sheet name="Candidate_List_Abbreviated_2026" sheetId="1" r:id="rId1"/></sheets></workbook>';

  const relsXml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '</Relationships>';

  const sheetXml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`;

  return Buffer.from(
    storedZip([
      { name: 'xl/workbook.xml', data: Buffer.from(workbookXml, 'utf8') },
      { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(relsXml, 'utf8') },
      { name: 'xl/sharedStrings.xml', data: Buffer.from(sharedXml, 'utf8') },
      { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheetXml, 'utf8') },
    ]),
  );
}

function pdfItem(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

describe('Indiana Precinct Committeemen roster builder', () => {
  it('parses the 2026 abbreviated XLSX candidate list and skips non-committeeman, withdrawn, and PII rows', () => {
    const xlsx = buildMinimalXlsx([
      ['ALL COUNTIES', '2026 PRIMARY ELECTION - 5/5/2026'],
      ['OFFICE', 'CANDIDATE NAME', 'POLITICAL PARTY', 'DISTRICT', 'DATE FILED'],
      [
        'US REPRESENTATIVE',
        'Taylor Sample',
        'Democratic',
        'United States Representative, First District',
        '46042',
      ],
      [
        'PRECINCT COMMITTEEMAN',
        'Morgan Ellis',
        'Democratic',
        'WY027 Democratic Precinct Committeeman, Marion County',
        '46057',
      ],
      [
        'PRECINCT COMMITTEEMAN',
        'Casey Reed (Withdrawn)',
        'Democratic',
        'WY035 Democratic Precinct Committeeman, Marion County',
        '46058',
      ],
      [
        'PRECINCT COMMITTEEMAN',
        'Alex 123 Main St',
        'Democratic',
        'WY044 Democratic Precinct Committeeman, Marion County',
        '46059',
      ],
    ]);

    const parsed = parseIn2026CandidateListXlsx(xlsx);
    expect(parsed.filers).toHaveLength(1);
    expect(parsed.filers[0]).toMatchObject({
      name: 'Morgan Ellis',
      party: 'Democratic',
      county: 'Marion',
      precinctLabel: 'WY027',
    });
    expect(parsed.skippedWithdrawn).toBe(1);
    expect(parsed.skippedPersonal).toBe(1);
  });

  it('parses 2024 abbreviated PDF positioned items with wrapped office lines and skips convention delegates', () => {
    const page1: PdfItem[] = [
      pdfItem(206, 759, 'Candidate List - Abbreviated'),
      pdfItem(16, 743, 'OFFICE CATEGORY:'),
      pdfItem(180, 743, 'CONVENTION DELEGATE'),
      pdfItem(16, 713, 'Skip Delegate'),
      pdfItem(180, 713, 'Republican'),
      pdfItem(283, 713, 'Whitley County Republican Convention Delegate'),
      pdfItem(504, 713, '1/10/2024'),
    ];
    const page2: PdfItem[] = [
      pdfItem(206, 759, 'Candidate List - Abbreviated'),
      pdfItem(16, 743, 'OFFICE CATEGORY:'),
      pdfItem(180, 743, 'PRECINCT COMMITTEEMAN'),
      pdfItem(16, 727, 'BALLOT NAME'),
      pdfItem(180, 727, 'PARTY'),
      pdfItem(283, 727, 'OFFICE TITLE'),
      pdfItem(504, 727, 'FILED DATE'),
      pdfItem(16, 708, 'JORDAN BROOKS'),
      pdfItem(180, 708, 'Republican'),
      pdfItem(283, 713, 'Liberty 2 Republican Precinct Commiteeman, Porter'),
      pdfItem(283, 703, 'County'),
      pdfItem(504, 708, '1/26/2024'),
      pdfItem(16, 684, 'Avery Vance'),
      pdfItem(180, 684, 'Republican'),
      pdfItem(283, 689, 'York 2 Republican Precinct Committeeman, Elkhart'),
      pdfItem(283, 679, 'County'),
      pdfItem(504, 684, '1/29/2024'),
      pdfItem(16, 23, '2/13/2024 2:30:07 PM'),
      pdfItem(501, 23, 'PAGE 2 OF 2'),
    ];

    const parsed = parseIn2024CandidateListPdfItems([page1, page2]);
    expect(parsed.filers).toHaveLength(2);
    expect(parsed.filers[0]).toMatchObject({
      name: 'JORDAN BROOKS',
      party: 'Republican',
      county: 'Porter',
      precinctLabel: 'Liberty 2',
      filedDate: '1/26/2024',
    });
    expect(parsed.filers[1]).toMatchObject({
      name: 'Avery Vance',
      party: 'Republican',
      county: 'Elkhart',
      precinctLabel: 'York 2',
      filedDate: '1/29/2024',
    });
  });

  it('combines certified 2024/2026 primaries with lone filers only where omitted from certified results and places onto 2026 precinct:IN: offices', async () => {
    const csv2024 = [
      '"Election","JurisdictionName","ReportingCountyName","DataEntryJurisdictionName","DataEntryLevelName","Office","OfficeCategory","BallotOrder","NameonBallot","PoliticalParty","Winner","NumberofOfficeSeats","TotalVotes"',
      // Split precinct deduplication
      '"2024 Primary Election","Adams","Adams","Berne A","Precinct","Berne C Precinct Committeeman","Precinct Committeeman","1","Jordan Ellis","Republican","Yes","1","0"',
      '"2024 Primary Election","Adams","Adams","Berne C","Precinct","Berne C Precinct Committeeman","Precinct Committeeman","1","Jordan Ellis","Republican","Yes","1","243"',
      // Certified contest in Porter County where filer ran and LOST (must block lone filer!)
      '"2024 Primary Election","Liberty 2","Porter","Liberty 2","Precinct","Liberty 2 Republican Precinct Committeeman, Porter County","Precinct Committeeman","1","Riley Monroe","Republican","Yes","1","91"',
      '"2024 Primary Election","Liberty 2","Porter","Liberty 2","Precinct","Liberty 2 Republican Precinct Committeeman, Porter County","Precinct Committeeman","2","Devon Harper","Republican","No","1","45"',
    ].join('\n');

    const csv2026 = [
      '"Election","JurisdictionName","ReportingCountyName","DataEntryJurisdictionName","DataEntryLevelName","Office","OfficeCategory","BallotOrder","NameonBallot","PoliticalParty","Winner","NumberofOfficeSeats","TotalVotes"',
      '"2026 Primary Election","01-A","Vigo","01-A","Precinct","First Ward A Democratic Precinct Committeeman, Vigo County","Precinct Committeeman","1","Robin Parker","Democratic","Yes","1","67"',
    ].join('\n');

    const xlsx2026 = buildMinimalXlsx([
      ['OFFICE', 'CANDIDATE NAME', 'POLITICAL PARTY', 'DISTRICT', 'DATE FILED'],
      // Lone filer omitted from 2026 certified results -> SEATED
      [
        'PRECINCT COMMITTEEMAN',
        'Morgan Shaw',
        'Democratic',
        'WY027 Democratic Precinct Committeeman, Marion County',
        '46057',
      ],
      // Contested (2 filers) omitted from CSV -> NOT a lone filer, skipped!
      [
        'PRECINCT COMMITTEEMAN',
        'Casey One',
        'Democratic',
        'WY035 Democratic Precinct Committeeman, Marion County',
        '46057',
      ],
      [
        'PRECINCT COMMITTEEMAN',
        'Casey Two',
        'Democratic',
        'WY035 Democratic Precinct Committeeman, Marion County',
        '46058',
      ],
      // Same candidate already in 2026 certified CSV under different label -> BLOCKED!
      [
        'PRECINCT COMMITTEEMAN',
        'Robin Parker',
        'Democratic',
        'First Ward A Democratic Precinct Committeeman, Vigo County',
        '46051',
      ],
    ]);

    const pdf2024Pages: PdfItem[][] = [
      [
        pdfItem(16, 743, 'OFFICE CATEGORY:'),
        pdfItem(180, 743, 'PRECINCT COMMITTEEMAN'),
        // Contest already in certified 2024 CSV -> BLOCKED!
        pdfItem(16, 708, 'Devon Harper'),
        pdfItem(180, 708, 'Republican'),
        pdfItem(283, 708, 'Liberty 2 Republican Precinct Committeeman, Porter County'),
        pdfItem(504, 708, '1/20/2024'),
        // Lone filer omitted from 2024 CSV, NOT withdrawn -> SEATED!
        pdfItem(16, 684, 'QUINN MARSHALL'),
        pdfItem(180, 684, 'Republican'),
        pdfItem(283, 684, 'York 2 Republican Precinct Committeeman, Elkhart County'),
        pdfItem(504, 684, '1/29/2024'),
        // Lone filer omitted from 2024 CSV, BUT withdrawn later -> BLOCKED!
        pdfItem(16, 660, 'Drew Bennett'),
        pdfItem(180, 660, 'Republican'),
        pdfItem(283, 660, 'York 8 Republican Precinct Committeeman, Noble County'),
        pdfItem(504, 660, '2/7/2024'),
      ],
    ];

    const built = await buildInPrecinctCommitteemenRows({
      readOn: '2026-12-27',
      certifiedPrimaries: [
        { electionDate: '2024-05-07', certified: true, csv: csv2024 },
        { electionDate: '2026-05-05', certified: true, csv: csv2026 },
        { electionDate: '2026-05-05', certified: false, csv: csv2026 },
      ],
      candidateLists: [
        {
          electionDate: '2026-05-05',
          listDate: '2026-03-25',
          parsed: parseIn2026CandidateListXlsx(xlsx2026),
        },
        {
          electionDate: '2024-05-07',
          listDate: '2024-02-13',
          parsed: parseIn2024CandidateListPdfItems(pdf2024Pages),
          withdrawnCandidateKeys: new Set([
            inCommitteemanCandidateKey('Noble', 'Republican', 'Drew Bennett'),
          ]),
        },
      ],
    });

    expect(built.skippedUncertified).toBe(1);
    expect(built.certifiedWinners).toBe(3);
    expect(built.splitRowsDeduplicated).toBe(1);
    expect(built.loneFilers).toBe(2);
    expect(built.skippedLoneFilerInCertified).toBe(2);
    expect(built.skippedMultiFiler).toBe(1);
    expect(built.skippedWithdrawn).toBe(1);
    expect(built.droppedContact).toBe(0);
    expect(built.rows).toHaveLength(5);
    expect(built.rows.every((r) => r.directory === IN_PRECINCT_COMMITTEEMEN.key)).toBe(true);

    // Check party term differentiation: 2024 R -> 2028-05, 2026 D -> 2030-05.
    const quinn = built.rows.find((r) => r.holder?.full === 'Quinn Marshall');
    expect(quinn).toMatchObject({
      party: 'Republican',
      seat: 'York 2',
      termEnd: '2028-05',
      electionYears: [2024],
    });
    expect(quinn?.quote).toContain('unopposed, not on ballot');

    const morgan = built.rows.find((r) => r.holder?.full === 'Morgan Shaw');
    expect(morgan).toMatchObject({
      party: 'Democratic',
      seat: 'WY027',
      termEnd: '2030-05',
      electionYears: [2026],
    });
    expect(morgan?.quote).toContain('unopposed, not on ballot');

    // End-to-end placement onto party:IN:<county>:<party> + precinct:IN: offices.
    const units: readonly DirectoryUnitRef[] = [
      {
        source_key: 'party:IN:18001:republican',
        kind: 'party',
        name: 'Adams County Republican Party',
        state: 'IN',
      },
      {
        source_key: 'party:IN:18097:democratic',
        kind: 'party',
        name: 'Marion County Democratic Party',
        state: 'IN',
      },
      {
        source_key: 'party:IN:18167:democratic',
        kind: 'party',
        name: 'Vigo County Democratic Party',
        state: 'IN',
      },
    ];
    const adamsRow = built.rows.find((r) => r.holder?.full === 'Jordan Ellis');
    const vigoRow = built.rows.find((r) => r.holder?.full === 'Robin Parker');
    expect(adamsRow).toBeDefined();
    expect(vigoRow).toBeDefined();
    expect(
      matchDirectoryUnit(
        { unit_name: adamsRow?.unit.name ?? '', unit_kind: null, county: adamsRow?.unit.county },
        units,
      ),
    ).toBe('party:IN:18001:republican');
    expect(
      matchDirectoryUnit(
        { unit_name: morgan?.unit.name ?? '', unit_kind: null, county: morgan?.unit.county },
        units,
      ),
    ).toBe('party:IN:18097:democratic');

    const vigoPlaced = matchPartyOffice({
      officeTitle: vigoRow?.officeTitle ?? null,
      seat: vigoRow?.seat ?? null,
      unitName: 'Vigo County Democratic Party',
      unitOffices: [
        {
          slug: 'in-vigo-01a',
          jurisdictionKey: 'party:IN:18167:democratic',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        [
          'in-vigo-01a',
          {
            title: 'Vigo County Democratic Party Precinct Committeeman, Precinct 01-A',
            placeholder: true,
            district_key: 'precinct:IN:18167:1816700010',
            partisan: true,
          },
        ],
      ]),
    });
    expect(vigoPlaced).toEqual({ slug: 'in-vigo-01a', seat: '01-A' });
  });
});
