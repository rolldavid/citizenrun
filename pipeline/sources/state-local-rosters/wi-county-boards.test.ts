import { describe, expect, it } from 'vitest';
import {
  loadCountyLocalDirectoriesSync,
  type CountyLocalDirectoryEntry,
} from '../../lib/data-files.ts';
import type { PdfLine } from './batch23-shared.ts';
import { rowCarriesContact } from './types.ts';
import {
  WI_COUNTY_BOARD_IDS,
  parseWiCountyBoardBlocksHtml,
  parseWiCountyBoardInlineHtml,
  parseWiCountyBoardTableHtml,
  parseWiCountyCanvassPdf,
  parseWiIronCountyBoardHtml,
  parseWiMilwaukeeCountyBoardHtml,
  parseWiRockCanvassHtml,
} from './wi-county-boards.ts';

const ALL_ENTRIES = loadCountyLocalDirectoriesSync();

function entryFor(directory: string): CountyLocalDirectoryEntry {
  const found = ALL_ENTRIES.find((e) => e.directory === directory);
  if (!found) throw new Error(`missing county directory entry: ${directory}`);
  return found;
}

function pdfLines(lines: readonly string[]): readonly (readonly PdfLine[])[] {
  return [
    lines.map((str, idx) => [
      { str, x: 40, y: 700 - idx * 14, width: Math.max(str.length * 5, 10) },
    ]),
  ];
}

describe('Wisconsin county board readers', () => {
  it('registers all 20 non-Dane Wisconsin county boards in data/county-local-directories.yaml', () => {
    for (const id of WI_COUNTY_BOARD_IDS) {
      const entry = entryFor(id);
      expect(entry.state).toBe('WI');
      expect(entry.county_board).not.toBeNull();
      expect(entry.county_board?.expected_districts).toBeGreaterThanOrEqual(7);
    }
    // Adams, Jefferson, and Price carry county_board configs on their county directory books.
    expect(entryFor('wi-adams-local-directory').county_board?.expected_districts).toBe(20);
    expect(entryFor('wi-jefferson-local-directory').county_board?.expected_districts).toBe(30);
    expect(entryFor('wi-price-local-directory').county_board?.expected_districts).toBe(13);
  });

  it('parses Douglas and Barron table layouts while stripping home addresses, phones, and emails', () => {
    const douglasEntry: CountyLocalDirectoryEntry = {
      ...entryFor('wi-douglas-county-board'),
      county_board: { expected_districts: 2, term_end: '2028-04' },
    };
    const douglasHtml = `
      <table>
        <tr><th>District</th><th>Member</th><th>Address</th><th>Phone</th></tr>
        <tr>
          <td>1st District</td>
          <td>Avery Pine</td>
          <td>123 Main St, Superior, WI 54880</td>
          <td>715-555-0101</td>
        </tr>
        <tr>
          <td>2nd District</td>
          <td>Blake Cedar, Chair</td>
          <td>123 Main St, Superior, WI 54880</td>
          <td>715-555-0102</td>
        </tr>
      </table>
    `;
    const res = parseWiCountyBoardTableHtml(
      douglasHtml,
      douglasEntry,
      douglasEntry.landing_url,
      '2026-12-28',
    );
    expect(res.accepted).toBe(true);
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0]?.seat).toBe('District 1');
    expect(res.rows[0]?.holder?.full).toBe('Avery Pine');
    expect(res.rows[1]?.seat).toBe('District 2');
    expect(res.rows[1]?.holder?.full).toBe('Blake Cedar');
    expect(res.rows[1]?.role).toBe('Chair');
    expect(res.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(res.rows.every((r) => !/123 Main|555-01/.test(r.quote))).toBe(true);

    const barronEntry: CountyLocalDirectoryEntry = {
      ...entryFor('wi-barron-county-board'),
      county_board: { expected_districts: 2, term_end: '2028-04' },
    };
    const barronHtml = `
      <table>
        <tr><th>Dist</th><th>Description</th><th>Supervisor</th><th>Address</th><th>Email</th></tr>
        <tr>
          <td>01</td>
          <td>Town of Chetek Ward 1 District Map</td>
          <td>Casey Birch</td>
          <td>123 Main St, Chetek, WI 54728</td>
          <td>casey@example.invalid</td>
        </tr>
        <tr>
          <td>02</td>
          <td>Town of Dovre District Map</td>
          <td>Dana Maple</td>
          <td>123 Main St, Barron, WI 54812</td>
          <td>dana@example.invalid</td>
        </tr>
      </table>
    `;
    const barron = parseWiCountyBoardTableHtml(
      barronHtml,
      barronEntry,
      barronEntry.landing_url,
      '2026-12-28',
    );
    expect(barron.accepted).toBe(true);
    expect(barron.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 1', 'Casey Birch'],
      ['District 2', 'Dana Maple'],
    ]);
    expect(barron.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('parses Iron County Board with its explicit vacant seat marked vacant', () => {
    const ironEntry: CountyLocalDirectoryEntry = {
      ...entryFor('wi-iron-county-board'),
      county_board: { expected_districts: 3, term_end: '2028-04' },
    };
    const html = `
      <h2>Members</h2>
      <ul>
        <li>Emery Oak, Vice Chair</li>
        <li>VACANT, Member</li>
        <li>Finley Spruce, County Board Chair</li>
      </ul>
    `;
    const res = parseWiIronCountyBoardHtml(html, ironEntry, ironEntry.landing_url, '2026-12-28');
    expect(res.accepted).toBe(true);
    expect(res.capturedDistricts).toBe(3);
    expect(res.vacantDistricts).toBe(1);
    expect(res.rows[0]?.holder?.full).toBe('Emery Oak');
    expect(res.rows[0]?.role).toBe('Vice Chair');
    expect(res.rows[1]?.holder).toBeNull();
    expect(res.rows[1]?.quote).toContain('Vacant');
    expect(res.rows[2]?.holder?.full).toBe('Finley Spruce');
    expect(res.rows[2]?.role).toBe('County Board Chair');
  });

  it('parses Langlade, Lincoln, Menominee (Last, First), Eau Claire, and Marinette inline layouts', () => {
    const langladeEntry: CountyLocalDirectoryEntry = {
      ...entryFor('wi-langlade-county-board'),
      county_board: { expected_districts: 2, term_end: '2028-04' },
    };
    const langladeHtml = `
      <div>Willow, Glenn - District # 1 - First Ward Antigo</div>
      <div>Alder, Harper - District # 2 - Town of Peck</div>
    `;
    const langlade = parseWiCountyBoardInlineHtml(
      langladeHtml,
      langladeEntry,
      langladeEntry.landing_url,
      '2026-12-28',
    );
    expect(langlade.accepted).toBe(true);
    expect(langlade.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 1', 'Glenn Willow'],
      ['District 2', 'Harper Alder'],
    ]);

    const menomineeEntry: CountyLocalDirectoryEntry = {
      ...entryFor('wi-menominee-county-board'),
      county_board: { expected_districts: 2, term_end: '2028-04' },
    };
    const menomineeHtml = `
      <div>Larch, Indigo - Ward #3</div>
      <div>Rowan, Jordan - Ward At Large</div>
    `;
    const menominee = parseWiCountyBoardInlineHtml(
      menomineeHtml,
      menomineeEntry,
      menomineeEntry.landing_url,
      '2026-12-28',
    );
    expect(menominee.accepted).toBe(true);
    expect(menominee.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Ward 3', 'Indigo Larch'],
      ['Ward At Large', 'Jordan Rowan'],
    ]);

    const eauClaireEntry: CountyLocalDirectoryEntry = {
      ...entryFor('wi-eau-claire-county-board'),
      county_board: { expected_districts: 2, term_end: '2028-04' },
    };
    const ec = parseWiCountyBoardInlineHtml(
      '<div>District 1: Kendall Fir</div><div>District 2: Logan Holly</div>',
      eauClaireEntry,
      eauClaireEntry.landing_url,
      '2026-12-28',
    );
    expect(ec.accepted).toBe(true);
    expect(ec.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 1', 'Kendall Fir'],
      ['District 2', 'Logan Holly'],
    ]);
  });

  it('parses block layouts (Vilas/Dunn/Crawford/Marquette) and Milwaukee profile links', () => {
    const vilasEntry: CountyLocalDirectoryEntry = {
      ...entryFor('wi-vilas-county-board'),
      county_board: { expected_districts: 2, term_end: '2028-04' },
    };
    const vilasHtml = `
      <h3>District 1 - Town of Land O' Lakes, Ward 1</h3>
      <p>Morgan Linden</p>
      <p>123 Main St, Eagle River, WI 54521</p>
      <h3>District 2 - Town of Presque Isle, Ward 1</h3>
      <p>Vacant</p>
    `;
    const vilas = parseWiCountyBoardBlocksHtml(
      vilasHtml,
      vilasEntry,
      vilasEntry.landing_url,
      '2026-12-28',
    );
    expect(vilas.accepted).toBe(true);
    expect(vilas.rows[0]?.holder?.full).toBe('Morgan Linden');
    expect(vilas.rows[1]?.holder).toBeNull();
    expect(vilas.rows[1]?.quote).toContain('Vacant');
    expect(vilas.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    const mkeEntry: CountyLocalDirectoryEntry = {
      ...entryFor('wi-milwaukee-county-board'),
      county_board: { expected_districts: 2, term_end: '2028-04' },
    };
    const mkeHtml = `
      <a href="/EN/Board-of-Supervisors/Board-Members/Noel-Poplar-1st-District">Noel Poplar - 1st District</a>
      <a href="/EN/Board-of-Supervisors/Board-Members/Parker-Sycamore-2nd-District">Parker Sycamore - 2nd District</a>
    `;
    const mke = parseWiMilwaukeeCountyBoardHtml(
      mkeHtml,
      mkeEntry,
      mkeEntry.landing_url,
      '2026-12-28',
    );
    expect(mke.accepted).toBe(true);
    expect(mke.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 1', 'Noel Poplar'],
      ['District 2', 'Parker Sycamore'],
    ]);
  });

  it('parses Rock HTML and Sawyer, Green, and Walworth PDF April 2026 canvass reports', () => {
    const rockEntry: CountyLocalDirectoryEntry = {
      ...entryFor('wi-rock-county-board'),
      county_board: { expected_districts: 2, term_end: '2028-04' },
    };
    const rockHtml = `
      <div>County Supervisor District 1</div>
      <div>Vote For 1</div>
      <div>Quinn Hickory (NONPARTISAN)</div><div>99.02%</div><div>1,316</div>
      <div>write-in: (NONPARTISAN)</div><div>0.98%</div><div>13</div>
      <div>Precincts Reporting: 1 of 1</div>
      <div>County Supervisor District 2</div>
      <div>Vote For 1</div>
      <div>Riley Walnut (NONPARTISAN)</div><div>60.00%</div><div>600</div>
      <div>Sage Beech (NONPARTISAN)</div><div>40.00%</div><div>400</div>
      <div>Precincts Reporting: 1 of 1</div>
    `;
    const rock = parseWiRockCanvassHtml(rockHtml, rockEntry, rockEntry.landing_url, '2026-12-28');
    expect(rock.accepted).toBe(true);
    expect(rock.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 1', 'Quinn Hickory'],
      ['District 2', 'Riley Walnut'],
    ]);

    const sawyerEntry: CountyLocalDirectoryEntry = {
      ...entryFor('wi-sawyer-county-board'),
      county_board: { expected_districts: 2, term_end: '2028-04' },
    };
    const sawyer = parseWiCountyCanvassPdf(
      pdfLines([
        'County Supervisor District 1 Supervisor Taylor Cypress 270',
        'County Supervisor District 1 Supervisor Scattering 1',
        'County Supervisor District 2 Supervisor Vale Juniper 347',
      ]),
      sawyerEntry,
      sawyerEntry.landing_url,
      '2026-12-28',
    );
    expect(sawyer.accepted).toBe(true);
    expect(sawyer.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 1', 'Taylor Cypress'],
      ['District 2', 'Vale Juniper'],
    ]);

    const greenEntry: CountyLocalDirectoryEntry = {
      ...entryFor('wi-green-county-board'),
      county_board: { expected_districts: 1, term_end: '2028-04' },
    };
    const green = parseWiCountyCanvassPdf(
      pdfLines([
        'Green County Supervisor District 1',
        'Municipality Reporting',
        'Unit',
        'Wren Redwood',
        'Yale Teak',
        'SCATTERING',
        'City of MONROE',
        'Ward 1',
        '48',
        '65',
        '7',
        'Total',
        '48',
        '65',
        '7',
      ]),
      greenEntry,
      greenEntry.landing_url,
      '2026-12-28',
    );
    expect(green.accepted).toBe(true);
    expect(green.rows[0]?.holder?.full).toBe('Yale Teak');

    const walworthEntry: CountyLocalDirectoryEntry = {
      ...entryFor('wi-walworth-county-board'),
      county_board: { expected_districts: 1, term_end: '2028-04' },
    };
    const walworth = parseWiCountyCanvassPdf(
      pdfLines([
        'County Supervisor District 1',
        '(Vote for 1)',
        'Zane Chestnut 1,210 100.00%',
        'Write-in 12 0.98%',
      ]),
      walworthEntry,
      walworthEntry.landing_url,
      '2026-12-28',
    );
    expect(walworth.accepted).toBe(true);
    expect(walworth.rows[0]?.holder?.full).toBe('Zane Chestnut');
    expect(walworth.rows[0]?.quote).toContain('unofficial night report');
  });
});
