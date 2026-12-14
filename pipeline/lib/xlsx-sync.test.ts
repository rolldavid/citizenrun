import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { XlsxFormatError, writeXlsx } from './xlsx.ts';
import { readFirstSheetSync, readSheetsSync } from './xlsx-sync.ts';

describe('readFirstSheetSync', () => {
  it('reads the first sheet as written, with gaps as null and empty rows left out', async () => {
    const workbook = await writeXlsx([
      {
        name: 'List',
        rows: [
          ['Office', 'Candidate', 'Party', 'City'],
          ['Governor', 'Fixture "Fix" Person, Jr.', 'Independent', 'Testville'],
          ['Office B', 'Other Person', null, 'Testville'],
          [null, null, null, null],
          ['Office C', 12, 3.5, null],
        ],
      },
      { name: 'Second', rows: [['not read']] },
    ]);
    expect(readFirstSheetSync(workbook)).toEqual([
      ['Office', 'Candidate', 'Party', 'City'],
      ['Governor', 'Fixture "Fix" Person, Jr.', 'Independent', 'Testville'],
      ['Office B', 'Other Person', null, 'Testville'],
      ['Office C', '12', '3.5'],
    ]);
  });

  it('refuses bytes that are not a workbook', () => {
    expect(() => readFirstSheetSync(new TextEncoder().encode('<html>blocked</html>'))).toThrow(
      XlsxFormatError,
    );
  });
});

/** A stored (uncompressed) zip of the given parts, as a workbook writer could write it. */
function storedZip(parts: Readonly<Record<string, string>>): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(parts)) {
    const nameBytes = Buffer.from(name, 'utf8');
    const data = Buffer.from(text, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(parts).length, 8);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

/** A one-sheet workbook whose sheet data is `sheetData` and whose shared strings are `strings`. */
function workbookWith(sheetData: string, strings: readonly string[]): Uint8Array {
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  return storedZip({
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="List" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    'xl/sharedStrings.xml': `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="${main}" count="${String(strings.length)}" uniqueCount="${String(strings.length)}">${strings.map((text) => `<si><t>${text}</t></si>`).join('')}</sst>`,
    'xl/worksheets/sheet1.xml': `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${main}"><sheetData>${sheetData}</sheetData></worksheet>`,
  });
}

describe('shared-string cells', () => {
  const strings = ['Office', 'Candidate', 'Governor', 'Fixture Person'];

  it('a shared-string cell with no value reads as null (ECMA-376 allows it)', () => {
    const workbook = workbookWith(
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
        '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" t="s"/><c r="C2" t="s"><v>3</v></c></row>' +
        '<row r="3"><c r="A3" t="s"/></row>',
      strings,
    );
    expect(readFirstSheetSync(workbook)).toEqual([
      ['Office', 'Candidate'],
      ['Governor', null, 'Fixture Person'],
    ]);
  });

  it.each([
    ['an index past the shared strings', '<c r="A1" t="s"><v>4</v></c>'],
    ['a negative index', '<c r="A1" t="s"><v>-1</v></c>'],
    ['an index that is not a whole number', '<c r="A1" t="s"><v>1.5</v></c>'],
    ['an index that is not a number', '<c r="A1" t="s"><v>Office</v></c>'],
    ['an empty value', '<c r="A1" t="s"><v></v></c>'],
  ])('a shared-string cell with %s still throws', (_label, cell) => {
    const workbook = workbookWith(`<row r="1">${cell}</row>`, strings);
    expect(() => readFirstSheetSync(workbook)).toThrow(XlsxFormatError);
  });

  it('a cell reference that is not readable still throws', () => {
    const workbook = workbookWith('<row r="1"><c r="1A" t="s"><v>0</v></c></row>', strings);
    expect(() => readFirstSheetSync(workbook)).toThrow(XlsxFormatError);
  });
});

describe('readSheetsSync', () => {
  it('reads every sheet in workbook order with its name, and stops at the limit', async () => {
    const workbook = await writeXlsx([
      {
        name: 'General Election Candidates',
        rows: [
          ['Office', 'Candidate Name'],
          ['Governor', 'Fixture Person'],
        ],
      },
      {
        name: 'Judicial Retention',
        rows: [
          ['Office', 'Judge (Ballot Name)'],
          ['Judge', 'Other Person'],
        ],
      },
    ]);
    expect(readSheetsSync(workbook)).toEqual([
      {
        name: 'General Election Candidates',
        rows: [
          ['Office', 'Candidate Name'],
          ['Governor', 'Fixture Person'],
        ],
      },
      {
        name: 'Judicial Retention',
        rows: [
          ['Office', 'Judge (Ballot Name)'],
          ['Judge', 'Other Person'],
        ],
      },
    ]);
    expect(readSheetsSync(workbook, 1).map((sheet) => sheet.name)).toEqual([
      'General Election Candidates',
    ]);
  });
});
