import { describe, expect, it } from 'vitest';
import { jurisdiction } from '../../bundle/testing/rows.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  ST_CLAIR_DEMOCRATIC_PCS,
  parseStClairCommittee,
  stClairDistrict,
  stClairTitle,
  stClairUnit,
} from './il-stclair.ts';

function sampleHtml(extra = ''): string {
  const blocks: string[] = [];
  const townships: [string, number][] = [
    ['Belleville', 35],
    ['Canteen', 9],
    ['Caseyville', 26],
    ['Centreville', 21],
    ['Engelmann', 1],
    ['Fayetteville', 2],
    ['Freeburg', 3],
    ['Lebanon', 3],
    ['Lenzburg', 1],
    ['Marissa', 2],
    ['Mascoutah', 4],
    ['Millstadt', 5],
    ['New Athens', 2],
    ["O'Fallon", 18],
    ['Prairie du Long', 2],
    ['Shiloh Valley', 5],
    ['Smithton', 3],
    ['St. Clair', 31],
    ['Stites', 1],
    ['Stookey', 10],
    ['Sugar Loaf', 6],
  ];
  for (const [name, count] of townships) {
    const lines: string[] = [];
    for (let i = 1; i <= count; i++) {
      let holder = '<em>Vacancy</em>';
      if (name === 'Belleville' && i === 1) holder = 'Alice Sample';
      if (name === "O'Fallon" && i === 2) holder = 'Robert Tester, Jr.';
      if (name === 'St. Clair' && i === 16) holder = 'Claire Demo';
      lines.push(`<strong>\u200b${name} ${String(i)}</strong><br>${holder}`);
    }
    blocks.push(`<div class="paragraph">${lines.join('<br>')}</div>`);
  }
  return `<!doctype html><html><head><title>Precinct Committeepeople - St. Clair County, IL Democrats</title></head><body>${blocks.join('')}${extra}</body></html>`;
}

describe('St. Clair County Illinois Democratic precinct committeepersons', () => {
  it('parses filled precincts across reviewed townships and normalizes TIGER seat labels', () => {
    const read = parseStClairCommittee(sampleHtml(), '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(3);
    expect(read.rows.map((r) => [r.seat, r.holder?.full, r.party])).toEqual([
      ['Belleville 1', 'Alice Sample', 'democratic'],
      ['Ofallon 2', 'Robert Tester, Jr.', 'democratic'],
      ['St Clair 16', 'Claire Demo', 'democratic'],
    ]);
  });

  it('places St. Clair rows on exact TIGER VTD offices', () => {
    const read = parseStClairCommittee(sampleHtml(), '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    const rows = read.rows
      .map(directoryHolderOf)
      .filter((r): r is NonNullable<typeof r> => r !== null);
    expect(rows).toHaveLength(3);

    const units = [
      jurisdiction('party:IL:17163:democratic', {
        kind: 'party',
        name: 'St. Clair County Democratic Party',
        state: 'IL',
      }),
    ];
    const [r0, r1, r2] = rows;
    expect(r0 && stClairDistrict(r0)).toBe('tiger:vtd:171630000B1');
    expect(r1 && stClairDistrict(r1)).toBe('tiger:vtd:17163000OF2');
    expect(r2 && stClairDistrict(r2)).toBe('tiger:vtd:1716300SC16');
    expect(r0 && stClairUnit(r0, units, '2026-12-22')).toBe('party:IL:17163:democratic');
    expect(
      stClairTitle(
        'St. Clair County Democratic Party',
        'Precinct Committeeperson, Precinct Ofallon 2',
        'Ofallon 2',
      ),
    ).toBe('St. Clair County Democratic Party Precinct Committeeperson, Precinct Ofallon 2');

    const placed = placeDirectoryRows({
      today: '2026-12-22',
      checkedAt: '2026-12-22T12:00:00Z',
      outcomes: { [ST_CLAIR_DEMOCRATIC_PCS.key]: 'ok' },
      rows,
      units,
      offices: [
        {
          slug: 'il-stclair-dem-b1',
          jurisdictionKey: 'party:IL:17163:democratic',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
        {
          slug: 'il-stclair-dem-of2',
          jurisdictionKey: 'party:IL:17163:democratic',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
        {
          slug: 'il-stclair-dem-sc16',
          jurisdictionKey: 'party:IL:17163:democratic',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        [
          'il-stclair-dem-b1',
          {
            title:
              'St. Clair County Democratic Party Precinct Committeeperson, Precinct Belleville 1',
            placeholder: false,
            district_key: 'tiger:vtd:171630000B1',
            partisan: true,
          },
        ],
        [
          'il-stclair-dem-of2',
          {
            title: 'St. Clair County Democratic Party Precinct Committeeperson, Precinct Ofallon 2',
            placeholder: false,
            district_key: 'tiger:vtd:17163000OF2',
            partisan: true,
          },
        ],
        [
          'il-stclair-dem-sc16',
          {
            title:
              'St. Clair County Democratic Party Precinct Committeeperson, Precinct St Clair 16',
            placeholder: false,
            district_key: 'tiger:vtd:1716300SC16',
            partisan: true,
          },
        ],
      ]),
    });

    expect(placed.holdings).toHaveLength(3);
    expect(placed.holdings.map((h) => [h.officeKey, h.name, h.rosterParty])).toEqual([
      ['il-stclair-dem-b1', 'Alice Sample', 'democratic'],
      ['il-stclair-dem-of2', 'Robert Tester, Jr.', 'democratic'],
      ['il-stclair-dem-sc16', 'Claire Demo', 'democratic'],
    ]);
  });

  it('refuses when a terms of use link is added', () => {
    const read = parseStClairCommittee(
      sampleHtml('<a href="/terms">Terms of Use</a>'),
      '2026-12-22',
    );
    expect(read.kind).toBe('refused');
  });
});
