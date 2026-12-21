import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import {
  clarkPage,
  clarkRoster,
  clarkSheet,
  clarkUnit,
  currentClarkLinks,
  readClark,
  readClarkDemocratic,
} from './wa-clark.ts';

const today = '2026-12-20';
const base = 'https://clarkrepublicans.org/pco-list';
const listing = `<p>For a current list of Precinct Committee Officers please follow the links below to the party websites:</p>
<p><a href="${base}">Clark County Republican Central Committee's PCO List</a></p>
<a href="/sites/default/files/media/document/2026-08/2026-primary-precinct-committee-officers-elected-and-deemed-elected.xlsx">2026 Primary Precinct Committee Officers elected and deemed elected</a>`;
function path(start: number) {
  return (
    '/pco-list?letter=&category=&tag=&filter-search=&filter-match=any&filter_order=name&filter_order_Dir=ASC&start=' +
    String(start)
  );
}
function fixture(i: number) {
  const start = i * 20;
  const rows = Array.from({ length: i === 17 ? 17 : 20 }, (_, j) => {
    const n = start + j + 100;
    const name =
      n === 100 ? 'Alex Example' : n === 101 ? 'Robin Example' : n === 102 ? 'Casey Example' : '';
    return (
      '<tr><td></td><td><a>PCO ' + String(n) + '</a></td><td>17</td><td>' + name + '</td></tr>'
    );
  });
  return (
    '<title>PCOs' +
    (start ? ' - Results from #' + String(start) : '') +
    '</title><h1>Precinct Committee Officers (PCOs)</h1>Page ' +
    String(i + 1) +
    ' of 18<table class="table-striped"><tr><th></th><th>Precinct</th><th>Legislative District</th><th>Name</th></tr>' +
    rows.join('') +
    '</table>' +
    (i < 17 ? '<a href="' + path(start + 20) + '">Next</a>' : '')
  );
}
function roster() {
  return Array.from({ length: 18 }, (_, i) => clarkPage(fixture(i), i) ?? []).flat();
}
const matches = new Map([
  ['100', 'Alex Example'],
  ['101', 'Another Example'],
  ['103', 'Casey Example'],
]);
describe('Clark County public party directory', () => {
  it('requires the current service statement and both reviewed links', () => {
    expect(currentClarkLinks(listing)).toBe(true);
    for (const html of [
      listing.replace('current', 'former'),
      listing.replace(base, base + '-archive'),
      listing.replace('2026 Primary', '2024 Primary'),
      listing + listing,
      listing.replace('xlsx', 'pdf'),
    ])
      expect(currentClarkLinks(html)).toBe(false);
  });
  it('requires the entire ordered roster with exact public pagination', () => {
    expect(roster()).toHaveLength(357);
    for (const html of [
      fixture(1),
      fixture(0).replace('Page 1 of 18', 'Page 1 of 19'),
      fixture(0).replace('start=20', 'start=40'),
      fixture(0).replace('PCO 100', 'District 100'),
      fixture(0).replace('District', 'Contest'),
    ])
      expect(clarkPage(html, 0)).toBeNull();
    const all = roster();
    for (const input of [
      all.slice(0, 356),
      all.slice().reverse(),
      all.map((r) => (r.seat === '101' ? { ...r, seat: '100' } : r)),
      all.map((r) => (r.seat === '101' ? { ...r, name: 'Alex Example' } : r)),
    ])
      expect(clarkRoster(input, matches, today).kind).toBe('format');
    for (const day of ['2026-11-30', '2028-12-01'])
      expect(clarkRoster(all, matches, day).kind).toBe('format');
  });
  it('withholds vacancies, unmatched entries and every election-only or party-only name', () => {
    const result = clarkRoster(roster(), matches, today);
    if (result.kind !== 'ok') throw Error('Expected current roster');
    expect(result.rows.map((r) => [r.seat, r.holder?.full])).toEqual([['100', 'Alex Example']]);
    const formattedMatches = new Map([
      ['100', 'ALEX R. "AL" EXAMPLE'],
      ['101', 'Robin D. Example'],
      ['102', 'Casey Example Jr'],
    ]);
    const formattedEntries = roster().map((r) =>
      r.seat === '101'
        ? { ...r, name: 'Robin Robert Example' }
        : r.seat === '102'
          ? { ...r, name: 'Casey Example, Jr.' }
          : r,
    );
    const corroborated = clarkRoster(formattedEntries, formattedMatches, today);
    if (corroborated.kind !== 'ok') throw Error('Expected formatted roster');
    expect(corroborated.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['100', 'Alex Example'],
      ['102', 'Casey Example, Jr.'],
    ]);
    const dupKeyEntries = roster().map((r) =>
      r.seat === '101' ? { ...r, name: 'Alex R. Example' } : r,
    );
    expect(clarkRoster(dupKeyEntries, new Map([['100', 'Alex Example']]), today).kind).toBe(
      'format',
    );
    const row = result.rows[0];
    const saved = row && directoryHolderOf(row);
    if (!saved) throw Error('Expected saved holder');
    const unit = BJurisdictionSchema.parse({
      name: saved.unit_name,
      kind: 'party',
      state: 'WA',
      source_key: 'party:WA:53011:republican',
      census_id: null,
      parent_key: null,
      population: null,
      website: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: true,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    });
    const office = {
      slug: 'fixture',
      jurisdictionKey: unit.source_key,
      officeTypeId: 'party-precinct-committee',
      seats: 1,
      label: null,
    };
    const record = {
      title: unit.name + ' Precinct Committee Officer, Precinct 100',
      district_key: 'tiger:vtd:53011000100',
      placeholder: false,
    };
    const input = {
      units: [unit],
      rows: [saved],
      offices: [office],
      records: new Map([[office.slug, record]]),
      today,
      checkedAt: today + 'T15:00:00Z',
    };
    expect(placeDirectoryRows(input).holdings).toMatchObject([
      { officeKey: office.slug, since: null, termEnd: null, proof: { source_url: base } },
    ]);
    const mapped = { ...record, district_key: 'precinct:WA:53011:CR00000100', partisan: true };
    const withMap = (record: typeof mapped) =>
      placeDirectoryRows({ ...input, records: new Map([[office.slug, record]]) }).holdings;
    expect(withMap(mapped)).toHaveLength(1);
    expect(withMap({ ...mapped, partisan: false })).toEqual([]);
    expect(
      withMap({ ...mapped, district_key: 'precinct:WA:53011:CR00000100'.slice(0, -1) + '7' }),
    ).toEqual([]);
    expect(
      withMap({
        ...mapped,
        district_key: 'precinct:WA:53011:CR00000100'.replace(/:53\d{3}:[A-Z]{2}/u, ':53033:KI'),
      }),
    ).toEqual([]);
    expect(withMap({ ...mapped, title: mapped.title + ' WRONG' })).toEqual([]);
    for (const change of [
      { units: [unit, unit] },
      { units: [{ ...unit, source_key: 'party:WA:53011:democratic' }] },
      { today: '2026-12-28' },
      { rows: [saved, saved] },
      { rows: [{ ...saved, quote: 'Election result' }] },
      { rows: [{ ...saved, term_start: '2026-12-01' }] },
      { rows: [{ ...saved, source_url: base + '?start=500' }] },
      { offices: [{ ...office, seats: 2 }] },
      { offices: [{ ...office, officeTypeId: 'party-committee' }] },
      { records: new Map([[office.slug, { ...record, placeholder: true }]]) },
      { records: new Map([[office.slug, { ...record, district_key: 'tiger:vtd:53011000101' }]]) },
    ])
      expect(placeDirectoryRows({ ...input, ...change }).holdings).toHaveLength(0);
  });
  it('requires the full public sheet including the row beyond its matching preview', () => {
    const data = [
      ['Ballot Name', 'Office Name'],
      ...Array.from({ length: 100 }, (_, i) => [
        i === 0 ? 'Alex Example' : i === 99 ? 'Casey Sample' : 'Example ' + String(i),
        'Democratic Precinct Committee Officer - Precinct ' + String(100 + i),
      ]),
    ];
    const csv = data.map((r) => r.join(',')).join('\n');
    const preview =
      '<title>Public PCO List 2026 - 2027 - Google Sheets</title><table><tr></tr>' +
      data
        .slice(0, 100)
        .map((r) => '<tr><td>' + r.join('</td><td>') + '</td></tr>')
        .join('') +
      '</table>';
    for (const [html, body] of [
      [preview.replace('2027', '2025'), csv],
      [preview, csv.slice(0, csv.lastIndexOf('\n'))],
      [preview, csv.replace('Alex', 'Another')],
      [preview, csv.replace('Democratic', 'Republican')],
      [preview, csv + '\nAnother Example,Democratic Precinct Committee Officer - Precinct 200'],
    ] as const)
      expect(clarkSheet(html, body)).toBeNull();
    const entries = clarkSheet(preview, csv);
    if (!entries) throw Error('Expected complete sheet');
    const corroborated = new Map([
      ['100', 'Alex Example'],
      ['199', 'Casey Sample'],
    ]);
    const result = clarkRoster(entries, corroborated, today, 'Democratic');
    if (result.kind !== 'ok') throw Error('Expected corroborated roster');
    expect(result.rows.map((r) => r.seat)).toEqual(['100', '199']);
    expect(clarkRoster(entries, corroborated, '2028-01-01', 'Democratic').kind).toBe('format');
    expect(clarkRoster(entries, corroborated, today, 'Republican').kind).toBe('format');
    expect(
      clarkRoster(
        entries.map((r) => (r.seat === '199' ? { ...r, seat: '100' } : r)),
        corroborated,
        today,
        'Democratic',
      ).kind,
    ).toBe('format');
    const row = result.rows[1];
    const saved = row && directoryHolderOf(row);
    if (!saved) throw Error('Expected stored member');
    const unit = {
      kind: 'party' as const,
      state: 'WA',
      name: saved.unit_name,
      source_key: 'party:WA:53011:democratic',
    };
    expect(clarkUnit(saved, [unit], today)).toBe(unit.source_key);
    expect(
      clarkUnit(saved, [{ ...unit, source_key: 'party:WA:53011:republican' }], today),
    ).toBeNull();
    expect(clarkUnit({ ...saved, source_url: base }, [unit], today)).toBeNull();
    const demLink =
      '<p><a href="' +
      saved.source_url +
      '">Clark County Democratic Central Committee\'s PCO List</a></p>';
    const county = listing.replace('</p>\n<a href="/sites', '</p>' + demLink + '<a href="/sites');
    expect(currentClarkLinks(county, 'Democratic')).toBe(true);
    expect(currentClarkLinks(county.replace('current', 'historical'), 'Democratic')).toBe(false);
  });
  it('stops on a refusal without caching contacts or reading the election workbook', async () => {
    const bucket = createMemoryBucket();
    let calls = 0;
    const fetcher = {
      ...fakeFetcher(bucket, {}),
      stream: () => {
        calls++;
        return Promise.resolve({
          kind: 'error' as const,
          status: 403,
          reason: 'http_status' as const,
        });
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(today) });
    expect((await readClark(ctx)).kind).toBe('refused');
    expect((await readClarkDemocratic(ctx)).kind).toBe('refused');
    expect(calls).toBe(1);
    expect(bucket.keys()).toEqual([]);
  });
});
