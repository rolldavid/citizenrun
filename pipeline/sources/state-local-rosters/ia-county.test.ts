import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { iowaCountyConflicts } from '../../stages/local/iowa.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { iowaDirectories, parseIowaOfficials } from './ia.ts';
import { countyRule, iowaTownshipTerm } from './ia-county.ts';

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

describe('Iowa county township sections', () => {
  function townshipDir(fips = '19001') {
    const found = iowaDirectories.find((d) => d.kind === 'township' && d.fips === fips);
    if (!found) throw Error('missing fixture township directory: ' + fips);
    return found;
  }

  function twpRow(
    person: string,
    role: string,
    term: string,
    opts?: {
      infoClass?: 'offInfo' | 'offInfo4x';
      contact?: string;
      note?: string;
      useHeading?: boolean;
    },
  ) {
    const cls = opts?.infoClass ?? 'offInfo';
    const contact =
      opts?.contact ?? '1234 Rural Route 2, Greenfield, IA 50849 · 641-555-0199 · user@example.net';
    return (
      '<div class="offRow"><div class="' +
      cls +
      '"><div class="offName">' +
      (opts?.useHeading ? '' : '<b>' + role + '</b><br>') +
      person +
      (opts?.note ? '<br>' + opts.note : '') +
      '</div><div class="offContact">' +
      contact +
      '</div></div><div class="offTerm">' +
      (term ? 'Term Ends: ' + term : '') +
      '<a class="termLengthInfo">i</a><div class="termLengthDescription">Term Length: 4 Years</div></div></div>'
    );
  }

  function twpPage(
    sections: string,
    s = townshipDir('19001'),
    opts?: { intro?: string; h1?: string },
  ) {
    return (
      '<title>' +
      s.title +
      '</title><body><h1>' +
      (opts?.h1 ?? 'Elected Officials Township') +
      '</h1>' +
      (opts?.intro ? '<p class="intro">' + opts.intro + '</p>' : '') +
      sections +
      '</body>'
    );
  }

  it('enables all 39 verified township directories including the five new hosts and excludes Delaware', () => {
    const townshipDirs = iowaDirectories.filter((d) => d.kind === 'township');
    expect(townshipDirs).toHaveLength(39);
    for (const [fips, url] of [
      ['19011', 'https://elections.bentoncountyia.gov/elected_officials/township/'],
      ['19047', 'https://www.crawfordcounty.iowa.gov/about/elected_officials/township/'],
      ['19123', 'https://elections.mahaskacountyia.gov/elected_officials/township/'],
      ['19165', 'https://shelbycounty.iowa.gov/about/elected_officials/township/'],
      ['19189', 'https://winnebagocountyiowa.gov/about/elected_officials/township/'],
    ] as const) {
      expect(townshipDir(fips).url).toBe(url);
    }
    expect(iowaDirectories.some((d) => d.kind === 'township' && d.fips === '19055')).toBe(false);
  });

  it('enforces the January 2 odd-year turnover guard for 2026 and 2027-01-01 term ends', () => {
    // Before and on January 1, 2027: 2026 / 2027-01-01 and 2028 / 2029-01-01 are current; 2030 is future.
    expect(iowaTownshipTerm('2026', '2026-12-20')).toBe('2026');
    expect(iowaTownshipTerm('2026', '2027-01-01')).toBe('2026');
    expect(iowaTownshipTerm('2027-01-01', '2026-12-20')).toBe('2027-01-01');
    expect(iowaTownshipTerm('01/01/2027', '2027-01-01')).toBe('2027-01-01');
    expect(iowaTownshipTerm('January 1, 2027', '2026-12-20')).toBe('2027-01-01');
    expect(iowaTownshipTerm('12/31/2026', '2026-12-20')).toBe('2026-12-31');
    expect(iowaTownshipTerm('2028', '2026-12-20')).toBe('2028');
    expect(iowaTownshipTerm('2030', '2026-12-20')).toBeNull();
    expect(iowaTownshipTerm('2030', '2027-01-01')).toBeNull();
    expect(iowaTownshipTerm('2031-01-01', '2026-12-20')).toBeNull();

    // From January 2, 2027 onward: 2026 and 2027-01-01 are expired; 2028 and 2030 / 2031-01-01 are current.
    expect(iowaTownshipTerm('2026', '2027-01-02')).toBeNull();
    expect(iowaTownshipTerm('2026-12-31', '2027-01-02')).toBeNull();
    expect(iowaTownshipTerm('2027-01-01', '2027-01-02')).toBeNull();
    expect(iowaTownshipTerm('01/01/2027', '2027-01-02')).toBeNull();
    expect(iowaTownshipTerm('January 1, 2027', '2027-01-02')).toBeNull();
    expect(iowaTownshipTerm('2028', '2027-01-02')).toBe('2028');
    expect(iowaTownshipTerm('2029-01-01', '2027-01-02')).toBe('2029-01-01');
    expect(iowaTownshipTerm('2030', '2027-01-02')).toBe('2030');
    expect(iowaTownshipTerm('2031-01-01', '2027-01-02')).toBe('2031-01-01');

    // Invalid / missing / odd-year ends are always rejected.
    expect(iowaTownshipTerm(null, '2027-01-02')).toBeNull();
    expect(iowaTownshipTerm('', '2027-01-02')).toBeNull();
    expect(iowaTownshipTerm('2025', '2026-12-20')).toBeNull();
    expect(iowaTownshipTerm('2027', '2027-01-02')).toBeNull();
    expect(iowaTownshipTerm('2026-06-15', '2026-12-20')).toBeNull();
  });

  it('reads both offInfo and offInfo4x layouts, strips all home addresses/PII, and skips non-townships', () => {
    const adair = townshipDir('19001');
    const html = twpPage(
      '<div class="filterDiv"><h2>Richland</h2>' +
        twpRow('Alex First', 'Township Trustee', '2028', { infoClass: 'offInfo' }) +
        twpRow('Casey Second', 'Trustee', '2028', { infoClass: 'offInfo4x' }) +
        twpRow('Devin Third', 'Trustee', '2027-01-01', {
          infoClass: 'offInfo4x',
          note: 'Appointed to fill vacancy',
        }) +
        twpRow('Robin Fourth', 'Township Clerk', '2027-01-01', { infoClass: 'offInfo4x' }) +
        '</div>' +
        '<div class="filterDiv"><h2>Chickasaw Benefited Fire District</h2>' +
        twpRow('Taylor Fire', 'Trustee', '2028') +
        '</div>',
      adair,
    );

    // Before turnover (2026-12-21): all 4 elected officers load; fire district is skipped; zero PII.
    const pre = parseIowaOfficials(html, adair, '2026-12-21');
    expect(pre.kind).toBe('ok');
    if (pre.kind !== 'ok') return;
    expect(pre.rows).toHaveLength(4);
    expect(pre.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Richland', 'Township Trustee', 'Alex First', '2028'],
      ['Richland', 'Township Trustee', 'Casey Second', '2028'],
      ['Richland', 'Township Trustee', 'Devin Third', '2027-01-01'],
      ['Richland', 'Township Clerk', 'Robin Fourth', '2027-01-01'],
    ]);
    const serialized = JSON.stringify(pre.rows);
    expect(serialized).not.toContain('1234 Rural Route');
    expect(serialized).not.toContain('50849');
    expect(serialized).not.toContain('641-555-0199');
    expect(serialized).not.toContain('user@example.net');

    // After turnover (2027-01-02): expired 2027-01-01 rows are withheld while 2028 incumbents remain.
    const post = parseIowaOfficials(html, adair, '2027-01-02');
    expect(post.kind).toBe('ok');
    if (post.kind !== 'ok') return;
    expect(post.rows.map((r) => [r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Township Trustee', 'Alex First', '2028'],
      ['Township Trustee', 'Casey Second', '2028'],
    ]);
  });

  it('drops any row whose text itself carries personal contact info', () => {
    const allamakee = townshipDir('19005');
    const html = twpPage(
      '<div class="filterDiv"><h2>Center</h2>' +
        twpRow('Jordan Clean', 'Trustee', '2028') +
        twpRow('PO Box 100 Sample', 'Trustee', '2028') +
        twpRow('Pat 555-123-4567', 'Trustee', '2028') +
        twpRow('pat@example.org', 'Clerk', '2028') +
        '</div>',
      allamakee,
    );
    const out = parseIowaOfficials(html, allamakee, '2027-01-02');
    expect(out.kind).toBe('ok');
    if (out.kind !== 'ok') return;
    expect(out.rows.map((r) => r.holder?.full)).toEqual(['Jordan Clean']);
  });

  it('excludes appointed-officer townships across all four on-page markers and the static registry', () => {
    const adair = townshipDir('19001');
    const allamakee = townshipDir('19005');

    // 1. Page-level sentence ("All township officers in Adams County are appointed")
    const adams = townshipDir('19003');
    const pageLevel = twpPage(
      '<div class="filterDiv"><h2>Carl</h2>' + twpRow('Alex One', 'Trustee', '2028') + '</div>',
      adams,
      { intro: 'All township officers in Adams County are appointed by the Board of Supervisors.' },
    );
    const r1 = parseIowaOfficials(pageLevel, adams, '2027-01-02');
    expect(r1.kind === 'ok' ? r1.rows : null).toEqual([]);

    // 2. Section heading ("Center - Appointed"), 3. Section note, 4. Row-level bare "Appointed"
    const onPageMarkers = twpPage(
      '<div class="filterDiv"><h2>Center (Appointed)</h2>' +
        twpRow('Alex Heading', 'Trustee', '2028') +
        '</div>' +
        '<div class="filterDiv"><h2>Fairview</h2><p>Officers are appointed by county supervisors.</p>' +
        twpRow('Alex Note', 'Trustee', '2028') +
        '</div>' +
        '<div class="filterDiv"><h2>Franklin</h2>' +
        twpRow('Alex Row', 'Trustee', '2028', { note: 'Appointed' }) +
        '</div>' +
        '<div class="filterDiv"><h2>Hanover</h2>' +
        twpRow('Alex Fillin', 'Trustee', '2028', { note: 'Appointed to fill vacancy' }) +
        '</div>',
      allamakee,
    );
    const r2 = parseIowaOfficials(onPageMarkers, allamakee, '2027-01-02');
    expect(r2.kind).toBe('ok');
    if (r2.kind === 'ok') {
      // Only Hanover's "Appointed to fill vacancy" row is an elected seat.
      expect(r2.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
        ['Hanover', 'Alex Fillin'],
      ]);
    }

    // 5. Static registry excludes Adair's Eureka even when the HTML omits the word Appointed,
    // while keeping Adair's elected Richland township.
    const registryHtml = twpPage(
      '<div class="filterDiv"><h2>Eureka</h2>' +
        twpRow('Casey Mercer', 'Trustee', '2028') +
        '</div>' +
        '<div class="filterDiv"><h2>Richland</h2>' +
        twpRow('Robin Sample', 'Trustee', '2028') +
        '</div>',
      adair,
    );
    const r3 = parseIowaOfficials(registryHtml, adair, '2027-01-02');
    expect(r3.kind).toBe('ok');
    if (r3.kind === 'ok') {
      expect(r3.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
        ['Richland', 'Robin Sample'],
      ]);
    }
  });

  it('places elected township trustees and clerk on tiger:cousub units without cross-county collision', () => {
    const adair = townshipDir('19001');
    const blackHawk = townshipDir('19013');
    const richlandKey = 'tiger:cousub:1900166810';
    const eurekaKey = 'tiger:cousub:1900125950';
    const bhLincolnKey = 'tiger:cousub:1901345300';
    const adairLincolnKey = 'tiger:cousub:1900145300';

    const richlandUnit = jurisdiction(richlandKey, {
      name: 'Richland township',
      kind: 'township',
      state: 'IA',
      census_id: null,
      census_active: null,
    });
    const eurekaUnit = jurisdiction(eurekaKey, {
      name: 'Eureka township',
      kind: 'township',
      state: 'IA',
      census_id: null,
      census_active: null,
    });
    const bhLincolnUnit = jurisdiction(bhLincolnKey, {
      name: 'Lincoln township',
      kind: 'township',
      state: 'IA',
      census_id: null,
      census_active: null,
    });
    const adairLincolnUnit = jurisdiction(adairLincolnKey, {
      name: 'Lincoln township',
      kind: 'township',
      state: 'IA',
      census_id: null,
      census_active: null,
    });

    const richlandTrustees = office('ia-adair-richland-township-board-of-trustees', {
      jurisdiction_key: richlandKey,
      office_type_id: 'township-board',
      title: 'Richland township Board of Trustees',
      district_key: richlandKey,
      seats: 3,
    });
    const richlandClerk = office('ia-adair-richland-township-clerk', {
      jurisdiction_key: richlandKey,
      office_type_id: 'township-officer',
      title: 'Richland township Clerk',
      district_key: richlandKey,
      seats: 1,
    });
    const bhLincolnTrustees = office('ia-black-hawk-lincoln-township-board-of-trustees', {
      jurisdiction_key: bhLincolnKey,
      office_type_id: 'township-board',
      title: 'Lincoln township Board of Trustees',
      district_key: bhLincolnKey,
      seats: 3,
    });

    const refs = [
      officeRef(richlandTrustees.slug, {
        jurisdiction_kind: 'township',
        jurisdiction_key: richlandKey,
        district_key: richlandKey,
        county_geoid: '19001',
        office_type_id: 'township-board',
        template_key: 'township-trustees',
        seats: 3,
      }),
      officeRef(richlandClerk.slug, {
        jurisdiction_kind: 'township',
        jurisdiction_key: richlandKey,
        district_key: richlandKey,
        county_geoid: '19001',
        office_type_id: 'township-officer',
        template_key: 'township-clerk',
        seats: 1,
      }),
      officeRef(bhLincolnTrustees.slug, {
        jurisdiction_kind: 'township',
        jurisdiction_key: bhLincolnKey,
        district_key: bhLincolnKey,
        county_geoid: '19013',
        office_type_id: 'township-board',
        template_key: 'township-trustees',
        seats: 3,
      }),
    ];

    const adairHtml = twpPage(
      '<div class="filterDiv"><h2>Richland</h2>' +
        twpRow('Alex First', 'Trustee', '2028') +
        twpRow('Casey Second', 'Trustee', '2028', { infoClass: 'offInfo4x' }) +
        twpRow('Devin Third', 'Trustee', '2030', { infoClass: 'offInfo4x' }) +
        twpRow('Robin Fourth', 'Clerk', '2030', { infoClass: 'offInfo4x' }) +
        '</div>' +
        '<div class="filterDiv"><h2>Eureka</h2>' +
        twpRow('Taylor Appointed', 'Trustee', '2028') +
        '</div>',
      adair,
    );
    const bhHtml = twpPage(
      '<div class="filterDiv"><h2>Lincoln</h2>' +
        twpRow('Morgan Blackhawk', 'Trustee', '2028') +
        '</div>',
      blackHawk,
    );

    const postDay = '2027-01-02';
    const postCheckedAt = '2027-01-02T04:00:00.000Z';
    const adairRead = parseIowaOfficials(adairHtml, adair, postDay);
    const bhRead = parseIowaOfficials(bhHtml, blackHawk, postDay);
    if (adairRead.kind !== 'ok' || bhRead.kind !== 'ok') throw Error('parse failed');

    const rows = [...adairRead.rows, ...bhRead.rows]
      .map(directoryHolderOf)
      .filter((r) => r !== null);

    const placed = placeDirectoryRows({
      rows,
      checkedAt: postCheckedAt,
      today: postDay,
      units: [richlandUnit, eurekaUnit, bhLincolnUnit, adairLincolnUnit],
      refs,
      records: new Map([
        [richlandTrustees.slug, richlandTrustees],
        [richlandClerk.slug, richlandClerk],
        [bhLincolnTrustees.slug, bhLincolnTrustees],
      ]),
      offices: [
        bodyOfficeOf(richlandTrustees),
        bodyOfficeOf(richlandClerk),
        bodyOfficeOf(bhLincolnTrustees),
      ],
      outcomes: { [adair.key]: 'ok', [blackHawk.key]: 'ok' },
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      [richlandTrustees.slug, 'Alex First'],
      [richlandTrustees.slug, 'Casey Second'],
      [richlandTrustees.slug, 'Devin Third'],
      [richlandClerk.slug, 'Robin Fourth'],
      [bhLincolnTrustees.slug, 'Morgan Blackhawk'],
    ]);
  });
});
