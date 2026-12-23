import { describe, expect, it } from 'vitest';
import { jurisdiction } from '../../bundle/testing/rows.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import type { PdfItem } from './va.ts';
import {
  WILL_COMMITTEE,
  parseWillCommittee,
  willDistrict,
  willTitle,
  willUnit,
} from './il-will.ts';

function item(str: string, x: number, y: number): PdfItem {
  return { str, x, y, width: str.length * 5 };
}

function samplePages(): PdfItem[][] {
  return [
    [
      item('Official Precinct Committeepersons', 162.9, 650.1),
      item('Term: April 7, 2026 - April 10, 2028', 169.2, 629.1),
      item('DEMOCRATIC PARTY', 94.6, 602.5),
      item('JANE EXAMPLE, CHAIRPERSON', 96.5, 586.5),
      item('100 MAIN ST', 96.5, 572.4),
      item('info@example.org', 96.5, 538.4),
      item('CHANNAHON', 261.6, 448.3),
      item('01', 20.7, 425.1),
      item('D', 53.5, 424.7),
      item('VACANT', 75.6, 425.1),
      item('01', 20.7, 362.0),
      item('R', 53.5, 361.7),
      item('ALICE SAMPLE', 75.6, 362.0),
      item('123 OAK DR', 75.6, 347.0),
      item('CHANNAHON', 293.8, 347.0),
      item('60410', 422.3, 347.0),
      item('02', 20.7, 299.0),
      item('D', 53.5, 298.7),
      item('ROBERT TESTER', 75.6, 299.0),
      item('APPT - 11/2026', 476.1, 299.0),
      item('456 ELM ST', 75.6, 284.0),
      item('Friday, December 4, 2026', 21.8, 27.2),
    ],
    [
      item('HOMER', 265.0, 711.3),
      item('01', 20.7, 688.0),
      item('R', 53.5, 687.7),
      item('WITHHELD HOLDER', 75.6, 688.0),
      item('WILTON', 276.7, 500.0),
      item('01', 20.7, 476.0),
      item('R', 53.5, 475.7),
      item('CLAIRE DEMO', 75.6, 476.0),
      item('789 PINE RD', 75.6, 461.0),
      item('Friday, December 4, 2026', 21.8, 27.2),
    ],
  ];
}

describe('Will County Illinois precinct committeepersons', () => {
  it('parses filled Democratic and Republican rows, drops addresses, and skips withheld townships', () => {
    const read = parseWillCommittee(samplePages(), '2026-12-08');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(3);
    expect(read.rows.map((r) => [r.party, r.seat, r.holder?.full, r.selection, r.asOf])).toEqual([
      ['democratic', 'CHANNAHON PCT 002', 'ROBERT TESTER', 'appointed', '2026-12-04'],
      ['republican', 'CHANNAHON PCT 001', 'ALICE SAMPLE', 'elected', '2026-12-04'],
      ['republican', 'WILTON PCT 001', 'CLAIRE DEMO', 'elected', '2026-12-04'],
    ]);
  });

  it('places Will County rows on exact TIGER VTD offices', () => {
    const read = parseWillCommittee(samplePages(), '2026-12-08');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    const rows = read.rows
      .map(directoryHolderOf)
      .filter((r): r is NonNullable<typeof r> => r !== null);
    expect(rows).toHaveLength(3);

    const units = [
      jurisdiction('party:IL:17197:democratic', {
        kind: 'party',
        name: 'Will County Democratic Party',
        state: 'IL',
      }),
      jurisdiction('party:IL:17197:republican', {
        kind: 'party',
        name: 'Will County Republican Party',
        state: 'IL',
      }),
    ];
    const [firstRow] = rows;
    expect(firstRow && willDistrict(firstRow)).toBe('tiger:vtd:1719700CH02');
    expect(firstRow && willUnit(firstRow, units, '2026-12-08')).toBe('party:IL:17197:democratic');
    expect(
      willTitle(
        'Will County Democratic Party',
        'Precinct Committeeperson, Precinct CHANNAHON PCT 002',
        'CHANNAHON PCT 002',
      ),
    ).toBe('Will County Democratic Party Precinct Committeeperson, Precinct CHANNAHON PCT 002');

    const placed = placeDirectoryRows({
      today: '2026-12-08',
      checkedAt: '2026-12-08T12:00:00Z',
      outcomes: { [WILL_COMMITTEE.key]: 'ok' },
      rows,
      units,
      offices: [
        {
          slug: 'il-will-dem-ch02',
          jurisdictionKey: 'party:IL:17197:democratic',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
        {
          slug: 'il-will-rep-ch01',
          jurisdictionKey: 'party:IL:17197:republican',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
        {
          slug: 'il-will-rep-wt01',
          jurisdictionKey: 'party:IL:17197:republican',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        [
          'il-will-dem-ch02',
          {
            title:
              'Will County Democratic Party Precinct Committeeperson, Precinct CHANNAHON PCT 002',
            placeholder: false,
            district_key: 'tiger:vtd:1719700CH02',
            partisan: true,
          },
        ],
        [
          'il-will-rep-ch01',
          {
            title:
              'Will County Republican Party Precinct Committeeperson, Precinct CHANNAHON PCT 001',
            placeholder: false,
            district_key: 'tiger:vtd:1719700CH01',
            partisan: true,
          },
        ],
        [
          'il-will-rep-wt01',
          {
            title: 'Will County Republican Party Precinct Committeeperson, Precinct WILTON PCT 001',
            placeholder: false,
            district_key: 'tiger:vtd:1719700WT01',
            partisan: true,
          },
        ],
      ]),
    });

    expect(placed.holdings).toHaveLength(3);
    expect(placed.holdings.map((h) => [h.officeKey, h.name, h.rosterParty])).toEqual([
      ['il-will-dem-ch02', 'ROBERT TESTER', 'democratic'],
      ['il-will-rep-ch01', 'ALICE SAMPLE', 'republican'],
      ['il-will-rep-wt01', 'CLAIRE DEMO', 'republican'],
    ]);
  });

  it('rejects a PDF missing the current term banner', () => {
    const pages = samplePages();
    const firstPage = pages[0] ?? [];
    pages[0] = firstPage.filter((it) => !it.str.includes('Term:'));
    expect(parseWillCommittee(pages, '2026-12-08').kind).toBe('format');
  });
});
