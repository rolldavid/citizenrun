import { describe, expect, it } from 'vitest';
import type { PdfItem } from './va.ts';
import {
  ND_BATCH23_CONFIGS,
  ND_BATCH23_READERS,
  SOURCE_IDS,
  filterDedicatedTownshipAssessors,
  guardRamseyTownshipCapacity,
  parseDickeyGrid,
  parseDickeyLines,
  parseMcLeanLines,
  parseMountrailLines,
  parseRamseyLines,
  type PdfClipRect,
} from './nd-townships-batch23.ts';
import { rowCarriesContact } from './types.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

describe('North Dakota batch 23 county township adapters', () => {
  it('exposes all four source ids and readers', () => {
    expect(SOURCE_IDS).toEqual([
      'nd-mclean-townships',
      'nd-ramsey-townships',
      'nd-dickey-townships',
      'nd-mountrail-townships',
    ]);
    expect(ND_BATCH23_CONFIGS).toHaveLength(4);
    expect(ND_BATCH23_READERS.map(([id]) => id)).toEqual([...SOURCE_IDS]);
  });

  it('parses McLean accessible bulleted outline and drops addresses and phone numbers', () => {
    const page1 = [
      [item(54, 900, 'Prairie Township')],
      [item(90, 885, '•'), item(108, 885, 'Chairman')],
      [
        item(126, 870, '•'),
        item(144, 870, 'Alex Mercer, 100 Prairie Rd, Sample ND 58001, Phone Number 555-555-0101'),
      ],
      [item(90, 855, '•'), item(108, 855, 'Clerk')],
      [
        item(126, 840, '•'),
        item(
          144,
          840,
          'Jordan Rivera, Post Office Box 12, Sample ND 58001, Phone Number 555-555-0102',
        ),
      ],
    ];
    const rows = parseMcLeanLines([page1], 'https://example.gov/mclean.pdf', '2026-12-23');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.role, r.holder?.full])).toEqual([
      ['Prairie', 'Supervisor', 'Chair', 'Alex Mercer'],
      ['Prairie', 'Clerk', null, 'Jordan Rivera'],
    ]);
  });

  it('parses Ramsey townships and active cities while skipping dissolved municipalities', () => {
    const page1 = [
      [item(44, 700, 'SUMMIT TOWNSHIP'), item(144, 700, ':'), item(222, 700, '#1')],
      [item(43, 688, 'Chairman'), item(113, 688, 'MORGAN ELLIS'), item(248, 688, '100 Main St')],
      [
        item(43, 676, 'Clerk / Treasurer'),
        item(113, 676, 'CASEY BENNETT'),
        item(248, 676, '200 Elm Ave'),
      ],
      [item(44, 650, 'OLDTOWN CITY'), item(144, 650, ':')],
      [item(113, 638, 'DISSOLVED AS OF SEPTEMBER 1, 2022')],
      [item(43, 626, 'Assessor'), item(113, 626, 'TAYLOR BROOKS')],
      [item(44, 600, 'NEWPORT CITY'), item(144, 600, ':')],
      [item(43, 588, 'Mayor'), item(113, 588, 'RILEY HAYES')],
    ];
    const rows = parseRamseyLines([page1], 'https://example.gov/ramsey.pdf', '2026-12-23');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['township', 'Summit', 'Supervisor', 'Morgan Ellis'],
      ['township', 'Summit', 'Clerk-Treasurer', 'Casey Bennett'],
      ['city', 'Newport', 'Mayor', 'Riley Hayes'],
    ]);
  });

  it('parses Dickey multi-column township grid and stops before city/county sections', () => {
    const page1 = [
      [item(27, 958, 'TOWNSHIP'), item(109, 958, 'CLERK'), item(341, 958, 'CHAIR/SUPERVISOR')],
      [item(20, 945, 'VALLEY'), item(85, 945, 'AVERY PARKER'), item(337, 945, 'QUINN FOSTER')],
      [item(85, 935, 'PH # 555-555-0105'), item(337, 935, 'PH # 555-555-0106')],
      [item(20, 900, 'WEED OFFICERS:'), item(337, 900, 'COUNTY OFFICIALS')],
      [item(20, 888, 'RIVER'), item(337, 888, 'COUNTY HEALTH OFFICER')],
    ];
    const rows = parseDickeyLines([page1], 'https://example.gov/dickey.pdf', '2026-12-23');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.role, r.holder?.full])).toEqual([
      ['Valley', 'Clerk', null, 'Avery Parker'],
      ['Valley', 'Supervisor', 'Chair', 'Quinn Foster'],
    ]);
  });

  it('parses Mountrail township blocks and excludes Vacant and county-contract assessors', () => {
    const page1 = [
      [item(128, 700, '*DEVON REED, 555-0107')],
      [
        item(128, 688, '100 Main St, Sample ND 58784'),
        item(353, 688, 'SKYLER WALSH'),
        item(491, 688, 'SKYLER WALSH'),
        item(629, 688, 'MOUNTRAIL COUNTY'),
      ],
      [item(47, 676, '155-92'), item(130, 676, 'ALEX MERCER, 555-0108')],
      [item(47, 664, 'CEDAR'), item(130, 664, 'VACANT,')],
    ];
    const rows = parseMountrailLines([page1], 'https://example.gov/mountrail.pdf', '2026-12-23');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.role, r.holder?.full])).toEqual([
      ['Cedar', 'Supervisor', 'Chair', 'Devon Reed'],
      ['Cedar', 'Supervisor', null, 'Alex Mercer'],
      ['Cedar', 'Clerk', null, 'Skyler Walsh'],
      ['Cedar', 'Treasurer', null, 'Skyler Walsh'],
    ]);
  });

  it('retains a dedicated single-township assessor and excludes shared multi-township assessors', () => {
    const page1 = [
      [item(54, 900, 'Alpha Township')],
      [item(90, 885, '•'), item(108, 885, 'Assessor')],
      [item(126, 870, '•'), item(144, 870, 'Morgan Shared, 100 Oak Rd, Sample ND 58501')],
      [item(54, 850, 'Beta Township')],
      [item(90, 835, '•'), item(108, 835, 'Assessor')],
      [item(126, 820, '•'), item(144, 820, 'Morgan Shared, 100 Oak Rd, Sample ND 58501')],
      [item(54, 800, 'Gamma Township')],
      [item(90, 785, '•'), item(108, 785, 'Assessor')],
      [item(126, 770, '•'), item(144, 770, 'Taylor Own, 200 Elm Rd, Sample ND 58501')],
    ];
    const rows = parseMcLeanLines([page1], 'https://example.gov/mclean.pdf', '2026-12-23');
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Gamma', 'Assessor', 'Taylor Own'],
    ]);
    expect(filterDedicatedTownshipAssessors(rows)).toHaveLength(1);
  });

  it('CR-71: recovers Dickey multi-line Valley/Elm/Albertha cells via clipping rectangles, stops at Ellendale City, skips Assessor col 2, and preserves 2025 vintage', () => {
    const rects: PdfClipRect[] = [
      // Header box
      { x: 14.28, y: 940, width: 64.22, height: 22 },
      // Elm box
      { x: 14.28, y: 880, width: 64.22, height: 42 },
      // Grand Valley box (wrapped 2-line township label)
      { x: 14.28, y: 820, width: 64.22, height: 44 },
      // Spring Valley box (wrapped 2-line township label)
      { x: 14.28, y: 760, width: 64.22, height: 44 },
      // James River Valley box (wrapped 2-line township label)
      { x: 14.28, y: 700, width: 64.22, height: 44 },
      // Plain Valley box
      { x: 14.28, y: 640, width: 64.22, height: 42 },
      // Ellendale City block — MUST stop township channel before emitting any city cells!
      { x: 14.28, y: 580, width: 64.22, height: 42 },
    ];
    const page1 = [
      [item(20, 950, 'TOWNSHIP'), item(85, 950, 'CLERK'), item(255, 950, 'ASSESSOR')],
      [
        item(20, 905, 'ELM'),
        item(85, 905, 'ALEX MERCER'),
        item(170, 905, 'JORDAN VALE'),
        item(255, 905, 'ROBIN LANE'),
        item(337, 905, 'TAYLOR BROOKS'),
        item(427, 905, 'MORGAN ELLIS'),
        item(517, 905, 'CASEY BENNETT'),
      ],
      [
        item(20, 848, 'GRAND'),
        item(85, 848, 'RILEY HAYES'),
        item(170, 848, 'QUINN FOSTER'),
        item(337, 848, 'AVERY PARKER'),
        item(427, 848, 'SKYLER WALSH'),
        item(517, 848, 'DEVON REED'),
      ],
      [item(20, 834, 'VALLEY')],
      [
        item(20, 788, 'SPRING'),
        item(85, 788, 'JAMIE CROSS'),
        item(170, 788, 'ROWAN GRANT'),
        item(337, 788, 'HARPER LANE'),
      ],
      [item(20, 774, 'VALLEY')],
      [item(20, 728, 'JAMES RIVER'), item(85, 728, 'LOGAN PIERCE'), item(337, 728, 'EMERY SHAW')],
      [item(20, 714, 'VALLEY')],
      [item(20, 665, 'VALLEY'), item(85, 665, 'PARKER COLE'), item(337, 665, 'BLAIR QUINN')],
      [item(20, 608, 'ELLENDALE'), item(85, 608, 'SHOULD NOT EMIT')],
      [item(20, 594, 'CITY'), item(337, 594, 'CITY MAYOR')],
    ];

    const audit = parseDickeyGrid(
      [page1],
      [rects],
      'https://dickeynd.com/ufile/f1/QuickLinks/New_Officials_2025.pdf',
      '2026-12-30',
    );
    expect(audit.stoppedAtCityBlock).toBe(true);
    expect(audit.editionVintage).toBe('2025');
    expect(audit.skippedAssessorCells).toBe(1);
    expect(audit.rows.every((r) => r.asOf === '2025')).toBe(true);
    expect(audit.rows.every((r) => r.officeTitle !== 'Assessor')).toBe(true);
    expect(audit.rows.some((r) => r.holder?.full === 'Should Not Emit')).toBe(false);

    const towns = [...new Set(audit.rows.map((r) => r.unit.name))].sort();
    expect(towns).toEqual(['Elm', 'Grand Valley', 'James River Valley', 'Spring Valley', 'Valley']);
    expect(audit.rows.filter((r) => r.unit.name === 'Grand Valley')).toHaveLength(5);
    expect(audit.rows.filter((r) => r.unit.name === 'Elm')).toHaveLength(5);
  });

  it('CR-71: holds conflicting repeated-township cells (16 labels competing for 8 slots) while emitting uncontested slots', () => {
    const rects: PdfClipRect[] = [
      { x: 14.28, y: 900, width: 64.22, height: 40 },
      { x: 14.28, y: 850, width: 64.22, height: 40 },
    ];
    // Ada Township appears in two boxes with different names in column 4 (Supervisor) — MUST HOLD col 4
    // while keeping uncontested Clerk (col 0), Chair (col 3), and Supervisor (col 5).
    const page1 = [
      [
        item(20, 920, 'ADA'),
        item(85, 920, 'ALEX MERCER'),
        item(337, 920, 'JORDAN VALE'),
        item(427, 920, 'TAYLOR BROOKS'),
        item(517, 920, 'MORGAN ELLIS'),
      ],
      [item(20, 870, 'ADA'), item(427, 870, 'CASEY BENNETT')],
    ];
    const audit = parseDickeyGrid(
      [page1],
      [rects],
      'https://dickeynd.com/pdf/generic-right-column/Township_Officials_2025_2.pdf',
      '2026-12-30',
    );
    expect(audit.heldConflicts).toHaveLength(1);
    expect(audit.heldConflicts[0]).toMatchObject({
      township: 'Ada',
      columnIndex: 4,
      officeTitle: 'Supervisor',
      reason: 'multiple_labels_for_position',
    });
    expect(audit.heldConflicts[0]?.competingNames).toEqual(['Taylor Brooks', 'Casey Bennett']);
    expect(audit.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Clerk', 'Alex Mercer'],
      ['Supervisor', 'Jordan Vale'],
      ['Supervisor', 'Morgan Ellis'],
    ]);
  });

  it('CR-71: holds Sullivan 4-supervisor overflow in Ramsey and preserves single printed Clerk-Treasurer labels without doubling seats', () => {
    const page1 = [
      [item(44, 700, 'SULLIVAN TOWNSHIP')],
      [item(43, 688, 'Chairman'), item(113, 688, 'ALEX MERCER')],
      [item(43, 676, 'Supervisor'), item(113, 676, 'JORDAN VALE')],
      [item(43, 664, 'Supervisor'), item(113, 664, 'TAYLOR BROOKS')],
      [item(43, 652, 'Supervisor'), item(113, 652, 'MORGAN ELLIS')],
      [item(43, 640, 'Clerk / Treasurer'), item(113, 640, 'CASEY BENNETT')],
    ];
    const rows = parseRamseyLines([page1], 'https://example.gov/ramsey.pdf', '2026-12-30');
    // Sullivan's 4 supervisors are held (no automatic 4th seat!), while its single Clerk-Treasurer
    // stays preserved as ONE row (never auto-doubled into Clerk + Treasurer!).
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      unit: { name: 'Sullivan', kind: 'township' },
      officeTitle: 'Clerk-Treasurer',
      holder: { full: 'Casey Bennett' },
    });

    const baseRow = rows[0];
    if (!baseRow) throw new Error('expected Ramsey row');
    const audit = guardRamseyTownshipCapacity([
      ...rows,
      {
        ...baseRow,
        officeTitle: 'Supervisor',
        holder: {
          first: 'A',
          middle: null,
          last: 'One',
          suffix: null,
          nickname: null,
          full: 'A One',
        },
      },
      {
        ...baseRow,
        officeTitle: 'Supervisor',
        holder: {
          first: 'B',
          middle: null,
          last: 'Two',
          suffix: null,
          nickname: null,
          full: 'B Two',
        },
      },
      {
        ...baseRow,
        officeTitle: 'Supervisor',
        holder: {
          first: 'C',
          middle: null,
          last: 'Three',
          suffix: null,
          nickname: null,
          full: 'C Three',
        },
      },
      {
        ...baseRow,
        officeTitle: 'Supervisor',
        holder: {
          first: 'D',
          middle: null,
          last: 'Four',
          suffix: null,
          nickname: null,
          full: 'D Four',
        },
      },
    ]);
    expect(audit.heldOverflowTownships).toEqual([
      { township: 'Sullivan', supervisorCount: 4, maxSeats: 3 },
    ]);
    expect(audit.combinedClerkTreasurerTownships).toEqual(['Sullivan']);
  });
});
