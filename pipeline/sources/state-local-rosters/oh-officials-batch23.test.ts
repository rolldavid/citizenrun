import { describe, expect, it } from 'vitest';
import { finalizeDirectoryRead } from './batch23-shared.ts';
import type { PdfItem } from './va.ts';
import {
  OH_BATCH23_CONFIGS,
  OH_BATCH23_READERS,
  SOURCE_IDS,
  parseColumbianaLines,
  parseGreeneLines,
  parseSenecaLines,
  parseWoodLines,
} from './oh-officials-batch23.ts';
import { rowCarriesContact } from './types.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

describe('Ohio batch 23 county all-offices directory adapters', () => {
  it('exposes all four source ids and readers', () => {
    expect(SOURCE_IDS).toEqual([
      'oh-wood-officials',
      'oh-greene-officials',
      'oh-seneca-officials',
      'oh-columbiana-officials',
    ]);
    expect(OH_BATCH23_CONFIGS).toHaveLength(4);
    expect(OH_BATCH23_READERS.map(([id]) => id)).toEqual([...SOURCE_IDS]);
  });

  it('parses Wood County local offices while excluding federal offices and expired terms', () => {
    const page1 = [
      [item(498, 535, 'COUNTY OF WOOD')],
      [item(36, 520, 'President of the United States')],
      [item(276, 510, 'First Took Office: 2025'), item(566, 510, '4'), item(642, 510, 'A')],
      [item(42, 500, 'FEDERAL HOLDER')],
      [item(168, 490, 'Commences:1/20/2025'), item(276, 490, 'Expires:1/19/2029')],
      [item(498, 460, 'OAKWOOD TWP')],
      [item(36, 445, 'Trustee')],
      [item(276, 435, 'First Took Office: 2024'), item(566, 435, '4'), item(642, 435, 'A')],
      [item(42, 425, 'ALEX MERCER')],
      [item(42, 415, 'DEMOCRAT')],
      [item(168, 405, 'Commences:1/1/2024'), item(276, 405, 'Expires:12/31/2027')],
      [item(498, 375, 'RIVERDALE SD')],
      [item(36, 360, 'Board of Education')],
      [item(276, 350, 'First Took Office: 2026'), item(566, 350, '4'), item(642, 350, 'A')],
      [item(42, 340, 'JORDAN RIVERA')],
      [item(168, 330, 'Commences:1/1/2026'), item(276, 330, 'Expires:12/31/2029')],
    ];
    const rows = parseWoodLines([page1], 'https://example.gov/wood.pdf', '2026-12-23');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      rows.map((r) => [
        r.unit.kind,
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.party,
        r.termEnd,
      ]),
    ).toEqual([
      ['township', 'Oakwood', 'Trustee', 'Alex Mercer', 'Democratic', '2027-12-31'],
      [
        'school_district',
        'Riverdale School District',
        'Board of Education',
        'Jordan Rivera',
        null,
        '2029-12-31',
      ],
    ]);
  });

  it('parses Greene cities, townships, and school boards while skipping appointed staff and vacancies', () => {
    const page1 = [
      [item(20, 540, 'City of Brookside')],
      [
        item(123, 520, 'Mayor'),
        item(151, 520, 'Morgan Ellis'),
        item(261, 520, 'm@example.invalid'),
        item(613, 520, '11/4/2025'),
        item(732, 520, '12/31/2029'),
      ],
      [item(151, 505, 'Vacant'), item(732, 505, '12/31/2029')],
      [item(101, 490, 'City Manager Casey Bennett'), item(738, 490, 'appointed')],
      [item(20, 460, 'Meadow Township')],
      [item(151, 445, 'Taylor Brooks'), item(613, 445, '11/4/2025'), item(732, 445, '12/31/2029')],
      [
        item(103, 430, 'Fiscal Officer Riley Hayes'),
        item(613, 430, '11/7/2023'),
        item(736, 430, '3/31/2028'),
      ],
      [item(20, 400, 'Brookside Local School District Board of Education')],
      [
        item(115, 385, 'President Avery Parker'),
        item(613, 385, '11/4/2025'),
        item(732, 385, '12/31/2029'),
      ],
    ];
    const rows = parseGreeneLines([page1], 'https://example.gov/greene.pdf', '2026-12-23');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.role, r.holder?.full]),
    ).toEqual([
      ['city', 'Brookside', 'Mayor', null, 'Morgan Ellis'],
      ['township', 'Meadow', 'Trustee', null, 'Taylor Brooks'],
      ['township', 'Meadow', 'Fiscal Officer', null, 'Riley Hayes'],
      [
        'school_district',
        'Brookside Local School District',
        'Board of Education Member',
        'President',
        'Avery Parker',
      ],
    ]);
  });

  it('parses Seneca active terms and excludes terms ended more than one year ago', () => {
    const page1 = [
      [item(20, 520, 'Elected Officials of Cedar Township')],
      [
        item(20, 505, 'Expired Trustee'),
        item(227, 505, '100 Main St'),
        item(675, 505, '12/31/2024'),
      ],
      [item(20, 490, 'Quinn Foster'), item(227, 490, '200 Elm St'), item(675, 490, '12/31/2027')],
      [
        item(20, 475, 'Fiscal Officer: Devon Reed'),
        item(227, 475, '300 Oak St'),
        item(678, 475, '3/31/2028'),
      ],
    ];
    const rows = parseSenecaLines([page1], 'https://example.gov/seneca.pdf', '2026-12-23');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Cedar', 'Trustee', 'Quinn Foster', '2027-12-31'],
      ['Cedar', 'Fiscal Officer', 'Devon Reed', '2028-03-31'],
    ]);
  });

  it('parses Columbiana townships and school boards including resigned replacement entries', () => {
    const page1 = [
      [item(239, 700, 'CITIES AND VILLAGES')],
      [item(27, 685, 'Pineville Village')],
      [item(27, 672, 'Mayor')],
      [item(36, 660, 'Skyler Walsh, 100 Maple St., Pineville 44408'), item(528, 660, '12/31/2027')],
      [
        item(27, 635, 'OAKRIDGE'),
        item(135, 635, 'Trustee'),
        item(243, 635, 'Alex Mercer'),
        item(528, 635, '12/31/2029'),
      ],
      [item(233, 600, 'BOARDS OF EDUCATION')],
      [item(27, 585, 'PINEVILLE LOCAL SCHOOL DISTRICT')],
      [
        item(
          27,
          570,
          'Prior Member, II, (Resigned) Jordan Rivera, 200 Elm St., Pineville (Appointed - 2/9/2026)',
        ),
        item(529, 570, '12/31/2027'),
      ],
      [
        item(27, 555, 'Morgan Ellis, Jr., 300 Oak Rd., Pineville 44408'),
        item(528, 555, '12/31/2029'),
      ],
    ];
    const rows = parseColumbianaLines([page1], 'https://example.gov/columbiana.pdf', '2026-12-23');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['village', 'Pineville', 'Mayor', 'Skyler Walsh'],
      ['township', 'Oakridge', 'Trustee', 'Alex Mercer'],
      [
        'school_district',
        'Pineville Local School District',
        'Board of Education Member',
        'Jordan Rivera',
      ],
      [
        'school_district',
        'Pineville Local School District',
        'Board of Education Member',
        'Morgan Ellis, Jr.',
      ],
    ]);
  });

  it('emits Columbiana explicit Vacant lines as dated empty seats and parses comma-separated resigned replacements', () => {
    const page1 = [
      [item(27, 740, 'Columbiana County Elected Officials - Updated 8/25/2026')],
      [item(239, 700, 'CITIES AND VILLAGES')],
      [item(27, 685, 'Cedarbrook Village')],
      [item(27, 670, 'Council')],
      [item(36, 655, 'Alex Mercer, 123 Main St., Cedarbrook 44408'), item(528, 655, '12/31/2029')],
      [
        item(36, 640, 'Prior Member, (Resigned), Casey Bennett, (Appt.), 123 Main St.'),
        item(528, 640, '12/31/2027'),
      ],
      [item(36, 625, 'Vacant'), item(528, 625, '12/31/2029')],
      [item(36, 610, 'Vacant'), item(528, 610, '12/31/2029')],
      [item(36, 595, 'Former Holder (Resigned) Vacant'), item(528, 595, '12/31/2027')],
    ];
    const url =
      'https://columbiana.boe.ohio.gov/wp-content/uploads/2026/08/Columbiana-County-Elected-Officials-1.21.25-updated-for-2026-8.25.2026.pdf';
    const parsed = parseColumbianaLines([page1], url, '2026-12-29');
    expect(parsed.every((r) => !rowCarriesContact(r))).toBe(true);

    const finalized = finalizeDirectoryRead('oh-columbiana-officials', url, parsed, 1);
    expect(finalized.kind).toBe('ok');
    if (finalized.kind !== 'ok') return;

    const filled = finalized.rows.filter((r) => r.holder !== null);
    const vacant = finalized.rows.filter((r) => r.vacant === true);
    expect(filled.map((r) => [r.holder?.full, r.selection, r.asOf])).toEqual([
      ['Alex Mercer', 'elected', '2026-08-25'],
      ['Casey Bennett', 'appointed', '2026-08-25'],
    ]);
    expect(vacant).toHaveLength(3);
    expect(
      vacant.every((r) => r.holder === null && r.vacant === true && r.asOf === '2026-08-25'),
    ).toBe(true);
  });
});
