import { describe, expect, it } from 'vitest';
import type { PdfItem } from './va.ts';
import {
  MN_BATCH23_CONFIGS,
  MN_BATCH23_READERS,
  SOURCE_IDS,
  parseBeltramiLines,
  meekerUprightPages,
  parseMeekerLines,
} from './mn-townships-batch23.ts';
import { rowCarriesContact } from './types.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

describe('Minnesota batch 23 county township and municipal adapters', () => {
  it('exposes active MN batch 23 source ids and readers pointing Meeker at file 9240', () => {
    expect(SOURCE_IDS).toEqual(['mn-meeker-townships', 'mn-beltrami-townships']);
    expect(MN_BATCH23_CONFIGS).toHaveLength(2);
    expect(MN_BATCH23_CONFIGS[0]?.url).toBe(
      'https://www.meekercountymn.gov/DocumentCenter/View/9240/Township--City-Officers-Listing-Dec-10-2026',
    );
    expect(MN_BATCH23_READERS.map(([id]) => id)).toEqual([...SOURCE_IDS]);
  });

  it('parses Meeker rotated township and city rows while stripping addresses, phones, and emails', () => {
    const page1 = [
      [
        item(75, 35, 'TOWNSHIP'),
        item(75, 157, 'TERM'),
        item(75, 211, 'SUPERVISORS'),
        item(75, 526, 'CLERKS'),
        item(75, 697, 'TREASURERS'),
      ],
      [
        item(84, 159, '2025-2028'),
        item(84, 211, 'Alex Mercer, 100 Main St, Example MN 55001'),
        item(84, 403, 'alex@example.invalid'),
        item(84, 489, '2025-2027 Jordan Rivera (555) 555-0101'),
        item(84, 669, '2025-2028 Morgan Ellis (555) 555-0102'),
      ],
      [
        item(92, 35, 'CEDAR'),
        item(92, 159, '2025-2028'),
        item(92, 211, 'Casey Bennett, Ch., 200 Oak Rd, Example MN 55001'),
      ],
      [
        item(101, 159, '2022-2025'),
        item(101, 211, 'Expired Holder, 300 Pine St, Example MN 55001'),
      ],
      [item(110, 211, 'Undated Holder, 350 Oak St, Example MN 55001')],
    ];
    const page2 = [
      [
        item(75, 35, 'CITY'),
        item(75, 165, 'TERM'),
        item(75, 211, 'COUNCIL MEMBERS'),
        item(75, 659, 'TERM'),
        item(75, 700, 'MAYORS & ADMINISTRATORS'),
      ],
      [
        item(93, 35, 'OAKVILLE'),
        item(93, 165, '2025-2028'),
        item(93, 211, 'Taylor Brooks, 400 Elm St, Example MN 55001'),
        item(93, 660, '2025-2027'),
        item(93, 705, 'Mayor: Riley Hayes (555) 555-0103'),
      ],
    ];

    const rows = parseMeekerLines([page1, page2], 'https://example.gov/meeker.pdf', '2026-12-23');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.role, r.holder?.full]),
    ).toEqual([
      ['township', 'Cedar', 'Supervisor', null, 'Alex Mercer'],
      ['township', 'Cedar', 'Clerk', null, 'Jordan Rivera'],
      ['township', 'Cedar', 'Treasurer', null, 'Morgan Ellis'],
      ['township', 'Cedar', 'Supervisor', 'Chair', 'Casey Bennett'],
      ['city', 'Oakville', 'City Council Member', null, 'Taylor Brooks'],
      ['city', 'Oakville', 'Mayor', null, 'Riley Hayes'],
    ]);

    // On/after 2027-01-04, a 2026 edition (file 9240 dated Dec 10, 2026) holds all city rows
    // while continuing township rows remain active until 2027-03-09.
    const rows2027PreNewEdition = parseMeekerLines(
      [page1, page2],
      'https://www.meekercountymn.gov/DocumentCenter/View/9240/Township--City-Officers-Listing-Dec-10-2026',
      '2027-01-05',
    );
    expect(rows2027PreNewEdition.every((r) => r.unit.kind === 'township')).toBe(true);
    expect(rows2027PreNewEdition).toHaveLength(4);

    // A post-2027-01-04 edition admits city rows again.
    const rows2027PostNewEdition = parseMeekerLines(
      [page1, page2],
      'https://www.meekercountymn.gov/DocumentCenter/View/9999/Township--City-Officers-Listing-Jan-15-2027',
      '2027-01-20',
    );
    expect(rows2027PostNewEdition.filter((r) => r.unit.kind === 'city')).toHaveLength(2);

    // On/after 2027-03-09, a pre-turnover edition drops township rows ending in 2027 while keeping 2028 terms.
    const rowsAfterMarch = parseMeekerLines(
      [page1, page2],
      'https://www.meekercountymn.gov/DocumentCenter/View/9240/Township--City-Officers-Listing-Dec-10-2026',
      '2027-03-10',
    );
    expect(rowsAfterMarch.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Supervisor', 'Alex Mercer'],
      ['Treasurer', 'Morgan Ellis'],
      ['Supervisor', 'Casey Bennett'],
    ]);
  });

  it('reads the upright Meeker edition of December 2026, a city name below its mayor, and Grove City', () => {
    const town = [
      [
        item(6, 551, 'TOWNSHIP'),
        item(156, 551, 'TERM'),
        item(212, 551, 'SUPERVISORS'),
        item(530, 551, 'CLERKS'),
        item(704, 551, 'TREASURERS'),
      ],
      [
        item(161, 542, '2025-2028'),
        item(201, 542, 'A'),
        item(212, 542, 'Alex Mercer, 100 Main St, Example MN 55001'),
        item(406, 542, 'alex@example.invalid'),
        item(495, 542, '2026-2028'),
        item(530, 542, 'Jordan Rivera (555)555-0101'),
        item(669, 542, '2025-2028'),
        item(704, 542, 'Morgan Ellis (555)555-0102'),
      ],
      [
        item(6, 533, 'CEDAR'),
        item(35, 533, '* & **'),
        item(161, 533, '2025-2028'),
        item(201, 533, 'B'),
        item(212, 533, 'Casey Bennett, Ch., 200 Oak Rd, Example MN 55001'),
      ],
    ];
    const city = [
      [item(6, 550, 'CITY'), item(212, 550, 'COUNCIL MEMBERS'), item(704, 550, 'MAYORS')],
      [
        item(6, 532, 'GROVE CITY *'),
        item(156, 532, '2025-2028'),
        item(212, 532, 'Taylor Brooks, 400 Elm St, Example MN 55001'),
        item(406, 532, 'taylor@example.invalid'),
        item(665, 532, '2025-2026'),
        item(704, 532, 'Mayor: Riley Hayes (555) 555-0103'),
      ],
      [
        item(156, 447, '2025-2028'),
        item(212, 447, 'Drew Palmer, 1 First St, Example MN 55001'),
        item(665, 447, '2025-2026'),
        item(704, 447, 'Mayor: Quinn Foster (555) 555-0104'),
      ],
      [item(6, 438, 'OAKVILLE *'), item(704, 438, 'PO Box 1')],
    ];
    const upright = meekerUprightPages([town, city]);
    expect(upright).not.toBeNull();
    const rows = parseMeekerLines(upright ?? [], 'https://example.gov/meeker.pdf', '2026-12-28');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Cedar', 'Supervisor', 'Alex Mercer'],
      ['Cedar', 'Clerk', 'Jordan Rivera'],
      ['Cedar', 'Treasurer', 'Morgan Ellis'],
      ['Cedar', 'Supervisor', 'Casey Bennett'],
      ['Grove City', 'City Council Member', 'Taylor Brooks'],
      ['Grove City', 'Mayor', 'Riley Hayes'],
      ['Oakville', 'City Council Member', 'Drew Palmer'],
      ['Oakville', 'Mayor', 'Quinn Foster'],
    ]);
    // A rotated page carries its column heads at one x and is left to the old path.
    expect(
      meekerUprightPages([[[item(75, 35, 'TOWNSHIP')], [item(75, 211, 'SUPERVISORS')]]]),
    ).toBeNull();
  });

  it('parses Beltrami townships and cities while skipping deputy staff and contact columns', () => {
    const page1 = [
      [item(75, 700, 'PINEWOOD TOWNSHIP')],
      [
        item(74, 680, 'Clerk'),
        item(170, 680, 'Devon'),
        item(211, 680, 'Reed'),
        item(274, 680, '100 Lake Rd'),
        item(481, 680, '555-555-0104'),
      ],
      [item(74, 660, 'Deputy Clerk'), item(170, 660, 'Skyler'), item(211, 660, 'Walsh')],
      [item(74, 640, 'Supervisor'), item(170, 640, 'Alex'), item(211, 640, 'Mercer')],
      [item(75, 610, 'CITY OF RIVERDALE')],
      [item(74, 590, 'Mayor'), item(170, 590, 'Jordan'), item(211, 590, 'Rivera')],
      [item(74, 570, 'Council Member'), item(170, 570, 'Morgan'), item(211, 570, 'Ellis')],
    ];
    const rows = parseBeltramiLines([page1], 'https://example.gov/beltrami.pdf', '2026-12-23');
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['township', 'Pinewood', 'Clerk', 'Devon Reed'],
      ['township', 'Pinewood', 'Supervisor', 'Alex Mercer'],
      ['city', 'Riverdale', 'Mayor', 'Jordan Rivera'],
      ['city', 'Riverdale', 'City Council Member', 'Morgan Ellis'],
    ]);
  });
});
