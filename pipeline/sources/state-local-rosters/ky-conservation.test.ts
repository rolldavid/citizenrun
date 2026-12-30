import { describe, it, expect } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { directoryHolderOf, LOCAL_ROSTERS } from '../../stages/s09-local.ts';
import type { RosterRead, StoredDirectories } from '../../stages/local/state.ts';
import { conservationSeats } from '../../stages/local/ky-conservation.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { KY_APPELLATE_JUDGES } from './ky-appellate-judges.ts';
import { countyLocalDirectoryReaders } from './county-local-directories.ts';
import { KY_COURTS } from './ky-courts.ts';
import { KY_KACO_OFFICIALS } from './ky-kaco-officials.ts';
import { KY_DOR_PVA } from './ky-dor-pva.ts';
import { KY_COUNTY_WEBSITES } from './ky-websites.ts';
import { KY_DLG_CITIES } from './ky-dlg-cities.ts';
import { KY_KREF_CONSERVATION } from './ky-kref-conservation.ts';
import { kySources } from './ky.ts';
import { OPEN_DATA_WORKS_OFFICIALS } from './open-data-works.ts';
import {
  conservationIndex,
  conservationBooks,
  conservationGroups,
  conservationRows,
  conservationDay,
} from './ky-conservation.ts';
import { weeklyRotation } from './weekly.ts';
const day = '2026-12-21',
  checked = day + 'T08:00:00.000Z';
function firstBook() {
  const b = conservationBooks[0];
  if (!b) throw Error('missing Adair');
  return b;
}
const book = firstBook();
const cell = (x: number, y: number, str: string) => ({ x, y, str, width: 30 });
const names = [
  'Morgan Sample',
  'Alex Test',
  'Sam Example',
  'Taylor Model',
  'Parker Demo',
  'Kit River',
  'Jordan Fixture',
];
function sheet() {
  return [
    cell(54, 466, 'Adair County Conservation District'),
    cell(54, 296, 'Supervisors & Term Ending'),
    cell(279, 296, ':'),
    cell(316, 296, 'Staff'),
    cell(316, 263, 'Staff Example'),
    cell(316, 134, 'omit@example.invalid'),
    ...[263, 231, 199, 166, 134, 101, 69].flatMap((y, i) =>
      i === 6
        ? [cell(54, y, 'Jordan Fixture (2028)')]
        : [cell(54, y, names[i] ?? ''), cell(198, y, i < 3 ? '(2026)' : '(2028)')],
    ),
  ];
}
function fixture() {
  const rows = (conservationRows([sheet()], book, day) ?? [])
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  const unit = jurisdiction('census:993300', {
    kind: 'special_district',
    state: 'KY',
    name: 'Adair County Soil Conservation District',
    census_active: true,
  });
  const shape = {
    office_type_id: 'soil-water-conservation-board',
    jurisdiction_key: unit.source_key,
    district_key: 'county_approx:' + unit.source_key,
    seats: 7,
    body_size: 7,
    term_years: 4,
    partisan: null,
  };
  const o = office('ky-conservation', { ...shape, title: unit.name + ' Board of Supervisors' });
  const ref = officeRef(o.slug, {
    ...shape,
    county_geoid: '21001',
    template_key: 'conservation-district-supervisors',
    jurisdiction_kind: 'special_district',
    schedule: 'ky_district_swcd',
    track_set: 'ky_district_swcd',
    template_seats: 7,
    stagger: [
      { group: 'A', every: 4, seats: 4, first: 2024 },
      { group: 'B', every: 4, seats: 3, first: 2022 },
    ],
  });
  const read: RosterRead<StoredDirectories> = {
    state: 'KY',
    source: 'directories',
    read_at: checked,
    read_on: day,
    payload: { rows, outcomes: { [book.directory]: 'ok' } },
  };
  return {
    read,
    today: day,
    blocked: new Set<string>(),
    unit,
    ref,
    o,
    units: [unit],
    refs: [ref],
    records: new Map([[o.slug, o]]),
  };
}
describe('Kentucky conservation district supervisors', () => {
  it('aligns names only under the supervisors heading and keeps only the continuing cohort', () => {
    const rows = conservationRows([sheet()], book, day);
    expect(rows?.map((r) => r.holder?.full)).toEqual(names.slice(3));
    expect(rows?.every((r) => r.termEnd === '2028' && r.quote.endsWith('(2028)'))).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('@');
    const alternate = sheet().map((c) =>
      c.y === 466 ? { ...c, x: 49, y: 464 } : c.x === 279 ? { ...c, x: 280 } : c,
    );
    expect(conservationRows([alternate], book, day)).toEqual(rows);
    expect(
      conservationRows(
        [[...alternate, cell(54, 466, 'Adair County Conservation District')]],
        book,
        day,
      ),
    ).toBeNull();
    expect(conservationRows([[...alternate, cell(279, 296, ':')]], book, day)).toBeNull();
    expect(conservationRows([sheet(), sheet()], book, day)).toBeNull();
    expect(conservationRows([[...sheet(), cell(198, 69, '(2028)')]], book, day)).toBeNull();
    expect(conservationRows([sheet().slice(0, -1)], book, day)).toBeNull();
    // Continues reading after May 1 and drops ended 2026 rows while keeping continuing 2028 rows.
    expect(conservationDay('2027-05-01')).toBeDefined();
    expect(conservationRows([sheet()], book, '2027-01-05')?.map((r) => r.holder?.full)).toEqual(
      names.slice(3),
    );
    expect(conservationRows([sheet()], book, '2027-05-01')?.map((r) => r.holder?.full)).toEqual(
      names.slice(3),
    );
    // Sheet with four 2028 rows and three 2030 rows keeps all seven after January 4, 2027,
    // keeps only the four sitting 2028 rows before January 4, and keeps only the three 2030
    // rows once 2028 terms end in 2029.
    const nextCycleSheet = sheet().map((c) => (c.str === '(2026)' ? { ...c, str: '(2030)' } : c));
    expect(
      conservationRows([nextCycleSheet], book, day)?.map((r) => [r.holder?.full, r.termEnd]),
    ).toEqual(names.slice(3).map((n) => [n, '2028']));
    expect(
      conservationRows([nextCycleSheet], book, '2027-01-05')?.map((r) => [
        r.holder?.full,
        r.termEnd,
      ]),
    ).toEqual([
      [names[0], '2030'],
      [names[1], '2030'],
      [names[2], '2030'],
      [names[3], '2028'],
      [names[4], '2028'],
      [names[5], '2028'],
      [names[6], '2028'],
    ]);
    expect(
      conservationRows([nextCycleSheet], book, '2027-05-01')?.map((r) => r.holder?.full),
    ).toEqual(names);
    expect(
      conservationRows([nextCycleSheet], book, '2029-01-05')?.map((r) => [
        r.holder?.full,
        r.termEnd,
      ]),
    ).toEqual(names.slice(0, 3).map((n) => [n, '2030']));
    expect(
      conservationRows(
        [sheet().map((c) => (c.str === 'Taylor Model' ? { ...c, str: 'Taylor Model, Jr.' } : c))],
        book,
        day,
      )?.map((r) => r.holder?.suffix),
    ).toContain('jr');
    expect(
      conservationRows(
        [sheet().map((c) => (c.str === 'Taylor Model' ? { ...c, str: 'Model, Taylor' } : c))],
        book,
        day,
      ),
    ).toBeNull();
    for (const [from, to] of [
      ['Adair County Conservation District', 'Other District'],
      ['Supervisors & Term Ending', 'Board Candidates'],
      ['(2028)', '(2027)'],
      ['(2028)', '(2026)'],
      ['Taylor Model', 'Parker Demo'],
      ['Taylor Model', 'Interim Member'],
      ['Taylor Model', 'Vacant Seat'],
      ['Taylor Model', 'omit@example.invalid'],
    ] as const) {
      expect(
        conservationRows([sheet().map((c) => (c.str === from ? { ...c, str: to } : c))], book, day),
      ).toBeNull();
    }
  });
  it('requires a unique county district, both exact cohorts, and an open seven-seat inventory', () => {
    const f = fixture(),
      { o, ref, unit } = f;
    const r = conservationSeats(f);
    expect(r).toHaveLength(4);
    expect(r[0]).toMatchObject({
      officeKey: o.slug,
      termEnd: null,
      since: null,
      proof: { checked_at: checked, source_url: book.url },
    });
    expect(conservationSeats({ ...f, blocked: new Set([o.slug]) })).toEqual([]);
    expect(conservationSeats({ ...f, units: [unit, unit] })).toEqual([]);
    expect(conservationSeats({ ...f, refs: [ref, ref] })).toEqual([]);
    for (const change of [
      { county_geoid: '21003' },
      { district_key: 'other' },
      { stagger: [] },
      { seats: 5 },
      { template_key: 'county-clerk' },
      { body_size: 4 },
    ]) {
      expect(conservationSeats({ ...f, refs: [{ ...ref, ...change }] })).toEqual([]);
    }
    for (const change of [
      { name: 'Adair County Soil Conservation Taxing District' },
      { state: 'TX' },
      { census_active: false },
    ]) {
      expect(conservationSeats({ ...f, units: [{ ...unit, ...change }] })).toEqual([]);
    }
    expect(
      conservationSeats({ ...f, records: new Map([[o.slug, { ...o, placeholder: true }]]) }),
    ).toEqual([]);
  });
  it('does not refresh the dated check or place an interrupted, altered or partial group', () => {
    const f = fixture(),
      { read } = f,
      { rows } = read.payload;
    for (const change of [
      { term_end: '2026' },
      { quote: 'other' },
      { first: 'Staff' },
      { read_on: '2026-12-22' },
      { source_url: 'https://other.invalid' },
    ]) {
      const altered = rows.map((r, i) => (i === 0 ? { ...r, ...change } : r));
      expect(
        conservationSeats({ ...f, read: { ...read, payload: { ...read.payload, rows: altered } } }),
      ).toEqual([]);
    }
    expect(
      conservationSeats({
        ...f,
        read: { ...read, payload: { ...read.payload, rows: rows.slice(1) } },
      }),
    ).toEqual([]);
    const stale = {
      ...read,
      read_at: '2026-12-29T00:00:00Z',
      payload: { ...read.payload, attempted_at: { [book.directory]: checked } },
    };
    expect(conservationSeats({ ...f, today: '2026-12-29', read: stale })).toMatchObject([
      { proof: { checked_at: checked } },
      { proof: { checked_at: checked } },
      { proof: { checked_at: checked } },
      { proof: { checked_at: checked } },
    ]);
    expect(
      conservationSeats({
        ...f,
        read: { ...read, payload: { ...read.payload, outcomes: { [book.directory]: 'refused' } } },
      }),
    ).toEqual([]);

    // Places all seven supervisors when both 2028 and 2030 cohorts are active (including after May 1),
    // and keeps the four 2028 supervisors when 2026 rows have ended after January 4.
    const mayDay = '2027-05-01';
    const mayChecked = mayDay + 'T08:00:00.000Z';
    const fullSheet = sheet().map((c) => (c.str === '(2026)' ? { ...c, str: '(2030)' } : c));
    const sevenRows = (conservationRows([fullSheet], book, mayDay) ?? [])
      .map(directoryHolderOf)
      .filter((r) => r !== null);
    expect(
      conservationSeats({
        ...f,
        today: mayDay,
        read: {
          state: 'KY',
          source: 'directories',
          read_at: mayChecked,
          read_on: mayDay,
          payload: { rows: sevenRows, outcomes: { [book.directory]: 'ok' } },
        },
      }),
    ).toHaveLength(7);
    const jan5Day = '2027-01-05';
    const jan5Checked = jan5Day + 'T08:00:00.000Z';
    const fourRows = (conservationRows([sheet()], book, jan5Day) ?? [])
      .map(directoryHolderOf)
      .filter((r) => r !== null);
    expect(
      conservationSeats({
        ...f,
        today: jan5Day,
        read: {
          state: 'KY',
          source: 'directories',
          read_at: jan5Checked,
          read_on: jan5Day,
          payload: { rows: fourRows, outcomes: { [book.directory]: 'ok' } },
        },
      }),
    ).toHaveLength(4);
  });
  it('registers 119 single-county reports once and stops every group on a refusal', async () => {
    expect(new Set(conservationBooks.map((b) => b.url)).size).toBe(119);
    expect(conservationBooks.some((b) => b.county === 'Logan')).toBe(false);
    const sources = await loadSources();
    for (const id of conservationGroups)
      expect(sources.find((x) => x.id === id)).toMatchObject({
        state: 'KY',
        url: conservationIndex,
        cadence: 'weekly',
      });
    const bucket = createMemoryBucket(),
      requests: string[] = [];
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      stream(req) {
        requests.push(req.url);
        expect(req).toMatchObject({
          state: 'KY',
          class: 'adapter',
          transientStream: true,
          maxBytes: 750_000,
        });
        expect(req.followRedirect?.('https://other.invalid')).toBe(false);
        return Promise.resolve({ kind: 'challenge' as const, status: 403 });
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(checked) });
    const reads = await LOCAL_ROSTERS.directories(
      ctx,
      'KY',
      new Set([
        ...kySources.map((s) => s.key),
        KY_COURTS.key,
        KY_APPELLATE_JUDGES.key,
        KY_COUNTY_WEBSITES.key,
        KY_DOR_PVA.key,
        KY_KACO_OFFICIALS.key,
        KY_DLG_CITIES.key,
        KY_KREF_CONSERVATION.key,
        OPEN_DATA_WORKS_OFFICIALS.key,
        ...countyLocalDirectoryReaders('KY').map(([key]) => key),
      ]),
    );
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatchObject({ kind: 'refused', directory: conservationDay(day) });
    expect(requests).toHaveLength(1);
    expect(bucket.keys()).toEqual([]);
    expect(
      weeklyRotation(conservationGroups, conservationDay(day), day, { [book.directory]: 'refused' })
        .skip,
    ).toEqual(conservationGroups);
  });
});
