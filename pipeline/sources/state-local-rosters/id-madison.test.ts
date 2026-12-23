import { describe, expect, it } from 'vitest';
import { jurisdiction } from '../../bundle/testing/rows.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  MADISON_ID_COMMITTEE,
  madisonIdDistrict,
  madisonIdTitle,
  madisonIdUnit,
  parseMadisonIdCommittee,
} from './id-madison.ts';

function sampleHtml(extra = ''): string {
  const rows = [
    '#1 Plano Alice Sample (R)',
    '#2 Burton None',
    '#3 Hibbard Vacant',
    '#4 Salem None',
    '#5 Fairgrounds Claire Demo (R)',
    '#6 Sugar City None',
    '#7 Adams None',
    '#8 Pioneer West None',
    '#9 Pioneer East None',
    '#10 Porter Park None',
    '#11 City Center None',
    '#12 4th South None',
    '#13 University Robert Tester (D)',
    '#14 Rexburg Hill None',
    '#15 Poleline Vacant',
    '#16 Lincoln None',
    '#17 Moody None',
    '#18 Lyman Withheld Holder (R)',
    '#19 Archer Morgan Example (R)',
    '#20 Trejo Post Twenty (R)',
    '#21 6th South None',
  ];
  return `<!doctype html><html><head><title>Madison County</title></head><body><h1>Madison County Precinct Committeeman</h1>${rows.map((r) => `<p>${r}</p>`).join('')}${extra}</body></html>`;
}

describe('Madison County Idaho precinct committeemen', () => {
  it('parses reviewed precincts, skips vacancies and withheld #18/#20/#21, and places rows', () => {
    const read = parseMadisonIdCommittee(sampleHtml(), '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(4);
    expect(read.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
      ['republican', 'Plano 1', 'Alice Sample'],
      ['republican', 'Rexburg 5', 'Claire Demo'],
      ['republican', 'Archer 19', 'Morgan Example'],
      ['democratic', 'Rexburg 13', 'Robert Tester'],
    ]);

    const rows = read.rows
      .map(directoryHolderOf)
      .filter((r): r is NonNullable<typeof r> => r !== null);
    expect(rows).toHaveLength(4);

    const units = [
      jurisdiction('party:ID:16065:republican', {
        kind: 'party',
        name: 'Madison County Republican Party',
        state: 'ID',
      }),
      jurisdiction('party:ID:16065:democratic', {
        kind: 'party',
        name: 'Madison County Democratic Party',
        state: 'ID',
      }),
    ];

    const [, r1, , r3] = rows;
    expect(r1 && madisonIdDistrict(r1)).toBe('tiger:vtd:16065653405');
    expect(r3 && madisonIdDistrict(r3)).toBe('tiger:vtd:16065653413');
    expect(r3 && madisonIdUnit(r3, units, '2026-12-22')).toBe('party:ID:16065:democratic');
    expect(
      madisonIdTitle(
        'Madison County Democratic Party',
        'Precinct Committeeman, Precinct Rexburg 13',
        'Rexburg 13',
      ),
    ).toBe('Madison County Democratic Party Precinct Committeeman, Precinct Rexburg 13');

    const placed = placeDirectoryRows({
      today: '2026-12-22',
      checkedAt: '2026-12-22T12:00:00Z',
      outcomes: { [MADISON_ID_COMMITTEE.key]: 'ok' },
      rows,
      units,
      offices: [
        {
          slug: 'id-madison-rep-1',
          jurisdictionKey: 'party:ID:16065:republican',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
        {
          slug: 'id-madison-rep-5',
          jurisdictionKey: 'party:ID:16065:republican',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
        {
          slug: 'id-madison-rep-19',
          jurisdictionKey: 'party:ID:16065:republican',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
        {
          slug: 'id-madison-dem-13',
          jurisdictionKey: 'party:ID:16065:democratic',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        [
          'id-madison-rep-1',
          {
            title: 'Madison County Republican Party Precinct Committeeman, Precinct Plano 1',
            placeholder: false,
            district_key: 'tiger:vtd:16065653401',
            partisan: true,
          },
        ],
        [
          'id-madison-rep-5',
          {
            title: 'Madison County Republican Party Precinct Committeeman, Precinct Rexburg 5',
            placeholder: false,
            district_key: 'tiger:vtd:16065653405',
            partisan: true,
          },
        ],
        [
          'id-madison-rep-19',
          {
            title: 'Madison County Republican Party Precinct Committeeman, Precinct Archer 19',
            placeholder: false,
            district_key: 'tiger:vtd:16065653419',
            partisan: true,
          },
        ],
        [
          'id-madison-dem-13',
          {
            title: 'Madison County Democratic Party Precinct Committeeman, Precinct Rexburg 13',
            placeholder: false,
            district_key: 'tiger:vtd:16065653413',
            partisan: true,
          },
        ],
      ]),
    });

    expect(placed.holdings).toHaveLength(4);
    expect(placed.holdings.map((h) => [h.officeKey, h.name, h.rosterParty])).toEqual([
      ['id-madison-rep-1', 'Alice Sample', 'republican'],
      ['id-madison-rep-5', 'Claire Demo', 'republican'],
      ['id-madison-rep-19', 'Morgan Example', 'republican'],
      ['id-madison-dem-13', 'Robert Tester', 'democratic'],
    ]);
  });

  it('refuses if a terms of use link appears', () => {
    expect(
      parseMadisonIdCommittee(sampleHtml('<a href="/terms">Terms of Use</a>'), '2026-12-22').kind,
    ).toBe('refused');
  });
});
