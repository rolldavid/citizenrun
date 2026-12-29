import { Readable } from 'node:stream';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { iowaDirectories, iowaTerm, parseIowaOfficials, readIowaOfficials } from './ia.ts';

const FIXTURES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '__fixtures__');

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
    // Short (< 5 card) school boards are accepted up to seat capacity, while over-capacity is rejected.
    expect(placeDirectoryRows({ ...options, rows: rows.slice(1) }).holdings).toHaveLength(4);
    expect(
      read(
        page(
          heading('Board of Directors') +
            named
              .slice(0, 4)
              .map((n) => row(n))
              .join(''),
          school,
        ),
        school,
      ),
    ).toHaveLength(4);
    expect(
      read(page(body.replace('Alex First', 'Alex First<br>District 1'), school), school),
    ).toHaveLength(0);
  });
  it('allows At Large and blank seat labels together while rejecting mismatched proof or ward labels', () => {
    const marked = named.map((name) => row(name + '<br>At Large')).join('');
    for (const source of [school, city]) {
      const role = source.kind === 'school' ? 'Board of Directors' : 'City Council';
      const scope = heading(role);
      const rows = read(page(scope + marked, source), source);
      expect(rows).toHaveLength(5);
      expect(rows[0]).toMatchObject({
        seat: 'At Large',
        quote: ['Fixture', role, 'Alex First', 'At Large', 'Term Ends: 2027'].join(' … '),
        read_on: day,
        term_end: '2027',
        term_start: null,
      });
      const options = { ...model(source), rows };
      const placements = placeDirectoryRows(options).holdings;
      expect(placements).toHaveLength(5);
      expect(placements[0]).toMatchObject({
        proof: { source_url: source.url, checked_at: checkedAt, quote: rows[0]?.quote },
        since: null,
        termEnd: null,
      });
      // Mixing explicit At Large cards with blank-seat cards in one group is accepted.
      const mixedHtml = marked.replace('<br>At Large', '');
      const mixedParsed = read(page(scope + mixedHtml, source), source);
      expect(mixedParsed).toHaveLength(5);
      expect(placeDirectoryRows({ ...options, rows: mixedParsed }).holdings).toHaveLength(5);
      const plain = read(page(scope + panel, source), source);
      expect(
        placeDirectoryRows({ ...options, rows: plain.slice(0, 1).concat(rows.slice(1)) }).holdings,
      ).toHaveLength(5);
      // Mismatched seat vs quote still fails proof verification.
      for (const badProof of [
        rows.map((r) => ({ ...r, seat: null })),
        rows.map((r) => ({ ...r, quote: r.quote.replace('At Large … ', '') })),
      ])
        expect(placeDirectoryRows({ ...options, rows: badProof }).holdings).toHaveLength(0);
      for (const bad of [
        marked.replace('At Large', 'District 3'),
        marked + heading('Director District 2') + row('Casey Other'),
        marked + row('Casey Other', 'Ward 3'),
        marked.replace('At Large', 'At Large<br>Ward 2'),
        marked.replace('Alex First', 'Student Representative'),
        marked.replace('Alex First', 'Ex Officio'),
        marked.replace('2027', '2028'),
        marked + row('Taylor Sixth<br>At Large') + row('Parker Seventh<br>At Large'),
      ])
        expect(read(page(scope + bad, source), source)).toHaveLength(0);
    }
    expect(read(page(row('Alex Example<br>At Large', 'Mayor')))).toHaveLength(0);
  });
  it('requires a verified county URL for each district and excludes empty school indexes', () => {
    const jones = iowaDirectories.find((s) => s.fips === '19105' && s.kind === 'school');
    if (!jones) throw Error('missing county');
    expect(jones.url).toBe(
      'https://www.jonescountyiowaelections.gov/elected_officials/school_board/',
    );
    const rows = read(page(heading('Board of Directors') + panel, jones), jones);
    expect(placeDirectoryRows({ ...model(jones), rows }).holdings).toHaveLength(5);
    expect(placeDirectoryRows({ ...model(school), rows }).holdings).toHaveLength(0);
    expect(iowaDirectories.some((s) => s.fips === '19081' && s.kind === 'school')).toBe(false);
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
      { today: '2026-12-19' },
    ])
      expect(placeDirectoryRows({ ...m, ...opts }).holdings).toHaveLength(0);
    expect(placeDirectoryRows({ ...m, today: '2026-12-28' }).holdings).toHaveLength(1);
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
        expect(req.transientStream).toBe(true);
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
  it('matches normalized city punctuation/abbreviations and school district suffixes within the same county', () => {
    for (const [headingName, censusName, s] of [
      ['Mt. Vernon', 'Mount Vernon city', city],
      ['Saint Charles', 'St. Charles city', city],
      ['Dewitt', 'DeWitt city', city],
      ['Fixture CSD', 'Fixture Community School District', school],
      ['Fixture Comm. School District', 'Fixture Community School District', school],
      ['Fixture Community Schools', 'Fixture Community School District', school],
    ] as const) {
      const m = model(s, s.kind === 'city');
      const unit = m.units[0];
      const rec = m.records.get('ia-fixture');
      if (!unit || !rec) throw Error('missing fixture');
      const renamed = { ...unit, name: censusName };
      const updated = {
        ...rec,
        title: censusName + ' ' + (s.kind === 'city' ? 'Mayor' : 'Board of Directors'),
      };
      const body = s.kind === 'city' ? mayor : heading('Board of Directors') + panel;
      const rows = read(page(body, s).replace('<h2>Fixture', '<h2>' + headingName), s);
      expect(
        placeDirectoryRows({
          ...m,
          units: [renamed],
          records: new Map([[updated.slug, updated]]),
          rows,
        }).holdings,
        headingName,
      ).toHaveLength(s.kind === 'city' ? 1 : 5);
    }
  });
  it('strips vacancy-fill card notes cleanly and restricts short-group acceptance to school boards', async () => {
    const withPopoverNotes = panel
      .replace(
        'Alex First',
        'Alex First <a class="officialInfoDescriptionInfo"><i class="fad fa-info-circle"></i></a><div class="officialInfoDescription">Elected to Fill Vacancy for Term Remainder</div>',
      )
      .replace(
        'Casey Second',
        'Casey Second <a class="officialInfoDescriptionInfo"><i class="fad fa-info-circle"></i></a><div class="officialInfoDescription">Appointed to Fill Vacancy until Election</div>',
      );
    const popoverRows = read(page(heading('City Council') + withPopoverNotes));
    expect(popoverRows.map((r) => r.name)).toEqual(named);
    expect(placeDirectoryRows({ ...model(), rows: popoverRows }).holdings).toHaveLength(5);

    const withInlineNotes = panel
      .replace('Alex First', 'Alex First (Elected to Fill Vacancy)')
      .replace('Casey Second', 'Casey Second (Appointed to Fill Vacancy)');
    const inlineRows = read(page(heading('City Council') + withInlineNotes));
    expect(inlineRows.map((r) => r.name)).toEqual(named);
    expect(placeDirectoryRows({ ...model(), rows: inlineRows }).holdings).toHaveLength(5);

    // Unexpected info-box text must still be rejected.
    const unexpectedNote = panel.replace(
      'Alex First',
      'Alex First <div class="officialInfoDescription">Resigned</div>',
    );
    expect(read(page(heading('City Council') + unexpectedNote))).toHaveLength(0);

    // Short (< 5 card) city council is withheld so a partial county list never shuts out the League.
    const shortCouncilHtml =
      heading('City Council') +
      named
        .slice(0, 4)
        .map((n) => row(n))
        .join('');
    expect(read(page(mayor + shortCouncilHtml))).toHaveLength(1);
    expect(placeDirectoryRows({ ...model(), rows: popoverRows.slice(1) }).holdings).toHaveLength(0);

    // Saved real PII-redacted fixtures from Franklin and Chickasaw counties.
    const franklinDir = iowaDirectories.find((d) => d.fips === '19069' && d.kind === 'city');
    const chickasawDir = iowaDirectories.find((d) => d.fips === '19037' && d.kind === 'city');
    if (!franklinDir || !chickasawDir) throw Error('missing IA county directories');

    const franklinSample = await readSavedSample(
      path.join(FIXTURES_DIR, 'ia-county-officials', 'franklin-city-sample.html'),
    );
    const franklinRows = read(new TextDecoder().decode(franklinSample.bytes), franklinDir);
    const alexanderCouncil = franklinRows.filter(
      (r) => r.unit_name === 'Alexander' && r.office_title === 'City Council',
    );
    const coulterCouncil = franklinRows.filter(
      (r) => r.unit_name === 'Coulter' && r.office_title === 'City Council',
    );
    expect(alexanderCouncil).toHaveLength(5);
    expect(coulterCouncil).toHaveLength(5);
    expect(alexanderCouncil.map((r) => r.name)).toContain('Monica Pals');
    expect(coulterCouncil.map((r) => r.name)).toContain('Ann Schulz');

    const chickasawSample = await readSavedSample(
      path.join(FIXTURES_DIR, 'ia-county-officials', 'chickasaw-city-sample.html'),
    );
    const chickasawRows = read(new TextDecoder().decode(chickasawSample.bytes), chickasawDir);
    expect(
      chickasawRows.filter((r) => r.unit_name === 'Nashua' && r.office_title === 'Mayor'),
    ).toHaveLength(1);
    expect(
      chickasawRows.filter((r) => r.unit_name === 'Nashua' && r.office_title === 'City Council'),
    ).toHaveLength(0);
  });
});
