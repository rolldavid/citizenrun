import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { ksPeriod, ksTownships, parseKsTownships, readKsTownships } from './ks-townships.ts';
import type { PdfItem } from './va.ts';

const [butler, douglas, miami] = ksTownships;
const today = '2026-12-20',
  checkedAt = today + 'T03:00:00.000Z';
function line(y: number, columns: Record<number, string>): PdfItem[] {
  return Object.entries(columns).map(([x, str]) => ({ x: Number(x), y, width: 10, str }));
}
const people = ['Taylor Sample', 'River Example', 'Terry Fixture'];
const roles = ['Trustee', 'Clerk', 'Treasurer'];
function pdf() {
  return [
    ...line(726, { 292: '2026' }),
    ...line(710, { 210: butler.heading }),
    ...roles.flatMap((title, i) =>
      line(642 - 13 * i, { 41: title, 104: people[i] ?? '', 213: 'omit@example.org' }),
    ),
    ...line(656, { 41: 'Fixture Township' }),
  ];
}
function html() {
  const heading = '<h1>' + douglas.heading + '</h1>';
  return (
    heading +
    heading +
    '<div class="views-bootstrap-tabs"><div class="nav-tabs"><button class="nav-link" aria-controls="a" data-bs-target="#a">Fixture Township</button></div><div class="tab-content"><div class="tab-pane" id="a">' +
    roles
      .map(
        (title, i) =>
          '<div class="official-details"><h3 class="card-title">' +
          (people[i] ?? '') +
          '</h3><h4 class="card-title">' +
          title +
          '</h4><div>Term Expires: ' +
          (title === 'Clerk' ? '2026' : '2028') +
          '</div><p>omit@example.org</p></div>',
      )
      .join('') +
    '</div><div class="tab-pane" id="b"></div></div></div>'
  );
}
function rows(data: string | PdfItem[] = pdf()) {
  const result =
    typeof data === 'string'
      ? parseKsTownships(douglas, data, today)
      : parseKsTownships(butler, [data], today);
  return result.kind === 'ok' ? result.rows.map(directoryHolderOf).filter((r) => r !== null) : [];
}
function fixture(
  data: string | PdfItem[] = pdf(),
  s: (typeof ksTownships)[number] = typeof data === 'string' ? douglas : butler,
) {
  const u = jurisdiction('census:990001', {
    state: 'KS',
    kind: 'township',
    name: 'Fixture township',
    census_active: true,
  });
  const records = roles.map((label, i) =>
    office('ks-sample-' + String(i), {
      title: u.name + ' ' + label,
      jurisdiction_key: u.source_key,
      district_key: 'tiger:cousub:' + s.fips + '00001',
      office_type_id: i ? 'township-officer' : 'township-board',
      seats: 1,
    }),
  );
  const refs = records.map((r, i) =>
    officeRef(r.slug, {
      county_geoid: s.fips,
      jurisdiction_key: u.source_key,
      jurisdiction_kind: 'township',
      office_type_id: r.office_type_id,
      template_key: ['township-trustee', 'township-clerk', 'township-treasurer'][i] ?? null,
      district_key: r.district_key,
      seats: r.seats,
    }),
  );
  return {
    today,
    checkedAt,
    units: [u],
    records: new Map(records.map((r) => [r.slug, r])),
    refs,
    offices: records.map(bodyOfficeOf),
    rows: rows(data),
  };
}

describe('Kansas township registers', () => {
  it('uses printed order and exact officer roles, without recording private columns or inventing dates', () => {
    for (const data of [pdf(), html()]) {
      const f = fixture(data),
        h = placeDirectoryRows(f).holdings;
      expect(h.map((r) => r.officeKey)).toEqual(['ks-sample-0', 'ks-sample-1', 'ks-sample-2']);
      expect(h.every((r) => r.since === null && r.termEnd === null)).toBe(true);
      expect(JSON.stringify(f.rows)).not.toContain('omit@example');
      expect(h[0]?.proof).toMatchObject(
        typeof data === 'string'
          ? {
              source_url: douglas.url,
              quote:
                douglas.heading +
                ' … Fixture Township … Taylor Sample … Trustee … Term Expires: 2028',
              checked_at: checkedAt,
            }
          : {
              source_url: butler.url,
              quote: '2026 … ' + butler.heading + ' … Fixture Township … Trustee … Taylor Sample',
              checked_at: checkedAt,
            },
      );
    }
    expect(rows(html()).map((r) => r.term_end)).toEqual(['2028', '2026', '2028']);
    expect(rows().every((r) => r.term_end === null)).toBe(true);
  });
  it('withholds conflicting roles, broken coordinates, extra named positions, wrong headings and titles', () => {
    const change = (from: string, to: string) =>
      rows(pdf().map((x) => (x.str === from ? { ...x, str: to } : x)));
    expect(change('2026', '2025')).toEqual([]);
    expect(change('Fixture Township', 'Fixture City')).toEqual([]);
    expect(change('Taylor Sample', 'River Example')).toEqual([]);
    expect(change('Clerk', 'Trustee')).toEqual([]);
    expect(change('Clerk', 'Clerk-Treasurer')).toEqual([]);
    expect(rows([...pdf(), ...line(600, { 41: 'Deputy', 104: 'Sky Example' })])).toEqual([]);
    expect(rows([...pdf(), ...line(642, { 104: 'Sky Example' })])).toEqual([]);
    expect(change('Taylor Sample', 'Vacant Seat')).toHaveLength(2);
    expect(change('Taylor Sample', 'Acting Officer')).toHaveLength(2);
    expect(change('Taylor Sample', 'omit@example.org')).toHaveLength(2);
    // Township Clerks serve through 2027-01-10 (before second Monday in January), enter the 60-day
    // hold on 2027-01-11, and expire after 2027-03-11 when the list has not updated.
    const jan10 = parseKsTownships(butler, [pdf()], '2027-01-10');
    expect(jan10.kind).toBe('ok');
    if (jan10.kind === 'ok') {
      expect(jan10.rows.map((r) => r.officeTitle)).toEqual(['Trustee', 'Clerk', 'Treasurer']);
    }
    expect(ksPeriod('2027-01-10', 'Clerk')).toBe(true);
    expect(ksPeriod('2027-01-11', 'Clerk')).toBe(false);
    const jan11 = parseKsTownships(butler, [pdf()], '2027-01-11');
    expect(jan11.kind).toBe('ok');
    if (jan11.kind === 'ok') {
      expect(jan11.rows.map((r) => r.officeTitle)).toEqual(['Trustee', 'Clerk', 'Treasurer']);
    }
    const mar12 = parseKsTownships(butler, [pdf()], '2027-03-12');
    expect(mar12.kind).toBe('ok');
    if (mar12.kind === 'ok') {
      expect(mar12.rows.map((r) => r.officeTitle)).toEqual(['Trustee', 'Treasurer']);
    }
    expect(parseKsTownships(butler, [pdf()], '2029-01-01').kind).toBe('format');
    const suffixed = change('Taylor Sample', 'Taylor Sample, Jr.');
    expect(suffixed).toHaveLength(3);
    expect(suffixed[0]).toMatchObject({ name: 'Taylor Sample, Jr.', suffix: 'jr' });
    expect(change('Taylor Sample', 'Sample, Taylor')).toHaveLength(2);
    expect(change('Taylor Sample', 'Taylor Sample, Esq.')).toHaveLength(2);
    const mtInput = fixture(
      pdf().map((r) => (r.str === 'Fixture Township' ? { ...r, str: 'Mt. Pleasant Township' } : r)),
    );
    const mtBaseUnit = mtInput.units[0],
      mtBaseRef = mtInput.refs[0],
      mtBaseRecord = mtInput.records.get('ks-sample-0');
    if (!mtBaseUnit || !mtBaseRef || !mtBaseRecord) throw new Error('Missing KS fixture');
    const mtUnit = { ...mtBaseUnit, name: 'Mount Pleasant township' };
    const mtRecords = new Map(
      [...mtInput.records].map(([k, v]) => [
        k,
        { ...v, title: v.title.replace('Fixture township', mtUnit.name) },
      ]),
    );
    expect(
      placeDirectoryRows({ ...mtInput, units: [mtUnit], records: mtRecords }).holdings,
    ).toHaveLength(3);
    const collideUnit = { ...mtUnit, source_key: 'census:990002', name: 'Mt. Pleasant township' };
    const collideRef = {
      ...mtBaseRef,
      slug: 'ks-collide-0',
      jurisdiction_key: collideUnit.source_key,
    };
    mtRecords.set(collideRef.slug, {
      ...mtBaseRecord,
      slug: collideRef.slug,
      jurisdiction_key: collideUnit.source_key,
      title: 'Mt. Pleasant township Trustee',
    });
    expect(
      placeDirectoryRows({
        ...mtInput,
        units: [mtUnit, collideUnit],
        refs: [...mtInput.refs, collideRef],
        records: mtRecords,
      }).holdings,
    ).toHaveLength(2);
  });
  it('keeps Miami township roles and revision separate from mixed-board rows and service dates', () => {
    const page = [
      ...line(701, { 225: miami.heading }),
      ...line(681, { 257: 'Trustee and Treasurer' }),
      ...line(660, { 225: '4-Year Term: January 2025 – January 2029' }),
      ...line(638, { 271: 'Township Clerk' }),
      ...line(617, { 225: '4-Year Term: January 2023 – January 2027' }),
      ...line(555, { 56: 'FIXTURE' }),
      ...line(545, { 148: 'Trustee', 229: 'Taylor Sample', 346: 'omit@example.org' }),
      ...line(504, { 144: 'Treasurer', 232: 'River Example' }),
      ...line(464, { 152: 'Clerk', 211: 'Terry Fixture' }),
      ...line(355, { 56: 'OTHER BOARD' }),
      ...line(293, { 143: 'Treasurer', 220: 'Case Example' }),
      ...line(40, { 499: miami.revision }),
    ];
    const read = (d: PdfItem[]) => parseKsTownships(miami, [d], today);
    const result = read(page);
    if (result.kind !== 'ok') throw new Error(result.kind);
    const mapped = result.rows.map(directoryHolderOf).filter((r) => r !== null);
    const f = { ...fixture(pdf(), miami), rows: mapped };
    expect(mapped.map((r) => r.term_end)).toEqual(['2029-01', '2029-01', '2027-01']);
    expect(mapped.every((r) => r.as_of === '2026-12-03' && r.term_start === null)).toBe(true);
    expect(JSON.stringify(mapped)).not.toMatch(/omit@example|Case Example|OTHER BOARD/);
    const holdings = placeDirectoryRows(f).holdings;
    expect(holdings).toHaveLength(3);
    expect(holdings.every((r) => !r.since && !r.termEnd && r.proof.source_url === miami.url)).toBe(
      true,
    );
    expect(
      placeDirectoryRows({ ...f, rows: mapped.map((r) => ({ ...r, as_of: today })) }).holdings,
    ).toEqual([]);
    // A failed fetch retains the prior rows with their original checked_at while still in term.
    expect(
      placeDirectoryRows({
        ...f,
        outcomes: { [miami.key]: 'fetch_error' },
        retainedChecks: { [miami.key]: checkedAt },
      }).holdings,
    ).toHaveLength(3);
    expect(
      placeDirectoryRows({
        ...f,
        today: '2026-12-28',
        checkedAt: '2026-12-28T03:00:00.000Z',
        outcomes: { [miami.key]: 'fetch_error' },
        retainedChecks: { [miami.key]: checkedAt },
      }).holdings,
    ).toMatchObject([
      { carried: true, proof: { checked_at: checkedAt } },
      { carried: true, proof: { checked_at: checkedAt } },
      { carried: true, proof: { checked_at: checkedAt } },
    ]);
    for (const remove of [
      miami.heading,
      miami.revision,
      '4-Year Term: January 2023 – January 2027',
      'Trustee',
      'Treasurer',
      'Clerk',
    ]) {
      expect(read(page.filter((c) => c.str !== remove)).kind).toBe('format');
    }
    expect(read([...page, ...line(504, { 220: 'Another Example' })]).kind).toBe('format');
  });
  it('requires exact relationships between buttons, panels and dated cards, ignoring only empty unmatched panes', () => {
    for (const [from, to] of [
      ['#a', '#b'],
      ['id="b"', 'id="a"'],
      ['id="b">', 'id="b">unexpected'],
      [douglas.heading, 'Former Officials'],
      ['Fixture Township', 'Fixture City'],
      ['Treasurer', 'Clerk'],
      ['Trustee', 'County Trustee'],
      ['Term Expires: 2028', 'Officeholder-elect'],
    ] as const)
      expect(rows(html().replace(from, to))).toEqual([]);
    expect(rows(html().replace('2026', '2030')).map((r) => r.office_title)).toEqual([
      'Trustee',
      'Treasurer',
    ]);
    expect(rows(html().replace('2028', '2024')).map((r) => r.office_title)).toEqual([
      'Clerk',
      'Treasurer',
    ]);
    expect(parseKsTownships(butler, html(), today).kind).toBe('format');
    expect(parseKsTownships(douglas, [pdf()], today).kind).toBe('format');
  });
  it('revalidates the exact source, county, single seat, original freshness and evidence when replayed', () => {
    const f = fixture();
    for (const override of [
      { units: f.units.map((u) => ({ ...u, census_active: false })) },
      { refs: f.refs.concat(f.refs) },
      { refs: f.refs.map((r) => ({ ...r, county_geoid: douglas.fips })) },
      { refs: f.refs.map((r) => ({ ...r, district_key: 'tiger:cousub:2004500001' })) },
      { refs: f.refs.map((r) => ({ ...r, template_key: 'township-supervisors' })) },
      { refs: f.refs.map((r) => ({ ...r, seats: 2 })) },
      { checkedAt: '2026-12-21T00:00:00.000Z' },
      { outcomes: { [butler.key]: 'refused' } },
      { rows: f.rows.concat(f.rows) },
      ...[
        { quote: 'Different' },
        { name: 'Another Officer' },
        { source_url: douglas.url },
        { term_end: '2028' },
        { unit_kind: 'city' as const },
        { body_size: 5 },
        { seat: 'District 1' },
      ].map((o) => ({ rows: f.rows.map((r) => ({ ...r, ...o })) })),
    ])
      expect(placeDirectoryRows({ ...f, ...override }).holdings).toEqual([]);
    expect(placeDirectoryRows({ ...f, today: '2026-12-28' }).holdings).toHaveLength(3);
    const other = rows(
      pdf().map((r) => (r.str === 'Taylor Sample' ? { ...r, str: 'Sky Example' } : r)),
    ).slice(0, 1);
    expect(
      placeDirectoryRows({ ...f, rows: f.rows.concat(other) }).holdings.map((h) => h.officeKey),
    ).toEqual(['ks-sample-1', 'ks-sample-2']);
  });
  it('limits retrieval to reviewed pages, declines redirects and stops before turnover', async () => {
    const sources = await loadSources();
    for (const source of ksTownships)
      expect(sources.find((e) => e.id === source.key)).toMatchObject({
        state: 'KS',
        url: source.url,
        cadence: 'weekly',
      });
    const bucket = createMemoryBucket(),
      calls: string[] = [];
    let redirect = false;
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        calls.push(req.url);
        expect(req.followRedirect?.('https://example.org/')).toBe(false);
        expect(req.transientStream).toBe(true);
        const bytes = Buffer.from(html());
        await consume(Readable.from([bytes]), {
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
          finalUrl: redirect ? 'https://example.org/' : req.url,
          status: 200,
          aborted: false,
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(checkedAt) });
    expect((await readKsTownships(ctx, douglas)).kind).toBe('ok');
    redirect = true;
    expect((await readKsTownships(ctx, douglas)).kind).toBe('fetch_error');
    redirect = false;
    expect((await readKsTownships(ctx, { ...douglas })).kind).toBe('not_found');
    expect((await readKsTownships({ ...ctx, today: '2027-01-01' }, douglas)).kind).toBe('ok');
    expect((await readKsTownships({ ...ctx, today: '2029-01-01' }, douglas)).kind).toBe(
      'not_found',
    );
    expect(calls).toEqual([douglas.url, douglas.url, douglas.url]);
  });

  it('keeps trustees and treasurers live while holding pre-turnover clerks and re-accepting updated clerks', () => {
    for (const [data, source] of [
      [pdf(), butler],
      [html(), douglas],
    ] as const) {
      const parsed = parseKsTownships(
        source,
        typeof data === 'string' ? data : [data],
        '2027-01-11',
      );
      expect(parsed.kind).toBe('ok');
      if (parsed.kind !== 'ok') throw Error('Expected ok');
      const stored = parsed.rows.map(directoryHolderOf).filter((r) => r !== null);
      const base = fixture(data, source);
      const placed = placeDirectoryRows({
        ...base,
        today: '2027-01-11',
        checkedAt: '2027-01-11T03:00:00.000Z',
        rows: stored,
      });
      expect(placed.holdings.map((h) => h.officeKey)).toEqual([
        'ks-sample-0',
        'ks-sample-1',
        'ks-sample-2',
      ]);
      expect(
        placed.holdings.find((h) => h.officeKey === 'ks-sample-0')?.termEndedOn,
      ).toBeUndefined();
      expect(
        placed.holdings.find((h) => h.officeKey === 'ks-sample-2')?.termEndedOn,
      ).toBeUndefined();
      expect(placed.holdings.find((h) => h.officeKey === 'ks-sample-1')?.termEndedOn).toBe(
        source === butler ? '2027-01-10' : '2026-12-31',
      );
      const expired = placeDirectoryRows({
        ...base,
        today: '2027-03-12',
        checkedAt: '2027-01-11T03:00:00.000Z',
        rows: stored,
      });
      expect(expired.holdings.map((h) => h.officeKey)).toEqual(['ks-sample-0', 'ks-sample-2']);
    }

    // Updated Douglas list printing a post-2027 clerk term end is accepted as current on/after Jan 11.
    const douglasUpdatedHtml = html().replace('Term Expires: 2026', 'Term Expires: 2030');
    const douglasParsed = parseKsTownships(douglas, douglasUpdatedHtml, '2027-01-11');
    expect(douglasParsed.kind).toBe('ok');
    if (douglasParsed.kind !== 'ok') throw Error('Expected ok');
    const douglasRows = douglasParsed.rows.map(directoryHolderOf).filter((r) => r !== null);
    const douglasPlaced = placeDirectoryRows({
      ...fixture(html(), douglas),
      today: '2027-01-11',
      checkedAt: '2027-01-11T03:00:00.000Z',
      rows: douglasRows,
    });
    expect(douglasPlaced.holdings.map((h) => h.officeKey)).toEqual([
      'ks-sample-0',
      'ks-sample-1',
      'ks-sample-2',
    ]);
    expect(
      douglasPlaced.holdings.find((h) => h.officeKey === 'ks-sample-1')?.termEndedOn,
    ).toBeUndefined();

    // Updated Miami list with post-2027 clerk term heading and/or revision date >= 2027-01-11 is accepted as current.
    const miamiUpdatedPage = [
      ...line(701, { 225: miami.heading }),
      ...line(681, { 257: 'Trustee and Treasurer' }),
      ...line(660, { 225: '4-Year Term: January 2025 – January 2029' }),
      ...line(638, { 271: 'Township Clerk' }),
      ...line(617, { 225: '4-Year Term: January 2027 – January 2031' }),
      ...line(555, { 56: 'FIXTURE' }),
      ...line(545, { 148: 'Trustee', 229: 'Taylor Sample' }),
      ...line(504, { 144: 'Treasurer', 232: 'River Example' }),
      ...line(464, { 152: 'Clerk', 211: 'Terry Fixture' }),
      ...line(40, { 499: 'Rev 01.15.2027' }),
    ];
    const miamiParsed = parseKsTownships(miami, [miamiUpdatedPage], '2027-01-15');
    expect(miamiParsed.kind).toBe('ok');
    if (miamiParsed.kind !== 'ok') throw Error('Expected ok');
    const miamiRows = miamiParsed.rows.map(directoryHolderOf).filter((r) => r !== null);
    const miamiPlaced = placeDirectoryRows({
      ...fixture(pdf(), miami),
      today: '2027-01-15',
      checkedAt: '2027-01-15T03:00:00.000Z',
      rows: miamiRows,
    });
    expect(miamiPlaced.holdings.map((h) => h.officeKey)).toEqual([
      'ks-sample-0',
      'ks-sample-2',
      'ks-sample-1',
    ]);
    expect(
      miamiPlaced.holdings.find((h) => h.officeKey === 'ks-sample-1')?.termEndedOn,
    ).toBeUndefined();
    expect(ksPeriod('2027-01-15', 'Clerk', { asOf: '2027-01-15' })).toBe(true);
    expect(ksPeriod('2027-01-15', 'Clerk', { termEnd: '2030' })).toBe(true);
  });

  it('allows county, city, and school rows from Douglas County elected officials to place cleanly', () => {
    const douglasWithOthers = html().replace(
      '</div><div class="tab-pane" id="b"></div></div></div>',
      '</div><div class="tab-pane" id="b"></div></div></div>' +
        '<div class="views-bootstrap-tabs"><div class="nav-tabs">' +
        '<button class="nav-link" aria-controls="c-co" data-bs-target="#c-co">County Officials</button>' +
        '<button class="nav-link" aria-controls="c-city" data-bs-target="#c-city">Lawrence</button>' +
        '<button class="nav-link" aria-controls="c-sch" data-bs-target="#c-sch">Lawrence USD 497</button>' +
        '</div><div class="tab-content">' +
        '<div class="tab-pane" id="c-co"><div class="official-details"><h3 class="card-title">Morgan Vance</h3><h4 class="card-title">County Clerk</h4><div>Term Expires: 2028</div></div></div>' +
        '<div class="tab-pane" id="c-city"><div class="official-details"><h3 class="card-title">Casey Lin</h3><h4 class="card-title">City Commission</h4><div>Term Expires: 2028</div></div></div>' +
        '<div class="tab-pane" id="c-sch"><div class="official-details"><h3 class="card-title">Jordan Ortiz</h3><h4 class="card-title">Public School Board Member</h4><div>Term Expires: 2028</div></div></div>' +
        '</div></div>',
    );
    const parsed = parseKsTownships(douglas, douglasWithOthers, today);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') throw Error('Expected ok');
    expect(parsed.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle])).toEqual(
      expect.arrayContaining([
        ['county', 'Douglas County', 'County Clerk'],
        ['city', 'Lawrence', 'City Commission'],
        ['school_district', 'Lawrence USD 497', 'Public School Board Member'],
      ]),
    );
    const holders = parsed.rows.map(directoryHolderOf).filter((r) => r !== null);
    const countyUnit = jurisdiction('census:200450', {
      state: 'KS',
      kind: 'county',
      name: 'Douglas County',
      census_active: true,
    });
    const cityUnit = jurisdiction('census:200451', {
      state: 'KS',
      kind: 'city',
      name: 'Lawrence city',
      census_active: true,
    });
    const schoolUnit = jurisdiction('census:200452', {
      state: 'KS',
      kind: 'school_district',
      name: 'Lawrence USD 497',
      census_active: true,
    });
    const countyClerk = office('ks-douglas-county-clerk', {
      title: 'Douglas County Clerk',
      jurisdiction_key: countyUnit.source_key,
      district_key: 'county:20045',
      office_type_id: 'county-clerk',
      seats: 1,
    });
    const cityCouncil = office('ks-lawrence-city-commission', {
      title: 'Lawrence City Commission',
      jurisdiction_key: cityUnit.source_key,
      district_key: 'place:2038900',
      office_type_id: 'city-council',
      seats: 5,
    });
    const schoolBoard = office('ks-lawrence-usd-497-school-board', {
      title: 'Lawrence USD 497 Board of Education',
      jurisdiction_key: schoolUnit.source_key,
      district_key: 'unsd:2008490',
      office_type_id: 'school-board',
      seats: 7,
    });
    const base = fixture(html(), douglas);
    const allRecords = new Map(base.records);
    for (const o of [countyClerk, cityCouncil, schoolBoard]) allRecords.set(o.slug, o);
    const placed = placeDirectoryRows({
      ...base,
      units: [...base.units, countyUnit, cityUnit, schoolUnit],
      records: allRecords,
      offices: [...base.offices, ...[countyClerk, cityCouncil, schoolBoard].map(bodyOfficeOf)],
      rows: holders,
    });
    expect(placed.listed.filter((d) => d.reason === 'directory_out_of_scope')).toEqual([]);
    expect(placed.holdings.map((h) => h.officeKey)).toEqual(
      expect.arrayContaining([
        'ks-sample-0',
        'ks-sample-1',
        'ks-sample-2',
        countyClerk.slug,
        cityCouncil.slug,
        schoolBoard.slug,
      ]),
    );
  });
});
