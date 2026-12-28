import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  VT_OPEN_RESULTS_2026_GENERAL_URL,
  VT_OPEN_RESULTS_ORIGIN,
} from '../state-results/vt-open-results.ts';
import { rowCarriesContact } from './types.ts';
import {
  VT_CANDIDATE_WORKBOOK_2026_URL,
  VT_NOV_2026_FOUR_YEAR_TERM_END,
  VT_NOV_2026_TERM_START,
  VT_NOV_2026_TWO_YEAR_TERM_END,
  VT_NOV_2026_WINNERS_ID,
  parseVtCandidateSheet1Justices,
  parseVtNov2026Winners,
  readVtNov2026Winners,
  vtNov2026WinnersActive,
} from './vt-nov-2026-winners.ts';

function encodeJson(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

function xmlEscape(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function colLetter(index: number): string {
  let n = index;
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/** Builds a minimal valid OOXML `.xlsx` archive in memory for Sheet 1 + optional Sheet 2. */
function makeXlsx(
  sheets: readonly { name: string; rows: readonly (readonly string[])[] }[],
): Uint8Array {
  const entries: { name: string; data: Buffer }[] = [];
  const add = (name: string, content: string) =>
    entries.push({ name, data: Buffer.from(content, 'utf8') });

  add(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      sheets
        .map(
          (_, i) =>
            `<Override PartName="/xl/worksheets/sheet${String(i + 1)}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
        )
        .join('') +
      `</Types>`,
  );
  add(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`,
  );
  add(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>` +
      sheets
        .map(
          (s, i) =>
            `<sheet name="${xmlEscape(s.name)}" sheetId="${String(i + 1)}" r:id="rId${String(i + 1)}"/>`,
        )
        .join('') +
      `</sheets></workbook>`,
  );
  add(
    'xl/_rels/workbook.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      sheets
        .map(
          (_, i) =>
            `<Relationship Id="rId${String(i + 1)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${String(i + 1)}.xml"/>`,
        )
        .join('') +
      `</Relationships>`,
  );

  sheets.forEach((sheet, idx) => {
    const rowXml = sheet.rows
      .map(
        (cells, rIdx) =>
          `<row r="${String(rIdx + 1)}">` +
          cells
            .map(
              (val, cIdx) =>
                `<c r="${colLetter(cIdx)}${String(rIdx + 1)}" t="inlineStr"><is><t>${xmlEscape(val)}</t></is></c>`,
            )
            .join('') +
          `</row>`,
      )
      .join('');
    add(
      `xl/worksheets/sheet${String(idx + 1)}.xml`,
      `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`,
    );
  });

  // Pack minimal uncompressed/deflated ZIP archive.
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (const byte of buf) c = (crcTable[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };

  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const comp = deflateRawSync(entry.data);
    const crc = crc32(entry.data);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    locals.push(local, comp);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);

    offset += local.length + comp.length;
  }
  const centralDir = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralDir, eocd]);
}

const WORKBOOK_HEADERS = [
  'Contest',
  'District Name',
  'Name On Ballot',
  'Town Of Residence',
  'Party',
  'Address',
  'City',
  'State',
  'Zip',
  'Day Time Phone',
  'Evening Phone',
  'Email',
  'Website',
  'Term Length(Years)',
  'Vote for Count',
  'Financial Disclosure',
];

const SAMPLE_WORKBOOK = makeXlsx([
  {
    name: 'Candidate Listing',
    rows: [
      WORKBOOK_HEADERS,
      // Unopposed town (2 candidates <= vf 5) WITH home address/phone/email that MUST be stripped.
      [
        'JUSTICE OF THE PEACE',
        'RIPTON',
        'AVERY UNOPPOSED',
        'Ripton',
        'DEMOCRATIC',
        '123 Private Lane',
        'Ripton',
        'VT',
        '05766',
        '802-555-0101',
        '802-555-0102',
        'avery.private@example.org',
        '',
        '2',
        '5',
        '',
      ],
      [
        'JUSTICE OF THE PEACE',
        'RIPTON',
        'JORDAN UNOPPOSED',
        'Ripton',
        'REPUBLICAN',
        '456 Secret Rd',
        'Ripton',
        'VT',
        '05766',
        '802-555-0199',
        '',
        'jordan@example.org',
        '',
        '2',
        '5',
        '',
      ],
      // Contested town without result (3 candidates > vf 2): ZERO names must be emitted!
      [
        'JUSTICE OF THE PEACE',
        'POWNAL',
        'CHRIS CONTESTED',
        'Pownal',
        'DEMOCRATIC',
        '789 Main St',
        'Pownal',
        'VT',
        '05261',
        '802-555-0201',
        '',
        'chris@example.org',
        '',
        '2',
        '2',
        '',
      ],
      [
        'JUSTICE OF THE PEACE',
        'POWNAL',
        'TAYLOR CONTESTED',
        'Pownal',
        'REPUBLICAN',
        '790 Main St',
        'Pownal',
        'VT',
        '05261',
        '',
        '',
        '',
        '',
        '2',
        '2',
        '',
      ],
      [
        'JUSTICE OF THE PEACE',
        'POWNAL',
        'MORGAN CONTESTED',
        'Pownal',
        'INDEPENDENT',
        '791 Main St',
        'Pownal',
        'VT',
        '05261',
        '',
        '',
        '',
        '',
        '2',
        '2',
        '',
      ],
    ],
  },
  {
    name: 'Registered Write-in Candidates',
    rows: [
      [
        'Office',
        'Senate District',
        'Representative (House) District',
        'First Name',
        'Middle Name',
        'Last Name',
        'Suffix',
      ],
      ['JUSTICE OF THE PEACE', 'RIPTON', '', 'Pat', '', 'Writein', ''],
    ],
  },
]);

const SAMPLE_COUNTY = {
  d: [
    {
      co: [
        {
          ctyn: 'ADDISON',
          on: 'HIGH BAILIFF',
          vf: 1,
          cs: [
            {
              tn: 'County Wide',
              rc: [{ cid: 1, cn: 'ALEX BAILIFF', vc: 9000, isWriteIn: false, pn: 'DEMOCRATIC' }],
            },
            {
              tn: 'ORWELL',
              rc: [
                { cid: 1, cn: 'ALEX BAILIFF', vc: 450, isWriteIn: false, pn: 'DEMOCRATIC' },
                { cid: 2, cn: 'DANA OTHER', vc: 200, isWriteIn: false, pn: 'REPUBLICAN' },
              ],
            },
            {
              tn: 'MIDDLEBURY',
              rc: [
                { cid: 1, cn: 'ALEX BAILIFF', vc: 1550, isWriteIn: false, pn: 'DEMOCRATIC' },
                { cid: 2, cn: 'DANA OTHER', vc: 800, isWriteIn: false, pn: 'REPUBLICAN' },
              ],
            },
          ],
        },
        {
          ctyn: 'ADDISON',
          on: 'SHERIFF',
          vf: 1,
          cs: [
            {
              tn: 'County Wide',
              rc: [{ cid: 3, cn: 'ROBIN SHERIFF', vc: 9999, isWriteIn: false, pn: 'REPUBLICAN' }],
            },
            {
              tn: 'ORWELL',
              rc: [{ cid: 3, cn: 'ROBIN SHERIFF', vc: 600, isWriteIn: false, pn: 'REPUBLICAN' }],
            },
          ],
        },
        {
          ctyn: 'ADDISON',
          on: 'ASSISTANT JUDGE',
          vf: 2,
          cs: [
            {
              tn: 'District Wide',
              rc: [{ cid: 4, cn: 'JAMIE JUDGE', vc: 5000, isWriteIn: false, pn: 'DEMOCRATIC' }],
            },
            {
              tn: 'ORWELL',
              rc: [
                { cid: 4, cn: 'JAMIE JUDGE', vc: 500, isWriteIn: false, pn: 'DEMOCRATIC' },
                { cid: 5, cn: 'QUINN JUDGE', vc: 420, isWriteIn: false, pn: 'REPUBLICAN' },
                { cid: 6, cn: 'LEE THIRD', vc: 110, isWriteIn: false, pn: 'INDEPENDENT' },
              ],
            },
          ],
        },
      ],
    },
  ],
};

const SAMPLE_TOWN = {
  d: [
    {
      o: [
        {
          tn: 'ORWELL',
          on: 'JUSTICE OF THE PEACE - 2 YEARS',
          vf: 5,
          bq: null,
          cs: [
            {
              tn: 'ORWELL',
              rc: [
                {
                  cid: 10,
                  cn: 'CASEY MARKED',
                  vc: 528,
                  isWriteIn: false,
                  isWinner: true,
                  pn: 'INDEPENDENT',
                },
                {
                  cid: 11,
                  cn: 'SKYLER LOSER',
                  vc: 90,
                  isWriteIn: false,
                  isWinner: false,
                  pn: 'REPUBLICAN',
                },
              ],
            },
          ],
        },
        {
          tn: 'RIPTON',
          on: 'JUSTICE OF THE PEACE - 2 YEARS',
          vf: 5,
          bq: null,
          cs: [],
        },
        {
          tn: 'POWNAL',
          on: 'JUSTICE OF THE PEACE - 2 YEARS',
          vf: 2,
          bq: null,
          cs: [],
        },
        {
          tn: 'EMPTYVILLE',
          on: 'JUSTICE OF THE PEACE - 2 YEARS',
          vf: 5,
          bq: null,
          cs: [],
        },
      ],
    },
  ],
};

describe('vt-sos-nov-2026-winners', () => {
  it('never seats November 2026 winners before February 1, 2027', () => {
    expect(vtNov2026WinnersActive('2026-12-26')).toBe(false);
    expect(vtNov2026WinnersActive('2027-01-31')).toBe(false);
    expect(vtNov2026WinnersActive('2027-02-01')).toBe(true);

    const workbookByTown = parseVtCandidateSheet1Justices(SAMPLE_WORKBOOK);
    const early = parseVtNov2026Winners({
      countyPayload: SAMPLE_COUNTY,
      townPayload: SAMPLE_TOWN,
      workbookJusticesByTown: workbookByTown,
      today: '2027-01-31',
    });
    expect(early.rows).toEqual([]);
  });

  it('strips all home addresses, phones, and emails from Sheet 1 and ignores Sheet 2', () => {
    const byTown = parseVtCandidateSheet1Justices(SAMPLE_WORKBOOK);
    expect(byTown.get('RIPTON')).toEqual([
      {
        contest: 'Justice of the Peace',
        townKey: 'RIPTON',
        name: 'AVERY UNOPPOSED',
        party: 'Democratic',
      },
      {
        contest: 'Justice of the Peace',
        townKey: 'RIPTON',
        name: 'JORDAN UNOPPOSED',
        party: 'Republican',
      },
    ]);
    const serialized = JSON.stringify([...byTown.entries()]);
    expect(serialized).not.toContain('123 Private Lane');
    expect(serialized).not.toContain('802-555');
    expect(serialized).not.toContain('@example.org');
    expect(serialized).not.toContain('Writein');
  });

  it('seats winners on 2027-02-01 with 2-year High Bailiff terms, drops County Wide, and withholds contested towns', () => {
    const workbookByTown = parseVtCandidateSheet1Justices(SAMPLE_WORKBOOK);
    const parsed = parseVtNov2026Winners({
      countyPayload: SAMPLE_COUNTY,
      townPayload: SAMPLE_TOWN,
      workbookJusticesByTown: workbookByTown,
      today: '2027-02-01',
    });

    expect(parsed.droppedContact).toBe(0);
    expect(parsed.rows.every((row) => !rowCarriesContact(row))).toBe(true);
    expect(parsed.rows.every((row) => row.termStart === VT_NOV_2026_TERM_START)).toBe(true);

    // High Bailiff: 2-year term (2027-02-01 to 2029-01-31) and non-doubled votes (450 + 1550 = 2000).
    const bailiff = parsed.rows.find((r) => r.officeTitle === 'High Bailiff');
    expect(bailiff).toMatchObject({
      unit: { state: 'VT', name: 'Addison County', kind: 'county' },
      holder: { full: 'Alex Bailiff' },
      party: 'Democratic',
      termStart: '2027-02-01',
      termEnd: VT_NOV_2026_TWO_YEAR_TERM_END,
      termYears: 2,
    });
    expect(bailiff?.quote).toContain('2000 votes');
    expect(bailiff?.quote).not.toContain('11000');

    // Sheriff & Assistant Judge: 4-year terms (2027-02-01 to 2031-01-31).
    const sheriff = parsed.rows.find((r) => r.officeTitle === 'Sheriff');
    expect(sheriff).toMatchObject({
      termStart: '2027-02-01',
      termEnd: VT_NOV_2026_FOUR_YEAR_TERM_END,
      termYears: 4,
    });
    const assistantJudges = parsed.rows.filter((r) => r.officeTitle === 'Assistant Judge');
    expect(assistantJudges.map((r) => r.holder?.full)).toEqual(['Jamie Judge', 'Quinn Judge']);
    expect(assistantJudges.every((r) => r.termYears === 4 && r.termEnd === '2031-01-31')).toBe(
      true,
    );

    // Justices: marked winner in Orwell + 2 unopposed in Ripton; ZERO in contested Pownal or empty town.
    const justices = parsed.rows.filter((r) => r.officeTitle === 'Justice of the Peace');
    expect(justices.map((r) => [r.unit.name, r.holder?.full, r.termStart, r.termEnd])).toEqual([
      ['Orwell town', 'Casey Marked', '2027-02-01', '2029-01-31'],
      ['Ripton town', 'Avery Unopposed', '2027-02-01', '2029-01-31'],
      ['Ripton town', 'Jordan Unopposed', '2027-02-01', '2029-01-31'],
    ]);
    expect(parsed.rows.some((r) => r.unit.name.includes('Pownal'))).toBe(false);
    expect(parsed.stats).toEqual({
      countyWinners: 4,
      markedJusticeWinners: 1,
      markedJusticeTowns: 1,
      unopposedJusticeWinners: 2,
      unopposedJusticeTowns: 1,
      contestedTownsWithheld: 1,
      emptyTowns: 1,
    });
    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toContain('Private Lane');
    expect(serialized).not.toContain('802-555');
    expect(serialized).not.toContain('@example.org');
  });

  it('returns not_found before Feb 1, 2027 and fetches all shards on Feb 1, 2027', async () => {
    const bucket = createMemoryBucket();
    const countyPath = 'elections/68d61e96-1d28-4210-8c1d-8e90512ae105-cty-20261117185828.json';
    const townPath = 'elections/68d61e96-1d28-4210-8c1d-8e90512ae105-t-20261117185828.json';
    const indexJson = {
      electionDetails: { isOfficial: true },
      county: { isEnable: true, path: countyPath.replaceAll('/', '\\') },
      town: { isEnable: true, path: townPath.replaceAll('/', '\\') },
    };
    const fetcher = fakeFetcher(bucket, {
      [VT_OPEN_RESULTS_2026_GENERAL_URL]: {
        body: encodeJson(indexJson),
        contentType: 'application/json',
      },
      [`${VT_OPEN_RESULTS_ORIGIN}/${countyPath}`]: {
        body: encodeJson(SAMPLE_COUNTY),
        contentType: 'application/json',
      },
      [`${VT_OPEN_RESULTS_ORIGIN}/${townPath}`]: {
        body: encodeJson(SAMPLE_TOWN),
        contentType: 'application/json',
      },
      [VT_CANDIDATE_WORKBOOK_2026_URL]: {
        body: SAMPLE_WORKBOOK,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
    });

    const beforeStart = fixtureContext({ bucket, fetcher, now: new Date('2027-01-31T12:00:00Z') });
    expect(await readVtNov2026Winners(beforeStart)).toEqual({
      kind: 'not_found',
      directory: VT_NOV_2026_WINNERS_ID,
      url: VT_OPEN_RESULTS_2026_GENERAL_URL,
    });

    const onStart = fixtureContext({ bucket, fetcher, now: new Date('2027-02-01T12:00:00Z') });
    const result = await readVtNov2026Winners(onStart);
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.rows).toHaveLength(7);
      expect(result.counts.droppedContact).toBe(0);
      expect(result.rows.every((row) => row.termStart === '2027-02-01')).toBe(true);
    }
  });

  it('preserves distinct unopposed justices who share first and last names and parses the saved 2026 general sample', async () => {
    const familyWorkbook = makeXlsx([
      {
        name: 'Candidate Listing',
        rows: [
          WORKBOOK_HEADERS,
          [
            'Justice of the Peace',
            'EAST HAVEN',
            'GEORGE RUGGLES',
            'East Haven',
            'REPUBLICAN',
            '1 Private Ln',
            'East Haven',
            'VT',
            '05837',
            '802-555-0101',
            '',
            'g1@example.org',
            '',
            '2',
            '5',
            '',
          ],
          [
            'Justice of the Peace',
            'EAST HAVEN',
            'GEORGE T RUGGLES JR',
            'East Haven',
            'REPUBLICAN',
            '2 Private Ln',
            'East Haven',
            'VT',
            '05837',
            '802-555-0102',
            '',
            'g2@example.org',
            '',
            '2',
            '5',
            '',
          ],
          [
            'Justice of the Peace',
            'FAIR HAVEN',
            'JOHN "JACK" ADAMS',
            'Fair Haven',
            'DEMOCRATIC',
            '3 Private Ln',
            'Fair Haven',
            'VT',
            '05743',
            '',
            '',
            '',
            '',
            '2',
            '10',
            '',
          ],
          [
            'Justice of the Peace',
            'FAIR HAVEN',
            'JOHN T. ADAMS',
            'Fair Haven',
            'REPUBLICAN',
            '4 Private Ln',
            'Fair Haven',
            'VT',
            '05743',
            '',
            '',
            '',
            '',
            '2',
            '10',
            '',
          ],
        ],
      },
    ]);
    const wbMap = parseVtCandidateSheet1Justices(familyWorkbook);
    const parsedUnopposed = parseVtNov2026Winners({
      countyPayload: { d: [] },
      townPayload: {
        d: [
          {
            o: [
              { on: 'JUSTICE OF THE PEACE', tn: 'EAST HAVEN', vf: 5, cs: [] },
              { on: 'JUSTICE OF THE PEACE', tn: 'FAIR HAVEN', vf: 10, cs: [] },
            ],
          },
        ],
      },
      workbookJusticesByTown: wbMap,
      today: '2027-02-01',
    });
    expect(parsedUnopposed.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['East Haven town', 'George Ruggles'],
      ['East Haven town', 'George T Ruggles Jr'],
      ['Fair Haven town', 'John "Jack" Adams'],
      ['Fair Haven town', 'John T. Adams'],
    ]);

    const samplePath = join(
      import.meta.dirname,
      '..',
      'state-results',
      '__fixtures__',
      'vt-open-results',
      'vt-2026-general-sample.json',
    );
    const { bytes } = await readSavedSample(samplePath);
    const sample = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as {
      county: unknown;
      town: unknown;
    };
    expect(
      parseVtNov2026Winners({
        countyPayload: sample.county,
        townPayload: sample.town,
        workbookJusticesByTown: new Map(),
        today: '2027-01-31',
      }).rows,
    ).toEqual([]);

    const onFeb1 = parseVtNov2026Winners({
      countyPayload: sample.county,
      townPayload: sample.town,
      workbookJusticesByTown: new Map(),
      today: '2027-02-01',
    });
    expect(onFeb1.stats.countyWinners).toBe(6);
    expect(onFeb1.stats.markedJusticeTowns).toBe(7);
    expect(onFeb1.stats.markedJusticeWinners).toBe(41);
    expect(onFeb1.rows.every((r) => r.termStart === '2027-02-01')).toBe(true);
    expect(onFeb1.rows.filter((r) => r.officeTitle === 'Assistant Judge')).toHaveLength(2);
    expect(onFeb1.rows.find((r) => r.officeTitle === 'High Bailiff')).toMatchObject({
      termYears: 2,
      termEnd: '2029-01-31',
    });
  });
});
