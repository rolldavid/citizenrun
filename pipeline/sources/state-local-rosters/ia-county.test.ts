import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { iowaCountyConflicts } from '../../stages/local/iowa.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { iowaDirectories, parseIowaOfficials } from './ia.ts';
import { countyRule } from './ia-county.ts';

const day = '2026-12-21',
  checkedAt = day + 'T02:30:00Z';
function county(fips = '19001') {
  const found = iowaDirectories.find((d) => d.kind === 'county' && d.fips === fips);
  if (!found) throw Error('missing fixture county');
  return found;
}
const source = county();
function row(person: string, year: number, role = '') {
  return (
    '<div class="offRow"><div class="offInfo"><div class="offName">' +
    (role ? '<b><a href="/">' + role + '</a></b><br>' : '') +
    person +
    (role ? '<span class="officialParty officialPartyD">D</span>' : '') +
    '</div><div class="offContact">Ignored contact</div></div><div class="offTerm">Term Ends: ' +
    String(year) +
    '<a class="termLengthInfo"></a><div class="termLengthDescription">Term Length: 4 Years</div></div></div>'
  );
}
const clerk = row('Robin Sample', 2028, 'Auditor');
const council = [
  'First',
  'Second',
  'Third',
  'Fourth',
  'Fifth',
  'Sixth',
  'Seventh',
  'Eighth',
  'Ninth',
]
  .map((last, i) => row('Alex ' + last, i < 5 ? 2026 : 2028))
  .join('');
function page(officers: string, panel = '', s = source) {
  return (
    '<title>' +
    s.title +
    '</title><h1>Elected Officials County</h1><div class="filterDiv"><h2>Countywide Elected Officials</h2><div class="officialInfo">' +
    officers +
    '</div></div><div class="filterDiv"><h2>' +
    s.county +
    ' County Agricultural Extension</h2>' +
    panel +
    '</div>'
  );
}
function read(html: string, date = day, s = source) {
  const out = parseIowaOfficials(html, s, date);
  if (out.kind !== 'ok') throw Error(out.kind);
  return out.rows.map(directoryHolderOf).filter((r) => r !== null);
}
function fixture(extension = false) {
  const unit = jurisdiction('county:19001', {
    name: 'Adair County',
    kind: 'county',
    state: 'IA',
    census_active: true,
  });
  const target = office(extension ? 'ia-test-council' : 'ia-test-auditor', {
    office_type_id: extension ? 'special-district-other' : 'county-clerk',
    title: unit.name + (extension ? ' Agricultural Extension Council' : ' Auditor'),
    district_key: 'tiger:county:19001',
    jurisdiction_key: unit.source_key,
    seats: extension ? 9 : 1,
  });
  const ref = officeRef(target.slug, {
    template_key: extension ? 'county-agricultural-extension-council' : 'county-auditor',
    county_geoid: source.fips,
    jurisdiction_key: unit.source_key,
    jurisdiction_kind: 'county',
    office_type_id: target.office_type_id,
    district_key: target.district_key,
    seats: target.seats,
  });
  const rows = read(extension ? page('', council) : page(clerk));
  const input = {
    rows,
    checkedAt,
    today: day,
    units: [unit],
    refs: [ref],
    records: new Map([[target.slug, target]]),
    offices: [bodyOfficeOf(target)],
    outcomes: { [source.key]: 'ok' },
    iowaBlocked: new Set<string>(),
  };
  return { input, target, ref };
}
describe('Iowa county officers', () => {
  it('distinguishes each office cycle, including a page already listing new terms', () => {
    const html = page(
      clerk +
        row('Casey Sample', 2028, 'Sheriff') +
        row('Drew Sample', 2026, 'Recorder') +
        row('Jody Sample', 2026, 'Attorney') +
        row('Sky Sample', 2026, 'Treasurer'),
    );
    expect(
      read(page(clerk.replace('<a href="/">Auditor</a>', 'Auditor<a href="/"><i></i></a>'))),
    ).toHaveLength(1);
    expect(read(html).map((r) => r.office_title)).toEqual([
      'Auditor',
      'Sheriff',
      'Recorder',
      'Attorney',
      'Treasurer',
    ]);
    expect(read(html.replaceAll('2026', '2030'))).toHaveLength(2);
    expect(read(html.replaceAll('2026', '2030'), '2027-01-01')).toHaveLength(2);
    expect(read(html.replaceAll('2026', '2030'), '2027-01-02')).toHaveLength(5);
    expect(read(html.replaceAll('2026', '2030'), '2027-01-03')).toHaveLength(5);
    expect(read(html.replaceAll('2026', '2030'), '2027-01-05')).toHaveLength(5);
    expect(read(html.replaceAll('2026', '2030'), '2027-01-08')).toHaveLength(5);
    // Pages that still print 2026 keep their names past Jan 1 until 1 March so stage 9 marks them.
    expect(read(html, '2027-01-01')).toHaveLength(5);
    expect(read(html, '2027-01-02')).toHaveLength(5);
    expect(read(html, '2027-01-05')).toHaveLength(5);
    expect(read(html, '2027-03-01')).toHaveLength(5);
    expect(read(html, '2027-03-02')).toHaveLength(2);
    expect(read(page(clerk.replace('2028', '2026')))).toEqual([]);
    expect(countyRule(source, 'Auditor', '2028', '2026-02-30')).toBeNull();
  });
  it('keeps county boards printing 2026 through 1 March and accepts 2030 starting January 2', () => {
    expect(read(page('', council), '2027-01-01')).toHaveLength(9);
    expect(read(page('', council), '2027-01-02')).toHaveLength(9);
    expect(read(page('', council), '2027-01-05')).toHaveLength(9);
    expect(read(page('', council), '2027-03-01')).toHaveLength(9);
    expect(read(page('', council), '2027-03-02')).toEqual([]);
    const newCouncil = council.replaceAll('2026', '2030');
    const jan1 = read(page('', newCouncil), '2027-01-01');
    const jan2 = read(page('', newCouncil), '2027-01-02');
    const jan3 = read(page('', newCouncil), '2027-01-03');
    const jan5 = read(page('', newCouncil), '2027-01-05');
    const jan9 = read(page('', newCouncil), '2027-01-09');
    expect(jan1).toEqual([]);
    expect(jan2).toHaveLength(9);
    expect(jan5).toHaveLength(9);
    expect(jan3.map((r) => [r.name, r.term_end])).toEqual(jan9.map((r) => [r.name, r.term_end]));
  });
  it('drops split, hidden, vacant, duplicated and qualified roles and excludes contact fields', () => {
    for (const bad of [
      clerk + clerk,
      clerk.replace('Auditor', 'Deputy Auditor'),
      clerk.replace('Robin Sample', 'Office Vacant'),
      clerk.replace('Robin Sample', 'Robin Sample<br>District 3'),
      clerk.replace('Robin Sample', 'Robin Sample<div>Acting</div>'),
      clerk.replace('4 Years', '2 Years'),
      clerk.replace('>D<', '>R<'),
      clerk.replace('class="offRow"', 'hidden class="offRow"'),
    ]) {
      expect(read(page(bad))).toEqual([]);
    }
    expect(JSON.stringify(read(page(clerk)))).not.toContain('Ignored contact');
    expect(parseIowaOfficials(page(clerk).replace('Adair', 'Other'), source, day).kind).toBe(
      'format',
    );
    expect(parseIowaOfficials(page(clerk) + '<a href="/terms">Terms</a>', source, day).kind).toBe(
      'terms_refused',
    );
  });
  it('requires an intact nine-member council, the correct county and both current cohorts', () => {
    const { input } = fixture(true);
    const result = placeDirectoryRows(input);
    expect(result.holdings).toHaveLength(9);
    expect(result.facts).toEqual([]);
    expect(placeDirectoryRows({ ...input, rows: input.rows.slice(1) }).holdings).toEqual([]);
    for (const panel of [
      council + council,
      council.replace('First', 'Second'),
      council.replace('2026', '2030'),
      council.replace('2028', '2024'),
      council.replaceAll('2026', '2028'),
      council.replace('Alex First', 'Vacant Seat'),
    ])
      expect(read(page('', panel))).toEqual([]);
    const split = county('19155');
    expect(read(page('', council, split), day, split)).toEqual([]);
    for (const heading of [
      'Adair County Agricultural Extension Council',
      'Adair Co. Extension Council',
    ])
      expect(
        read(page('', council).replace('Adair County Agricultural Extension', heading)),
      ).toHaveLength(9);
    expect(countyRule(source, 'Adair Soil & Water Conservation District', '2028', day)?.type).toBe(
      'soil-water-conservation-board',
    );
    expect(countyRule(source, 'Adair County Soil & Water', '2028', day)?.type).toBe(
      'soil-water-conservation-board',
    );
  });
  it('retains the written year only and requires the original check, quote, type, scope and boundary', () => {
    const { input, target, ref } = fixture();
    const placed = placeDirectoryRows(input);
    expect(placed.facts).toEqual([]);
    expect(placed.holdings).toMatchObject([
      {
        officeKey: target.slug,
        since: null,
        termEnd: null,
        proof: {
          checked_at: checkedAt,
          source_url: source.url,
          quote:
            source.title +
            ' … Countywide Elected Officials … Auditor … Robin Sample … Term Ends: 2028 … Term Length: 4 Years',
        },
      },
    ]);
    expect(placed.holdings[0]?.rosterParty).toBeUndefined();
    expect(placeDirectoryRows({ ...input, today: '2026-12-29' }).holdings).toHaveLength(1);
    for (const change of [
      { outcomes: { [source.key]: 'failed' } },
      { attemptedAt: { [source.key]: '2026-12-20T00:00:00Z' } },
      { refs: [{ ...ref, template_key: 'county-attorney' }] },
      { refs: [{ ...ref, district_key: 'tiger:county:19003' }] },
      { refs: [{ ...ref, seats: 2 }] },
      { refs: [ref, ref] },
      { rows: input.rows.map((r) => ({ ...r, quote: 'unverified' })) },
      { records: new Map([[target.slug, { ...target, placeholder: true }]]) },
    ])
      expect(placeDirectoryRows({ ...input, ...change }).holdings).toEqual([]);
  });
  it('holds a whole council when a vacancy, current roster or duplicate key contests the office', () => {
    const { input, target } = fixture(true);
    const office_key = target.slug;
    for (const iowaBlocked of [
      iowaCountyConflicts([], [{ office_key }], [], new Set()),
      iowaCountyConflicts([{ office_key, until: null }], [], [], new Set()),
      iowaCountyConflicts([], [], [{ officeKey: office_key }], new Set()),
      iowaCountyConflicts([], [], [], new Set([office_key])),
    ])
      expect(placeDirectoryRows({ ...input, iowaBlocked }).holdings).toEqual([]);
    const iowaBlocked = iowaCountyConflicts(
      [{ office_key, until: '2024-12-31' }],
      [],
      [],
      new Set(),
    );
    expect(placeDirectoryRows({ ...input, iowaBlocked }).holdings).toHaveLength(9);
  });
});

it('maps a full dated soil and water board only to its single independently identified district', () => {
  const people = ['First', 'Second', 'Third', 'Fourth', 'Fifth']
    .map((n, i) => row('Lee ' + n, i < 3 ? 2026 : 2028))
    .join('');
  const panel = (s = source) =>
    page('', people, s).replace('Agricultural Extension', 'Soil and Water');
  const rows = read(panel());
  expect(rows).toHaveLength(5);
  expect(read(panel().replace('2026', '2030'))).toEqual([]);
  expect(read(panel().replace('Lee First', 'Lee First (Example Township)'))).toEqual([]);
  expect(read(panel().replace('Adair County Soil', 'Other County Soil'))).toEqual([]);
  const split = county('19155');
  expect(read(panel(split), day, split)).toEqual([]);
  const unit = jurisdiction('census:999903', {
    kind: 'special_district',
    name: 'Adair County Soil and Water Conservation District',
    state: 'IA',
    census_active: true,
  });
  const target = office('ia-example-swcd', {
    jurisdiction_key: unit.source_key,
    office_type_id: 'soil-water-conservation-board',
    title: unit.name + ' Commissioners',
    seats: 5,
    district_key: 'county_approx:' + unit.source_key,
  });
  const ref = officeRef(target.slug, {
    jurisdiction_kind: 'special_district',
    jurisdiction_key: unit.source_key,
    district_key: target.district_key,
    county_geoid: source.fips,
    office_type_id: target.office_type_id,
    template_key: 'soil-and-water-conservation-district-commissioners',
    seats: 5,
    body_size: 5,
    term_years: 4,
    template_seats: 5,
    schedule: 'ia_district_general',
    track_set: 'ia_district_swcd',
    partisan: false,
  });
  const input = {
    units: [unit],
    records: new Map([[target.slug, target]]),
    refs: [ref],
    offices: [bodyOfficeOf(target)],
    rows,
    today: day,
    checkedAt,
    outcomes: { [source.key]: 'ok' },
    iowaBlocked: new Set<string>(),
  };
  const result = placeDirectoryRows(input);
  expect(result.holdings).toHaveLength(5);
  expect(result.facts).toEqual([]);
  for (const changes of [
    { refs: [{ ...ref, partisan: true }] },
    { iowaBlocked: new Set([target.slug]) },
    { rows: rows.slice(0, 4) },
    { refs: [ref, { ...ref, jurisdiction_key: 'census:999904' }] },
    { units: [unit, { ...unit, name: 'Adair County Soil Conservation District' }] },
    { refs: [{ ...ref, district_key: 'tiger:county:19001' }] },
    { outcomes: { [source.key]: 'refused' } },
  ])
    expect(placeDirectoryRows({ ...input, ...changes }).holdings).toEqual([]);
});
