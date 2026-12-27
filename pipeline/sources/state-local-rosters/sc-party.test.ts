import { BJurisdictionSchema } from '@citizenrun/shared';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  SC_DEMOCRATIC_CHAIRS,
  parseSouthCarolinaDemocraticChairs,
  readSouthCarolinaDemocraticChairs,
  southCarolinaChairOfficeTitle,
  southCarolinaChairUnit,
} from './sc-party.ts';

const day = '2026-12-17';
const { key, url } = SC_DEMOCRATIC_CHAIRS;
const title = '<title>County Parties – South Carolina Democratic Party</title>';
function page(content: string) {
  return (
    title +
    title +
    '<link rel="canonical" href="' +
    url +
    '"><div class="county-boxes"><section class="supporters-grid"><div class="grid-columns">' +
    content +
    '</div></section></div>'
  );
}
function card(county: string, person: string, details = person, role = 'County Chair') {
  const headings = '<h4>' + person + ', Chair</h4><h3>' + county + ' County</h3>';
  return (
    '<a class="supporters-item has-popup">' +
    headings +
    '</a><div class="supporter-popup">' +
    headings +
    '<div class="popup-stuff"><p><em><strong>' +
    role +
    '</strong><br>\n</em>' +
    details +
    '<br>\nIgnored field</p></div></div>'
  );
}
const good = card('Fixture', 'Alex Example');
const row = {
  unit_name: 'Fixture County Democratic Party',
  unit_kind: null,
  office_title: 'Chair',
  seat: null,
  read_on: day,
  directory: key,
  source_url: url,
};
const unit = {
  state: 'SC',
  kind: 'party',
  source_key: 'party:SC:45001:democratic',
  name: row.unit_name,
} as const;
describe('South Carolina Democratic county chairs', () => {
  it('checks the popup copy without duplicating the chair or collecting contacts', () => {
    const read = parseSouthCarolinaDemocraticChairs(
      page(
        good +
          card('Second', 'Lee Sample', 'NAME: Lee Sample', 'Chair') +
          card('Third', 'Pat "Sam" Fixture', 'Pat “Sam” Fixture') +
          card('Fourth', 'Pat “O’Brien” Fixture, Jr.', 'Pat "O\'Brien" Fixture, Jr.') +
          card('Fifth', 'Pat ‘Sam’ Fixture', "Name: Pat 'Sam' Fixture"),
      ),
      day,
    );
    if (read.kind !== 'ok') throw Error('unread fixture');
    expect(read.rows).toHaveLength(5);
    expect(read.rows[0]).toMatchObject({
      unit: { kind: null, state: 'SC', name: row.unit_name, county: 'Fixture County' },
      holder: { full: 'Alex Example', last: 'Example' },
      officeTitle: 'Chair',
      quote: 'Alex Example, Chair Fixture County',
      termStart: null,
      termEnd: null,
      selection: null,
      party: null,
      sourceUrl: url,
    });
    expect(JSON.stringify(read)).not.toContain('Ignored field');
  });
  it('skips disputed or unclear positions without inferring vacancies', () => {
    const read = parseSouthCarolinaDemocraticChairs(
      page(
        good +
          card('Other', 'Robin Example', 'Taylor Example') +
          card('Third', 'Vacant Position') +
          card('Fourth', 'Lee Sample', 'Lee Sample', 'State Committee Member') +
          card('Fifth', 'Interim Alex Sample') +
          card('Sixth', 'Alex Example and Lee Sample') +
          card('Seventh', 'Alex Example, Lee Sample'),
      ),
      day,
    );
    if (read.kind !== 'ok') throw Error('unread fixture');
    expect(read.counts).toMatchObject({ rows: 1, holders: 1, unread: 6 });
  });
  it('reads several grid sections and continues reading into January 2027', () => {
    const html = page(good + '</div><div class="grid-columns">' + card('Other', 'Lee Example'));
    const read = parseSouthCarolinaDemocraticChairs(html, '2026-12-31');
    if (read.kind !== 'ok') throw Error('unread fixture');
    expect(read.rows).toHaveLength(2);
    const jan1 = parseSouthCarolinaDemocraticChairs(html, '2027-01-01');
    if (jan1.kind !== 'ok') throw Error('unread jan1 fixture');
    expect(jan1.rows).toHaveLength(2);
    expect(parseSouthCarolinaDemocraticChairs(html, '2026-12-16').kind).toBe('format');
  });
  it('rejects duplicate counties, altered copies, foreign pages and missing roles', () => {
    const html = page(good);
    for (const bad of [
      page(good + card('Fixture', 'Alex Sample')),
      html.replace('Alex Example', 'Pat Sample'),
      html.replace('Fixture County', 'First County'),
      html.replace('Alex Example', 'Alex Example<br>Lee Sample'),
      html.replace('County Parties', 'Other'),
      html.replace(url, url + 'archive/'),
      html.replaceAll(', Chair', ', Member'),
      page(''),
    ]) {
      expect(parseSouthCarolinaDemocraticChairs(bad, day).kind).toBe('format');
    }
  });
  it('resolves only a unique county party, never another office or stale stored read', () => {
    expect(southCarolinaChairUnit(row, [unit], day)).toBe(unit.source_key);
    expect(southCarolinaChairUnit(row, [unit, unit], day)).toBeNull();
    for (const candidate of [
      { ...unit, kind: 'county' },
      { ...unit, name: 'Other County Democratic Party' },
      { ...unit, state: 'WA' },
      { ...unit, source_key: 'party:SC:45001:republican' },
      { ...unit, source_key: 'party:SC:53011:democratic' },
    ] as const) {
      expect(southCarolinaChairUnit(row, [candidate], day)).toBeNull();
    }
    for (const overrides of [
      { office_title: 'State Committee Member' },
      { directory: 'other' },
      { source_url: url + 'archive/' },
      { unit_kind: 'county' },
      { seat: '1' },
      { read_on: '2026-12-18' },
      { read_on: '2026-12-16' },
    ]) {
      expect(southCarolinaChairUnit({ ...row, ...overrides }, [unit], day)).toBeNull();
    }
    expect(southCarolinaChairUnit(row, [unit], '2026-12-25')).toBeNull();
    expect(southCarolinaChairUnit({ ...row, read_on: '2026-12-31' }, [unit], '2027-01-01')).toBe(
      unit.source_key,
    );
    expect(southCarolinaChairUnit({ ...row, read_on: '2027-01-05' }, [unit], '2027-01-10')).toBe(
      unit.source_key,
    );
    expect(
      southCarolinaChairUnit({ ...row, read_on: '2026-12-31' }, [unit], '2027-01-08'),
    ).toBeNull();
    expect(southCarolinaChairOfficeTitle(unit.name, 'Chair')).toBe(unit.name + ' Chairman');
    expect(southCarolinaChairOfficeTitle(unit.name, 'State Committee Member')).toBeNull();
    expect(southCarolinaChairOfficeTitle('Fixture County Republican Party', 'Chair')).toBeNull();
  });
  it('reads one page, keeps fetching in January 2027, and stops on refusal', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, { [url]: { kind: 'challenge', status: 403 } });
    const run = (date: string) =>
      readSouthCarolinaDemocraticChairs(
        fixtureContext({ bucket, fetcher, now: new Date(date + 'T12:00:00Z') }),
      );
    expect((await run(day)).kind).toBe('refused');
    expect((await run('2027-01-01')).kind).toBe('refused');
    expect((await run('2026-12-16')).kind).toBe('not_found');
    expect(fetcher.requests.map((r) => r.url)).toEqual([url, url]);
  });
});

it('matches a fresh listing to only the named role on a single seat', () => {
  const inputDay = '2026-12-17';
  const read = parseSouthCarolinaDemocraticChairs(page(good + card('Second', 'Lee Sample')), day);
  if (read.kind !== 'ok' || !read.rows[0]) throw Error('Unread office');
  const saved = directoryHolderOf(read.rows[0]);
  if (!saved) throw Error('Missing holder');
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
  const other = { ...office, slug: 'other-office' };
  const title = 'Fixture County Democratic Party Chairman';
  const records = new Map([
    [office.slug, { title, placeholder: false }],
    [
      other.slug,
      { title: 'Fixture County Democratic Party State Committee Member', placeholder: false },
    ],
  ]);
  const input = {
    units: [jurisdiction],
    rows: [saved],
    offices: [other, office],
    records,
    checkedAt: inputDay + 'T00:00:00Z',
    today: inputDay,
  };
  expect(placeDirectoryRows(input).holdings.map((h) => h.officeKey)).toEqual([office.slug]);
  expect(placeDirectoryRows({ ...input, today: '2026-12-26' }).holdings).toEqual([]);
  expect(
    placeDirectoryRows({ ...input, units: [{ ...jurisdiction, state: 'WI' }] }).holdings,
  ).toEqual([]);
  expect(placeDirectoryRows({ ...input, offices: [{ ...office, seats: 2 }] }).holdings).toEqual([]);
  expect(placeDirectoryRows({ ...input, records: new Map() }).holdings).toEqual([]);
  records.set(office.slug, { title, placeholder: true });
  expect(placeDirectoryRows(input).holdings).toEqual([]);
  records.set(office.slug, { title, placeholder: false });
  records.set(other.slug, { title, placeholder: false });
  expect(placeDirectoryRows(input).holdings).toEqual([]);
});
