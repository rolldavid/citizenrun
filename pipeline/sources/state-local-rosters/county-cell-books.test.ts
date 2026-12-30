import { describe, expect, it } from 'vitest';
import { loadCountyLocalDirectoriesSync } from '../../lib/data-files.ts';
import type { PdfLine } from './batch23-shared.ts';
import {
  CELL_BOOKS,
  Officers,
  cellRows,
  parseCountyCellBookPages,
  personIn,
  placeHeading,
  titleOf,
} from './county-cell-books.ts';
import {
  HELD_COUNTY_LOCAL_DIRECTORIES,
  parseCountyLocalDirectory,
} from './county-local-directories.ts';
import { rowCarriesContact } from './types.ts';

function item(x: number, y: number, str: string, width?: number) {
  return { x, y, str, width: width ?? Math.max(str.length * 5, 10) };
}

function line(y: number, cols: readonly [number, string][]): PdfLine {
  return cols.map(([x, str]) => item(x, y, str));
}

function directoryEntry(id: string) {
  const found = loadCountyLocalDirectoriesSync().find((entry) => entry.directory === id);
  if (found === undefined) {
    throw new Error(`Missing county local directory entry: ${id}`);
  }
  return found;
}

describe('ten-county cell-book reader', () => {
  it('registers the exact ten cell-book counties, releases Oakland/Jefferson/Shiawassee, and excludes Benzie/Atascosa', () => {
    const entries = loadCountyLocalDirectoriesSync();
    const cellBookEntries = entries.filter((e) => e.shape === 'cell_book');
    expect(cellBookEntries.map((e) => e.directory).sort()).toEqual(Object.keys(CELL_BOOKS).sort());
    expect(Object.keys(CELL_BOOKS)).toHaveLength(10);

    // Oakland, Jefferson, and Shiawassee are released off the held list because they now run on cell_book.
    for (const id of [
      'mi-oakland-county-directory',
      'wi-jefferson-local-directory',
      'mi-shiawassee-directory',
    ]) {
      expect(HELD_COUNTY_LOCAL_DIRECTORIES.has(id), id).toBe(false);
      expect(directoryEntry(id).shape, id).toBe('cell_book');
    }

    // Benzie MI (April 2024) and Atascosa TX (January 2026) stay excluded from CELL_BOOKS.
    expect('mi-benzie-directory' in CELL_BOOKS).toBe(false);
    expect('tx-atascosa-local-directory' in CELL_BOOKS).toBe(false);
    expect(directoryEntry('mi-benzie-directory').shape).not.toBe('cell_book');
    expect(directoryEntry('tx-atascosa-local-directory').shape).not.toBe('cell_book');
  });

  it('merges close PDF fragments into cells and keeps separated columns distinct', () => {
    const rows = cellRows([
      [
        item(40, 700, 'Jordan', 30),
        item(72, 700, 'Mercer', 30),
        item(260, 700, 'Elena', 25),
        item(287, 700, 'Brooks', 30),
      ],
    ]);
    expect(rows).toEqual([
      [
        { x: 40, y: 700, text: 'Jordan Mercer' },
        { x: 260, y: 700, text: 'Elena Brooks' },
      ],
    ]);
    expect(personIn('Jordan Mercer (R)')).toBe('Jordan Mercer');
    expect(personIn('123 Main St')).toBeNull();
    expect(personIn('Oak Park Ln.')).toBeNull();
    expect(personIn('clerk@example.invalid')).toBeNull();
    expect(placeHeading('Charter Township of Sample')).toEqual({
      name: 'Sample',
      kind: 'township',
    });
    expect(titleOf('Deputy Clerk', 'township', 'IL')).toBeNull();
  });

  it('parses Vermilion IL two-column layout, strips home addresses/phones/emails, and applies May 1 2027 turnover hold', () => {
    const entry = directoryEntry('il-vermilion-local-directory');
    const townshipPage: PdfLine[] = [
      line(760, [[120, 'Vermilion County Townships']]),
      line(730, [
        [90, 'Blount Township'],
        [390, 'Elwood Township'],
      ]),
      line(710, [
        [40, 'Supervisor'],
        [340, 'Supervisor'],
      ]),
      line(696, [
        [40, 'Jordan Mercer'],
        [340, 'Elena Brooks'],
      ]),
      line(684, [
        [40, '123 Main St'],
        [340, '200 Oak Ave'],
      ]),
      line(672, [
        [40, 'Danville, IL 61832'],
        [340, 'Ridge Farm, IL 61870'],
      ]),
      line(660, [
        [40, '217-555-0101'],
        [340, 'elena@example.invalid'],
      ]),
      line(640, [
        [40, 'Trustees'],
        [340, 'Highway Commissioner'],
      ]),
      line(626, [
        [40, 'Marcus Chen'],
        [340, 'Nora Patel'],
      ]),
      line(612, [
        [40, '300 Pine Rd 217-555-0102'],
        [340, 'clerk@example.invalid'],
      ]),
      line(598, [[40, 'Devon Alvarez']]),
    ];
    const cityPage: PdfLine[] = [
      line(760, [[120, 'Vermilion County Cities and Villages']]),
      line(730, [[90, 'Alvin']]),
      line(710, [[40, 'President']]),
      line(696, [[40, 'Claire Sample']]),
      line(684, [[40, '123 Main St, Alvin, IL 61811']]),
      line(670, [[40, 'Trustees']]),
      line(656, [[40, 'Samuel Reed']]),
      line(640, [[90, 'City of Hoopeston']]),
      line(620, [[40, 'Mayor']]),
      line(606, [[40, 'Grace Kim']]),
      line(592, [[40, 'Aldermen']]),
      line(578, [[40, 'Ward 2']]),
      line(564, [[40, 'Riley Park']]),
    ];

    const dec = parseCountyCellBookPages(entry, [townshipPage, cityPage], {
      sourceUrl: entry.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(dec.recognized).toBe(true);
    expect(dec.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      dec.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.seat, r.holder?.full]),
    ).toEqual([
      ['township', 'Blount', 'Supervisor', null, 'Jordan Mercer'],
      ['township', 'Blount', 'Trustee', null, 'Marcus Chen'],
      ['township', 'Blount', 'Trustee', null, 'Devon Alvarez'],
      ['township', 'Elwood', 'Supervisor', null, 'Elena Brooks'],
      ['township', 'Elwood', 'Highway Commissioner', null, 'Nora Patel'],
      ['village', 'Alvan', 'Village President', null, 'Claire Sample'],
      ['village', 'Alvan', 'Trustee', null, 'Samuel Reed'],
      ['city', 'Hoopeston', 'Mayor', null, 'Grace Kim'],
      ['city', 'Hoopeston', 'Alderperson', 'Ward 2', 'Riley Park'],
    ]);

    // On May 1, 2027, undated IL city/village rows hold while township names remain active.
    const may = parseCountyCellBookPages(entry, [townshipPage, cityPage], {
      sourceUrl: entry.edition_link.direct_url,
      readOn: '2027-05-01',
    });
    expect(may.rows.map((r) => [r.unit.kind, r.unit.name, r.holder?.full])).toEqual([
      ['township', 'Blount', 'Jordan Mercer'],
      ['township', 'Blount', 'Marcus Chen'],
      ['township', 'Blount', 'Devon Alvarez'],
      ['township', 'Elwood', 'Elena Brooks'],
      ['township', 'Elwood', 'Nora Patel'],
    ]);
  });

  it('parses Effingham IL year-prefixed officers, Town of Mason trustees, and school board members', () => {
    const entry = directoryEntry('il-effingham-local-directory');
    const placePage: PdfLine[] = [
      line(760, [[40, 'CITIES, TOWNS AND VILLAGES']]),
      line(740, [[40, 'Town of Mason - Meets 2nd Tuesday']]),
      line(720, [[40, 'President:']]),
      line(706, [
        [40, '2029 (R) Avery Stone'],
        [240, '123 Main St, Mason IL 62443'],
        [420, '217-555-0140'],
      ]),
      line(688, [[40, 'Trustees:']]),
      line(674, [[40, '2029 (R) Morgan Hale']]),
      line(660, [[40, '2027 (D) Quinn Foster']]),
      line(644, [[40, 'Clerk - clerk@example.invalid']]),
      line(630, [[40, 'Hired Staffer']]), // no end year -> hired officer, not taken
    ];
    const schoolPage: PdfLine[] = [
      line(760, [[40, 'SCHOOL DISTRICTS']]),
      line(740, [[40, 'Beecher City Community Unit School District #20']]),
      line(720, [[40, 'Board of Education:']]),
      line(706, [[40, '2029 Taylor Vance']]),
      line(692, [[40, '2027 Robin Shaw']]),
    ];

    const parsed = parseCountyCellBookPages(entry, [placePage, schoolPage], {
      sourceUrl: entry.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      parsed.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['town', 'Mason', 'Village President', 'Avery Stone', '2029-05'],
      ['town', 'Mason', 'Trustee', 'Morgan Hale', '2029-05'],
      ['town', 'Mason', 'Trustee', 'Quinn Foster', '2027-05'],
      [
        'school_district',
        'Beecher City Community Unit School District #20',
        'Board Member',
        'Taylor Vance',
        '2029-05',
      ],
      [
        'school_district',
        'Beecher City Community Unit School District #20',
        'Board Member',
        'Robin Shaw',
        '2027-05',
      ],
    ]);
  });

  it('parses Tazewell IL inline address rows with zero PII retention and drops shared multi-township assessors', () => {
    const entry = directoryEntry('il-tazewell-local-directory');
    const twpPage: PdfLine[] = [
      line(760, [[40, 'TOWNSHIP OFFICIALS']]),
      line(740, [[40, 'MORTON']]),
      line(724, [[40, 'Supervisor Casey Wells, 123 Main St, Morton IL 61550 309-555-0111']]),
      line(710, [
        [40, 'Assessor Jamie Brooks, 200 Oak Ave, Morton IL 61550 jamie@example.invalid'],
      ]),
      line(696, [[40, 'Trustee Parker Reed, 300 Pine Rd, Morton IL 61550']]),
      line(676, [[40, 'TREMONT']]),
      line(660, [[40, 'Multi-Twp. Assessor Jamie Brooks, 200 Oak Ave, Morton IL 61550']]),
      line(646, [[40, 'Clerk Drew Hayes, 400 Elm St, Tremont IL 61568']]),
    ];
    const schoolPage: PdfLine[] = [
      line(760, [[40, 'SCHOOL BOARDS OF TAZEWELL COUNTY']]),
      line(740, [[40, 'WASHINGTON SCHOOL DISTRICT 50']]),
      line(724, [
        [40, 'Member Sage Miller'],
        [260, '123 Main St, Washington IL 61571'],
      ]),
      line(710, [
        [40, 'Member Logan Cruz'],
        [260, 'sage@example.invalid'],
      ]),
    ];

    const dec = parseCountyCellBookPages(entry, [twpPage, schoolPage], {
      sourceUrl: entry.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(dec.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(dec.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['township', 'Morton', 'Supervisor', 'Casey Wells'],
      ['township', 'Morton', 'Trustee', 'Parker Reed'],
      ['township', 'Tremont', 'Clerk', 'Drew Hayes'],
      ['school_district', 'District 50 Schools', 'Board Member', 'Sage Miller'],
      ['school_district', 'District 50 Schools', 'Board Member', 'Logan Cruz'],
    ]);

    // On May 1, 2027, undated Tazewell school board rows hold while townships remain.
    const may = parseCountyCellBookPages(entry, [twpPage, schoolPage], {
      sourceUrl: entry.edition_link.direct_url,
      readOn: '2027-05-01',
    });
    expect(may.rows.map((r) => [r.unit.kind, r.holder?.full])).toEqual([
      ['township', 'Casey Wells'],
      ['township', 'Parker Reed'],
      ['township', 'Drew Hayes'],
    ]);
  });

  it('parses Grundy IL three-column rows and drops single-office holders marked (APPOINTED) below', () => {
    const entry = directoryEntry('il-grundy-local-directory');
    const page: PdfLine[] = [
      line(760, [[120, 'AUX SABLE TOWNSHIP']]),
      line(740, [
        [30, 'Supervisor'],
        [130, 'Rowan Blake'],
        [300, '2029'],
      ]),
      line(724, [
        [30, 'Assessor'],
        [130, 'Tessa Grant'],
        [300, '2029'],
      ]),
      line(710, [[30, '(APPOINTED)']]),
      line(694, [
        [30, 'Trustees'],
        [130, 'Owen Walsh'],
        [300, '2029'],
      ]),
      line(680, [
        [130, 'Claire Sample'],
        [300, '2029'],
      ]),
      line(656, [[120, 'SCHOOL DISTRICTS']]),
      line(640, [
        [30, 'Trustees'],
        [130, 'Ignored Person'],
        [300, '2029'],
      ]),
    ];

    const parsed = parseCountyCellBookPages(entry, [page], {
      sourceUrl: entry.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      parsed.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['township', 'Aux Sable', 'Supervisor', 'Rowan Blake', '2029-05'],
      ['township', 'Aux Sable', 'Trustee', 'Owen Walsh', '2029-05'],
      ['township', 'Aux Sable', 'Trustee', 'Claire Sample', '2029-05'],
    ]);
  });

  it('parses Oakland MI two-cell council rows without joining names, drops Deputy Mayor, and holds villages/even-year cities', () => {
    const entry = directoryEntry('mi-oakland-county-directory');
    const page: PdfLine[] = [
      line(760, [[40, 'CITY OF BERKLEY']]),
      line(744, [[40, 'Clerk .............. Hired Clerk']]), // city clerk is appointed in Oakland -> ignored
      line(728, [[40, 'COUNCIL']]),
      line(712, [
        [40, 'Jordan Mercer, Mayor'],
        [240, 'Elena Brooks, Mayor Pro Tem'],
      ]),
      line(698, [
        [40, 'Marcus Chen'],
        [240, 'Appointed Deputy, Deputy Mayor'],
      ]),
      line(674, [[40, 'CITY OF CLARKSTON']]), // even-year city voted Nov 3, 2026 -> held
      line(658, [[40, 'COUNCIL']]),
      line(642, [[40, 'Nora Patel, Mayor']]),
      line(618, [[40, 'VILLAGE OF BEVERLY HILLS']]), // MI village voted Nov 3, 2026 -> held
      line(602, [[40, 'COUNCIL']]),
      line(586, [[40, 'Devon Alvarez, President']]),
      line(562, [[40, 'ADDISON TOWNSHIP']]),
      line(546, [[40, 'Supervisor .............. Samuel Reed']]),
      line(532, [[40, 'Clerk .............. Grace Kim']]),
      line(516, [[40, 'TRUSTEES']]),
      line(500, [
        [40, 'Riley Park, Trustee'],
        [240, 'Avery Stone, Trustee'],
      ]),
    ];

    const parsed = parseCountyCellBookPages(entry, [page], {
      sourceUrl: entry.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      parsed.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.role, r.holder?.full]),
    ).toEqual([
      ['city', 'Berkley', 'Mayor', null, 'Jordan Mercer'],
      ['city', 'Berkley', 'Councilmember', 'Mayor Pro Tem', 'Elena Brooks'],
      ['city', 'Berkley', 'Councilmember', null, 'Marcus Chen'],
      ['township', 'Addison', 'Supervisor', null, 'Samuel Reed'],
      ['township', 'Addison', 'Clerk', null, 'Grace Kim'],
      ['township', 'Addison', 'Trustee', null, 'Riley Park'],
      ['township', 'Addison', 'Trustee', null, 'Avery Stone'],
    ]);
    expect(parsed.held.some((h) => h.includes('clarkston') && h.includes('2026-11-03'))).toBe(true);
    expect(parsed.held.some((h) => h.includes('beverly hills') && h.includes('2026-11-03'))).toBe(
      true,
    );
  });

  it('parses Shiawassee MI sections and excludes school terms ending 12/2026 on January 1, 2027', () => {
    const entry = directoryEntry('mi-shiawassee-directory');
    const townshipPage: PdfLine[] = [
      line(760, [[40, 'TOWNSHIP OFFICIALS']]),
      line(740, [[40, 'OWOSSO TOWNSHIP']]),
      line(724, [[40, 'Supervisor Morgan Hale (R)']]),
      line(710, [[40, 'Trustee Quinn Foster (R)']]),
    ];
    const cityPage: PdfLine[] = [
      line(760, [[40, 'CITY OFFICIALS']]),
      line(740, [[40, 'CITY OF DURAND']]),
      line(724, [
        [180, 'Mayor Taylor Vance'],
        [320, '11/2028'],
      ]),
      line(710, [
        [180, 'Robin Shaw'],
        [270, 'Ward I'],
        [340, '11/2028'],
      ]),
      line(696, [
        [180, 'Casey Wells'],
        [320, '11/2026'], // ended before Dec 26, 2026
      ]),
    ];
    const schoolPage: PdfLine[] = [
      line(760, [[40, 'SCHOOL DISTRICTS']]),
      line(740, [[40, 'CORUNNA PUBLIC SCHOOLS']]),
      line(724, [
        [40, 'Jamie Brooks'],
        [140, '12/2026'],
      ]),
      line(710, [
        [40, 'Parker Reed'],
        [140, '12/2028'],
      ]),
    ];

    const dec26 = parseCountyCellBookPages(entry, [townshipPage, cityPage, schoolPage], {
      sourceUrl: entry.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(dec26.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      dec26.rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.seat,
        r.holder?.full,
        r.termEnd,
      ]),
    ).toEqual([
      ['township', 'Owosso', 'Supervisor', null, 'Morgan Hale', '2028-11'],
      ['township', 'Owosso', 'Trustee', null, 'Quinn Foster', '2028-11'],
      ['city', 'Durand', 'Mayor', null, 'Taylor Vance', '2028-11'],
      ['city', 'Durand', 'Councilmember', 'Ward I', 'Robin Shaw', '2028-11'],
      [
        'school_district',
        'Corunna Public Schools',
        'Board Member',
        null,
        'Jamie Brooks',
        '2026-12',
      ],
      ['school_district', 'Corunna Public Schools', 'Board Member', null, 'Parker Reed', '2028-12'],
    ]);

    // On January 1, 2027, the 12/2026 school board term has ended and is excluded while 12/2028 remains.
    const jan1 = parseCountyCellBookPages(entry, [schoolPage], {
      sourceUrl: entry.edition_link.direct_url,
      readOn: '2027-01-01',
    });
    expect(jan1.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([['Parker Reed', '2028-12']]);
    expect(jan1.held.some((h) => h.includes('2026-12-31'))).toBe(true);
  });

  it('parses Oceana MI townships and cities, stops trustees at non-elected titles, and holds unrefreshed city terms', () => {
    const entry = directoryEntry('mi-oceana-directory');
    const page: PdfLine[] = [
      line(760, [[150, 'PENTWATER TOWNSHIP']]),
      line(740, [
        [30, 'Supervisor/Assessor'],
        [150, 'Drew Hayes (elected 11/2024)'],
      ]),
      line(724, [
        [30, 'Trustees'],
        [150, 'Sage Miller (elected 11/2024)'],
      ]),
      line(710, [
        [30, 'Library Board'],
        [150, 'Ignored Library (elected 11/2024)'],
      ]),
      line(684, [[150, 'CITY OF HART']]),
      line(668, [
        [30, 'Council'],
        [150, 'Logan Cruz (exp. 11/2028)'],
      ]),
      line(654, [[150, 'Rowan Blake (elected 11/2024)']]), // city without future exp. -> held after Nov 3, 2026
    ];

    const parsed = parseCountyCellBookPages(entry, [page], {
      sourceUrl: entry.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      parsed.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['township', 'Pentwater', 'Supervisor', 'Drew Hayes', '2028-11'],
      ['township', 'Pentwater', 'Trustee', 'Sage Miller', '2028-11'],
      ['city', 'Hart', 'Councilmember', 'Logan Cruz', '2028-11'],
    ]);
  });

  it('parses Jefferson WI and Pepin WI nearest-column layouts, strips PH phone columns, and drops ended spans', () => {
    const jefferson = directoryEntry('wi-jefferson-local-directory');
    const jeffPage: PdfLine[] = [
      line(760, [[30, 'TOWN OF OAKLAND']]),
      line(744, [
        [100, 'Tessa Grant'],
        [260, 'PH: 920-555-0101'],
      ]),
      line(740, [[30, 'Chairman']]),
      line(724, [
        [100, 'Owen Walsh'],
        [260, 'PH: 920-555-0102'],
      ]),
      line(720, [[30, '1 Supervisor']]),
      line(704, [
        [100, 'Claire Sample'],
        [260, 'PH: 920-555-0103'],
      ]),
      line(700, [[30, 'Clerk']]),
      line(670, [[30, 'CITY OF JEFFERSON']]),
      line(654, [
        [100, 'Jordan Mercer'],
        [260, '920-555-0104'],
      ]),
      line(650, [[30, 'Mayor']]),
      line(634, [[100, 'Elena Brooks; District 2']]),
      line(630, [[30, 'Alderperson']]),
      line(620, [[30, 'Ward 2 25-27']]),
    ];

    const jeffParsed = parseCountyCellBookPages(jefferson, [jeffPage], {
      sourceUrl: jefferson.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(jeffParsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      jeffParsed.rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.seat,
        r.role,
        r.holder?.full,
        r.termEnd,
      ]),
    ).toEqual([
      ['town', 'Oakland', 'Town Board Chair', null, 'Chair', 'Tessa Grant', null],
      ['town', 'Oakland', 'Supervisor', null, null, 'Owen Walsh', null],
      ['town', 'Oakland', 'Clerk', null, null, 'Claire Sample', null],
      ['city', 'Jefferson', 'Mayor', null, null, 'Jordan Mercer', null],
      ['city', 'Jefferson', 'Alderperson', 'District 2', null, 'Elena Brooks', '2027-04'],
    ]);

    const pepin = directoryEntry('wi-pepin-local-directory');
    const pepinPage: PdfLine[] = [
      line(760, [[30, 'CITY OF DURAND']]),
      line(744, [[100, 'Marcus Chen']]),
      line(740, [[30, 'Alderperson Ward 1 25-27']]),
      line(724, [[100, 'Nora Patel']]),
      line(720, [[30, 'Alderperson Ward 2 24-26']]), // ended 2026-04-20 -> dropped
    ];
    const pepinParsed = parseCountyCellBookPages(pepin, [pepinPage], {
      sourceUrl: pepin.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(pepinParsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      pepinParsed.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full, r.termEnd]),
    ).toEqual([['Durand', 'Alderperson', 'Ward 1', 'Marcus Chen', '2027-04']]);
  });

  it('parses Cherokee SC districts and excludes future-starting terms before their first day', () => {
    const entry = directoryEntry('sc-cherokee-local-directory');
    const page: PdfLine[] = [
      line(760, [[40, 'TOWN OF BLACKSBURG']]),
      line(740, [
        [40, 'MAYOR'],
        [200, 'NEXT ELECTION: 11/2028'],
      ]),
      line(726, [[40, 'Devon Alvarez Mayor']]),
      line(706, [
        [40, 'DISTRICT 1'],
        [200, 'NEXT ELECTION: 11/2030 | TAKES OFFICE 01/01/2027'],
      ]),
      line(692, [[40, 'Samuel Reed']]),
      line(666, [[40, 'CHEROKEE COUNTY SCHOOL TRUSTEES']]),
      line(646, [
        [40, 'DISTRICT 3'],
        [200, 'NEXT ELECTION: 11/2028'],
      ]),
      line(632, [[40, 'Grace Kim']]),
      line(612, [
        [40, 'DISTRICT 4'],
        [200, 'NEXT ELECTION: 11/2030'],
      ]),
      line(598, [[40, 'Riley Park (Term begins January 5, 2027)']]),
    ];

    // On Dec 26, 2026: future-starting District 1 (Jan 1) and District 4 (Jan 5) MUST NOT appear.
    const dec26 = parseCountyCellBookPages(entry, [page], {
      sourceUrl: entry.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(dec26.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      dec26.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.seat, r.holder?.full]),
    ).toEqual([
      ['town', 'Blacksburg', 'Mayor', null, 'Devon Alvarez'],
      [
        'school_district',
        'Cherokee County School District',
        'Board Member',
        'District 3',
        'Grace Kim',
      ],
    ]);
    expect(dec26.held.some((h) => h.includes('term starts 2027-01-01'))).toBe(true);
    expect(dec26.held.some((h) => h.includes('term starts 2027-01-05'))).toBe(true);

    // On Jan 1, 2027: District 1 appears, while District 4 (Jan 5) stays held until its first day.
    const jan1 = parseCountyCellBookPages(entry, [page], {
      sourceUrl: entry.edition_link.direct_url,
      readOn: '2027-01-01',
    });
    expect(jan1.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.termStart])).toEqual([
      ['Blacksburg', null, 'Devon Alvarez', null],
      ['Blacksburg', 'District 1', 'Samuel Reed', '2027-01-01'],
      ['Cherokee County School District', 'District 3', 'Grace Kim', null],
    ]);

    // On Jan 5, 2027: District 4 now shows as well.
    const jan5 = parseCountyCellBookPages(entry, [page], {
      sourceUrl: entry.edition_link.direct_url,
      readOn: '2027-01-05',
    });
    expect(jan5.rows.map((r) => [r.seat, r.holder?.full, r.termStart])).toEqual([
      [null, 'Devon Alvarez', null],
      ['District 1', 'Samuel Reed', '2027-01-01'],
      ['District 3', 'Grace Kim', null],
      ['District 4', 'Riley Park', '2027-01-05'],
    ]);
  });

  it('emits zero rows for stale Benzie MI (April 2024) and Atascosa TX (January 2026) directories', () => {
    const benzie = directoryEntry('mi-benzie-directory');
    const atascosa = directoryEntry('tx-atascosa-local-directory');

    // Excluded from the cell-book reader (recognized: false, 0 rows).
    expect(
      parseCountyCellBookPages(benzie, [], {
        sourceUrl: benzie.edition_link.direct_url,
        readOn: '2026-12-26',
      }),
    ).toEqual({ rows: [], held: [], recognized: false });
    expect(
      parseCountyCellBookPages(atascosa, [], {
        sourceUrl: atascosa.edition_link.direct_url,
        readOn: '2026-12-26',
      }),
    ).toEqual({ rows: [], held: [], recognized: false });

    // Refused as pre-election editions in the general county directory parser as well.
    const benzieParsed = parseCountyLocalDirectory({
      entry: benzie,
      lines: ['Revised April 18, 2024', 'Almira Township', 'Supervisor: Jordan Mercer'],
      sourceUrl: benzie.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(benzieParsed.rows).toEqual([]);
    expect(benzieParsed.diagnostics.refusedPreElectionEdition).toBe(true);

    const atascosaParsed = parseCountyLocalDirectory({
      entry: atascosa,
      lines: [
        'Atascosa County Entity Contact List - January 2026',
        'City of Jourdanton',
        'Mayor | Elena Brooks',
      ],
      sourceUrl: atascosa.edition_link.direct_url,
      readOn: '2026-12-26',
    });
    expect(atascosaParsed.rows).toEqual([]);
    expect(atascosaParsed.diagnostics.refusedPreElectionEdition).toBe(true);
  });

  it('holds over-seat bodies and duplicate single+board names without dropping healthy bodies', () => {
    const o = new Officers('IL');
    const unitA = { name: 'Sample', kind: 'township' as const };
    const unitB = { name: 'Oakview', kind: 'township' as const };
    o.add(unitA, titleOf('Supervisor', 'township', 'IL'), 'Jordan Mercer');
    o.add(unitA, titleOf('Supervisor', 'township', 'IL'), 'Elena Brooks'); // 2 names for single office -> held
    o.add(unitB, titleOf('Supervisor', 'township', 'IL'), 'Marcus Chen');
    o.add(unitB, titleOf('Trustee', 'township', 'IL'), 'Marcus Chen'); // same name on single + board -> held
    o.add(unitB, titleOf('Trustee', 'township', 'IL'), 'Nora Patel');

    const checked = o.checked('2026-12-26', new Map(), '2026-12-08');
    expect(checked.map((t) => [t.unit.name, t.title.office, t.name])).toEqual([
      ['Oakview', 'Trustee', 'Nora Patel'],
    ]);
    expect(o.held).toHaveLength(3);
  });
});
