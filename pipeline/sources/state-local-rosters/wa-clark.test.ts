import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { clarkPage, clarkRoster, currentClarkLinks, readClark } from './wa-clark.ts';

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
    expect(calls).toBe(1);
    expect(bucket.keys()).toEqual([]);
  });
});
