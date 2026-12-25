import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import type { PdfItem } from './va.ts';
import { VA_SHERIFFS, vaSheriffFact, parseVaSheriffs } from './va-sheriffs.ts';
const today = '2026-12-20',
  checkedAt = today + 'T21:00:00.000Z';
const name = 'Taylor Example',
  area = 'Amelia County',
  stamp = '03/15/2015';
const file =
  'https://vasheriff.org/wp-content/themes/vsavsi/sheriffs-directory/uploads/sheriffs-directory-2026-12-18.pdf';
const cell = (x: number, y: number, str: string): PdfItem => ({ x, y, str, width: 100 });
function html(label = area, line = name + ' (D)') {
  const card =
    '<article><h3>' +
    label +
    '</h3><p><strong>' +
    line +
    '</strong><br>contact@example.org<br>Took office: ' +
    stamp +
    '</p></article>';
  return (
    '<a href="' +
    file +
    '">Directory</a><main>' +
    card +
    '<article><h3>Regional Authority</h3></article>'.repeat(129) +
    '</main>'
  );
}
function pdf(label = area, line = name + ' (D)') {
  return [
    [
      cell(181, 662, "Virginia Sheriffs' Association Directory"),
      cell(26, 543, label),
      cell(26, 535, line),
      cell(26, 513, 'Private'),
      cell(26, 506, stamp),
    ],
    [],
    [],
    [],
  ];
}
function fixture(city: boolean, marker = 'D') {
  const u = jurisdiction('census:123456', {
    kind: city ? 'city' : 'county',
    state: 'VA',
    name: city ? 'Chesapeake city' : 'Amelia County',
    census_active: true,
  });
  const o = office('va-sample', {
    jurisdiction_key: u.source_key,
    title: u.name + ' Sheriff',
    district_key: city ? 'tiger:place:5116000' : 'tiger:county:51007',
    office_type_id: 'sheriff',
    seats: 1,
    partisan: true,
  });
  const ref = officeRef(o.slug, {
    jurisdiction_key: u.source_key,
    jurisdiction_kind: city ? 'city' : 'county',
    county_geoid: city ? '51550' : '51007',
    district_key: o.district_key,
    template_key: u.kind + '-sheriff',
    office_type_id: 'sheriff',
    seats: 1,
  });
  const label = city ? 'Chesapeake' : 'Amelia County';
  const line = name + ' (' + marker + ')';
  const data = parseVaSheriffs(html(label, line), pdf(label, line), today);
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
    outcomes: { [VA_SHERIFFS.key]: 'ok' } as const,
  };
  return { input, r, u, o, ref };
}
describe('Virginia sheriff office directory', () => {
  it('retains an explicit party only for an eligible current sheriff and never infers the present term', async () => {
    expect((await loadSources()).find((s) => s.id === VA_SHERIFFS.key)).toMatchObject({
      state: 'VA',
      url: VA_SHERIFFS.url,
      cadence: 'weekly',
    });
    for (const [marker, party] of [
      ['D', 'democratic'],
      ['R', 'republican'],
      ['I', undefined],
    ] as const) {
      for (const city of [false, true]) {
        const { input, r, o } = fixture(city, marker);
        const data = placeDirectoryRows(input);
        expect(data.holdings).toHaveLength(1);
        expect(data.holdings[0]).toMatchObject({
          name,
          officeKey: 'va-sample',
          since: null,
          termEnd: null,
          proof: {
            source_url: VA_SHERIFFS.url,
            checked_at: checkedAt,
            quote: [
              file,
              city ? 'Chesapeake' : area,
              name + ' (' + marker + ')',
              'Took office: ' + stamp,
            ].join(' … '),
          },
        });
        expect(data.holdings[0]?.rosterParty).toBe(party);
        expect(r.as_of).toBe('2026-12-18');
        expect(JSON.stringify([data, r])).not.toMatch(/@example|Private/);
        expect(
          placeDirectoryRows({ ...input, outcomes: {} }).holdings[0]?.rosterParty,
        ).toBeUndefined();
        expect(
          placeDirectoryRows({ ...input, records: new Map([[o.slug, { ...o, partisan: false }]]) })
            .holdings[0]?.rosterParty,
        ).toBeUndefined();
      }
    }
  });
  it('blocks different editions, departments, affiliated entities, changed names, markers and shifted cells', () => {
    for (const text of [
      html('Amelia'),
      html('York County/Poquoson'),
      html('Regional Authority'),
      html(area, 'Other Example (D)'),
      html(area, name + ' (R)'),
      html().replace(stamp, '03/15/2016'),
      html().replace('vasheriff.org', 'example.org'),
      html().replace('2026-12-18', '2026-12-22'),
      html().replace('2026-12-18', '2025-12-18'),
      html().replace('Regional Authority', area),
    ])
      expect(parseVaSheriffs(text, pdf(), today).kind).toBe('format');
    const first = pdf()[0];
    if (!first) throw Error('No first page');
    for (const page of [
      [...first, cell(26, 535, 'Other Example (R)')],
      [...first, cell(26, 400, area)],
      first.map((c) => (c.y === 506 ? cell(26, 514, c.str) : c)),
    ])
      expect(parseVaSheriffs(html(), [page, [], [], []], today).kind).toBe('format');
    for (const line of [
      'Acting Taylor Example (D)',
      'Taylor Example (L)',
      'Taylor Example (D) (R)',
      'Vacant Seat (R)',
      'contact@example.org (D)',
    ]) {
      expect(vaSheriffFact([file, area, line, 'Took office: ' + stamp], today)).toBeNull();
    }
    expect(vaSheriffFact([file, area, name + ' (D)', 'Took office: 01/01/2027'], today)).toBeNull();
    expect(
      vaSheriffFact([file, area, name + ' (D)', 'Took office: ' + stamp], '2027-02-23'),
    ).toBeNull();
  });
  it('rejects changed scope, party, date controls and duplicates on a cached read', () => {
    const { input, r, ref } = fixture(false);
    expect(placeDirectoryRows({ ...input, today: '2026-12-28' }).holdings).toHaveLength(1);
    for (const override of [
      { rows: [r, r] },
      { outcomes: { [r.directory]: 'refused' } as const },
      ...[
        { source_url: file },
        { as_of: today },
        { term_start: '2015-03-15' },
        { roster_party: 'republican' as const },
        { quote: r.quote.replace('(D)', '(R)') },
      ].map((p) => ({ rows: [{ ...r, ...p }] })),
      ...[
        { template_key: 'county-clerk-of-circuit-court' },
        { county_geoid: '51003' },
        { seats: 2 },
        { office_type_id: 'county-row-other' },
      ].map((p) => ({ refs: [{ ...ref, ...p }] })),
    ])
      expect(placeDirectoryRows({ ...input, ...override }).holdings).toEqual([]);
  });
});
