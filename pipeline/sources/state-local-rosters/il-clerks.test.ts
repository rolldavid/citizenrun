import { BJurisdictionSchema } from '@citizenrun/shared';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { describe, expect, it } from 'vitest';

import type { RunContext } from '../../lib/runner.ts';
import {
  IL_CIRCUIT_CLERKS,
  illinoisClerkOfficeTitle,
  inIllinoisClerkScope,
  readIllinoisClerkPage,
  readIllinoisCircuitClerks,
} from './il-clerks.ts';
const today = '2026-12-17';
function block(county: string, name: string) {
  return '<strong>' + county + '</strong><br>' + name + '<br>Contact omitted<br>';
}
function page() {
  const entries = Array.from({ length: 98 }, (_, i) =>
    block('Fixture' + String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)), 'Sam Example'),
  ).join('');
  return (
    '<article class="main-content"><h1>Circuit Court Clerks <span>| Illinois Courts</span></h1>' +
    '<p><strong>Outside</strong><br>Wrong Person<br></p><div class="row">' +
    '<div><p>' +
    block('Adams', 'Taylor Example') +
    block('DeWitt', 'Jordan Sample, Jr.') +
    entries +
    '</p></div>' +
    '<div><p>' +
    block('Rock</strong> <strong>Island', 'Casey Example') +
    block('Woodford', 'Pat Sample<i></i>') +
    '</p></div></div></article>'
  );
}

describe('Illinois circuit court clerks', () => {
  it('pairs only the name directly following each county heading and ignores other lines', () => {
    const read = readIllinoisClerkPage(page(), today);
    if (read.kind !== 'ok') throw Error('Missing clerk entries');
    expect(read.counts).toEqual({
      documents: 1,
      rows: 102,
      holders: 102,
      droppedContact: 0,
      unread: 0,
    });
    const rows = read.rows.map(directoryHolderOf);
    expect(rows[0]).toMatchObject({
      unit_name: 'Adams County',
      name: 'Taylor Example',
      office_title: 'Circuit Court Clerk',
      quote: 'Adams Taylor Example',
      source_url: IL_CIRCUIT_CLERKS.url,
    });
    expect(rows[1]).toMatchObject({
      unit_name: 'De Witt County',
      name: 'Jordan Sample, Jr.',
      quote: 'DeWitt Jordan Sample, Jr.',
    });
    expect(rows.at(-2)).toMatchObject({ unit_name: 'Rock Island County', name: 'Casey Example' });
    expect(rows.at(-1)).toMatchObject({ unit_name: 'Woodford County', name: 'Pat Sample' });
    expect(
      read.rows.every(
        (row) =>
          row.unit.state === 'IL' &&
          row.unit.kind === 'county' &&
          row.asOf === null &&
          row.termEnd === null &&
          row.selection === null &&
          !row.quote.includes('Contact'),
      ),
    ).toBe(true);
  });
  it('never substitutes a deputy, contact field or another person for the clerk', () => {
    for (const replacement of [
      '',
      'Taylor Example 555',
      'Taylor Example @invalid',
      'Deputy Taylor Sample',
      'Vacant Office',
      'Casey Example, Taylor Example',
      '<b>Pat Sample</b>',
      '<br>Pat Sample',
    ]) {
      const read = readIllinoisClerkPage(page().replace('Taylor Example', replacement), today);
      if (read.kind !== 'ok') throw Error('Missing remaining clerks');
      expect(read.counts.unread).toBe(1);
      expect(read.rows).toHaveLength(101);
      expect(read.rows.some((r) => r.unit.name === 'Adams County')).toBe(false);
      expect(read.unreadLines).toEqual([]);
    }
    for (const allowed of [
      'Taylor Example, Jr',
      'Taylor Example, Sr',
      'Taylor Example, V',
      'Taylor Example, JR.',
    ]) {
      const read = readIllinoisClerkPage(page().replace('Taylor Example', allowed), today);
      if (read.kind !== 'ok') throw Error('Expected valid suffix clerk');
      expect(read.rows.find((r) => r.unit.name === 'Adams County')?.holder?.full).toBe(allowed);
    }
  });
  it('requires the complete county directory and exact court clerk role', () => {
    for (const bad of [
      page().replace('Circuit Court Clerks', 'County Clerks'),
      page().replace('DeWitt', 'Adams'),
      page().replace('DeWitt', ''),
      page().replace('Woodford', 'Other'),
    ])
      expect(readIllinoisClerkPage(bad, today).kind).toBe('format');
    expect(illinoisClerkOfficeTitle('Adams County', 'Circuit Court Clerk')).toBe(
      'Adams County Clerk of the Circuit Court',
    );
    expect(illinoisClerkOfficeTitle('Adams County', 'County Clerk')).toBeNull();
    expect(illinoisClerkOfficeTitle('Adams', 'Circuit Court Clerk')).toBeNull();
  });
  it('limits placement to fresh county records from the reviewed directory', () => {
    const read = readIllinoisClerkPage(page(), today);
    if (read.kind !== 'ok' || !read.rows[0]) throw Error('Missing entry');
    const row = directoryHolderOf(read.rows[0]);
    if (!row) throw Error('Invalid holder');
    expect(inIllinoisClerkScope(row, today)).toBe(true);
    expect(inIllinoisClerkScope(row, '2026-12-24')).toBe(true);
    expect(inIllinoisClerkScope(row, '2026-12-25')).toBe(false);
    expect(inIllinoisClerkScope(row, '2026-12-16')).toBe(false);
    for (const override of [
      { read_on: '2026-12-16' },
      { read_on: 'unknown' },
      { unit_kind: 'city' },
      { directory: 'other' },
      { source_url: row.source_url + 'other' },
      { office_title: 'County Clerk' },
      { unit_name: 'Macoupin County' },
      { unit_name: 'Randolph County' },
      { unit_name: 'Sangamon County' },
    ])
      expect(inIllinoisClerkScope({ ...row, ...override }, today)).toBe(false);
  });
  it('uses only the reviewed live URL and preserves a fetch refusal', async () => {
    const context = (response: unknown) =>
      ({
        today,
        fetcher: { fetch: () => Promise.resolve(response) },
        bucket: { getBytes: () => Promise.resolve(new TextEncoder().encode(page())) },
      }) as unknown as RunContext;
    const ok = {
      kind: 'ok',
      finalUrl: IL_CIRCUIT_CLERKS.url,
      cacheKey: 'fixture',
      contentType: 'text/html; charset=utf-8',
    };
    expect((await readIllinoisCircuitClerks(context(ok))).kind).toBe('ok');
    expect(
      (await readIllinoisCircuitClerks(context({ ...ok, finalUrl: ok.finalUrl + 'other' }))).kind,
    ).toBe('format');
    expect(
      (await readIllinoisCircuitClerks(context({ kind: 'challenge', status: 403 }))).kind,
    ).toBe('refused');
  });
});

it('matches a fresh listing to only the named role on a single seat', () => {
  const inputDay = '2026-12-17';
  const read = readIllinoisClerkPage(page(), today);
  if (read.kind !== 'ok' || !read.rows[0]) throw Error('Unread office');
  const saved = directoryHolderOf(read.rows[0]);
  if (!saved) throw Error('Missing holder');
  const jurisdiction = BJurisdictionSchema.parse({
    state: 'IL',
    kind: 'county',
    name: 'Adams County',
    source_key: 'census:990001',
    census_id: '990001',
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
    officeTypeId: 'county-row-other',
    seats: 1,
    label: null,
  };
  const other = { ...office, slug: 'other-office' };
  const title = 'Adams County Clerk of the Circuit Court';
  const records = new Map([
    [office.slug, { title, placeholder: false }],
    [other.slug, { title: 'Adams County Clerk', placeholder: false }],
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
