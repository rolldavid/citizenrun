import { describe, expect, it } from 'vitest';
import type { PdfItem } from './va.ts';
import {
  NY_BATCH23_CONFIGS,
  NY_BATCH23_READERS,
  SOURCE_IDS,
  parseChautauquaLines,
  parseFultonLines,
  parseLivingstonLines,
  parseMontgomeryNyLines,
  parseWayneNyLines,
} from './ny-officials-batch23.ts';
import { rowCarriesContact } from './types.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

describe('New York batch 23 county municipal directory adapters', () => {
  it('exposes all five source ids and readers', () => {
    expect(SOURCE_IDS).toEqual([
      'ny-chautauqua-officials',
      'ny-livingston-officials',
      'ny-montgomery-officials',
      'ny-fulton-officials',
      'ny-wayne-supervisors',
    ]);
    expect(NY_BATCH23_CONFIGS).toHaveLength(5);
    expect(NY_BATCH23_READERS.map(([id]) => id)).toEqual([...SOURCE_IDS]);
  });

  it('parses Chautauqua 3-column county, town, and village entries with wrapped labels', () => {
    const page1 = [
      [
        item(33, 560, 'COUNTY LEGISLATOR'),
        item(139, 560, '–'),
        item(205, 560, 'ALEX MERCER'),
        item(439, 560, 'REP'),
        item(479, 560, '555-555-0101'),
      ],
      [item(33, 545, 'DISTRICT 05'), item(205, 545, '100 Main Rd')],
      [item(33, 520, 'MEADOW TOWN'), item(205, 520, 'JORDAN RIVERA'), item(439, 520, 'DEM')],
      [item(33, 505, 'COUNCILMEMBER'), item(205, 505, '200 Oak St')],
      [
        item(33, 480, 'PINEVILLE VILLAGE MAYOR'),
        item(205, 480, 'MORGAN ELLIS'),
        item(439, 480, 'REP'),
      ],
    ];
    const rows = parseChautauquaLines([page1], 'https://example.gov/chautauqua.pdf', '2026-12-23');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.seat, r.holder?.full, r.party]),
    ).toEqual([
      ['county', 'Chautauqua', 'County Legislator', 'District 5', 'Alex Mercer', 'Republican'],
      ['town', 'Meadow', 'Town Councilmember', null, 'Jordan Rivera', 'Democratic'],
      ['village', 'Pineville', 'Mayor', null, 'Morgan Ellis', 'Republican'],
    ]);
  });

  it('parses Livingston quick reference and town pages while excluding Deputy Supervisor', () => {
    const p1 = [
      [item(64, 574, 'BOARD OF SUPERVISORS QUICK REFERENCE GUIDE')],
      [
        item(23, 526, 'OAKLAND'),
        item(76, 526, 'R'),
        item(123, 526, '2028'),
        item(146, 526, 'Casey Bennett'),
      ],
    ];
    const p2 = [
      [item(159, 600, 'TOWN OF OAKLAND')],
      [item(35, 560, 'SUPERVISOR')],
      [item(35, 545, 'Casey Bennett'), item(143, 545, '100 Main Rd')],
      [item(35, 530, 'Deputy Town Supervisor')],
      [item(35, 515, 'COUNCILPERSONS')],
      [item(35, 500, 'Taylor Brooks, Deputy Sup.'), item(143, 500, '200 Elm Rd')],
    ];
    const rows = parseLivingstonLines([p1, p2], 'https://example.gov/livingston.pdf', '2026-12-23');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Oakland', 'Town Supervisor', 'Casey Bennett'],
      ['Oakland', 'Town Supervisor', 'Casey Bennett'],
      ['Oakland', 'Town Councilmember', 'Taylor Brooks'],
    ]);
  });

  it('parses Montgomery and Fulton municipal officers and Wayne 3-column supervisors', () => {
    const montPage = [
      [item(132, 559, 'TOWN OF VALLEY')],
      [
        item(29, 504, 'Supervisor'),
        item(136, 504, 'Devon Reed'),
        item(236, 504, 'd@example.invalid'),
      ],
      [item(29, 490, 'Police Chief'), item(136, 490, 'Staff Chief')],
      [item(29, 476, 'Councilperson'), item(136, 476, 'Skyler Walsh')],
    ];
    const montRows = parseMontgomeryNyLines(
      [montPage],
      'https://example.gov/montgomery.pdf',
      '2026-12-23',
    );
    expect(montRows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Valley', 'Town Supervisor', 'Devon Reed'],
      ['Valley', 'Town Councilmember', 'Skyler Walsh'],
    ]);

    const fultonPage = [
      [item(175, 700, 'TOWN OFFICERS')],
      [item(174, 685, 'TOWN OF SUMMIT')],
      [item(65, 660, 'Supervisor................Alex Mercer')],
      [item(65, 645, 'Town Attorney.............Staff Lawyer')],
      [item(65, 630, 'Councilman................Jordan Rivera')],
    ];
    const fultonRows = parseFultonLines(
      [fultonPage],
      'https://example.gov/fulton.pdf',
      '2026-12-23',
    );
    expect(fultonRows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Summit', 'Town Supervisor', 'Alex Mercer'],
      ['Summit', 'Town Councilmember', 'Jordan Rivera'],
    ]);

    const waynePage = [
      [item(72, 620, 'Arcadia Arcadia'), item(216, 620, 'Macedon')],
      [item(72, 607, 'Morgan Ellis Morgan Ellis'), item(216, 607, 'Casey Bennett')],
    ];
    const wayneRows = parseWayneNyLines([waynePage], 'https://example.gov/wayne.pdf', '2026-12-23');
    expect(wayneRows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Arcadia', 'Town Supervisor', 'Morgan Ellis'],
      ['Macedon', 'Town Supervisor', 'Casey Bennett'],
    ]);
  });

  it('refuses acting justices (including Ellington), associate justices, justice clerks, and appointed city judges while keeping elected justices and county judges', () => {
    const chautauquaPage = [
      [item(33, 620, 'COUNTY COURT JUDGE'), item(205, 620, 'DEVON PATEL'), item(439, 620, 'REP')],
      [
        item(33, 600, 'ELLINGTON TOWN JUSTICE'),
        item(205, 600, 'CASEY QUINN'),
        item(439, 600, 'REP'),
      ],
      [
        item(33, 580, 'ELLINGTON TOWN JUSTICE'),
        item(205, 580, 'RILEY ELLIS (ACTING)'),
        item(439, 580, 'REP'),
      ],
      [
        item(33, 560, 'FREDONIA VILLAGE ASSOCIATE JUSTICE'),
        item(205, 560, 'TAYLOR BROOKS'),
        item(439, 560, 'DEM'),
      ],
      [
        item(33, 540, 'HARMONY TOWN JUSTICE CLERK'),
        item(205, 540, 'MORGAN REYES'),
        item(439, 540, 'REP'),
      ],
      [
        item(33, 520, 'JAMESTOWN CITY COURT JUDGE'),
        item(205, 520, 'JORDAN MERCER'),
        item(439, 520, 'DEM'),
      ],
      [
        item(33, 500, 'JAMESTOWN CITY COURT JUDGE'),
        item(205, 500, 'AVERY VANCE (APPOINTED)'),
        item(439, 500, 'REP'),
      ],
    ];
    const rows = parseChautauquaLines(
      [chautauquaPage],
      'https://example.gov/chautauqua.pdf',
      '2026-12-23',
    );
    expect(rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['county', 'Chautauqua', 'County Court Judge', 'Devon Patel'],
      ['town', 'Ellington', 'Town Justice', 'Casey Quinn'],
      ['city', 'Jamestown', 'City Court Judge', 'Jordan Mercer'],
    ]);
  });

  it('recovers Chautauqua two-line Highway Superintendent titles (blank first-line mid and abbreviated forms)', () => {
    const page = [
      [item(33, 640, 'STOCKTON TOWN CLERK'), item(205, 640, 'CLARA SAMPLE'), item(439, 640, 'REP')],
      [item(33, 620, 'STOCKTON TOWN HIGHWAY')],
      [item(33, 606, 'SUPERINTENDENT'), item(205, 606, 'DANIEL SAMPLE'), item(439, 606, 'REP')],
      [item(33, 580, 'SHERIDAN TOWN')],
      [
        item(33, 566, 'SUPERINTENDENT OF HIGHWAYS'),
        item(205, 566, 'ELENA SAMPLE'),
        item(439, 566, 'DEM'),
      ],
      [
        item(33, 540, 'POMFRET TOWN HWY. SUPT.'),
        item(205, 540, 'FRANK SAMPLE'),
        item(439, 540, 'REP'),
      ],
    ];
    const rows = parseChautauquaLines([page], 'https://example.gov/chautauqua.pdf', '2026-12-29');
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.party])).toEqual([
      ['Stockton', 'Town Clerk', 'Clara Sample', 'Republican'],
      ['Stockton', 'Highway Superintendent', 'Daniel Sample', 'Republican'],
      ['Sheridan', 'Highway Superintendent', 'Elena Sample', 'Democratic'],
      ['Pomfret', 'Highway Superintendent', 'Frank Sample', 'Republican'],
    ]);
  });
});
