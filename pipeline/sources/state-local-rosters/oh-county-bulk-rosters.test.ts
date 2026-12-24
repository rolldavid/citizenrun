import { describe, expect, it } from 'vitest';
import {
  OH_MEDINA_URL,
  OH_STARK_URL,
  OH_TRUMBULL_URL,
  SOURCE_IDS,
  parseOhMedinaOfficialsPdf,
  parseOhStarkOfficialsPdf,
  parseOhTrumbullTownshipsPdf,
} from './oh-county-bulk-rosters.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

describe('oh-county-bulk-rosters', () => {
  it('declares all three Ohio county SOURCE_IDS', () => {
    expect(SOURCE_IDS).toEqual([
      'oh-stark-elected-officials',
      'oh-trumbull-townships',
      'oh-medina-officials',
    ]);
  });

  it('parses Stark County townships and school boards while stripping addresses and phones', () => {
    const page: PdfItem[] = [
      item(43, 500, 'Township of Oakridge'),
      item(198, 500, 'Township Trustee'),
      item(365, 500, 'Mercer'),
      item(448, 500, 'Jordan'),
      item(533, 500, '100 Main St'),
      item(740, 500, '330-555-0100'),
      item(815, 500, 'R'),
      item(837, 500, '1-1-26 to 12-31-29'),
      item(43, 480, 'Township of Oakridge'),
      item(198, 480, 'Township Fiscal Officer'),
      item(365, 480, 'Patel'),
      item(448, 480, 'Nora'),
      item(815, 480, 'D'),
      item(837, 480, '4-1-24 to 3-31-28'),
      item(43, 450, 'Pinecrest City School District'),
      item(43, 435, '(Stark County)'),
      item(198, 435, 'Member of Board of Education'),
      item(365, 435, 'Chen'),
      item(448, 435, 'Elena'),
      item(813, 435, 'NP'),
      item(837, 435, '1-1-26 to 12-31-29'),
    ];
    const read = parseOhStarkOfficialsPdf([page], {
      sourceUrl: OH_STARK_URL,
      readOn: '2026-12-23',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(3);
    expect(
      read.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full, r.party]),
    ).toEqual([
      [
        'school_district',
        'Pinecrest City School District',
        'Board Member',
        'Elena Chen',
        'Nonpartisan',
      ],
      ['township', 'Oakridge', 'Fiscal Officer', 'Nora Patel', 'Democratic'],
      ['township', 'Oakridge', 'Trustee', 'Jordan Mercer', 'Republican'],
    ]);
  });

  it('parses Trumbull County township trustees and fiscal officers cleanly', () => {
    const page: PdfItem[] = [
      item(213, 700, 'MAPLEWOOD TOWNSHIP'),
      item(58, 640, 'OFFICE HELD'),
      item(165, 640, 'NAME'),
      item(345, 640, 'ADDRESS'),
      item(44, 620, 'Trustees'),
      item(165, 620, 'Samuel Reed, Chair'),
      item(345, 620, '123 State Route 5'),
      item(165, 600, 'sreed@maplewood.example.org'),
      item(165, 580, 'Claire Brooks, Vice Chair'),
      item(165, 560, 'Morgan Hale, Fiscal Officer'),
      item(165, 540, 'Pat Admin, Admin. Secretary'),
    ];
    const read = parseOhTrumbullTownshipsPdf([page], {
      sourceUrl: OH_TRUMBULL_URL,
      readOn: '2026-12-23',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(3);
    expect(read.rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      ['Fiscal Officer', 'Morgan Hale', null],
      ['Trustee', 'Claire Brooks', 'Vice Chair'],
      ['Trustee', 'Samuel Reed', 'Chair'],
    ]);
  });

  it('parses Medina County township and school district pages without reading emails', () => {
    const twpPage: PdfItem[] = [
      item(141, 700, 'RIVERVIEW TOWNSHIP'),
      item(54, 620, 'TRUSTEES:'),
      item(71, 600, 'Victor Alvarez'),
      item(240, 600, 'valvarez@riverview.example.org'),
      item(520, 600, '2029'),
      item(54, 570, 'FISCAL OFFICER:'),
      item(71, 550, 'Hannah Diaz'),
      item(520, 550, '2028'),
      item(54, 520, 'POLICE:'),
      item(71, 500, 'Chief Ignored'),
    ];
    const schPage: PdfItem[] = [
      item(105, 700, 'OAKFIELD LOCAL SCHOOL DISTRICT'),
      item(198, 620, 'SCHOOL BOARD MEMBERS'),
      item(510, 605, 'Term Expires'),
      item(53, 580, 'Riley Park'),
      item(276, 580, 'rpark@oakfield.example.org'),
      item(523, 580, '2029'),
      item(53, 550, 'TREASURER:'),
      item(70, 530, 'Staff Ignored'),
    ];
    const read = parseOhMedinaOfficialsPdf([twpPage, schPage], {
      sourceUrl: OH_MEDINA_URL,
      readOn: '2026-12-23',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(3);
    expect(read.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full])).toEqual(
      [
        ['school_district', 'Oakfield Local School District', 'Board Member', 'Riley Park'],
        ['township', 'Riverview', 'Fiscal Officer', 'Hannah Diaz'],
        ['township', 'Riverview', 'Trustee', 'Victor Alvarez'],
      ],
    );
  });
});
