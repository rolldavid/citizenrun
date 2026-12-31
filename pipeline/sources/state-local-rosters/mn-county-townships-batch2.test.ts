import { describe, expect, it } from 'vitest';
import {
  MN_BENTON_URL,
  MN_CLAY_URL,
  MN_CROWWING_URL,
  MN_FILLMORE_URL,
  MN_FREEBORN_URL,
  MN_MURRAY_URL,
  MN_SIBLEY_URL,
  SOURCE_IDS,
  parseMnBentonTownshipsPdf,
  parseMnClayTownshipsPdf,
  parseMnCrowWingTownshipsPdf,
  parseMnFillmoreTownshipsPdf,
  parseMnFreebornTownshipsPdf,
  parseMnMurrayTownshipsPdf,
  parseMnSibleyTownshipsPdf,
} from './mn-county-townships-batch2.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

describe('mn-county-townships-batch2', () => {
  it('declares all seven Minnesota county SOURCE_IDS', () => {
    expect(SOURCE_IDS).toEqual([
      'mn-freeborn-townships',
      'mn-clay-townships',
      'mn-crowwing-townships',
      'mn-benton-townships',
      'mn-sibley-townships',
      'mn-fillmore-townships',
      'mn-murray-townships',
    ]);
  });

  it('parses Freeborn County township officers without retaining phones or emails', () => {
    const page: PdfItem[] = [
      item(8, 700, 'OAKRIDGE TOWNSHIP'),
      item(8, 680, '**Jordan Mercer'),
      item(116, 680, '555-0100'),
      item(237, 680, 'Supervisor - A'),
      item(451, 680, 'jmercer@example.org'),
      item(598, 680, '2028'),
      item(8, 660, 'Nora Patel'),
      item(237, 660, 'Clerk'),
      item(598, 660, 'Appt'),
    ];
    const read = parseMnFreebornTownshipsPdf([page], {
      sourceUrl: MN_FREEBORN_URL,
      readOn: '2026-12-23',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(2);
    expect(read.rows.map((r) => [r.officeTitle, r.holder?.full, r.role, r.selection])).toEqual([
      ['Clerk', 'Nora Patel', null, 'appointed'],
      ['Supervisor', 'Jordan Mercer', 'Chair', 'elected'],
    ]);
  });

  it('parses Clay County grid rows including wrapped township names', () => {
    const page: PdfItem[] = [
      item(21, 700, 'Township'),
      item(115, 700, 'Chairman'),
      item(21, 680, 'Spring'),
      item(115, 680, "Elena Brooks '28"),
      item(208, 680, "Marcus Chen '29"),
      item(301, 680, "David Morales '27"),
      item(397, 680, "Hannah Diaz '27"),
      item(472, 680, "Victor Alvarez '28"),
      item(21, 668, 'Prairie'),
      item(115, 668, '100 Main St'),
    ];
    const read = parseMnClayTownshipsPdf([page], {
      sourceUrl: MN_CLAY_URL,
      readOn: '2026-12-23',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(5);
    expect(read.rows[0]?.unit.name).toBe('Spring Prairie');
    expect(read.counts.droppedContact).toBe(0);
  });

  it('parses Crow Wing, Benton, Sibley, Fillmore, and Murray county township rosters cleanly', () => {
    const crowWing = parseMnCrowWingTownshipsPdf(
      [
        [
          item(49, 700, 'TOWN OF PINE LAKE – 5TH DISTRICT'),
          item(55, 660, 'Supervisor:'),
          item(136, 660, 'Samuel Reed'),
          item(55, 640, 'Clerk:'),
          item(136, 640, 'Claire Brooks'),
        ],
      ],
      { sourceUrl: MN_CROWWING_URL, readOn: '2026-12-23' },
    );
    expect(crowWing.kind).toBe('ok');
    if (crowWing.kind === 'ok') expect(crowWing.rows).toHaveLength(2);

    const benton = parseMnBentonTownshipsPdf(
      [
        [
          item(78, 700, 'MAPLEWOOD TOWNSHIP:'),
          item(218, 700, 'CHAIRMAN'),
          item(286, 700, 'RILEY PARK'),
          item(470, 700, '(320)555-0100'),
          item(218, 660, 'CLERK'),
          item(286, 660, 'MORGAN HALE'),
        ],
      ],
      { sourceUrl: MN_BENTON_URL, readOn: '2026-12-23' },
    );
    expect(benton.kind).toBe('ok');
    if (benton.kind === 'ok') expect(benton.rows).toHaveLength(2);

    const sibley = parseMnSibleyTownshipsPdf(
      [
        [
          item(278, 740, 'SIBLEY COUNTY TOWNSHIP OFFICERS'),
          item(6, 700, 'Riverview'),
          item(94, 680, 'Supervisor'),
          item(174, 680, 'Jordan Mercer'),
          item(245, 680, '100 Main Ave'),
          item(94, 660, 'Treasurer'),
          item(174, 660, 'Nora Patel'),
        ],
      ],
      { sourceUrl: MN_SIBLEY_URL, readOn: '2026-12-23' },
    );
    expect(sibley.kind).toBe('ok');
    if (sibley.kind === 'ok') expect(sibley.rows).toHaveLength(2);

    const fillmore = parseMnFillmoreTownshipsPdf(
      [
        [
          item(21, 700, 'CEDAR TWP'),
          item(171, 700, 'ELENA BROOKS'),
          item(345, 700, 'MARCUS CHEN'),
          item(529, 700, 'DAVID MORALES'),
          item(677, 700, 'HANNAH DIAZ'),
          item(829, 700, 'VICTOR ALVAREZ'),
        ],
      ],
      { sourceUrl: MN_FILLMORE_URL, readOn: '2026-12-23' },
    );
    expect(fillmore.kind).toBe('ok');
    if (fillmore.kind === 'ok') expect(fillmore.rows).toHaveLength(5);

    const murray = parseMnMurrayTownshipsPdf(
      [
        [
          item(38, 700, 'Oakdale'),
          item(38, 680, 'Chairman'),
          item(123, 680, 'Samuel Reed'),
          item(212, 680, '50 Oak Rd'),
          item(701, 680, '2027'),
          item(38, 660, 'Clerk'),
          item(123, 660, 'Claire Brooks'),
          item(701, 660, '2028'),
        ],
      ],
      { sourceUrl: MN_MURRAY_URL, readOn: '2026-12-23' },
    );
    expect(murray.kind).toBe('ok');
    if (murray.kind === 'ok') expect(murray.rows).toHaveLength(2);
  });

  it('reconstructs Benton County split two-line township headings, consumes parenthesized chair titles, and reads term/appointment column (CR-84)', () => {
    const page: PdfItem[] = [
      // Split two-line township heading ("SAUK RAPIDS" on line 1, "TOWNSHIP:" on line 2)
      item(62, 700, 'SAUK RAPIDS'),
      item(210, 700, 'SUPERVISOR (CHAIR)'),
      item(290, 700, 'RILEY PARK'),
      item(475, 700, '(320) 555-0140'),
      item(610, 700, '2028'),
      item(62, 684, 'TOWNSHIP:'),
      item(210, 684, 'SUPERVISOR'),
      item(290, 684, 'JORDAN MERCER (VICE CHAIR)'),
      item(610, 684, '2027'),
      item(210, 668, 'CLERK'),
      item(290, 668, 'MORGAN HALE'),
      item(475, 668, 'mhale@example.org'),
      item(610, 668, 'Appointed'),
      item(210, 652, 'TREASURER (APPT)'),
      item(290, 652, 'CASEY SUTTON'),
      item(610, 652, 'APPT'),
    ];
    const read = parseMnBentonTownshipsPdf([page], {
      sourceUrl: MN_BENTON_URL,
      readOn: '2026-12-23',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.unreadLines).toEqual([]);
    expect(
      read.rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.role,
        r.selection,
        r.termEnd,
      ]),
    ).toEqual([
      ['Sauk Rapids', 'Clerk', 'Morgan Hale', null, 'appointed', null],
      ['Sauk Rapids', 'Supervisor', 'Jordan Mercer', 'Vice Chair', 'elected', '2027'],
      ['Sauk Rapids', 'Supervisor', 'Riley Park', 'Chair', 'elected', '2028'],
      ['Sauk Rapids', 'Treasurer', 'Casey Sutton', null, 'appointed', null],
    ]);
  });
});
