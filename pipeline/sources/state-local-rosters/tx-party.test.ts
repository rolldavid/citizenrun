import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  TX_DEMOCRATIC_CHAIRS,
  parseTexasDemocraticChairs,
  readTexasDemocraticChairs,
  texasChairOfficeTitle,
  texasChairUnit,
} from './tx-party.ts';

const day = '2026-12-17';
const { url, key } = TX_DEMOCRATIC_CHAIRS;
function table(rows: readonly [string, string][]) {
  const content = rows
    .map(
      ([county, chair]) =>
        '<tr><td>' +
        county +
        '</td><td><div>' +
        chair +
        '</div></td><td>Contact field</td><td>Phone field</td></tr>',
    )
    .join('');
  return (
    '<title>COUNTY PARTIES | Texas Democratic Party</title><link rel="canonical" href="' +
    url +
    '"><table><thead><tr><th>County</th><th>County Chair</th><th>Contact</th><th></th></tr></thead><tbody>' +
    content +
    '</tbody></table>'
  );
}
const row = {
  unit_name: 'Fixture County Democratic Party',
  unit_kind: null,
  office_title: 'County Chair',
  seat: null,
  read_on: day,
  directory: key,
  source_url: url,
};
const unit = {
  name: row.unit_name,
  kind: 'party',
  state: 'TX',
  source_key: 'party:TX:48999:democratic',
} as const;

describe('Texas county chairs', () => {
  it('retains just county and holder as written without ascribing an election or dates', () => {
    const read = parseTexasDemocraticChairs(
      table([
        ['LaSalle County', 'Alex Sample'],
        ['De Witt County', 'Maria de los Santos'],
        ['Other County', 'Vacant Position'],
        ['Fayette County', 'Pat Fixture'],
        ['Third County', 'Lee Sample 123'],
        ['Another County', 'Taylor Sample (Interim)'],
      ]),
      day,
    );
    if (read.kind !== 'ok') throw Error('unread fixture');
    expect(read.counts).toEqual({
      documents: 1,
      holders: 2,
      rows: 2,
      unread: 4,
      droppedContact: 0,
    });
    expect(read.rows[1]).toMatchObject({
      unit: { kind: null, state: 'TX', name: 'DeWitt County Democratic Party' },
      holder: { full: 'Maria de los Santos', last: 'Santos' },
      quote: 'De Witt County Maria de los Santos',
    });
    expect(read.rows[0]).toMatchObject({
      unit: { kind: null, state: 'TX', name: 'La Salle County Democratic Party' },
      quote: 'LaSalle County Alex Sample',
      sourceUrl: url,
      officeTitle: 'County Chair',
      termStart: null,
      termEnd: null,
      selection: null,
      party: null,
    });
    expect(JSON.stringify(read.rows)).not.toContain('field');
  });
  it('refuses duplicate counties, renamed columns, unsupported markup and outdated pages', () => {
    const html = table([['Fixture County', 'Alex Sample']]);
    for (const invalid of [
      table([
        ['La Salle County', 'Alex Sample'],
        ['LaSalle County', 'Lee Example'],
      ]),
      table([
        ['DeWitt County', 'Alex Sample'],
        ['De Witt County', 'Lee Example'],
      ]),
      html.replace('County Chair', 'Precinct Chair'),
      html.replace('Alex Sample', 'Alex Sample<br>Lee Sample'),
      html.replace('Texas Democratic Party', 'Other Party'),
      html.replace(url, url + '/archive'),
    ])
      expect(parseTexasDemocraticChairs(invalid, day).kind).toBe('format');
    expect(parseTexasDemocraticChairs(html, '2028-01-01').kind).toBe('format');
  });
  it('requires a single Texas party jurisdiction, the reviewed source and a current read', () => {
    expect(texasChairUnit(row, [unit], day)).toBe(unit.source_key);
    expect(texasChairUnit(row, [unit, unit], day)).toBeNull();
    expect(texasChairUnit(row, [{ ...unit, kind: 'county' }], day)).toBeNull();
    expect(texasChairUnit(row, [{ ...unit, state: 'OH' }], day)).toBeNull();
    expect(
      texasChairUnit(row, [{ ...unit, source_key: 'party:TX:48999:republican' }], day),
    ).toBeNull();
    for (const override of [
      { directory: 'other' },
      { source_url: url + '/old' },
      { unit_kind: 'county' },
      { office_title: 'Precinct Chair' },
      { seat: '1' },
      { read_on: '2026-12-18' },
    ]) {
      expect(texasChairUnit({ ...row, ...override }, [unit], day)).toBeNull();
    }
    expect(texasChairUnit(row, [unit], '2026-12-24')).toBe(unit.source_key);
    expect(texasChairUnit(row, [unit], '2026-12-25')).toBeNull();
    expect(texasChairUnit(row, [unit], '2026-12-25', true)).toBe(unit.source_key);
    expect(texasChairUnit(row, [unit], '2027-02-15', true)).toBe(unit.source_key);
    expect(texasChairUnit(row, [unit], '2027-02-16', true)).toBeNull();
    expect(texasChairUnit({ ...row, read_on: '2027-12-31' }, [unit], '2028-01-01')).toBeNull();
  });
  it('will not substitute a precinct, party, disputed listing or different role', () => {
    expect(texasChairOfficeTitle(unit.name, 'County Chair')).toBe(unit.name + ' County Chair');
    expect(texasChairOfficeTitle(unit.name, 'Precinct Chair')).toBeNull();
    expect(texasChairOfficeTitle('Fixture County Republican Party', 'County Chair')).toBeNull();
    expect(texasChairOfficeTitle('Fayette County Democratic Party', 'County Chair')).toBeNull();
  });
  it('uses one public page and stops after a refusal or the review period', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, { [url]: { kind: 'challenge', status: 403 } });
    const run = (date: string) =>
      readTexasDemocraticChairs(
        fixtureContext({ bucket, fetcher, now: new Date(date + 'T12:00:00Z') }),
      );
    expect((await run(day)).kind).toBe('refused');
    expect((await run('2028-01-01')).kind).toBe('not_found');
    expect(fetcher.requests.map((r) => r.url)).toEqual([url]);
  });
});

it('keeps directory evidence on the exact single seat and expires cached rows', () => {
  const read = parseTexasDemocraticChairs(table([['Fixture County', 'Alex Sample']]), day);
  if (read.kind !== 'ok' || !read.rows[0]) throw Error('Invalid fixture');
  const saved = directoryHolderOf(read.rows[0]);
  if (!saved) throw Error('Invalid holder');
  const jurisdiction = BJurisdictionSchema.parse({
    ...unit,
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
    slug: 'fixture-office',
    jurisdictionKey: jurisdiction.source_key,
    officeTypeId: 'party-committee',
    seats: 1,
    label: null,
  };
  const input = {
    units: [jurisdiction],
    rows: [saved],
    offices: [office],
    records: new Map([
      [office.slug, { title: 'Fixture County Democratic Party County Chair', placeholder: false }],
    ]),
    checkedAt: day + 'T00:00:00Z',
    today: day,
  };
  expect(placeDirectoryRows(input).holdings.map((h) => h.officeKey)).toEqual([office.slug]);
  expect(placeDirectoryRows({ ...input, today: '2027-01-01' }).holdings).toEqual([]);
  for (const dayCheck of ['2026-12-25', '2027-02-15'] as const) {
    const carried = placeDirectoryRows({
      ...input,
      today: dayCheck,
      checkedAt: dayCheck + 'T00:00:00Z',
      attemptedAt: { [key]: dayCheck + 'T00:00:00Z' },
      retainedChecks: { [key]: day + 'T00:00:00Z' },
      outcomes: { [key]: 'fetch_error' },
    });
    expect(
      carried.holdings.map((h) => h.officeKey),
      dayCheck,
    ).toEqual([office.slug]);
    expect(carried.holdings[0]?.carried, dayCheck).toBe(true);
  }
  expect(
    placeDirectoryRows({
      ...input,
      today: '2027-02-16',
      checkedAt: '2027-02-16T00:00:00Z',
      attemptedAt: { [key]: '2027-02-16T00:00:00Z' },
      retainedChecks: { [key]: day + 'T00:00:00Z' },
      outcomes: { [key]: 'fetch_error' },
    }).holdings,
  ).toEqual([]);
  expect(
    placeDirectoryRows({ ...input, rows: [{ ...saved, source_url: saved.source_url + 'x' }] })
      .holdings,
  ).toEqual([]);
  expect(placeDirectoryRows({ ...input, offices: [{ ...office, seats: 2 }] }).holdings).toEqual([]);
  expect(
    placeDirectoryRows({
      ...input,
      records: new Map([
        [office.slug, { title: 'Fixture County Democratic Party County Chair', placeholder: true }],
      ]),
    }).holdings,
  ).toEqual([]);
  expect(
    placeDirectoryRows({
      ...input,
      offices: [{ ...office, officeTypeId: 'party-precinct-committee' }],
    }).holdings,
  ).toEqual([]);
});
