import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import type { PdfItem } from './va.ts';
import { VA_CIRCUIT, parseVaCircuit, vaCircuitFact } from './va-circuit.ts';

const today = '2026-12-20',
  checkedAt = today + 'T20:30:00.000Z';
const heading = 'Circuit Courts Directory',
  stamp = '12/20/2026 02:00 PM',
  name = 'Taylor Example';
const court = 'Accomack Circuit Court',
  line = 'Hon. Taylor Example, Clerk';
const cell = (x: number, y: number, str: string): PdfItem => ({ x, y, str, width: 90 });
function directory(label = court, person = line, when = stamp) {
  return Array.from({ length: 42 }, (_, i) => {
    const page = [
      cell(328, 586, heading),
      cell(38, 565, 'COURT/DISTRICT/ADDRESS'),
      cell(297, 565, 'JUDGE(S)'),
      cell(538, 565, 'CLERK/CONTACT INFORMATION'),
      cell(58, 24, 'Office of the Executive Secretary'),
      cell(575, 24, when),
      cell(i < 9 ? 331 : 328, 24, 'Page ' + String(i + 1) + ' of 42'),
    ];
    for (let j = 0; j < 3; j++) {
      const index = i * 3 + j;
      if (index >= 120) break;
      const y = 520 - 120 * j;
      page.push(
        cell(38, y, index === 0 ? label : 'Sample ' + String(index) + ' Circuit Court'),
        cell(297, y, 'Hon. Wrong Judge'),
        cell(538, y, index === 0 ? person : 'Vacant'),
        cell(538, y - 12, 'contact@example.org'),
      );
    }
    return page;
  });
}
function fixture(city: boolean, when = stamp) {
  const kind = city ? 'city' : 'county';
  const u = jurisdiction('census:123456', {
    kind,
    state: 'VA',
    name: city ? 'Chesapeake city' : 'Accomack County',
    census_active: true,
  });
  const o = office('va-sample', {
    jurisdiction_key: u.source_key,
    title: u.name + ' Clerk of the Circuit Court',
    district_key: city ? 'tiger:place:5116000' : 'tiger:county:51001',
    office_type_id: 'county-row-other',
    seats: 1,
  });
  const ref = officeRef(o.slug, {
    jurisdiction_key: u.source_key,
    jurisdiction_kind: kind,
    county_geoid: city ? '51550' : '51001',
    district_key: o.district_key,
    template_key: u.kind + '-clerk-of-circuit-court',
    office_type_id: 'county-row-other',
    seats: 1,
  });
  const data = parseVaCircuit(
    directory(city ? 'Chesapeake Circuit Court' : court, line, when),
    today,
  );
  if (data.kind !== 'ok' || data.rows.length !== 1 || !data.rows[0])
    throw Error('Fixture not parsed');
  const r = directoryHolderOf(data.rows[0]);
  if (!r) throw Error('Fixture not stored');
  const input = {
    today,
    checkedAt,
    rows: [r],
    records: new Map([[o.slug, o]]),
    offices: [bodyOfficeOf(o)],
    refs: [ref],
    units: [u],
  };
  return { input, r, u, o, ref };
}
describe('Virginia circuit court clerk directory', () => {
  it('binds just the named clerk to a separate city or county without contact or judge data', async () => {
    const sources = await loadSources();
    expect(sources.find((s) => s.id === VA_CIRCUIT.key)).toMatchObject({
      state: 'VA',
      url: VA_CIRCUIT.url,
      cadence: 'weekly',
    });
    for (const city of [false, true]) {
      const { input, r } = fixture(city);
      const data = placeDirectoryRows(input);
      expect(data.holdings).toHaveLength(1);
      expect(data.holdings[0]).toMatchObject({
        name,
        officeKey: 'va-sample',
        since: null,
        termEnd: null,
        proof: {
          checked_at: checkedAt,
          source_url: VA_CIRCUIT.url,
          quote: [heading, stamp, city ? 'Chesapeake Circuit Court' : court, line].join(' … '),
        },
      });
      expect(data.holdings[0]?.rosterParty).toBeUndefined();
      expect(r.as_of).toBe(today);
      expect(JSON.stringify([r, data])).not.toMatch(/@example|Wrong Judge/);
    }
  });
  it('rejects shared circuits, unwarranted titles, invalid and stale reports', () => {
    for (const label of [
      'Fairfax',
      'Prince William',
      'York/Poquoson',
      'Richmond',
      'Rockingham',
      'Roanoke',
      'Williamsburg/James City',
      'Arlington',
      'Accomack General District',
    ])
      expect(vaCircuitFact([heading, stamp, label + ' Circuit Court', line], today)).toBeNull();
    for (const invalid of [
      'Hon. Taylor Example, Judge',
      'Hon. Taylor Example, Deputy Clerk',
      'Hon. Interim Taylor, Clerk',
      'Vacant',
      'Hon. contact@example.org, Clerk',
    ])
      expect(vaCircuitFact([heading, stamp, court, invalid], today)).toBeNull();
    for (const invalid of [
      '12/12/2026 02:00 PM',
      '12/21/2026 02:00 PM',
      '2/29/2026 02:00 PM',
      'Yesterday',
    ])
      expect(vaCircuitFact([heading, invalid, court, line], today)).toBeNull();
    expect(
      vaCircuitFact([heading, stamp, 'Roanoke City Circuit Court', line], today)?.row.unit.kind,
    ).toBe('city');
    expect(
      vaCircuitFact([heading, stamp, 'Roanoke County Circuit Court', line], today)?.row.unit.kind,
    ).toBe('county');
  });
  it('requires exact baselines, unique names and courts and matching page footers', () => {
    for (const update of [
      cell(538, 520, 'Hon. Another Sample, Clerk'),
      cell(38, 400, court),
      cell(575, 24, '12/19/2026 02:00 PM'),
      cell(538, 565, 'PHONE'),
    ]) {
      const pages = directory();
      pages[0]?.push(update);
      expect(parseVaCircuit(pages, today).kind).toBe('format');
    }
    const old = directory(court, line, '12/19/2026 02:00 PM'),
      pages = directory();
    expect(parseVaCircuit(pages.slice(0, -1), today).kind).toBe('format');
    expect(parseVaCircuit([...pages.slice(0, 1), ...old.slice(1)], today).kind).toBe('format');
    const first = pages[0];
    if (!first) throw Error('Missing first page');
    pages[0] = first.map((c) =>
      c.x === 38 && c.y === 400
        ? cell(38, 400, 'Albemarle Circuit Court')
        : c.x === 538 && c.y === 400
          ? cell(538, 400, line)
          : c,
    );
    expect(parseVaCircuit(pages, today).kind).toBe('format');
    pages[0] = first.map((c) => (c.str === line ? cell(538, 519, line) : c));
    expect(parseVaCircuit(pages, today).kind).toBe('format');
  });
  it('checks the exact county-equivalent and place codes, evidence and original publication date on replay', () => {
    for (const city of [false, true]) {
      const { input, r, u, ref, o } = fixture(city, '12/15/2026 02:00 PM');
      for (const override of [
        { today: '2026-12-23' },
        { rows: [r, r] },
        { units: [u, u] },
        { refs: [ref, ref] },
        { outcomes: { [r.directory]: 'refused' } as const },
        ...[
          { county_geoid: '51003' },
          { district_key: 'tiger:county:51550' },
          { template_key: 'clerk' },
          { office_type_id: 'county-clerk' },
          { seats: 2 },
        ].map((p) => ({ refs: [{ ...ref, ...p }] })),
        ...[
          { term_end: '2031' },
          { as_of: today },
          { office_title: 'District Clerk' },
          { source_url: 'https://example.org/' },
          { name: 'Taylor Person' },
          { roster_party: 'democratic' as const },
        ].map((p) => ({ rows: [{ ...r, ...p }] })),
        { records: new Map([[o.slug, { ...o, placeholder: true }]]) },
      ])
        expect(placeDirectoryRows({ ...input, ...override }).holdings).toEqual([]);
    }
  });
});
