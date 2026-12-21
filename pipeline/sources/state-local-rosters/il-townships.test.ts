import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { parseAdamsTownships } from './il-townships.ts';

const today = '2026-12-21';
const people = ['Taylor Sample', 'River Example', 'Terry Fixture', 'Quinn Test'];
function html(title: string, names: string[]) {
  return (
    '<h1>' +
    title +
    '</h1><table><tr><th>Township</th><th>Name</th><th>Address</th><th>Phone</th><th>Term Ends</th></tr>' +
    names
      .map(
        (n) =>
          '<tr><td>FIXTURE</td><td>' +
          n +
          '</td><td>private address</td><td>private phone</td><td>2029</td></tr>',
      )
      .join('') +
    '</table>'
  );
}
function rows(title = 'Trustees', names = people) {
  return (parseAdamsTownships(html(title, names), title, today)?.rows ?? [])
    .map(directoryHolderOf)
    .filter((r) => r !== null);
}
function fixture(fips = '17001') {
  const u = jurisdiction('census:999999', {
    name: 'Fixture township',
    kind: 'township',
    state: 'IL',
    census_active: true,
  });
  const records = ['Board of Trustees', 'Supervisor', 'Clerk', 'Highway Commissioner'].map(
    (label, i) =>
      office('il-fixture-' + String(i), {
        title: u.name + ' ' + label,
        jurisdiction_key: u.source_key,
        district_key: 'tiger:cousub:' + fips + '00001',
        office_type_id: i < 2 ? 'township-board' : 'township-officer',
        seats: i === 0 ? 4 : 1,
      }),
  );
  const refs = records.map((r, i) =>
    officeRef(r.slug, {
      county_geoid: fips,
      jurisdiction_key: u.source_key,
      jurisdiction_kind: 'township',
      office_type_id: r.office_type_id,
      district_key: r.district_key,
      seats: r.seats,
      template_seats: r.seats,
      schedule: 'il_township',
      term_years: 4,
      template_key:
        ['township-trustees', 'township-supervisor', 'township-clerk', 'highway-commissioner'][i] ??
        null,
    }),
  );
  return {
    rows: rows(),
    units: [u],
    records: new Map(records.map((r) => [r.slug, r])),
    refs,
    offices: records.map(bodyOfficeOf),
    today,
    checkedAt: today + 'T03:00:00.000Z',
  };
}
describe('Illinois township registers', () => {
  it('maps the four trustees together and the single officers separately, keeping only public facts and stated years', () => {
    const f = fixture();
    f.rows.push(
      ...rows('Supervisors', ['Rory Tester']),
      ...rows('Clerks', ['Alex Fixture']),
      ...rows('Highway Commissioners', ['Sam Sample']),
    );
    expect(JSON.stringify(f.rows)).not.toContain('private');
    const placed = placeDirectoryRows(f);
    expect(placed.holdings.map((h) => h.officeKey).sort()).toEqual([
      'il-fixture-0',
      'il-fixture-0',
      'il-fixture-0',
      'il-fixture-0',
      'il-fixture-1',
      'il-fixture-2',
      'il-fixture-3',
    ]);
    expect(
      placed.holdings.every((h) => !h.since && !h.termEnd && h.proof.quote.endsWith('2029')),
    ).toBe(true);
  });
  it('rejects amended table shapes, incomplete groups, dated-out entries and assessors', () => {
    const page = html('Trustees', people);
    for (const changed of [
      page.replace('Name', 'Address'),
      page.replace('2029', '2025'),
      page.replace('Taylor Sample', 'Vacant Seat'),
      page.replace('Taylor Sample', 'Acting Officer'),
      page.replace('Trustees', 'Clerks'),
    ]) {
      expect(parseAdamsTownships(changed, 'Trustees', today)?.rows ?? []).toHaveLength(0);
    }
    expect(rows('Trustees', people.slice(1))).toHaveLength(0);
    expect(rows('Assessors', ['Rory Tester'])).toHaveLength(0);
    expect(parseAdamsTownships(page, 'Trustees', '2029-01-01')).toBeNull();
  });
  it('holds ambiguous townships, duplicate names, split seats and stale or inconsistent proofs without fallback', () => {
    const f = fixture();
    for (const change of [
      { rows: rows('Trustees', ['River Example', ...people.slice(1)]) },
      { rows: [...f.rows, ...rows('Supervisors', ['Taylor Sample'])] },
      { rows: f.rows.slice(1) },
      { outcomes: { 'il-17001-townships': 'refused' } },
      { checkedAt: '2026-12-22T03:00:00.000Z' },
      { rows: f.rows.map((r) => ({ ...r, seat: '1' })) },
      { rows: f.rows.map((r) => ({ ...r, quote: r.quote + ' extra' })) },
      { rows: f.rows.map((r) => ({ ...r, source_url: 'https://example.invalid/' })) },
      { today: '2026-12-29' },
      { today: '2026-12-20' },
      { refs: f.refs.concat(f.refs) },
      { refs: f.refs.map((r) => ({ ...r, stagger_group: 'A' })) },
      { refs: f.refs.map((r) => ({ ...r, seats: 1 })) },
      { refs: f.refs.map((r) => ({ ...r, county_geoid: '17167' })) },
      { records: new Map([...f.records].map(([k, r]) => [k, { ...r, placeholder: true }])) },
      { units: f.units.map((u) => ({ ...u, census_active: false })) },
    ])
      expect(placeDirectoryRows({ ...f, ...change }).holdings).toHaveLength(0);
    expect(placeDirectoryRows(fixture('17167')).holdings).toHaveLength(0);
  });
});
