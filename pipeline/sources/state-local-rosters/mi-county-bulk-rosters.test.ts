import { describe, expect, it } from 'vitest';
import {
  MI_LIVINGSTON_TOWNSHIPS_URL,
  MI_MACOMB_SCHOOL_BOARDS_URL,
  MI_MACOMB_TOWNSHIPS_URL,
  SOURCE_IDS,
  parseMiLivingstonTownshipsPdf,
  parseMiMacombSchoolBoardsPdf,
  parseMiMacombTownshipsPdf,
} from './mi-county-bulk-rosters.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

describe('mi-county-bulk-rosters', () => {
  it('declares all three Michigan county SOURCE_IDS', () => {
    expect(SOURCE_IDS).toEqual([
      'mi-macomb-school-boards',
      'mi-macomb-townships',
      'mi-livingston-townships',
    ]);
  });

  it('parses Macomb County school board trustees and excludes street addresses', () => {
    const page: PdfItem[] = [
      item(117, 740, 'MACOMB COUNTY SCHOOL BOARD MEMBERS - 2026'),
      item(25, 710, 'PINECREST AREA SCHOOLS (6 year terms)'),
      item(25, 690, 'Jordan Mercer'),
      item(228, 690, '100 Main St, Example Twp 48047'),
      item(31, 678, 'Term ending 12/31/2028'),
      item(25, 655, 'Elena Brooks*'),
      item(170, 655, "Appt'd 1/2026"),
      item(228, 655, '200 Oak Ave, Example Twp 48047'),
      item(31, 643, 'Term ending 12/31/2030'),
    ];
    const read = parseMiMacombSchoolBoardsPdf([page], {
      sourceUrl: MI_MACOMB_SCHOOL_BOARDS_URL,
      readOn: '2026-12-23',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(2);
    expect(read.rows.map((r) => [r.unit.name, r.holder?.full, r.termEnd, r.termYears])).toEqual([
      ['Pinecrest Area Schools', 'Elena Brooks', '2030-12-31', 6],
      ['Pinecrest Area Schools', 'Jordan Mercer', '2028-12-31', 6],
    ]);
    for (const row of read.rows) {
      expect(row.quote).not.toMatch(/Main St|Oak Ave/u);
    }
  });

  it('parses Macomb County township boards while ignoring Library Board rows', () => {
    const page: PdfItem[] = [
      item(217, 740, 'TOWNSHIP OFFICIALS'),
      item(28, 700, 'Oakview Twp.'),
      item(255, 700, '100 Civic Way, Oakview, MI'),
      item(101, 680, 'Supervisor'),
      item(148, 680, 'Marcus Chen'),
      item(195, 680, '(R)'),
      item(255, 680, 'term ending 2028'),
      item(120, 660, 'Clerk'),
      item(148, 660, 'Nora Patel'),
      item(195, 660, '(D)'),
      item(255, 660, 'term ending 2028'),
      item(109, 640, 'Trustees'),
      item(148, 640, 'David Morales'),
      item(200, 640, '(R)'),
      item(255, 640, 'term ending 2028'),
      item(148, 620, 'Hannah Diaz'),
      item(200, 620, '(D)'),
      item(255, 620, 'term ending 2028'),
      item(92, 600, 'Library Board'),
      item(148, 600, 'Ignored Member'),
      item(255, 600, 'term ending 2028'),
    ];
    const read = parseMiMacombTownshipsPdf([page], {
      sourceUrl: MI_MACOMB_TOWNSHIPS_URL,
      readOn: '2026-12-23',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(4);
    expect(read.rows.map((r) => [r.officeTitle, r.holder?.full, r.party])).toEqual([
      ['Clerk', 'Nora Patel', 'Democratic'],
      ['Supervisor', 'Marcus Chen', 'Republican'],
      ['Trustee', 'David Morales', 'Republican'],
      ['Trustee', 'Hannah Diaz', 'Democratic'],
    ]);
  });

  it('parses Livingston County township directory pages cleanly', () => {
    const page: PdfItem[] = [
      item(202, 720, 'CHARTER TOWNSHIP OF RIVERVIEW'),
      item(77, 660, 'Supervisor:'),
      item(139, 660, 'Samuel Reed'),
      item(466, 660, '517-555-0100'),
      item(77, 630, 'Clerk:'),
      item(112, 630, 'Claire Brooks'),
      item(77, 600, 'Treasurer:'),
      item(134, 600, 'Victor Alvarez'),
      item(77, 570, 'Trustee:'),
      item(124, 570, 'Riley Park'),
      item(77, 540, 'Zoning Administrator:'),
      item(192, 540, 'Ignored Staff'),
    ];
    const read = parseMiLivingstonTownshipsPdf([page], {
      sourceUrl: MI_LIVINGSTON_TOWNSHIPS_URL,
      readOn: '2026-12-23',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(4);
    expect(read.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Riverview', 'Clerk', 'Claire Brooks'],
      ['Riverview', 'Supervisor', 'Samuel Reed'],
      ['Riverview', 'Treasurer', 'Victor Alvarez'],
      ['Riverview', 'Trustee', 'Riley Park'],
    ]);
  });
});
