import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import type { PdfItem } from './va.ts';
import {
  VA_CITY_SHERIFF_TERM_END,
  VA_COUNTY_SHERIFF_TERM_END,
  VA_SHERIFFS,
  vaSheriffFact,
  vaSheriffPeriod,
  parseVaSheriffs,
} from './va-sheriffs.ts';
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
function fixture(city: boolean, marker = 'D', runDay = today, pdfFile = file) {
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
  const pageHtml = html(label, line).replace(file, pdfFile);
  const data = parseVaSheriffs(pageHtml, pdf(label, line), runDay);
  if (data.kind !== 'ok' || data.rows.length !== 1 || !data.rows[0])
    throw Error('Fixture not parsed');
  const r = directoryHolderOf(data.rows[0]);
  if (!r) throw Error('Fixture not stored');
  const runCheckedAt = runDay + 'T21:00:00.000Z';
  const input = {
    today: runDay,
    checkedAt: runCheckedAt,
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
  it('runs past 2027-04-01 without a fixed stop day and enforces per-unit statutory term ends', () => {
    expect(vaSheriffPeriod('2026-12-19')).toBe(false);
    expect(vaSheriffPeriod('2027-04-02')).toBe(true);
    expect(vaSheriffPeriod('2028-04-02')).toBe(true);

    const aprilFile = file.replace('2026-12-18', '2027-03-20');
    for (const city of [false, true]) {
      const april = fixture(city, 'D', '2027-04-02', aprilFile);
      const placed = placeDirectoryRows(april.input).holdings;
      expect(placed).toHaveLength(1);
      expect(placed[0]?.termEndedOn).toBeUndefined();
    }

    // County sheriffs end 2027-12-31 (Va. Code § 24.2-217): a Dec 2027 PDF is held in Jan 2028,
    // while a post-turnover Jan 2028 PDF is immediately current without a hold.
    const dec2027File = file.replace('2026-12-18', '2027-12-18');
    const countyStale = fixture(false, 'D', '2028-01-15', dec2027File);
    const heldCounty = placeDirectoryRows(countyStale.input).holdings;
    expect(heldCounty).toHaveLength(1);
    expect(heldCounty[0]?.termEndedOn).toBe(VA_COUNTY_SHERIFF_TERM_END);

    const jan2028File = file.replace('2026-12-18', '2028-01-10');
    const countyFresh = fixture(false, 'D', '2028-01-15', jan2028File);
    const freshCounty = placeDirectoryRows(countyFresh.input).holdings;
    expect(freshCounty).toHaveLength(1);
    expect(freshCounty[0]?.termEndedOn).toBeUndefined();

    // Independent city sheriffs serve through 2029-12-31, so they stay current in Jan 2028
    // and enter the 60-day hold only after 2029-12-31 unless a 2030 edition arrives.
    const cityIn2028 = fixture(true, 'D', '2028-01-15', dec2027File);
    expect(placeDirectoryRows(cityIn2028.input).holdings[0]?.termEndedOn).toBeUndefined();

    const dec2029File = file.replace('2026-12-18', '2029-12-18');
    const cityStale = fixture(true, 'D', '2030-01-15', dec2029File);
    expect(placeDirectoryRows(cityStale.input).holdings[0]?.termEndedOn).toBe(
      VA_CITY_SHERIFF_TERM_END,
    );

    const jan2030File = file.replace('2026-12-18', '2030-01-10');
    const cityFresh = fixture(true, 'D', '2030-01-15', jan2030File);
    expect(placeDirectoryRows(cityFresh.input).holdings[0]?.termEndedOn).toBeUndefined();
  });
});
