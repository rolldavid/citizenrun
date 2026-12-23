import { describe, expect, it } from 'vitest';
import { jurisdiction } from '../../bundle/testing/rows.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  WA_KING_LD37_DEM_PCOS,
  WA_WALLAWALLA_DEM_PCOS,
  WA_WHATCOM_DEM_PCOS,
  buildWhatcomPcos,
  parseKingLd37Pcos,
  parseWallaWallaPcos,
  parseWhatcomPage,
  waPartyBatch2District,
} from './wa-party-batch2.ts';

function kingHtml(extra = ''): string {
  return `<!doctype html><html><head><title>Our Precinct Officers – 37th District Democrats</title></head><body>
    <p>The following precinct committee officers were elected for the 2027-2028 term and took office on 12/1/26.</p>
    <table class="has-fixed-layout">
      <tr><th>Precinct Committee Officer</th><th>Precinct</th></tr>
      <tr><td>Alice Sample</td><td>SEA 37-1592</td></tr>
      <tr><td>Robert Tester</td><td>SEA 37-1935</td></tr>
    </table>${extra}
  </body></html>`;
}

function whatcomPage(rows: readonly [string, string, string, string][], extra = ''): string {
  const trs = rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('');
  return `<!doctype html><html><head><title>Find your PCO | Whatcom Democrats</title></head><body>
    <table><tr><th>Precinct</th><th>LD</th><th>PCO</th><th>Status</th></tr>${trs}</table>${extra}
  </body></html>`;
}

function wallaWallaHtml(extra = ''): string {
  const entries: [string, string][] = [
    ['Alderbrook 01', 'Alice Sample'],
    ['Alder 02', 'Robert Tester(appointed)'],
    ['Ash 03', 'Vacant'],
    ['Baumeister 04', ''],
    ['Birch 05', 'Vacant'],
    ['Clark 06', 'Vacant'],
    ['College 07', 'Vacant'],
    ['Edison 08', 'Vacant'],
    ['Garfield 09', 'Vacant'],
    ['Green Park 10', 'Vacant'],
    ['Henderson 11', 'Vacant'],
    ['Isaacs 12', 'Vacant'],
    ['Jefferson 13', 'Vacant'],
    ['Cottonwood 14', 'Vacant'],
    ['Carey 15', 'Vacant'],
    ['Maple 16', 'Vacant'],
    ['Marcus 17', 'Vacant'],
    ['Monroe 18', 'Vacant'],
    ['Veterans 19', 'Vacant'],
    ['Paine 20', 'Vacant'],
    ['Pine 21', 'Vacant'],
    ['Pleasant 22', 'Vacant'],
    ['Sharpstein 23', 'Vacant'],
    ['Spruce 24', 'Vacant'],
    ['Stadium 25', 'Vacant'],
    ['Tausick 26', 'Vacant'],
    ['Wainwright 28', 'Vacant'],
    ['Watertown 29', 'Vacant'],
    ['Abbott 31', 'Vacant'],
    ['Baker 33', 'Vacant'],
    ['Ice Harbor 34', 'Vacant'],
    ['Berney 35', 'Vacant'],
    ['Blalock 36', 'Vacant'],
    ['Braden 37', 'Vacant'],
    ['Burbank 38', 'Vacant'],
    ['Clyde 39', 'Vacant'],
    ['Derry 40', 'Vacant'],
    ['Dixie 41', 'Vacant'],
    ['Eureka 42', 'Vacant'],
    ['Frenchtown 44', 'Vacant'],
    ['Garrison 46', 'Vacant'],
    ['Gose 47', 'Vacant'],
    ['Lincoln 49', 'Vacant'],
    ['Mill Creek 50', 'Vacant'],
    ['Moore 51', 'Vacant'],
    ['Prospect Point 52', 'Vacant'],
    ['Ritz 53', 'Vacant'],
    ['McNary 54', 'Vacant'],
    ['Touchet 4 55', 'Vacant'],
    ['Twin Grove 57', 'Vacant'],
    ['Yellowhawk 58', 'Vacant'],
    ['Wallula 59', 'Vacant'],
    ['Washington 60', 'Vacant'],
    ['College Place 1', 'Claire Demo(appointed)'],
    ['College Place 2', 'Vacant'],
    ['College Place 3', 'Vacant'],
    ['Prescott 64', 'Morgan Example'],
    ['Waitsburg 65', 'Vacant'],
    ['College Place 4', 'Vacant'],
    ['College Place 5', 'Vacant'],
    ['College Place 6', 'Vacant'],
  ];
  const cards = entries
    .map(
      ([t, d]) =>
        `<div class="list-item"><h2 class="list-item-content__title">${t}</h2><div class="list-item-content__description">${d}</div></div>`,
    )
    .join('');
  return `<!doctype html><html><head><title>Precinct Committee Officers (PCOs) — Walla Walla Democrats</title></head><body>${cards}${extra}</body></html>`;
}

describe('Washington party batch 2 PCO rosters', () => {
  it('parses and places King LD 37, Whatcom, and Walla Walla Democratic PCOs', () => {
    const kingRead = parseKingLd37Pcos(kingHtml(), '2026-12-22');
    expect(kingRead.kind).toBe('ok');
    if (kingRead.kind !== 'ok') return;
    expect(kingRead.counts.droppedContact).toBe(0);
    expect(kingRead.rows).toHaveLength(2);

    const allWhRows: [string, string, string, string][] = [];
    for (let i = 101; i <= 260; i++) {
      if (i === 101) allWhRows.push(['101 · 101', '42', 'Alice Sample', 'elected']);
      else if (i === 102) allWhRows.push(['102 · 102', '42', 'Claire Demo', 'appointed']);
      else if (i === 239) allWhRows.push(['239 · 239', '40', 'Disputed Holder', 'elected']);
      else
        allWhRows.push([`${String(i)} · ${String(i)}`, '42', 'open — this could be you', 'vacant']);
    }
    const parsedPages = [];
    for (let offset = 0; offset < allWhRows.length; offset += 20) {
      const slice = allWhRows.slice(offset, offset + 20);
      const p = parseWhatcomPage(
        whatcomPage(slice),
        `https://whatcomdemocrats.org/pcos/find?q=${String(10 + offset / 20)}`,
      );
      expect(p && p !== 'refused').toBe(true);
      if (p && p !== 'refused') parsedPages.push(p);
    }
    const whatcomRead = buildWhatcomPcos(parsedPages, '2026-12-22');
    expect(whatcomRead.kind).toBe('ok');
    if (whatcomRead.kind !== 'ok') return;
    expect(whatcomRead.counts.droppedContact).toBe(0);
    expect(whatcomRead.rows.map((r) => [r.seat, r.holder?.full, r.selection])).toEqual([
      ['101', 'Alice Sample', 'elected'],
      ['102', 'Claire Demo', 'appointed'],
    ]);

    const wwRead = parseWallaWallaPcos(wallaWallaHtml(), '2026-12-22');
    expect(wwRead.kind).toBe('ok');
    if (wwRead.kind !== 'ok') return;
    expect(wwRead.counts.droppedContact).toBe(0);
    expect(wwRead.rows.map((r) => [r.seat, r.holder?.full, r.selection])).toEqual([
      ['Alderbrook 01', 'Alice Sample', 'elected'],
      ['Alder 02', 'Robert Tester', 'appointed'],
      ['College Place 1', 'Claire Demo', 'appointed'],
      ['Prescott 64', 'Morgan Example', 'elected'],
    ]);

    const allHolders = [...kingRead.rows, ...whatcomRead.rows, ...wwRead.rows]
      .map(directoryHolderOf)
      .filter((r): r is NonNullable<typeof r> => r !== null);
    expect(allHolders).toHaveLength(8);
    const [firstKing, , firstWhatcom, , , , firstCollege] = allHolders;
    expect(firstKing && waPartyBatch2District(firstKing)).toBe('precinct:WA:53033:KI00001592');
    expect(firstWhatcom && waPartyBatch2District(firstWhatcom)).toBe(
      'precinct:WA:53073:WM00000101',
    );
    expect(firstCollege && waPartyBatch2District(firstCollege)).toBe(
      'precinct:WA:53071:WL00000061',
    );

    const units = [
      jurisdiction('party:WA:53033:democratic', {
        kind: 'party',
        name: 'King County Democratic Party',
        state: 'WA',
      }),
      jurisdiction('party:WA:53073:democratic', {
        kind: 'party',
        name: 'Whatcom County Democratic Party',
        state: 'WA',
      }),
      jurisdiction('party:WA:53071:democratic', {
        kind: 'party',
        name: 'Walla Walla County Democratic Party',
        state: 'WA',
      }),
    ];

    const placed = placeDirectoryRows({
      today: '2026-12-22',
      checkedAt: '2026-12-22T12:00:00Z',
      outcomes: {
        [WA_KING_LD37_DEM_PCOS.key]: 'ok',
        [WA_WHATCOM_DEM_PCOS.key]: 'ok',
        [WA_WALLAWALLA_DEM_PCOS.key]: 'ok',
      },
      rows: allHolders,
      units,
      offices: [
        {
          slug: 'wa-king-1592',
          jurisdictionKey: 'party:WA:53033:democratic',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
        {
          slug: 'wa-whatcom-101',
          jurisdictionKey: 'party:WA:53073:democratic',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
        {
          slug: 'wa-ww-01',
          jurisdictionKey: 'party:WA:53071:democratic',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
        {
          slug: 'wa-ww-61',
          jurisdictionKey: 'party:WA:53071:democratic',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        [
          'wa-king-1592',
          {
            title: 'King County Democratic Party Precinct Committee Officer, Precinct SEA 37-1592',
            placeholder: false,
            district_key: 'precinct:WA:53033:KI00001592',
            partisan: true,
          },
        ],
        [
          'wa-whatcom-101',
          {
            title: 'Whatcom County Democratic Party Precinct Committee Officer, Precinct 101',
            placeholder: false,
            district_key: 'precinct:WA:53073:WM00000101',
            partisan: true,
          },
        ],
        [
          'wa-ww-01',
          {
            title:
              'Walla Walla County Democratic Party Precinct Committee Officer, Precinct ALDERBROOK 1',
            placeholder: false,
            district_key: 'precinct:WA:53071:WL00000001',
            partisan: true,
          },
        ],
        [
          'wa-ww-61',
          {
            title:
              'Walla Walla County Democratic Party Precinct Committee Officer, Precinct COLLEGE PLACE 1',
            placeholder: false,
            district_key: 'precinct:WA:53071:WL00000061',
            partisan: true,
          },
        ],
      ]),
    });

    expect(placed.holdings).toHaveLength(4);
    expect(placed.holdings.map((h) => [h.officeKey, h.name, h.rosterParty])).toEqual([
      ['wa-king-1592', 'Alice Sample', 'democratic'],
      ['wa-whatcom-101', 'Alice Sample', 'democratic'],
      ['wa-ww-01', 'Alice Sample', 'democratic'],
      ['wa-ww-61', 'Claire Demo', 'democratic'],
    ]);
  });

  it('refuses when a terms link appears on any page', () => {
    expect(parseKingLd37Pcos(kingHtml('<a href="/t">Terms of Use</a>'), '2026-12-22').kind).toBe(
      'refused',
    );
    expect(
      parseWhatcomPage(
        whatcomPage(
          [['101 · 101', '42', 'Alice Sample', 'elected']],
          '<a href="/t">Terms of Use</a>',
        ),
        'https://whatcomdemocrats.org/pcos/find?q=10',
      ),
    ).toBe('refused');
    expect(
      parseWallaWallaPcos(wallaWallaHtml('<a href="/t">Terms of Use</a>'), '2026-12-22').kind,
    ).toBe('refused');
  });
});
