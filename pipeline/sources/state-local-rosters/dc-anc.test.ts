import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import type { RunContext } from '../../lib/runner.ts';
import { describe, expect, it } from 'vitest';
import { ancProfiles, ancTitle, readAncDirectory, readAncProfile } from './dc-anc.ts';

const today = '2026-12-18';
const title = 'Advisory Neighborhood Commissioner, Single Member District ';
type Profile = (typeof ancProfiles)[number];

function profile(id: string): Profile {
  const found = ancProfiles.find((p) => p.id === id);
  if (!found) throw new Error('Missing test profile ' + id);
  return found;
}

function fixtureName(index: number): string {
  return 'Rowan Sample' + String.fromCharCode(97 + index);
}

function roster(heading: string, seats: readonly string[], names: readonly string[] = []): string {
  const rows = seats.map((seat, index) => {
    const name = names[index] ?? fixtureName(index);
    const label =
      index % 2 === 0 ? '<a href="mailto:link-only@example.invalid">' + name + '</a>' : name;
    return (
      '<tr><td>' +
      seat +
      '</td><td>' +
      label +
      '</td><td>private-cell@example.invalid</td><td>PHONE-MARKER</td><td>POSITION-MARKER</td></tr>'
    );
  });
  return (
    '<h1>ANC ' +
    heading +
    '</h1><table><thead><tr><th>SMD</th><th>Name</th>' +
    '<th>Other</th><th>Details</th><th>Position</th></tr></thead><tbody>' +
    rows.join('') +
    '</tbody></table>'
  );
}

describe('DC Advisory Neighborhood Commissioners', () => {
  it('covers exactly 46 lowercase profile IDs and 345 distinct single-member districts', () => {
    const ids = ancProfiles.map((p) => p.id);
    expect(ids).toHaveLength(46);
    expect(new Set(ids).size).toBe(46);
    for (const id of ids) expect(id).toMatch(/^(?:[1-8][a-g]|34g|68f)$/u);
    const seats = ancProfiles.flatMap((p) => p.seats);
    expect(seats).toHaveLength(345);
    expect(new Set(seats).size).toBe(345);
    for (const seat of ['1A10', '4B10', '7D10', '3G01', '6/8F01']) {
      expect(seats).toContain(seat);
      expect(ancTitle(seat)).toBe(title + seat);
    }
    expect(seats).not.toContain('3/4G01');
    expect(seats).not.toContain('6F01');
  });

  it.each([
    ['1a', '1A', '1A', 10],
    ['34g', '3/4G', '3G', 7],
    ['68f', '6/8F', '6/8F', 5],
    ['4b', '4B', '4B', 10],
    ['7d', '7D', '7D', 10],
  ] as const)('grounds each seat in its own row on profile %s', (id, heading, prefix, count) => {
    const p = profile(id);
    const seats = Array.from({ length: count }, (_, i) => prefix + String(i + 1).padStart(2, '0'));
    expect([...p.seats].sort()).toEqual(seats);
    const rows = readAncProfile(roster(heading, seats), p, today);
    expect(rows).toHaveLength(count);
    for (const [i, seat] of seats.entries()) {
      const row = rows?.find((r) => r.seat === seat);
      expect(row).toMatchObject({
        seat,
        officeTitle: title + seat,
        holder: { full: fixtureName(i) },
        sourceUrl: 'https://oanc.dc.gov/anc-profile/anc-' + id,
        readOn: today,
      });
      expect(row?.quote).toContain(seat);
      expect(row?.quote).toContain(fixtureName(i));
    }
    expect(JSON.stringify(rows)).not.toMatch(
      /mailto:|@|example\.invalid|private-cell|link-only|PHONE-MARKER|POSITION-MARKER/iu,
    );
  });

  it('withholds both copies of a repeated name, vacant seats and unsafe names without losing other rows', () => {
    const p = profile('1a');
    const html = roster('1A', p.seats, [
      'Taylor Fixture',
      'Vacant',
      'Invalid 123',
      'Taylor Fixture',
      'unsafe@example.invalid',
    ]);
    const rows = readAncProfile(html, p, today);
    expect(rows?.map((row) => row.seat).sort()).toEqual([...p.seats.slice(5)].sort());
    expect(JSON.stringify(rows)).not.toMatch(/Taylor Fixture|Vacant|Invalid 123|unsafe@/iu);
  });

  it('recognizes labelled data cells in the header of the ANC 5F profile', () => {
    const p = profile('5f');
    const html = roster('5F', p.seats).replaceAll('<th>', '<td>').replaceAll('</th>', '</td>');
    expect(readAncProfile(html, p, today)).toHaveLength(p.seats.length);
  });

  it('rejects wrong headings, a missing table, column changes and malformed seat sets', () => {
    const p = profile('1a');
    const html = roster('1A', p.seats);
    for (const changed of [
      html.replace('ANC 1A', 'ANC 1B'),
      html.replace('<h1>ANC 1A</h1>', ''),
      '<h1>ANC 1A</h1>',
      html.replace('<th>SMD</th>', '<th>Ward</th>'),
      html.replace('<th>Name</th>', '<th>Candidate</th>'),
      html.replace('<th>Other</th>', ''),
      html.replace('<td>PHONE-MARKER</td>', ''),
      roster('1A', p.seats.slice(1)),
      roster('1A', [...p.seats, '1A01']),
      html.replace('1A02', '1A01'),
      html.replace('1A02', '1B02'),
      html.replace('1A10', '1A11'),
      html.replace('1A01', '1A1'),
    ]) {
      expect(readAncProfile(changed, p, today)).toBeNull();
    }
  });

  it('does not reinterpret cross-ward district numbers as ordinary labels', () => {
    const p = profile('68f');
    const html = roster('6/8F', p.seats);
    expect(readAncProfile(html.replace('6/8F01', '6F01'), p, today)).toBeNull();
    expect(readAncProfile(html.replace('6/8F01', '8F01'), p, today)).toBeNull();
    expect(readAncProfile(roster('3/4G', profile('34g').seats), p, today)).toBeNull();
  });

  it('stops at the term boundary even when the HTML is unchanged', () => {
    const p = profile('1a');
    const html = roster('1A', p.seats);
    expect(readAncProfile(html, p, '2026-12-31')).toHaveLength(10);
    expect(readAncProfile(html, p, '2027-01-01')).toHaveLength(10);
    expect(readAncProfile(html, p, '2027-01-02')).toBeNull();
  });
  it('requires an exact district, date, source, city and single-seat record even for cached rows', () => {
    const p = profile('1a');
    const raw = readAncProfile(roster('1A', p.seats), p, today)?.[0];
    const row = raw && directoryHolderOf(raw);
    if (!row) throw Error('invalid fixture');
    const office = {
      slug: 'anc-seat',
      jurisdictionKey: 'census:124214',
      officeTypeId: 'city-council',
      seats: 1,
      label: null,
    };
    const record = {
      title: 'Advisory Neighborhood Commissioner, Single Member District 1A01',
      placeholder: false,
    };
    const unit = {
      source_key: office.jurisdictionKey,
      state: 'DC',
      kind: 'city' as const,
      name: 'Washington city',
      website: null,
      census_id: '124214',
      parent_key: null,
      population: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: true,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    };
    const input = {
      rows: [row],
      offices: [office],
      records: new Map([[office.slug, record]]),
      units: [unit],
      today,
      checkedAt: today + 'T12:00:00.000Z',
    };
    expect(placeDirectoryRows(input).holdings).toMatchObject([
      { officeKey: 'anc-seat', seatLabel: '1A01' },
    ]);
    for (const changed of [
      { ...input, rows: [{ ...row, seat: '1B01' }] },
      { ...input, offices: [{ ...office, officeTypeId: 'county-commission' }] },
      {
        ...input,
        offices: [office, { ...office, slug: 'duplicate' }],
        records: new Map([
          [office.slug, record],
          ['duplicate', record],
        ]),
      },
      {
        ...input,
        units: [{ ...unit, source_key: 'census:999999' }],
        offices: [{ ...office, jurisdictionKey: 'census:999999' }],
      },
      { ...input, today: '2026-12-17' },
      { ...input, rows: [{ ...row, source_url: 'https://example.gov/' }] },
      { ...input, units: [{ ...unit, state: 'IL' }] },
      { ...input, records: new Map([[office.slug, { ...record, title: 'Other' }]]) },
      { ...input, records: new Map([[office.slug, { ...record, placeholder: true }]]) },
      { ...input, offices: [{ ...office, seats: 2 }] },
      { ...input, today: '2026-12-26' },
      { ...input, today: '2027-01-04', rows: [{ ...row, read_on: '2027-01-03' }] },
    ])
      expect(placeDirectoryRows(changed).holdings).toHaveLength(0);

    // Past 1 January, saved rows read during the 2025-2026 term stay held cleanly (even when
    // read more than 7 days before 1 January) until the incoming term's roster arrives.
    const heldAfterJan1 = placeDirectoryRows({
      ...input,
      today: '2027-01-05',
      checkedAt: '2027-01-05T12:00:00.000Z',
    });
    expect(heldAfterJan1.holdings).toHaveLength(1);
    expect(heldAfterJan1.holdings[0]).toMatchObject({
      officeKey: 'anc-seat',
      seatLabel: '1A01',
      termEndedOn: '2027-01-01',
    });
  });

  it('strips trailing Chairperson / Vice Chairperson roles and defers instead of returning not_found after 1 January', async () => {
    const p = profile('1a');
    const html = roster('1A', p.seats, [
      'Avery Sample Chairperson',
      'Jordan Fixture Vice Chairperson',
    ]);
    const rows = readAncProfile(html, p, today);
    expect(rows?.find((r) => r.seat === '1A01')).toMatchObject({
      holder: { full: 'Avery Sample', first: 'Avery', last: 'Sample' },
      role: 'Chairperson',
    });
    expect(rows?.find((r) => r.seat === '1A02')).toMatchObject({
      holder: { full: 'Jordan Fixture', first: 'Jordan', last: 'Fixture' },
      role: 'Vice Chairperson',
    });

    const ctx = { today: '2027-01-02' } as RunContext;
    const read = await readAncDirectory(ctx);
    expect(read).toEqual({ kind: 'deferred', directory: 'dc-oanc' });
  });
});
