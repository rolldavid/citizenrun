import { describe, expect, it } from 'vitest';
import {
  IL_DEKALB_URL,
  IL_WHITESIDE_URL,
  SOURCE_IDS,
  parseIlDeKalbTownshipsPdf,
  parseIlWhitesideTownshipsPdf,
} from './il-county-townships-batch2.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

describe('il-county-townships-batch2', () => {
  it('declares both Illinois county SOURCE_IDS', () => {
    expect(SOURCE_IDS).toEqual(['il-dekalb-townships', 'il-whiteside-townships']);
  });

  it('parses DeKalb County Yearbook township tables while stripping phones', () => {
    const page: PdfItem[] = [
      item(91, 740, 'Townships of DeKalb County'),
      item(153, 710, 'Oakridge Township'),
      item(142, 680, 'Next Election: 04/03/2029'),
      item(125, 660, 'Position'),
      item(171, 660, 'Name'),
      item(115, 640, 'Supervisor'),
      item(171, 640, 'Jordan Mercer'),
      item(113, 620, 'Town Clerk'),
      item(171, 620, 'Nora Patel'),
      item(90, 600, 'Highway Comm.'),
      item(171, 600, 'Marcus Chen (815) 555-0199'),
      item(128, 580, 'Trustee'),
      item(171, 580, 'Elena Brooks'),
    ];
    const read = parseIlDeKalbTownshipsPdf([page], {
      sourceUrl: IL_DEKALB_URL,
      readOn: '2026-12-23',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(4);
    expect(read.rows.map((r) => [r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Clerk', 'Nora Patel', '2029'],
      ['Highway Commissioner', 'Marcus Chen', '2029'],
      ['Supervisor', 'Jordan Mercer', '2029'],
      ['Trustee', 'Elena Brooks', '2029'],
    ]);
  });

  it('parses Whiteside County Yearbook sections while stripping street addresses and phones', () => {
    const supPage: PdfItem[] = [
      item(234, 740, 'WHITESIDE COUNTY'),
      item(234, 720, 'TOWNSHIP SUPERVISORS'),
      item(234, 690, 'Pinecrest'),
      item(270, 670, 'Samuel Reed, 100 Main St., Pinecrest, 61230'),
      item(270, 655, 'Phone: 815-555-0100'),
    ];
    const truPage: PdfItem[] = [
      item(54, 740, 'TOWNSHIP TRUSTEES'),
      item(54, 710, 'Pinecrest'),
      item(90, 690, 'Claire Brooks, Jr., 200 Oak Rd., Pinecrest, 61230'),
      item(90, 675, 'Phone: 815-555-0101'),
      item(90, 655, 'David Morales, 300 Elm St., Pinecrest, 61230'),
    ];
    const read = parseIlWhitesideTownshipsPdf([supPage, truPage], {
      sourceUrl: IL_WHITESIDE_URL,
      readOn: '2026-12-23',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(3);
    expect(read.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Pinecrest', 'Supervisor', 'Samuel Reed'],
      ['Pinecrest', 'Trustee', 'Claire Brooks, Jr.'],
      ['Pinecrest', 'Trustee', 'David Morales'],
    ]);
    for (const row of read.rows) {
      expect(row.quote).not.toMatch(/Main St|Oak Rd|Elm St|555-/u);
    }
  });
});
