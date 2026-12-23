import { describe, expect, it } from 'vitest';
import { jurisdiction } from '../../bundle/testing/rows.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import type { PdfItem } from './va.ts';
import {
  CASSIA_COMMITTEE,
  cassiaDistrict,
  cassiaTitle,
  cassiaUnit,
  parseCassiaCommittee,
  verifyCassiaLanding,
} from './id-cassia.ts';

function item(str: string, x: number, y: number): PdfItem {
  return { str, x, y, width: str.length * 5 };
}

const ALL_PRECINCTS = [
  '101 Burley 1',
  '102 Burley 2',
  '103 Burley 3',
  '104 Burley 4',
  '105 Burley 5',
  '106 Burley 6',
  '107 Albion',
  '108 Almo',
  '109 Bridge',
  '110 Declo',
  '111 Elba',
  '112 Grandview',
  '113 Heglar-Yale',
  '114 Jackson',
  '115 Malta',
  '116 Oakley 1',
  '117 Oakley 2',
  '118 Parsons',
  '119 Pella',
  '120 Springdale',
  "121 Starrh's Ferry",
  '122 Sublett',
  '123 Unity',
  '124 View',
] as const;

function buildPdf(
  party: 'REP' | 'DEM',
  holders: Readonly<Record<string, string>>,
  updated: string,
): PdfItem[][] {
  const heading =
    party === 'REP'
      ? 'Cassia County Republican Central Committee'
      : 'Cassia County Democratic Central Committee';
  const items: PdfItem[] = [
    item(heading, 210, 728),
    item('Precinct Committeemen', 252, 715),
    item('2 yr term 2026-2028', 262, 701),
    item('Precinct Committeemen', 70, 688),
    item('Party Affiliation', 195, 688),
    item('Name', 328, 688),
    item('Address', 469, 688),
  ];
  let y = 675;
  for (const label of ALL_PRECINCTS) {
    const holder = holders[label] ?? 'Vacant';
    items.push(item(label, 95, y));
    items.push(item(party, 220, y));
    items.push(item(holder, 305, y));
    if (holder !== 'Vacant') items.push(item('100 Example Ave, Burley', 444, y));
    y -= 13;
  }
  items.push(item(`updated as of ${updated}`, 132, 330));
  return [items];
}

describe('Cassia County Idaho precinct committeemen', () => {
  it('validates the official landing page and rejects a terms link', () => {
    const okHtml = `<!doctype html><html><head><title>Cassia County Idaho - Precinct Committeemen</title></head><body>
      <a href="https://www.cassia.gov/media/Elections/Precinct%20Committeeman/rep-current-precinct-committeemen.pdf">Rep</a>
      <a href="https://www.cassia.gov/media/Elections/Precinct%20Committeeman/dem-current-precinct-committeemen.pdf">Dem</a>
    </body></html>`;
    expect(verifyCassiaLanding(okHtml)).toBe('ok');
    expect(
      verifyCassiaLanding(okHtml.replace('</body>', '<a href="/t">Terms of Use</a></body>')),
    ).toBe('refused');
  });

  it('parses both PDFs, drops address columns, and places rows on TIGER VTD offices', () => {
    const repPages = buildPdf(
      'REP',
      { '101 Burley 1': 'Alice Sample', "121 Starrh's Ferry": 'Claire Demo' },
      '8/10/2026',
    );
    const demPages = buildPdf('DEM', { '102 Burley 2': 'Robert Tester' }, '06/30/2026');

    const read = parseCassiaCommittee(repPages, demPages, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(3);
    expect(read.rows.map((r) => [r.party, r.seat, r.holder?.full, r.asOf])).toEqual([
      ['republican', 'BURLEY 1', 'Alice Sample', '2026-08-10'],
      ['republican', 'STARRHS', 'Claire Demo', '2026-08-10'],
      ['democratic', 'BURLEY 2', 'Robert Tester', '2026-06-30'],
    ]);

    const rows = read.rows
      .map(directoryHolderOf)
      .filter((r): r is NonNullable<typeof r> => r !== null);
    expect(rows).toHaveLength(3);

    const units = [
      jurisdiction('party:ID:16031:republican', {
        kind: 'party',
        name: 'Cassia County Republican Party',
        state: 'ID',
      }),
      jurisdiction('party:ID:16031:democratic', {
        kind: 'party',
        name: 'Cassia County Democratic Party',
        state: 'ID',
      }),
    ];
    const [, r1, r2] = rows;
    expect(r1 && cassiaDistrict(r1)).toBe('tiger:vtd:16031312721');
    expect(r2 && cassiaUnit(r2, units, '2026-12-22')).toBe('party:ID:16031:democratic');
    expect(
      cassiaTitle(
        'Cassia County Republican Party',
        'Precinct Committeeman, Precinct STARRHS',
        'STARRHS',
      ),
    ).toBe('Cassia County Republican Party Precinct Committeeman, Precinct STARRHS');

    const placed = placeDirectoryRows({
      today: '2026-12-22',
      checkedAt: '2026-12-22T12:00:00Z',
      outcomes: { [CASSIA_COMMITTEE.key]: 'ok' },
      rows,
      units,
      offices: [
        {
          slug: 'id-cassia-rep-101',
          jurisdictionKey: 'party:ID:16031:republican',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
        {
          slug: 'id-cassia-rep-121',
          jurisdictionKey: 'party:ID:16031:republican',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
        {
          slug: 'id-cassia-dem-102',
          jurisdictionKey: 'party:ID:16031:democratic',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        [
          'id-cassia-rep-101',
          {
            title: 'Cassia County Republican Party Precinct Committeeman, Precinct BURLEY 1',
            placeholder: false,
            district_key: 'tiger:vtd:16031312701',
            partisan: true,
          },
        ],
        [
          'id-cassia-rep-121',
          {
            title: 'Cassia County Republican Party Precinct Committeeman, Precinct STARRHS',
            placeholder: false,
            district_key: 'tiger:vtd:16031312721',
            partisan: true,
          },
        ],
        [
          'id-cassia-dem-102',
          {
            title: 'Cassia County Democratic Party Precinct Committeeman, Precinct BURLEY 2',
            placeholder: false,
            district_key: 'tiger:vtd:16031312702',
            partisan: true,
          },
        ],
      ]),
    });

    expect(placed.holdings).toHaveLength(3);
    expect(placed.holdings.map((h) => [h.officeKey, h.name, h.rosterParty])).toEqual([
      ['id-cassia-rep-101', 'Alice Sample', 'republican'],
      ['id-cassia-rep-121', 'Claire Demo', 'republican'],
      ['id-cassia-dem-102', 'Robert Tester', 'democratic'],
    ]);
  });
});
