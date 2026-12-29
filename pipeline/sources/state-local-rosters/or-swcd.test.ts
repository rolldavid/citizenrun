import { describe, expect, it } from 'vitest';
import { OR_ODA_SWCD, OR_SWCD_PDF_URL, parseOrSwcdPages } from './or-swcd.ts';
import type { PdfItem } from './va.ts';

const cell = (x: number, y: number, str: string): PdfItem => ({ x, y, str, width: 40 });

const tocPage: PdfItem[] = [cell(40, 740, 'Cedar Valley SWCD'), cell(40, 720, 'Sunridge SWCD')];

const districtPage: PdfItem[] = [
  cell(37, 31, 'SWCD DIRECTORY'),
  cell(570, 31, '8'),
  cell(37, 740, 'Cedar Valley SWCD'),
  cell(37, 724, '100 Main Street'),
  cell(37, 712, 'Oakridge, OR 97001'),
  cell(37, 700, 'Phone:'),
  cell(72, 700, '503.555.0199'),
  cell(37, 688, 'Website:'),
  cell(82, 688, 'www.cedarvalleyswcd.org'),
  cell(37, 676, 'Email:'),
  cell(72, 676, 'office@cedarvalleyswcd.example'),
  cell(407, 746, 'MONTHLY MEETING'),
  cell(408, 733, '2nd Monday — 6 p.m.'),
  cell(139, 622, 'DIRECTORS'),
  cell(40, 595, 'Chair'),
  cell(99, 595, 'Zone 1'),
  cell(185, 602, 'Alex Rivera'),
  cell(185, 588, 'Term Expires 2028'),
  cell(40, 571, 'Secretary/'),
  cell(40, 559, 'Treasurer'),
  cell(99, 565, 'Zone 2'),
  cell(185, 572, 'Morgan Lee'),
  cell(185, 558, 'Term Expires 2026'),
  cell(418, 621, 'DIRECTORS'),
  cell(378, 594, 'At Large 1'),
  cell(455, 601, 'Casey Patel'),
  cell(455, 587, 'Term Expires 2028'),
  cell(378, 564, 'At Large 2'),
  cell(455, 571, 'Vacant'),
  cell(455, 557, 'Term Expires 2028*'),
  cell(391, 510, 'ASSOCIATE DIRECTORS'),
  cell(321, 490, 'Robin Helper'),
  cell(275, 459, 'SWCD STAFF'),
  cell(40, 439, 'Pat Admin'),
  cell(116, 439, ', District Manager'),
  cell(446, 439, '503.555.0111'),
];

describe('Oregon ODA SWCD directory parser', () => {
  it('extracts elected directors, websites, and meeting schedules while stripping staff, associate directors, and contact data', () => {
    const res = parseOrSwcdPages([tocPage, districtPage], '2026-12-22');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.counts.droppedContact).toBe(0);
    expect(res.counts.holders).toBe(3);
    expect(res.counts.rows).toBe(4);

    const unitRow = res.rows.find((r) => r.holder === null);
    expect(unitRow).toMatchObject({
      unit: {
        state: 'OR',
        name: 'Cedar Valley Soil and Water Conservation District',
        kind: 'special_district',
      },
      unitSite: 'https://www.cedarvalleyswcd.org/',
      meetingSchedule: '2nd Monday — 6 p.m.',
    });

    const directors = res.rows.filter((r) => r.holder !== null);
    expect(directors.map((r) => [r.seat, r.holder?.full, r.role, r.termEnd])).toEqual([
      ['At Large 1', 'Casey Patel', null, '2028'],
      ['Zone 1', 'Alex Rivera', 'Chair', '2028'],
      ['Zone 2', 'Morgan Lee', 'Secretary/Treasurer', '2026'],
    ]);

    const serialized = JSON.stringify(res.rows);
    for (const excluded of [
      'Pat Admin',
      'Robin Helper',
      '100 Main Street',
      '503.555.0199',
      'office@cedarvalleyswcd.example',
      'Vacant',
    ]) {
      expect(serialized).not.toContain(excluded);
    }
  });

  it('resets the active district on a DIRECTORS page without a standard heading and recovers the district from the SWCD Office header', () => {
    const pageWithOfficeHead: PdfItem[] = [
      cell(37, 31, 'SWCD DIRECTORY'),
      cell(570, 31, '14'),
      cell(37, 740, 'Meadow Creek SWCD (1)'),
      cell(37, 720, 'Meadow Creek SWCD Office'),
      cell(37, 708, '200 River Road'),
      cell(37, 688, 'Website:'),
      cell(82, 688, 'www.meadowcreekswcd.org'),
      cell(139, 622, 'DIRECTORS'),
      cell(40, 595, 'Chair'),
      cell(99, 595, 'Zone 1'),
      cell(185, 602, 'Jordan Ellis'),
      cell(185, 588, 'Term Expires 2028'),
      cell(418, 621, 'DIRECTORS'),
      cell(378, 594, 'At Large 1'),
      cell(455, 601, 'Taylor Quinn'),
      cell(455, 587, 'Term Expires 2028'),
    ];
    const unheadedDirectorsPage: PdfItem[] = [
      cell(37, 31, 'SWCD DIRECTORY'),
      cell(570, 31, '24'),
      cell(37, 740, 'Unrecognized Header (2)'),
      cell(139, 622, 'DIRECTORS'),
      cell(40, 595, 'Chair'),
      cell(99, 595, 'Zone 1'),
      cell(185, 602, 'Orphaned Director'),
      cell(185, 588, 'Term Expires 2028'),
    ];

    const res = parseOrSwcdPages(
      [tocPage, districtPage, pageWithOfficeHead, unheadedDirectorsPage],
      '2026-12-29',
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    const byDistrict = new Map<string, string[]>();
    for (const row of res.rows) {
      if (row.holder === null) continue;
      const list = byDistrict.get(row.unit.name) ?? [];
      list.push(row.holder.full);
      byDistrict.set(row.unit.name, list);
    }

    expect(byDistrict.get('Cedar Valley Soil and Water Conservation District')).toEqual([
      'Casey Patel',
      'Alex Rivera',
      'Morgan Lee',
    ]);
    expect(byDistrict.get('Meadow Creek Soil and Water Conservation District')).toEqual([
      'Taylor Quinn',
      'Jordan Ellis',
    ]);
    expect(byDistrict.size).toBe(2);
    expect(JSON.stringify(res.rows)).not.toContain('Orphaned Director');
  });

  it('returns format when no SWCD blocks are found', () => {
    expect(parseOrSwcdPages([[cell(40, 740, 'Unrelated PDF')]], '2026-12-22')).toEqual({
      kind: 'format',
      directory: OR_ODA_SWCD.key,
      url: OR_SWCD_PDF_URL,
    });
  });
});
