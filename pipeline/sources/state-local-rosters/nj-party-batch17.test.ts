import { describe, expect, it } from 'vitest';
import {
  NJ_PARTY_BATCH17_SOURCES,
  SOURCE_IDS,
  njPartyBatch17Period,
  parseNjOceanCommitteePages,
} from './nj-party-batch17.ts';
import type { PdfItem } from './va.ts';

const DAY = '2026-12-23';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

describe('nj-party-batch17', () => {
  it('declares two Ocean County sources and enforces period bounds', () => {
    expect(NJ_PARTY_BATCH17_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(njPartyBatch17Period('2026-05-31')).toBe(false);
    expect(njPartyBatch17Period('2026-06-01')).toBe(true);
    expect(njPartyBatch17Period('2030-07-01')).toBe(false);
  });

  it('parses rotated Ocean County PDFs, maps B/W/A selection, skips Vacant, and drops all address columns', () => {
    const page: PdfItem[] = [
      item(32, 314, '2026-2030 OCEAN COUNTY OFFICIAL DEMOCRATIC COUNTY COMMITTEE LIST'),
      item(44, 821, 'UPDATED AS OF 10/22/2026'),
      item(96, 30, 'PARTY'),
      item(96, 150, 'MUNI'),
      item(96, 256, 'DIST'),
      item(96, 285, 'FIRST NAME'),
      item(96, 421, 'LAST NAME'),
      item(96, 531, 'ADDRESS'),
      item(96, 721, 'CITY'),
      item(96, 845, 'STATE'),
      item(96, 894, 'ZIP'),
      item(96, 925, 'SELECTED'),
      // Row 1: Ballot elected with slight x-offset on MUNI/DIST + street address that MUST be dropped
      item(108, 35, 'Dem.'),
      item(112, 77, 'Barnegat Township'),
      item(112, 264, '1'),
      item(108, 285, 'Alex'),
      item(108, 421, 'Rivera'),
      item(108, 531, '100 Synthetic Oak Lane'),
      item(108, 721, 'Barnegat'),
      item(108, 855, 'NJ'),
      item(108, 888, '08005'),
      item(108, 948, 'B'),
      // Row 2: Appointed by municipal chair
      item(124, 35, 'Dem.'),
      item(124, 77, 'Barnegat Township'),
      item(124, 264, '1'),
      item(124, 285, 'Jordan'),
      item(124, 421, 'Patel'),
      item(124, 531, '200 Placeholder Road'),
      item(124, 721, 'Barnegat'),
      item(124, 855, 'NJ'),
      item(124, 888, '08005'),
      item(124, 948, 'A'),
      // Row 3: Vacant seat (skipped)
      item(140, 35, 'Dem.'),
      item(140, 77, 'Barnegat Township'),
      item(140, 264, '2'),
      item(140, 285, 'Vacant'),
    ];

    const res = parseNjOceanCommitteePages([page], 'democratic', DAY);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.rows.map((r) => [r.seat, r.holder?.full, r.selection, r.asOf])).toEqual([
      ['Barnegat Township District 1', 'Alex Rivera', 'elected', '2026-10-22'],
      ['Barnegat Township District 1', 'Jordan Patel', 'appointed', '2026-10-22'],
    ]);
    expect(res.counts.droppedContact).toBe(0);
    for (const row of res.rows) {
      expect(row.quote).not.toMatch(/Oak Lane|Placeholder|08005/iu);
    }
  });

  it('rejects mismatched party title', () => {
    const page: PdfItem[] = [
      item(32, 314, '2026-2030 OCEAN COUNTY OFFICIAL DEMOCRATIC COUNTY COMMITTEE LIST'),
    ];
    expect(parseNjOceanCommitteePages([page], 'republican', DAY).kind).toBe('format');
  });
});
