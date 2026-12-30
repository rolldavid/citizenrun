import { describe, expect, it } from 'vitest';
import type { PdfItem } from './va.ts';
import {
  ND_BATCH23_CONFIGS,
  ND_BATCH23_READERS,
  SOURCE_IDS,
  filterDedicatedTownshipAssessors,
  parseDickeyLines,
  parseMcLeanLines,
  parseMountrailLines,
  parseRamseyLines,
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
});
