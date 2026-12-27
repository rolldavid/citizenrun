import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { scDnrSeats } from '../../stages/local/sc-conservation.ts';
import type { RosterRead, StoredDirectories } from '../../stages/local/state.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  SC_DNR,
  scDistricts,
  scDnrIndex,
  scDnrPage,
  scDnrPeriod,
  readScDnr,
} from './sc-conservation.ts';

const day = '2026-12-21',
  checked = day + 'T11:00:00.000Z';
function first() {
  const d = scDistricts[0];
  if (!d) throw Error('Missing test county');
  return d;
}
const d = first(),
  url = d.url;
const tr = (name: string, expires: string, role = 'Commissioner') =>
  '<tr><td>' + name + '</td><td>' + role + '</td><td>' + expires + '</td></tr>';
const valid =
  tr('Morgan Sample', '01/31/27 (E)', 'Chairman') +
  tr('Casey Example', '01/31/2027 (E)') +
  tr('Ash Test', '01/31/29 (E)');
const page = (rows = valid) =>
  '<h1>Soil and Water Conservation Districts</h1><h2>Abbeville Conservation District</h2><table><tr><td colspan="3">Commissioners and Staff</td></tr><tr><th>Name</th><th>Position</th><th>Expiration of Term</th></tr>' +
  rows +
  '</table><p>(A) stands for Appointed. (E) stand for Elected.</p>';
function fixture() {
  const rows = (scDnrPage(page(), d, day) ?? []).map(directoryHolderOf).filter((r) => r !== null);
  const unit = jurisdiction('census:123456', {
    kind: 'special_district',
    state: 'SC',
    name: 'Abbeville County Soil and Water Conservation District',
    census_active: true,
    parent_key: null,
  });
  const shape = {
    office_type_id: 'soil-water-conservation-board',
    jurisdiction_key: unit.source_key,
    district_key: 'county_approx:' + unit.source_key,
    seats: 3,
    body_size: 3,
    term_years: 4,
    partisan: false,
  };
  const o = office('sc-conservation', { ...shape, title: unit.name + ' Commissioners' });
  const ref = officeRef(o.slug, {
    ...shape,
    county_geoid: d.fips,
    template_key: 'soil-water-conservation-district-commissioners',
    jurisdiction_kind: 'special_district',
    schedule: 'sc_district_swcd',
    track_set: 'sc_district_nonpartisan',
    template_seats: 3,
    stagger: [
      { group: 'A', every: 4, seats: 2, first: 1994 },
      { group: 'B', every: 4, seats: 1, first: 1992 },
    ],
  });
  const read: RosterRead<StoredDirectories> = {
    state: 'SC',
    source: 'directories',
    read_at: checked,
    read_on: day,
    payload: { rows, outcomes: { [SC_DNR.key]: 'ok' } },
  };
  return {
    today: day,
    read,
    unit,
    o,
    ref,
    refs: [ref],
    records: new Map([[o.slug, o]]),
    units: [unit],
    blocked: new Set<string>(),
  };
}

describe('South Carolina DNR elected commissioners', () => {
  it('requires all 46 distinct county labels and state-maintained paths', async () => {
    const index = scDistricts.map((s) => '<a href="' + s.url + '">' + s.area + '</a>').join('');
    expect(scDistricts).toHaveLength(46);
    expect(scDnrIndex(index)).toBe(true);
    expect(scDnrIndex(index.replace('Abbeville', 'Aiken'))).toBe(false);
    expect(
      scDnrIndex(index.replace(url, 'https://outside.invalid/districtsdnr/abbeville.html')),
    ).toBe(false);
    expect((await loadSources()).find((s) => s.id === SC_DNR.key)).toMatchObject({
      state: 'SC',
      url: SC_DNR.url,
      cadence: 'weekly',
    });
  });
  it('retains the written elected expiry without an inferred start or any staff, appointed or contact data', () => {
    const rows = scDnrPage(
      page(
        valid +
          tr('Not Included', '01/31/29 (A)') +
          tr('private@example.invalid', '', 'Coordinator') +
          tr('Earlier Example', '01/31/25 (E)') +
          tr('Future Example', '01/31/31 (E)'),
      ),
      d,
      day,
    );
    expect(rows?.map((r) => r.termEnd)).toEqual(['2027-01-31', '2027-01-31', '2029-01-31']);
    expect(rows?.[0]).toMatchObject({
      sourceUrl: url,
      selection: 'elected',
      termStart: null,
      quote: expect.stringContaining('01/31/27 (E)'),
    });
    expect(JSON.stringify(rows)).not.toMatch(/Included|private|Earlier|Future/);
    expect(
      scDnrPage(
        page(
          tr('Vacant Position', '01/31/27 (E)') +
            tr('Appointed Example', '01/31/29 (E)') +
            tr('Staff Sample', '01/31/27 (E)', 'Assistant'),
        ),
        d,
        day,
      ),
    ).toEqual([]);
    const expanded = scDnrPage(
      page(
        tr('Morgan "Mo" Sample, V', '01/31/27 (E)', 'Chairwoman') +
          tr('Casey Example', '01/31/2027 (E)', 'Vice-Chair') +
          tr('Ash Test', '01/31/29 (E)', 'Secretary-Treasurer'),
      ),
      d,
      day,
    );
    expect(expanded?.map((r) => [r.holder?.full, r.role])).toEqual([
      ['Morgan "Mo" Sample, V', 'Chairwoman'],
      ['Casey Example', 'Vice-Chair'],
      ['Ash Test', 'Secretary-Treasurer'],
    ]);
  });
  it('withholds duplicate people, overfull cohorts, different counties and changed headers or marker meanings', () => {
    for (const html of [
      page().replace('Casey Example', 'Morgan Sample'),
      page(valid + tr('Morgan Sample', '01/31/2027 (A)')),
      page().replace('01/31/27', '01/31/29'),
      page(valid + tr('Additional Example', '01/31/27 (E)')),
      page().replace('Abbeville', 'Aiken'),
      page().replace('Expiration of Term', 'First elected'),
      page().replace('(E) stand', '(A) stand'),
    ])
      expect(scDnrPage(html, d, day)).toBeNull();
  });
  it('uses only the verified supplemental path, preserving the original date on a later edition', () => {
    const x = fixture(),
      found = scDnrSeats({ ...x, today: '2026-12-27' });
    expect(found).toHaveLength(3);
    expect(found[0]).toMatchObject({
      since: null,
      termEnd: '2027-01-31',
      termEndProof: { source_url: url, checked_at: checked },
      proof: { checked_at: checked },
    });
    expect(
      placeDirectoryRows({ ...x, ...x.read.payload, offices: [], checkedAt: checked }).counts,
    ).toEqual({});
    const ampName = 'Abbeville Soil & Water Conservation District';
    const ampUnit = { ...x.unit, name: ampName };
    const ampOffice = { ...x.o, title: ampName + ' Commissioners' };
    expect(
      scDnrSeats({
        ...x,
        units: [ampUnit],
        records: new Map([[ampOffice.slug, ampOffice]]),
      }),
    ).toHaveLength(3);
  });
  it('keeps one documented partial board member and never re-dates an older source during a mixed refresh', () => {
    const x = fixture(),
      { payload } = x.read;
    const refreshed = {
      ...x.read,
      read_on: '2026-12-26',
      read_at: '2026-12-26T11:00:00.000Z',
      payload: {
        ...payload,
        rows: payload.rows.slice(0, 1),
        attempted_at: { [SC_DNR.key]: checked },
      },
    };
    expect(scDnrSeats({ ...x, today: '2026-12-26', read: refreshed })).toEqual([
      expect.objectContaining({ proof: expect.objectContaining({ checked_at: checked }) }),
    ]);
    expect(
      scDnrSeats({
        ...x,
        today: '2026-12-26',
        read: { ...refreshed, payload: { ...refreshed.payload, attempted_at: {} } },
      }),
    ).toEqual([]);
    expect(scDnrSeats({ ...x, today: '2026-12-29', read: refreshed })).toEqual([
      expect.objectContaining({ proof: expect.objectContaining({ checked_at: checked }) }),
    ]);
  });
  it('does not bind mismatched county, template, capacity, subtype, inactive or competing identities', () => {
    const x = fixture();
    for (const bad of [
      { county_geoid: '45003' },
      { template_key: null },
      { seats: 1 },
      { body_size: 2 },
      { term_years: 3 },
      { partisan: true },
      { stagger: [] },
      { district_key: 'other' },
    ])
      expect(scDnrSeats({ ...x, refs: [{ ...x.ref, ...bad }] })).toEqual([]);
    for (const bad of [
      { census_active: false },
      { name: 'Aiken County Soil Conservation District' },
      { parent_key: 'tiger:county:45003' },
    ])
      expect(scDnrSeats({ ...x, units: [{ ...x.unit, ...bad }] })).toEqual([]);
    expect(scDnrSeats({ ...x, refs: [x.ref, x.ref] })).toEqual([]);
    expect(scDnrSeats({ ...x, units: [x.unit, x.unit] })).toEqual([]);
    expect(
      scDnrSeats({ ...x, records: new Map([[x.o.slug, { ...x.o, placeholder: true }]]) }),
    ).toEqual([]);
    expect(scDnrSeats({ ...x, blocked: new Set([x.o.slug]) })).toEqual([]);
  });
  it('refuses changed proof, duplicate receipts, stale or incomplete refreshes and the February turnover', () => {
    const x = fixture(),
      { payload } = x.read;
    for (const bad of [
      { source_url: SC_DNR.url },
      { quote: 'Other' },
      { name: 'Different Example' },
      { term_end: '2029-01-31' },
      { read_on: '2026-12-20' },
    ]) {
      expect(
        scDnrSeats({
          ...x,
          read: {
            ...x.read,
            payload: { ...payload, rows: payload.rows.map((r, i) => (i ? r : { ...r, ...bad })) },
          },
        }),
      ).toEqual([]);
    }
    expect(
      scDnrSeats({
        ...x,
        read: { ...x.read, payload: { ...payload, rows: [...payload.rows, ...payload.rows] } },
      }),
    ).toEqual([]);
    expect(
      scDnrSeats({
        ...x,
        read: { ...x.read, payload: { ...payload, outcomes: { [SC_DNR.key]: 'refused' } } },
      }),
    ).toEqual([]);
    expect(scDnrSeats({ ...x, today: '2026-12-29' })).toHaveLength(3);
    // On February 1, a carried read drops only the 2027-01-31 rows and keeps 2029-01-31.
    expect(scDnrSeats({ ...x, today: '2027-02-01' }).map((h) => [h.name, h.termEnd])).toEqual([
      ['Ash Test', '2029-01-31'],
    ]);
    expect(scDnrPeriod('2027-01-31')).toBe(true);
    expect(scDnrPeriod('2027-02-01')).toBe(true);
    expect(scDnrPeriod('2027-02-02')).toBe(true);
  });
  it('ends only the 2027-01-31 rows on February 1 and keeps every 2029 and incoming 2031 row', () => {
    // On February 2, 2027, the two 01/31/27 rows drop individually while the 01/31/29 row stays.
    const feb2Rows = scDnrPage(page(), d, '2027-02-02');
    expect(feb2Rows?.map((r) => [r.holder?.full, r.termEnd])).toEqual([['Ash Test', '2029-01-31']]);

    // When the state updates the two seats to 01/31/31 (E), all three active seats are read.
    const updatedHtml = page(
      tr('Morgan Sample', '01/31/31 (E)', 'Chairman') +
        tr('Casey Example', '01/31/2031 (E)') +
        tr('Ash Test', '01/31/29 (E)'),
    );
    const updatedRows = scDnrPage(updatedHtml, d, '2027-02-02');
    expect(updatedRows?.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Morgan Sample', '2031-01-31'],
      ['Casey Example', '2031-01-31'],
      ['Ash Test', '2029-01-31'],
    ]);

    // Placement on February 2 from a carried January 30 read drops ONLY 2027-01-31 and keeps 2029-01-31.
    const x = fixture();
    const jan30 = '2027-01-30';
    const jan30Checked = jan30 + 'T11:00:00.000Z';
    const jan30Rows = (scDnrPage(page(), d, jan30) ?? [])
      .map(directoryHolderOf)
      .filter((r) => r !== null);
    const feb2FromCarried = scDnrSeats({
      ...x,
      today: '2027-02-02',
      read: {
        state: 'SC',
        source: 'directories',
        read_at: jan30Checked,
        read_on: jan30,
        payload: { rows: jan30Rows, outcomes: { [SC_DNR.key]: 'ok' } },
      },
    });
    expect(feb2FromCarried.map((h) => [h.name, h.termEnd])).toEqual([['Ash Test', '2029-01-31']]);

    // Placement on February 2 from a fresh February 2 read with 2031 + 2029 places all three.
    const feb2Checked = '2027-02-02T11:00:00.000Z';
    const feb2Stored = (updatedRows ?? []).map(directoryHolderOf).filter((r) => r !== null);
    const feb2Placed = scDnrSeats({
      ...x,
      today: '2027-02-02',
      read: {
        state: 'SC',
        source: 'directories',
        read_at: feb2Checked,
        read_on: '2027-02-02',
        payload: { rows: feb2Stored, outcomes: { [SC_DNR.key]: 'ok' } },
      },
    });
    expect(feb2Placed.map((h) => [h.name, h.termEnd])).toEqual([
      ['Morgan Sample', '2031-01-31'],
      ['Casey Example', '2031-01-31'],
      ['Ash Test', '2029-01-31'],
    ]);
  });
  it('continues requesting the index after February 1 turnover instead of stopping', async () => {
    const bucket = createMemoryBucket();
    const urls: string[] = [];
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      stream(req) {
        urls.push(req.url);
        return Promise.resolve({ kind: 'challenge' as const, status: 403 });
      },
    };
    const result = await readScDnr(
      fixtureContext({ bucket, fetcher, now: new Date('2027-02-02T11:00:00.000Z') }),
    );
    expect(result).toMatchObject({ kind: 'refused', directory: SC_DNR.key, url: SC_DNR.url });
    expect(urls).toEqual([SC_DNR.url]);
  });
  it('stops on a refused index without persisting an archive or requesting any profiles', async () => {
    const bucket = createMemoryBucket(),
      urls: string[] = [];
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      stream(req) {
        urls.push(req.url);
        expect(req).toMatchObject({
          class: 'adapter',
          state: 'SC',
          transientStream: true,
          maxBytes: 250000,
        });
        expect(req.followRedirect?.('https://other.invalid')).toBe(false);
        return Promise.resolve({ kind: 'challenge' as const, status: 403 });
      },
    };
    expect(
      await readScDnr(fixtureContext({ bucket, fetcher, now: new Date(checked) })),
    ).toMatchObject({ kind: 'refused' });
    expect(urls).toEqual([SC_DNR.url]);
    expect(bucket.keys()).toEqual([]);
  });
});
