import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { iowaDirectories, iowaTerm, parseIowaOfficials, readIowaOfficials } from './ia.ts';

const day = '2026-12-20',
  checkedAt = day + 'T03:17:00.000Z';
function directory(kind: 'school' | 'city') {
  const s = iowaDirectories.find((entry) => entry.fips === '19001' && entry.kind === kind);
  if (!s) throw Error('missing county');
  return s;
}
const city = directory('city'),
  school = directory('school');
const named = ['Alex First', 'Casey Second', 'Devin Third', 'Robin Fourth', 'Avery Fifth'];
function row(name: string, role = '') {
  return (
    '<div class="offRow"><div class="offInfo"><div class="offName">' +
    (role ? '<b>' + role + '</b><br>' : '') +
    name +
    '</div><div class="offContact">Private contact omitted</div></div><div class="offTerm">Term Ends: 2027<a class="termLengthInfo">i</a><div class="termLengthDescription">Term Length: 4 Years</div></div></div>'
  );
}
const heading = (role: string) => '<div class="positionTitle">' + role + '</div>';
function page(body: string, s = city) {
  return (
    '<title>' +
    s.title +
    '</title><h1>Elected Officials ' +
    (s.kind === 'city' ? 'City' : 'School Board') +
    '</h1><div class="filterDiv"><h2>Fixture<a href="/">Website</a></h2><div class="offTopDivider">' +
    body +
    '</div></div>'
  );
}
const mayor = row('River Sample', 'Mayor');
const panel = named.map((n) => row(n)).join('');
function read(html: string, s = city) {
  const r = parseIowaOfficials(html, s, day);
  if (r.kind !== 'ok') throw Error(r.kind);
  return r.rows.map(directoryHolderOf).filter((x) => x !== null);
}
function model(s = city, one = false) {
  const cityPage = s.kind === 'city';
  const unit = jurisdiction('census:990001', {
    name: cityPage ? 'Fixture city' : 'Fixture Community School District',
    kind: cityPage ? 'city' : 'school_district',
    state: 'IA',
    census_active: true,
  });
  const target = office('ia-fixture', {
    office_type_id: one ? 'mayor' : cityPage ? 'city-council' : 'school-board',
    title: unit.name + ' ' + (one ? 'Mayor' : cityPage ? 'Council' : 'Board of Directors'),
    district_key: 'tiger:place:1999999',
    jurisdiction_key: unit.source_key,
    seats: one ? 1 : 5,
  });
  const ref = officeRef(target.slug, {
    county_geoid: s.fips,
    jurisdiction_key: unit.source_key,
    jurisdiction_kind: cityPage ? 'city' : 'school_district',
    office_type_id: target.office_type_id,
    district_key: target.district_key,
    seats: target.seats,
  });
  return {
    checkedAt,
    today: day,
    records: new Map([[target.slug, target]]),
    units: [unit],
    refs: [ref],
    offices: [bodyOfficeOf(target)],
  };
}
describe('Iowa county elected official directories', () => {
  it('registers the exact county and official page for every enabled directory', async () => {
    const sources = await loadSources();
    expect(new Set(iowaDirectories.map((s) => s.key)).size).toBe(iowaDirectories.length);
    for (const s of iowaDirectories)
      expect(sources.find((x) => x.id === s.key)).toMatchObject({
        state: 'IA',
        url: s.url,
        name: s.title,
        kind: 'crawl_host',
        cadence: 'weekly',
      });
  });
  it('reads an inline mayor and a separately labeled council without publishing contact fields', () => {
    const rows = read(
      page(row('Taylor Staff', 'City Clerk') + mayor + heading('City Council') + panel),
    );
    expect(rows).toHaveLength(6);
    expect(rows[0]).toMatchObject({
      name: 'River Sample',
      office_title: 'Mayor',
      quote: 'Fixture … Mayor … River Sample … Term Ends: 2027',
      term_end: '2027',
      source_url: city.url,
    });
    expect(JSON.stringify(rows)).not.toContain('Private contact');
    const placed = placeDirectoryRows({ ...model(city, true), rows });
    expect(placed.holdings).toMatchObject([
      {
        name: 'River Sample',
        termEnd: null,
        since: null,
        proof: { checked_at: checkedAt, source_url: city.url },
      },
    ]);
    expect(placeDirectoryRows({ ...model(), rows }).holdings).toHaveLength(5);
    expect(read(page(heading('Mayor') + row('River Sample')))).toEqual(rows.slice(0, 1));
  });
  it('checks the exact district and five unnumbered directors independently of administrators', () => {
    const body = row('Jordan Staff', 'Superintendent') + heading('Board of Directors') + panel;
    const rows = read(page(body, school), school);
    const options = { ...model(school), rows };
    expect(placeDirectoryRows(options).holdings.map((x) => x.name)).toEqual(named);
    expect(placeDirectoryRows({ ...model(), rows }).holdings).toHaveLength(0);
    expect(placeDirectoryRows({ ...options, rows: rows.slice(1) }).holdings).toHaveLength(0);
    expect(
      read(page(body.replace('Alex First', 'Alex First<br>District 1'), school), school),
    ).toHaveLength(0);
  });
  it('withholds ambiguous, expired, labeled or incomplete councils while keeping a separate mayor', () => {
    for (const bad of [
      panel + row('Taylor Sixth'),
      panel.replace('Alex First', 'Vacant Seat'),
      panel.replace('Alex First', 'Casey Second'),
      panel.replace('Alex First', 'Alex First<br>Ward 2'),
      panel.replace('Alex First', 'Alex First<span>Acting</span>'),
      panel.replace('2027', '2025'),
      panel.replace('2027', '2033'),
      panel.replace('2027', 'unknown'),
      panel.replace('class="offRow"', 'class="offRow" hidden'),
    ]) {
      expect(read(page(mayor + heading('City Council') + bad))).toHaveLength(1);
    }
    expect(read(page(mayor + mayor))).toHaveLength(0);
    expect(read(page(row('Taylor Sample', 'Mayor Pro Tem')))).toHaveLength(0);
    expect(
      read(page(heading('Mayor') + '<h3>Former officials</h3>' + row('Alex Example'))),
    ).toHaveLength(0);
  });
  it('does not transfer a report across counties, offices, or source formats', () => {
    expect(parseIowaOfficials(page(mayor).replace('Adair', 'Other'), city, day).kind).toBe(
      'format',
    );
    expect(parseIowaOfficials(page(mayor), school, day).kind).toBe('format');
    expect(parseIowaOfficials(page(mayor) + '<a href="/terms">Terms</a>', city, day).kind).toBe(
      'terms_refused',
    );
    expect(parseIowaOfficials(page(mayor).replace('offRow', 'moved'), city, day).kind).toBe(
      'format',
    );
  });
  it('refuses any mismatched county, capacity, title, unit or proof and expired cached reads', () => {
    const rows = read(page(mayor));
    const m = { ...model(city, true), rows };
    const ref = m.refs[0],
      rec = m.records.get('ia-fixture');
    if (!ref || !rec) throw Error('missing office');
    for (const opts of [
      { refs: [{ ...ref, county_geoid: '19003' }] },
      { refs: [{ ...ref, seats: 2 }] },
      { refs: [ref, ref] },
      { refs: [] },
      { units: m.units.concat(m.units) },
      { records: new Map([[rec.slug, { ...rec, title: 'Other Mayor' }]]) },
      { records: new Map([[rec.slug, { ...rec, placeholder: true }]]) },
      { rows: rows.map((x) => ({ ...x, source_url: school.url })) },
      { rows: rows.map((x) => ({ ...x, quote: 'Different evidence' })) },
      { today: '2026-12-28' },
      { today: '2026-12-19' },
    ])
      expect(placeDirectoryRows({ ...m, ...opts }).holdings).toHaveLength(0);
  });
  it('does not infer service across a regular election or out-of-cycle end year', () => {
    expect(iowaTerm('2027', '2027-10-01')).toBe(true);
    expect(iowaTerm('2029', '2027-11-01')).toBe(false);
    expect(iowaTerm('2029', '2027-12-31')).toBe(false);
    expect(iowaTerm('2028', '2028-01-11')).toBe(false);
    expect(iowaTerm('2029', '2028-01-11')).toBe(true);
  });
  it('streams only registered pages and refuses redirects', async () => {
    const bucket = createMemoryBucket();
    const calls: string[] = [];
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        calls.push(req.url);
        expect(req.followRedirect?.('https://example.org/')).toBe(false);
        const bytes = Buffer.from(page(mayor));
        const done = await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          bytes: bytes.length,
          finalUrl: req.url,
          status: 200,
          aborted: done === 'abort',
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(checkedAt) });
    expect((await readIowaOfficials(ctx, city)).kind).toBe('ok');
    expect((await readIowaOfficials(ctx, { ...city, url: 'https://example.org/' })).kind).toBe(
      'not_found',
    );
    expect(calls).toEqual([city.url]);
  });
});
