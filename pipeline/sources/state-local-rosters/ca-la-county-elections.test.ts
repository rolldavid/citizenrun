import { Readable } from 'node:stream';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  CA_LA_COUNTY_ELECTIONS,
  LA_FILING_LIST_2024_URL,
  LA_FILING_LIST_2026_URL,
  LA_RESULTS_ZIP_2024_URL,
  LA_RESULTS_ZIP_2026_URL,
  SOURCE_IDS,
  deriveLaCountyElections,
  parseBiffXlsSheet,
  parseLaCandidateName,
  parseLaContestTitle,
  parseLaCountyZipContest,
  parseLaFilingListHtml,
  parseLaResultWorkbook,
  readCaLaCountyElections,
} from './ca-la-county-elections.ts';
import type { LaResultContest } from './ca-la-county-elections.ts';

// --- Minimal OLE2/CFB + BIFF5 (.xls) and ZIP fixture builders ----------------------------------

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function buildCfbWithStream(streamName: string, streamData: Uint8Array): Uint8Array {
  // Always pad stream >= 4096 bytes so it sits in regular FAT sectors (above miniStreamCutoff).
  const paddedStreamLen = Math.max(4096, Math.ceil(streamData.byteLength / 512) * 512);
  const streamSectors = paddedStreamLen / 512;
  // Layout: header (512B), sector 0 = FAT, sector 1 = Directory, sectors 2..2+N-1 = stream.
  const totalSectors = 2 + streamSectors;
  const out = new Uint8Array(512 + totalSectors * 512);
  const dv = new DataView(out.buffer);

  // Header magic + constants
  const sig = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  sig.forEach((b, i) => {
    out[i] = b;
  });
  dv.setUint16(0x18, 0x003e, true); // minor version
  dv.setUint16(0x1a, 0x0003, true); // major version 3 (512-byte sectors)
  dv.setUint16(0x1c, 0xfffe, true); // little endian
  dv.setUint16(0x1e, 9, true); // sector shift = 512
  dv.setUint16(0x20, 6, true); // mini sector shift = 64
  dv.setUint32(0x2c, 1, true); // 1 FAT sector
  dv.setUint32(0x30, 1, true); // first dir sector = 1
  dv.setUint32(0x38, 0x1000, true); // mini stream cutoff = 4096
  dv.setUint32(0x3c, 0xfffffffe, true); // first mini FAT = ENDOFCHAIN
  dv.setUint32(0x40, 0, true); // mini FAT sector count
  dv.setUint32(0x44, 0xfffffffe, true); // first DIFAT = ENDOFCHAIN
  dv.setUint32(0x48, 0, true); // DIFAT sector count
  dv.setUint32(0x4c, 0, true); // DIFAT[0] = sector 0 (FAT)
  for (let i = 1; i < 109; i += 1) {
    dv.setUint32(0x4c + i * 4, 0xffffffff, true);
  }

  // Sector 0: FAT
  const fatOffset = 512;
  for (let i = 0; i < 128; i += 1) dv.setUint32(fatOffset + i * 4, 0xffffffff, true);
  dv.setUint32(fatOffset + 0 * 4, 0xfffffffd, true); // FATSECT
  dv.setUint32(fatOffset + 1 * 4, 0xfffffffe, true); // Directory ENDOFCHAIN
  for (let i = 0; i < streamSectors; i += 1) {
    const next = i + 1 < streamSectors ? 2 + i + 1 : 0xfffffffe;
    dv.setUint32(fatOffset + (2 + i) * 4, next, true);
  }

  // Sector 1: Directory entries (entry 0 = Root Entry, entry 1 = streamName)
  const dirOffset = 512 + 512;
  const writeDirEntry = (
    index: number,
    name: string,
    objType: number,
    startSector: number,
    size: number,
    childId: number,
  ): void => {
    const base = dirOffset + index * 128;
    for (let i = 0; i < name.length; i += 1) {
      dv.setUint16(base + i * 2, name.charCodeAt(i), true);
    }
    dv.setUint16(base + name.length * 2, 0, true);
    dv.setUint16(base + 0x40, (name.length + 1) * 2, true);
    out[base + 0x42] = objType;
    out[base + 0x43] = 1; // black
    dv.setUint32(base + 0x44, 0xffffffff, true); // left sibling
    dv.setUint32(base + 0x48, 0xffffffff, true); // right sibling
    dv.setUint32(base + 0x4c, childId, true);
    dv.setUint32(base + 0x74, startSector, true);
    dv.setUint32(base + 0x78, size, true);
  };
  writeDirEntry(0, 'Root Entry', 5, 0xfffffffe, 0, 1);
  writeDirEntry(1, streamName, 2, 2, paddedStreamLen, 0xffffffff);

  // Sectors 2..: stream data
  out.set(streamData, 512 + 2 * 512);
  return out;
}

function biffRec(id: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + payload.byteLength);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, id, true);
  dv.setUint16(2, payload.byteLength, true);
  out.set(payload, 4);
  return out;
}

function biff5Label(row: number, col: number, text: string): Uint8Array {
  const bytes = Buffer.from(text, 'latin1');
  const payload = new Uint8Array(8 + bytes.length);
  const dv = new DataView(payload.buffer);
  dv.setUint16(0, row, true);
  dv.setUint16(2, col, true);
  dv.setUint16(4, 0, true); // xf
  dv.setUint16(6, bytes.length, true);
  payload.set(bytes, 8);
  return biffRec(0x0204, payload);
}

function biffNumber(row: number, col: number, value: number): Uint8Array {
  const payload = new Uint8Array(14);
  const dv = new DataView(payload.buffer);
  dv.setUint16(0, row, true);
  dv.setUint16(2, col, true);
  dv.setUint16(4, 0, true);
  dv.setFloat64(6, value, true);
  return biffRec(0x0203, payload);
}

function biffMulRk(row: number, firstCol: number, ints: readonly number[]): Uint8Array {
  const payload = new Uint8Array(4 + ints.length * 6 + 2);
  const dv = new DataView(payload.buffer);
  dv.setUint16(0, row, true);
  dv.setUint16(2, firstCol, true);
  ints.forEach((n, idx) => {
    const p = 4 + idx * 6;
    dv.setUint16(p, 0, true); // xf
    dv.setUint32(p + 2, ((n << 2) | 0x02) >>> 0, true); // integer RK
  });
  dv.setUint16(payload.byteLength - 2, firstCol + ints.length - 1, true);
  return biffRec(0x00bd, payload);
}

function buildLaBiff5Workbook(spec: {
  readonly shortTitle: string;
  readonly cc: string;
  readonly voteFor: number;
  readonly candidates: readonly string[];
  readonly precincts: readonly {
    readonly location: string;
    readonly polling: readonly number[];
    readonly vbm: readonly number[];
  }[];
}): Uint8Array {
  const bofGlobal = new Uint8Array(16);
  new DataView(bofGlobal.buffer).setUint16(0, 0x0500, true); // BIFF5
  new DataView(bofGlobal.buffer).setUint16(2, 0x0005, true); // globals
  const codepage = new Uint8Array([0xe4, 0x04]); // 1252

  const bofSheet = new Uint8Array(16);
  new DataView(bofSheet.buffer).setUint16(0, 0x0600, true); // matches real LA RR/CC quirk
  new DataView(bofSheet.buffer).setUint16(2, 0x0010, true); // worksheet

  const recs: Uint8Array[] = [
    biffRec(0x0809, bofGlobal),
    biffRec(0x0042, codepage),
    biffRec(0x000a, new Uint8Array(0)),
    biffRec(0x0809, bofSheet),
    biff5Label(0, 0, 'COUNTY OF LOS ANGELES'),
    biff5Label(0, 1, 'GENERAL ELECTION'),
    biff5Label(1, 0, spec.shortTitle),
    biff5Label(1, 1, 'Non Partisan'),
    biff5Label(1, 2, 'N'),
    biff5Label(1, 3, spec.cc),
    biffNumber(1, 4, spec.voteFor),
    biff5Label(2, 0, 'LOCATION'),
    biff5Label(2, 1, 'PRECINCT'),
    biff5Label(2, 2, 'SERIAL'),
    biff5Label(2, 3, 'BALLOT GROUP'),
    biff5Label(2, 4, 'VOTE BY MAIL ONLY'),
    biff5Label(2, 5, 'REGISTRATION'),
    biff5Label(2, 6, 'TYPE'),
    biff5Label(2, 7, 'BALLOTS CAST'),
    ...spec.candidates.map((name, idx) => biff5Label(2, 8 + idx, name)),
  ];

  let r = 3;
  for (const p of spec.precincts) {
    const totals = p.polling.map((v, i) => v + (p.vbm[i] ?? 0));
    recs.push(biff5Label(r, 0, p.location), biff5Label(r, 6, 'POLLING PLACE'));
    recs.push(biffMulRk(r, 7, [p.polling.reduce((a, b) => a + b, 0), ...p.polling]));
    r += 1;
    recs.push(biff5Label(r, 0, p.location), biff5Label(r, 6, 'VBM PORTION'));
    recs.push(biffMulRk(r, 7, [p.vbm.reduce((a, b) => a + b, 0), ...p.vbm]));
    r += 1;
    recs.push(biff5Label(r, 0, p.location), biff5Label(r, 6, 'TOTAL'));
    recs.push(biffMulRk(r, 7, [totals.reduce((a, b) => a + b, 0), ...totals]));
    r += 1;
  }
  recs.push(biffRec(0x000a, new Uint8Array(0)));
  return buildCfbWithStream('Book', concatBytes(recs));
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) !== 0 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(
  files: readonly { readonly name: string; readonly data: Uint8Array }[],
): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = Buffer.from(file.name, 'utf8');
    const compressed = deflateRawSync(file.data);
    const crc = crc32(file.data);

    const local = new Uint8Array(30 + nameBytes.length);
    const ldv = new DataView(local.buffer);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true);
    ldv.setUint16(8, 8, true); // deflate
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, compressed.byteLength, true);
    ldv.setUint32(22, file.data.byteLength, true);
    ldv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    localParts.push(local, compressed);

    const central = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(central.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(10, 8, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, compressed.byteLength, true);
    cdv.setUint32(24, file.data.byteLength, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.byteLength + compressed.byteLength;
  }

  const centralBlob = concatBytes(centralParts);
  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(8, files.length, true);
  edv.setUint16(10, files.length, true);
  edv.setUint32(12, centralBlob.byteLength, true);
  edv.setUint32(16, offset, true);

  return concatBytes([...localParts, centralBlob, eocd]);
}

function filingRowHtml(spec: {
  readonly name: string;
  readonly contestTitle: string;
  readonly contestId: string;
  readonly nomFile: string;
  readonly writeIn?: 'Y' | 'N';
  readonly incumbent?: string;
  readonly piiBlock?: string;
}): string {
  const escapedTitle = spec.contestTitle.replace(/'/gu, "\\'");
  const pii =
    spec.piiBlock ??
    '<br>1234 Oakwood Ave, Pasadena, CA 91101<br>(626) 555-0199<br>candidate@example.org<br>Occupation: Attorney';
  return `<tr>
    <td headers="last_name" class="m_span firstCell m_toggle" onclick="mDetailedDisplay('','${spec.writeIn ?? 'N'}','${spec.incumbent ?? ''}','','','','','7/13/2026','${spec.nomFile}','${escapedTitle}','${spec.contestId}','0')"><b><a href="#">${spec.name}</a></b>${pii}</td>
    <td headers="last_name" class="m_hide"><b>${spec.name}</b>${pii}</td>
    <td headers="party_name" class="m_hide"></td>
    <td headers="write_in" class="m_hide">${spec.writeIn ?? 'N'}</td>
    <td headers="incumbent" class="m_hide">${spec.incumbent ?? ''}</td>
    <td headers="nom_file" class="m_hide">${spec.nomFile}</td>
    <td headers="contest_title" class="m_hide" onclick="searchByOfficePartial('${escapedTitle}','${spec.contestId}')">${spec.contestTitle}</td>
  </tr>`;
}

// --- Unit tests --------------------------------------------------------------------------------

describe('ca-la-county-elections', () => {
  it('declares matching SOURCE_IDS and directory metadata', () => {
    expect(SOURCE_IDS).toEqual(['ca-la-county-elections']);
    expect(CA_LA_COUNTY_ELECTIONS.key).toBe('ca-la-county-elections');
    expect(CA_LA_COUNTY_ELECTIONS.state).toBe('CA');
    expect(CA_LA_COUNTY_ELECTIONS.hosts).toEqual(['www.lavote.gov', 'content.lavote.gov']);
  });

  it('parses LA County legacy BIFF5 .xls workbooks summing only TOTAL rows without double-counting', () => {
    const xls = buildLaBiff5Workbook({
      shortTitle: 'OAKVIEW UNIFIED SCHOOL-TR 2',
      cc: 'cc10604',
      voteFor: 1,
      candidates: ['ALANA BARNES', 'SAMUEL YOO'],
      precincts: [
        { location: 'CERRITOS', polling: [111, 286], vbm: [857, 1382] },
        { location: 'NORWALK', polling: [22, 41], vbm: [159, 230] },
      ],
    });

    const grid = parseBiffXlsSheet(xls);
    expect(grid[0]?.[0]).toBe('COUNTY OF LOS ANGELES');
    expect(grid[1]?.[3]).toBe('cc10604');
    expect(grid[1]?.[4]).toBe(1);

    const parsed = parseLaResultWorkbook(xls, 'OAKVIEW_UNIF_SCH-TR_2_4348-cc10604.xls');
    expect(parsed).toEqual({
      contestId: '10604',
      shortTitle: 'OAKVIEW UNIFIED SCHOOL-TR 2',
      voteFor: 1,
      candidates: [
        { name: 'ALANA BARNES', votes: 111 + 857 + 22 + 159 },
        { name: 'SAMUEL YOO', votes: 286 + 1382 + 41 + 230 },
      ],
      totalRows: 2,
    });
    expect(parseBiffXlsSheet(new Uint8Array([1, 2, 3, 4]))).toEqual([]);
  });

  it('parses LA County contest titles and candidate names cleanly while skipping statewide races', () => {
    expect(
      parseLaContestTitle('ABC UNIFIED SCHOOL DISTRICT Governing Board Member, Trustee Area No. 2'),
    ).toEqual({
      unitName: 'ABC Unified School District',
      unitKind: 'school_district',
      officeTitle: 'Governing Board Member',
      bodyName: 'Governing Board',
      seat: 'Trustee Area 2',
      isSingleSeat: true,
      unexpiredTermEnd: null,
    });

    expect(
      parseLaContestTitle(
        'ALTADENA LIBRARY DISTRICT Member, Board of Trustees, Trustee Area No. 3',
      ),
    ).toEqual({
      unitName: 'Altadena Library District',
      unitKind: 'special_district',
      officeTitle: 'Trustee',
      bodyName: 'Board of Trustees',
      seat: 'Trustee Area 3',
      isSingleSeat: true,
      unexpiredTermEnd: null,
    });

    expect(
      parseLaContestTitle(
        'WATER REPLENISHMENT DISTRICT OF SOUTHERN CALIFORNIA Member, Board of Directors, Division 4',
      ),
    ).toEqual({
      unitName: 'Water Replenishment District of Southern California',
      unitKind: 'special_district',
      officeTitle: 'Director',
      bodyName: 'Board of Directors',
      seat: 'Division 4',
      isSingleSeat: true,
      unexpiredTermEnd: null,
    });

    expect(
      parseLaContestTitle(
        'LITTLE LAKE CITY SCHOOL DISTRICT SPECIAL ELECTION Governing Board Member, Trustee Area No. 5 (Unexpired term ending December 12, 2028)',
      ),
    ).toMatchObject({
      unitName: 'Little Lake City School District',
      seat: 'Trustee Area 5',
      unexpiredTermEnd: '2028-12-12',
    });

    expect(parseLaContestTitle('SUPERINTENDENT OF PUBLIC INSTRUCTION')).toBeNull();
    expect(parseLaCountyZipContest('SHERIFF')).toMatchObject({
      unitName: 'Los Angeles County',
      unitKind: 'county',
      officeTitle: 'Sheriff',
      isSingleSeat: true,
    });
    expect(parseLaCountyZipContest('SUPERVISOR DISTRICT 2')).toMatchObject({
      unitName: 'Los Angeles County',
      unitKind: 'county',
      officeTitle: 'Supervisor',
      seat: 'District 2',
    });

    expect(parseLaCandidateName('MARIA DE LA CRUZ')?.full).toBe('Maria de la Cruz');
    expect(parseLaCandidateName("ROBERT O'CONNOR JR.")?.full).toBe("Robert O'Connor Jr.");
    expect(parseLaCandidateName('CARLOS GARCIA-LOPEZ')?.full).toBe('Carlos Garcia-Lopez');
    expect(parseLaCandidateName('PATRICK W. MCDONALD')?.full).toBe('Patrick W. McDonald');
  });

  it('strips all candidate PII from filing list HTML and excludes write-ins and unfiled rows', () => {
    const html = `<table><tbody>
      ${filingRowHtml({
        name: 'ELENA BROOKS',
        contestTitle: 'OAKVIEW UNIFIED SCHOOL DISTRICT Governing Board Member, Trustee Area No. 1',
        contestId: '10601',
        nomFile: '7/20/2026',
        incumbent: 'E',
        piiBlock:
          '<br>456 Maple Dr, Los Angeles, CA 90012<br>(213) 555-0144<br>elena.brooks@example.org<br>Occupation: Educator',
      })}
      ${filingRowHtml({
        name: 'WRITEIN PERSON',
        contestTitle: 'OAKVIEW UNIFIED SCHOOL DISTRICT Governing Board Member, Trustee Area No. 1',
        contestId: '10601',
        nomFile: '9/01/2026',
        writeIn: 'Y',
      })}
      ${filingRowHtml({
        name: 'UNFILED PERSON',
        contestTitle: 'OAKVIEW UNIFIED SCHOOL DISTRICT Governing Board Member, Trustee Area No. 1',
        contestId: '10601',
        nomFile: '',
      })}
    </tbody></table>`;

    const parsed = parseLaFilingListHtml(html, 2026);
    expect(parsed.droppedPii).toBe(0);
    expect(parsed.contests).toHaveLength(1);
    expect(parsed.contests[0]?.qualifiedFilers).toEqual([
      { name: 'ELENA BROOKS', nomFile: '7/20/2026', writeIn: false, incumbent: 'E' },
    ]);

    const derived = deriveLaCountyElections({
      filing2026: parsed.contests,
      results2026: new Map(),
      filing2024: [],
      results2024: new Map(),
      readOn: '2026-12-26',
    });
    expect(derived.rows).toHaveLength(1);
    for (const row of derived.rows) {
      expect(looksPersonal(row.quote)).toBe(false);
      expect(looksPersonal(row.holder?.full ?? '')).toBe(false);
      expect(row.quote).not.toMatch(/555-|Maple Dr|@example\.org|Occupation/u);
    }
  });

  it('seats unopposed filers missing from zip, takes contested 2026 winners + Dec 7 Sheriff, and joins 2024 + 2026 under one directory key', () => {
    // Oakview Unified School District (5-member staggered board):
    // - 2026 Trustee Area 1: unopposed (missing from 4348 zip) -> Elena Brooks
    // - 2026 Trustee Area 2: contested (in 4348 zip) -> Samuel Yoo beats Alana Barnes
    // - 2026 Trustee Area 5 (Unexpired term ending Dec 8, 2028): unopposed -> Nora Patel
    //   (supersedes 2024 Trustee Area 5 holder!)
    // - 2024 Trustee Area 3: unopposed (missing from 4324 zip) -> David Morales
    // - 2024 Trustee Area 4: contested (in 4324 zip) -> Hannah Diaz
    // - 2024 Trustee Area 5: contested (in 4324 zip) -> Former Holder (superseded by 2026!)
    // - 2024 Unexpired term ending Dec 11, 2026: expired -> MUST be dropped!
    // Valley Crest Water District (at-large 5-member staggered board):
    // - 2026 at-large (missing from zip, 3 filers) + 2024 at-large (missing from zip, 2 filers) = 5 complete!
    // LA County Sheriff (2026 zip-only): Robert Morales (term start 2026-12-07).
    const html2026 = `<table><tbody>
      ${filingRowHtml({
        name: 'ELENA BROOKS',
        contestTitle: 'OAKVIEW UNIFIED SCHOOL DISTRICT Governing Board Member, Trustee Area No. 1',
        contestId: '10601',
        nomFile: '7/20/2026',
      })}
      ${filingRowHtml({
        name: 'ALANA BARNES',
        contestTitle: 'OAKVIEW UNIFIED SCHOOL DISTRICT Governing Board Member, Trustee Area No. 2',
        contestId: '10602',
        nomFile: '7/20/2026',
      })}
      ${filingRowHtml({
        name: 'SAMUEL YOO',
        contestTitle: 'OAKVIEW UNIFIED SCHOOL DISTRICT Governing Board Member, Trustee Area No. 2',
        contestId: '10602',
        nomFile: '7/21/2026',
      })}
      ${filingRowHtml({
        name: 'NORA PATEL',
        contestTitle:
          'OAKVIEW UNIFIED SCHOOL DISTRICT SPECIAL ELECTION Governing Board Member, Trustee Area No. 5 (Unexpired term ending December 8, 2028)',
        contestId: '10605',
        nomFile: '7/25/2026',
      })}
      ${filingRowHtml({
        name: 'VICTOR ALVAREZ',
        contestTitle: 'VALLEY CREST WATER DISTRICT Member, Board of Directors',
        contestId: '10380',
        nomFile: '7/22/2026',
      })}
      ${filingRowHtml({
        name: 'CLAIRE BENNETT',
        contestTitle: 'VALLEY CREST WATER DISTRICT Member, Board of Directors',
        contestId: '10380',
        nomFile: '7/23/2026',
      })}
      ${filingRowHtml({
        name: 'MARCUS CHEN',
        contestTitle: 'VALLEY CREST WATER DISTRICT Member, Board of Directors',
        contestId: '10380',
        nomFile: '7/24/2026',
      })}
    </tbody></table>`;

    const html2024 = `<table><tbody>
      ${filingRowHtml({
        name: 'DAVID MORALES',
        contestTitle: 'OAKVIEW UNIFIED SCHOOL DISTRICT Governing Board Member, Trustee Area No. 3',
        contestId: '9603',
        nomFile: '7/18/2024',
      })}
      ${filingRowHtml({
        name: 'HANNAH DIAZ',
        contestTitle: 'OAKVIEW UNIFIED SCHOOL DISTRICT Governing Board Member, Trustee Area No. 4',
        contestId: '9604',
        nomFile: '7/19/2024',
      })}
      ${filingRowHtml({
        name: 'KEVIN PARK',
        contestTitle: 'OAKVIEW UNIFIED SCHOOL DISTRICT Governing Board Member, Trustee Area No. 4',
        contestId: '9604',
        nomFile: '7/19/2024',
      })}
      ${filingRowHtml({
        name: 'FORMER TRUSTEE',
        contestTitle: 'OAKVIEW UNIFIED SCHOOL DISTRICT Governing Board Member, Trustee Area No. 5',
        contestId: '9605',
        nomFile: '7/19/2024',
      })}
      ${filingRowHtml({
        name: 'EXPIRED SHORTTERM',
        contestTitle:
          'OAKVIEW UNIFIED SCHOOL DISTRICT SPECIAL ELECTION Governing Board Member (Unexpired term ending December 11, 2026)',
        contestId: '9609',
        nomFile: '7/19/2024',
      })}
      ${filingRowHtml({
        name: 'GRACE KIM',
        contestTitle: 'VALLEY CREST WATER DISTRICT Member, Board of Directors',
        contestId: '9380',
        nomFile: '7/18/2024',
      })}
      ${filingRowHtml({
        name: 'OLIVER GRANT',
        contestTitle: 'VALLEY CREST WATER DISTRICT Member, Board of Directors',
        contestId: '9380',
        nomFile: '7/18/2024',
      })}
    </tbody></table>`;

    const results2026 = new Map<string, LaResultContest>([
      [
        '10602',
        {
          contestId: '10602',
          shortTitle: 'OAKVIEW UNIFIED SCHOOL-TR 2',
          voteFor: 1,
          candidates: [
            { name: 'ALANA BARNES', votes: 1149 },
            { name: 'SAMUEL YOO', votes: 1939 },
          ],
          totalRows: 2,
        },
      ],
      [
        '10823',
        {
          contestId: '10823',
          shortTitle: 'SHERIFF',
          voteFor: 1,
          candidates: [
            { name: 'ROBERT MORALES', votes: 2_002_215 },
            { name: 'ALEX VARGAS', votes: 848_424 },
          ],
          totalRows: 100,
        },
      ],
    ]);

    const results2024 = new Map<string, LaResultContest>([
      [
        '9604',
        {
          contestId: '9604',
          shortTitle: 'OAKVIEW UNIFIED SCHOOL-TR 4',
          voteFor: 1,
          candidates: [
            { name: 'HANNAH DIAZ', votes: 3100 },
            { name: 'KEVIN PARK', votes: 2450 },
          ],
          totalRows: 4,
        },
      ],
      [
        '9605',
        {
          contestId: '9605',
          shortTitle: 'OAKVIEW UNIFIED SCHOOL-TR 5',
          voteFor: 1,
          candidates: [{ name: 'FORMER TRUSTEE', votes: 2900 }],
          totalRows: 4,
        },
      ],
    ]);

    const derived = deriveLaCountyElections({
      filing2026: parseLaFilingListHtml(html2026, 2026).contests,
      results2026,
      filing2024: parseLaFilingListHtml(html2024, 2024).contests,
      results2024,
      readOn: '2026-12-26',
    });

    expect(derived.unopposed2026Contests).toBe(3);
    expect(derived.unopposed2024Contests).toBe(2);
    expect(derived.contested2026Contests).toBe(2);
    expect(derived.contested2024Contests).toBe(2);
    expect(derived.heldOverFiled).toBe(0);
    expect(derived.heldBeforeTermStart).toBe(0);

    // Every row shares the single directory key
    expect(new Set(derived.rows.map((r) => r.directory))).toEqual(
      new Set(['ca-la-county-elections']),
    );

    // Oakview Unified arrives COMPLETE with all 5 trustee areas (2026 TA5 supersedes 2024 TA5,
    // and expired 2024 short-term seat is excluded).
    const oakview = derived.rows.filter((r) => r.unit.name === 'Oakview Unified School District');
    expect(oakview.map((r) => [r.seat, r.holder?.full, r.termStart, r.termEnd])).toEqual([
      ['Trustee Area 1', 'Elena Brooks', '2026-12-11', '2030-12-13'],
      ['Trustee Area 2', 'Samuel Yoo', '2026-12-11', '2030-12-13'],
      ['Trustee Area 3', 'David Morales', '2024-12-13', '2028-12-08'],
      ['Trustee Area 4', 'Hannah Diaz', '2024-12-13', '2028-12-08'],
      ['Trustee Area 5', 'Nora Patel', '2026-12-11', '2028-12-08'],
    ]);

    // Valley Crest Water District arrives COMPLETE with all 5 staggered members
    const water = derived.rows.filter((r) => r.unit.name === 'Valley Crest Water District');
    expect(water).toHaveLength(5);
    expect(water.map((r) => [r.holder?.full, r.termStart, r.termEnd])).toEqual([
      ['Claire Bennett', '2026-12-04', '2030-12-06'],
      ['Grace Kim', '2024-12-06', '2028-12-01'],
      ['Marcus Chen', '2026-12-04', '2030-12-06'],
      ['Oliver Grant', '2024-12-06', '2028-12-01'],
      ['Victor Alvarez', '2026-12-04', '2030-12-06'],
    ]);

    // LA County Sheriff has LA County Charter Dec 7, 2026 term start
    const sheriff = derived.rows.find((r) => r.officeTitle === 'Sheriff');
    expect(sheriff).toMatchObject({
      unit: { state: 'CA', name: 'Los Angeles County', kind: 'county', county: 'Los Angeles' },
      holder: { full: 'Robert Morales' },
      termStart: '2026-12-07',
      termEnd: '2030-12-02',
    });
  });

  it('enforces over-filed seat-count guard, tie cutoff guard, and never seats before term start', () => {
    const html2026 = `<table><tbody>
      ${filingRowHtml({
        name: 'ALICE MONROE',
        contestTitle: 'OAKVIEW UNIFIED SCHOOL DISTRICT Governing Board Member, Trustee Area No. 3',
        contestId: '10603',
        nomFile: '7/20/2026',
      })}
      ${filingRowHtml({
        name: 'BRIAN FOSTER',
        contestTitle: 'OAKVIEW UNIFIED SCHOOL DISTRICT Governing Board Member, Trustee Area No. 3',
        contestId: '10603',
        nomFile: '7/21/2026',
      })}
      ${filingRowHtml({
        name: 'CAROLINE REYES',
        contestTitle: 'VALLEY CREST WATER DISTRICT Member, Board of Directors',
        contestId: '10381',
        nomFile: '7/20/2026',
      })}
      ${filingRowHtml({
        name: 'DANIEL CHO',
        contestTitle: 'VALLEY CREST WATER DISTRICT Member, Board of Directors',
        contestId: '10381',
        nomFile: '7/21/2026',
      })}
      ${filingRowHtml({
        name: 'EVELYN SCOTT',
        contestTitle: 'VALLEY CREST WATER DISTRICT Member, Board of Directors',
        contestId: '10381',
        nomFile: '7/22/2026',
      })}
      ${filingRowHtml({
        name: 'FRANKLIN WEBB',
        contestTitle: 'RIDGEVIEW SCHOOL DISTRICT Governing Board Member, Trustee Area No. 1',
        contestId: '10701',
        nomFile: '7/20/2026',
      })}
      ${filingRowHtml({
        name: 'GLORIA NAVARRO',
        contestTitle: 'RIDGEVIEW SCHOOL DISTRICT Governing Board Member, Trustee Area No. 2',
        contestId: '10702',
        nomFile: '7/20/2026',
      })}
    </tbody></table>`;

    const results2026 = new Map<string, LaResultContest>([
      [
        '10702',
        {
          contestId: '10702',
          shortTitle: 'RIDGEVIEW SCHOOL-TR 2',
          voteFor: 1,
          candidates: [
            { name: 'GLORIA NAVARRO', votes: 500 },
            { name: 'HENRY SALAZAR', votes: 500 },
          ],
          totalRows: 2,
        },
      ],
      [
        '10823',
        {
          contestId: '10823',
          shortTitle: 'SHERIFF',
          voteFor: 1,
          candidates: [
            { name: 'ROBERT MORALES', votes: 2_000_000 },
            { name: 'ALEX VARGAS', votes: 900_000 },
          ],
          totalRows: 10,
        },
      ],
    ]);

    const filing2026 = parseLaFilingListHtml(html2026, 2026).contests;

    // 1. Over-filed guard (single-seat cc10603 has 2 filers; at-large cc10381 has 3 filers > 2 seats)
    //    and tie cutoff guard (cc10702 tied 500-500).
    const afterStart = deriveLaCountyElections({
      filing2026,
      results2026,
      filing2024: [],
      results2024: new Map(),
      readOn: '2026-12-26',
      seatCounts: { '10381': 2 },
    });
    expect(afterStart.heldOverFiled).toBe(2);
    expect(afterStart.heldTiedCutoff).toBe(1);
    expect(afterStart.rows.map((r) => r.holder?.full)).toEqual(['Robert Morales', 'Franklin Webb']);

    // 2. On 2026-12-07: LA County Sheriff (term start 2026-12-07) IS seated,
    //    while Ridgeview School District (term start 2026-12-11) is HELD!
    const onDec7 = deriveLaCountyElections({
      filing2026,
      results2026,
      filing2024: [],
      results2024: new Map(),
      readOn: '2026-12-07',
      seatCounts: { '10381': 2 },
    });
    expect(onDec7.rows.map((r) => r.holder?.full)).toEqual(['Robert Morales']);
    expect(onDec7.heldBeforeTermStart).toBe(2); // Franklin Webb (unopposed) + 1 seat of cc10702

    // 3. On 2026-12-01: NOBODY from 2026 is seated!
    const onDec1 = deriveLaCountyElections({
      filing2026,
      results2026,
      filing2024: [],
      results2024: new Map(),
      readOn: '2026-12-01',
      seatCounts: { '10381': 2 },
    });
    expect(onDec1.rows).toHaveLength(0);
    expect(onDec1.heldBeforeTermStart).toBe(3);
  });

  it('streams both filing lists and result zips end-to-end through readCaLaCountyElections', async () => {
    const html2026 = `<table><tbody>
      ${filingRowHtml({
        name: 'ELENA BROOKS',
        contestTitle: 'OAKVIEW UNIFIED SCHOOL DISTRICT Governing Board Member, Trustee Area No. 1',
        contestId: '10601',
        nomFile: '7/20/2026',
      })}
      ${filingRowHtml({
        name: 'ALANA BARNES',
        contestTitle: 'OAKVIEW UNIFIED SCHOOL DISTRICT Governing Board Member, Trustee Area No. 2',
        contestId: '10602',
        nomFile: '7/20/2026',
      })}
      ${filingRowHtml({
        name: 'SAMUEL YOO',
        contestTitle: 'OAKVIEW UNIFIED SCHOOL DISTRICT Governing Board Member, Trustee Area No. 2',
        contestId: '10602',
        nomFile: '7/21/2026',
      })}
    </tbody></table>`;

    const html2024 = `<table><tbody>
      ${filingRowHtml({
        name: 'DAVID MORALES',
        contestTitle: 'OAKVIEW UNIFIED SCHOOL DISTRICT Governing Board Member, Trustee Area No. 3',
        contestId: '9603',
        nomFile: '7/18/2024',
      })}
    </tbody></table>`;

    const zip2026 = buildZip([
      {
        name: 'OAKVIEW_UNIF_SCH-TR_2_11-03-26_by_Precinct_PUBLIC_4348-cc10602.xls',
        data: buildLaBiff5Workbook({
          shortTitle: 'OAKVIEW UNIFIED SCHOOL-TR 2',
          cc: 'cc10602',
          voteFor: 1,
          candidates: ['ALANA BARNES', 'SAMUEL YOO'],
          precincts: [{ location: 'CERRITOS', polling: [100, 200], vbm: [300, 500] }],
        }),
      },
      {
        name: 'SHERIFF_11-03-26_by_Precinct_PUBLIC_4348-cc10823.xls',
        data: buildLaBiff5Workbook({
          shortTitle: 'SHERIFF',
          cc: 'cc10823',
          voteFor: 1,
          candidates: ['ROBERT MORALES', 'ALEX VARGAS'],
          precincts: [{ location: 'ACTON', polling: [1000, 400], vbm: [2000, 700] }],
        }),
      },
    ]);

    const zip2024 = buildZip([
      {
        name: 'SVC_Excel/OTHER_CONTEST_11-05-24_by_Precinct_4324-cc9999.xls',
        data: buildLaBiff5Workbook({
          shortTitle: 'OTHER CONTEST',
          cc: 'cc9999',
          voteFor: 1,
          candidates: ['JANE DOE'],
          precincts: [{ location: 'ACTON', polling: [10], vbm: [20] }],
        }),
      },
    ]);

    const payloads = new Map<string, Uint8Array>([
      [LA_FILING_LIST_2026_URL, Buffer.from(html2026, 'utf8')],
      [LA_FILING_LIST_2024_URL, Buffer.from(html2024, 'utf8')],
      [LA_RESULTS_ZIP_2026_URL, zip2026],
      [LA_RESULTS_ZIP_2024_URL, zip2024],
    ]);

    const streamedUrls: string[] = [];
    const ctx = {
      today: '2026-12-26',
      fetcher: {
        stream: async (
          req: { readonly url: string; readonly transientStream?: boolean },
          consume: (body: AsyncIterable<Uint8Array>) => Promise<'done' | 'abort'>,
        ) => {
          streamedUrls.push(req.url);
          expect(req.transientStream).toBe(true);
          const bytes = payloads.get(req.url);
          if (bytes === undefined) return { kind: 'http', status: 404, url: req.url };
          await consume(Readable.from([bytes]));
          return { kind: 'streamed' as const, url: req.url };
        },
      },
    } as unknown as RunContext;

    const read = await readCaLaCountyElections(ctx);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(streamedUrls).toHaveLength(4);
    expect(read.directory).toBe('ca-la-county-elections');
    expect(read.counts.documents).toBe(4);
    expect(read.rows.map((r) => [r.unit.name, r.seat, r.holder?.full])).toEqual([
      ['Los Angeles County', null, 'Robert Morales'],
      ['Oakview Unified School District', 'Trustee Area 1', 'Elena Brooks'],
      ['Oakview Unified School District', 'Trustee Area 2', 'Samuel Yoo'],
      ['Oakview Unified School District', 'Trustee Area 3', 'David Morales'],
    ]);
    for (const row of read.rows) {
      expect(looksPersonal(row.quote)).toBe(false);
    }
  });
});
