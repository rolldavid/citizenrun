import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  caCounties,
  caCountyFact,
  caCountySources,
  caCountyTermWindow,
  parseCaCounty,
  readCaCounty,
  type CaCountySource,
} from './ca-county.ts';

const [sheriff, assessor] = caCountySources;
const today = '2026-12-20',
  checkedAt = today + 'T11:00:00.000Z';
const lastModified = 'Tue, 01 Sep 2026 23:17:04 GMT';
const article = '2026-10-30T17:06:26+00:00';
const name = 'Taylor Sample';
function cards(countyName = 'Alameda', modified = article) {
  const map = Object.fromEntries(
    caCounties.slice(0, 57).map((county, i) => [
      String(i + 1),
      {
        county,
        name: county === countyName ? name : 'Vacant Position',
        position: 'Sheriff',
        phone: 'Private',
      },
    ]),
  );
  return (
    '<meta property="article:modified_time" content="' +
    modified +
    '"><script>\nconst sheriffData = ' +
    JSON.stringify(map) +
    ';\n</script>' +
    Object.entries(map)
      .map(
        ([id, entry]) =>
          '<div class="sheriff-card" data-id="' +
          id +
          '"><div class="info-sheriff"><h3>' +
          entry.name +
          '</h3><p class="info-position"><span>' +
          entry.position +
          '</span></p><p>contact@example.org</p></div></div>',
      )
      .join('')
  );
}
function contacts() {
  const headings = [
    'County',
    'Assessor',
    'Auditor-Controller',
    'Clerk of the Board',
    'Tax Collector',
    'Board Member',
  ];
  return (
    '<h1>Listing of County Assessors, Auditors and Auditor-Controllers, Clerks of the Board, and Tax Collectors</h1><table><tr>' +
    headings.map((s) => '<th>' + s + '</th>').join('') +
    '</tr>' +
    caCounties
      .map(
        (county, i) =>
          '<tr><td>' +
          String(i + 1) +
          '. ' +
          county +
          '</td><td><a href="https://example.org/">' +
          (i === 0 ? name : 'Vacant Position') +
          '</a><br>555-0101</td><td>Private Contact</td><td>Different Sample</td><td>Someone Else</td><td>contact@example.org</td></tr>',
      )
      .join('') +
    '</table>'
  );
}
function fixture(s: CaCountySource) {
  const u = jurisdiction('census:123083', {
    state: 'CA',
    kind: 'county',
    name: 'Alameda County',
    census_active: true,
  });
  const o = office('ca-sample', {
    title: u.name + ' ' + s.title,
    jurisdiction_key: u.source_key,
    district_key: 'tiger:county:06001',
    office_type_id: s.type,
    seats: 1,
    partisan: false,
  });
  const ref = officeRef(o.slug, {
    county_geoid: '06001',
    jurisdiction_key: u.source_key,
    jurisdiction_kind: 'county',
    office_type_id: s.type,
    template_key: s.template,
    district_key: o.district_key,
    seats: 1,
  });
  const data = parseCaCounty(s, s === sheriff ? cards() : contacts(), lastModified, today);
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
    outcomes: { [s.key]: 'ok' } as const,
  };
  return { input, r, u, o, ref };
}

function sheriffCountyFixture(opts: {
  readonly county: string;
  readonly unitKey: string;
  readonly fips: string;
  readonly slug: string;
  readonly modified: string;
  readonly readDay: string;
}) {
  const u = jurisdiction(opts.unitKey, {
    state: 'CA',
    kind: 'county',
    name: `${opts.county} County`,
    census_active: true,
  });
  const o = office(opts.slug, {
    title: `${opts.county} County Sheriff`,
    jurisdiction_key: u.source_key,
    district_key: `tiger:county:${opts.fips}`,
    office_type_id: sheriff.type,
    seats: 1,
    partisan: false,
  });
  const ref = officeRef(o.slug, {
    county_geoid: opts.fips,
    jurisdiction_key: u.source_key,
    jurisdiction_kind: 'county',
    office_type_id: sheriff.type,
    template_key: sheriff.template,
    district_key: o.district_key,
    seats: 1,
  });
  const data = parseCaCounty(
    sheriff,
    cards(opts.county, opts.modified),
    lastModified,
    opts.readDay,
  );
  if (data.kind !== 'ok' || data.rows.length !== 1 || !data.rows[0])
    throw Error(`Fixture not parsed for ${opts.county}`);
  const r = directoryHolderOf(data.rows[0]);
  if (!r) throw Error(`Fixture not stored for ${opts.county}`);
  const readCheckedAt = `${opts.readDay}T11:00:00.000Z`;
  const input = {
    today: opts.readDay,
    checkedAt: readCheckedAt,
    rows: [r],
    records: new Map([[o.slug, o]]),
    offices: [bodyOfficeOf(o)],
    refs: [ref],
    units: [u],
    outcomes: { [sheriff.key]: 'ok' } as const,
  };
  return { input, r, readCheckedAt };
}

describe('California single county offices', () => {
  it('joins the exact office to a dated public page without inheriting dates, party or contacts', () => {
    for (const s of caCountySources) {
      const { input, r } = fixture(s);
      const data = placeDirectoryRows(input);
      expect(data.holdings).toHaveLength(1);
      expect(data.holdings[0]).toMatchObject({
        name,
        officeKey: 'ca-sample',
        since: null,
        termEnd: null,
        proof: { source_url: s.url, checked_at: checkedAt, quote: r.quote },
      });
      expect(data.holdings[0]?.rosterParty).toBeUndefined();
      expect(r.as_of).toBe(s.earliest);
      expect(JSON.stringify([r, data])).not.toMatch(/Private|Different|Someone|@example|555-0101/);
    }
  });
  it('requires unique county and card IDs and exact name and position agreement with the map', () => {
    const html = cards();
    for (const [from, to] of [
      ['"county":"Alameda"', '"county":"Amador"'],
      ['data-id="1"', 'data-id="2"'],
      ['"county":"Alameda"', '"county":"Amador","county":"Alameda"'],
      ['data-id="1"', 'data-id="999"'],
      ['<h3>Taylor Sample', '<h3>Another Sample'],
      ['<span>Sheriff', '<span>Deputy Sheriff'],
      ['const sheriffData = ', 'const sheriffData = someFunction() + '],
      [article, '2025-10-30T17:06:26+00:00'],
      [article, '2026-12-30T17:06:26+00:00'],
    ] as const)
      expect(parseCaCounty(sheriff, html.replace(from, to), lastModified, today).kind).toBe(
        'format',
      );
  });
  it('withholds footnoted, reshaped, stale or duplicate assessor entries', () => {
    const html = contacts();
    for (const [from, to] of [
      ['1. Alameda', '1. Amador'],
      ['1. Alameda', '2. Alameda'],
      ['<th>Assessor', '<th>Clerk'],
      ['</a><br>', '</a><a href="#note3">1</a><br>'],
      ['</a><br>', '</a> (Acting)<br>'],
      ['Taylor Sample', 'Unknown Officer'],
    ] as const)
      expect(parseCaCounty(assessor, html.replace(from, to), lastModified, today).kind).toBe(
        'format',
      );
    expect(
      parseCaCounty(
        assessor,
        html.replace(
          '3. Amador</td><td><a href="https://example.org/">Vacant Position',
          '3. Amador</td><td><a href="https://example.org/">Taylor Sample',
        ),
        lastModified,
        today,
      ).kind,
    ).toBe('format');
    for (const modified of [
      null,
      '',
      'Wed, 09 Dec 2020 19:40:10 GMT',
      'Mon, 21 Dec 2026 19:40:10 GMT',
    ])
      expect(parseCaCounty(assessor, html, modified, today).kind).toBe('format');
  });
  it('rejects ambiguous or changed evidence when reusing stored rows', () => {
    for (const s of caCountySources) {
      const { input, r, u, o, ref } = fixture(s);
      expect(placeDirectoryRows({ ...input, today: '2026-12-28' }).holdings).toHaveLength(1);
      for (const override of [
        { rows: [r, r] },
        { units: [u, u] },
        { units: [{ ...u, state: 'GA' }] },
        { refs: [ref, ref] },
        { outcomes: { [s.key]: 'refused' } as const },
        { checkedAt: '2026-12-19T11:00:00.000Z' },
        ...[
          { term_start: '2023-01-01' },
          { office_title: 'Treasurer' },
          { as_of: '2026-12-19' },
          { name: 'Other Example' },
          { source_url: 'https://example.org/' },
          { roster_party: 'democratic' as const },
        ].map((p) => ({ rows: [{ ...r, ...p }] })),
        ...[
          { template_key: 'county-tax-collector' },
          { county_geoid: '06003' },
          { seats: 2 },
          { district_key: 'tiger:county:06003' },
          { office_type_id: 'county-clerk' },
        ].map((p) => ({ refs: [{ ...ref, ...p }] })),
        { records: new Map([[o.slug, { ...o, title: 'Alameda County Clerk' }]]) },
      ])
        expect(placeDirectoryRows({ ...input, ...override }).holdings).toEqual([]);
      expect(caCountyFact(s, r.quote.split(' … '), '2026-12-19')).toBeNull();
    }
    expect(caCountyFact(sheriff, [article, 'El Dorado', 'Sheriff', name], today)).toBeNull();
    expect(
      caCountyFact(assessor, [lastModified, '38. San Francisco', 'Assessor', name], today),
    ).toBeNull();
  });
  it('reads each registered page transiently and stops at the date of review', async () => {
    const sources = await loadSources(),
      bucket = createMemoryBucket(),
      calls: string[] = [];
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        calls.push(req.url);
        expect(req.transientStream).toBe(true);
        expect(req.followRedirect?.('https://example.org')).toBe(false);
        const bytes = Buffer.from(req.url === sheriff.url ? cards() : contacts());
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          bytes: bytes.length,
          finalUrl: req.url,
          status: 200,
          aborted: false,
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(checkedAt) });
    for (const s of caCountySources) {
      expect(sources.find((e) => e.id === s.key)).toMatchObject({
        state: 'CA',
        url: s.url,
        cadence: 'weekly',
      });
      expect((await readCaCounty(ctx, s)).kind).toBe('ok');
      expect((await readCaCounty({ ...ctx, today: s.stop }, s)).kind).toBe('ok');
      expect((await readCaCounty({ ...ctx, today: '2026-12-19' }, s)).kind).toBe('not_found');
    }
    expect(assessor.stop).toBe('2027-01-04');
    expect((await readCaCounty({ ...ctx, today: '2027-01-03' }, assessor)).kind).toBe('ok');
    expect((await readCaCounty({ ...ctx, today: '2027-01-10' }, assessor)).kind).toBe('ok');
    expect(calls).toEqual([
      sheriff.url,
      sheriff.url,
      assessor.url,
      assessor.url,
      assessor.url,
      assessor.url,
    ]);
  });

  it('holds stale pre-turnover assessors through 60 days while promoting post-turnover dated pages immediately', () => {
    const assessorFixture = fixture(assessor);
    expect(
      placeDirectoryRows({ ...assessorFixture.input, today: '2027-01-03' }).holdings[0]
        ?.termEndedOn,
    ).toBeUndefined();
    const heldJan4 = placeDirectoryRows({
      ...assessorFixture.input,
      today: '2027-01-04',
      checkedAt: '2027-01-04T11:00:00.000Z',
      outcomes: { [assessor.key]: 'not_found' },
      retainedChecks: { [assessor.key]: checkedAt },
    }).holdings;
    expect(heldJan4).toHaveLength(1);
    expect(heldJan4[0]?.termEndedOn).toBe('2027-01-03');
    // Re-reading an unedited page (Last-Modified still Sep 1, 2026) on Jan 5 stays held and expires Mar 5.
    const staleJan5Read = parseCaCounty(assessor, contacts(), lastModified, '2027-01-05');
    if (staleJan5Read.kind !== 'ok' || !staleJan5Read.rows[0]) throw Error('missing stale jan5');
    const staleJan5Row = directoryHolderOf(staleJan5Read.rows[0]);
    if (!staleJan5Row) throw Error('missing stale jan5 holder');
    expect(
      placeDirectoryRows({
        ...assessorFixture.input,
        rows: [staleJan5Row],
        today: '2027-01-05',
        checkedAt: '2027-01-05T11:00:00.000Z',
      }).holdings[0]?.termEndedOn,
    ).toBe('2027-01-03');
    expect(
      placeDirectoryRows({
        ...assessorFixture.input,
        rows: [staleJan5Row],
        today: '2027-03-05',
        checkedAt: '2027-03-05T11:00:00.000Z',
      }).holdings,
    ).toEqual([]);
    // A page with Last-Modified after term end (Jan 5, 2027) is immediately current and stays current past Mar 5.
    const updatedModified = 'Tue, 05 Jan 2027 18:00:00 GMT';
    for (const checkDay of ['2027-01-05', '2027-03-05'] as const) {
      const freshRead = parseCaCounty(assessor, contacts(), updatedModified, checkDay);
      if (freshRead.kind !== 'ok' || !freshRead.rows[0]) throw Error('missing fresh read');
      const freshRow = directoryHolderOf(freshRead.rows[0]);
      if (!freshRow) throw Error('missing fresh holder');
      const seated = placeDirectoryRows({
        ...assessorFixture.input,
        rows: [freshRow],
        today: checkDay,
        checkedAt: `${checkDay}T11:00:00.000Z`,
      }).holdings;
      expect(seated, checkDay).toHaveLength(1);
      expect(seated[0]?.termEndedOn, checkDay).toBeUndefined();
    }
    expect(
      placeDirectoryRows({
        ...assessorFixture.input,
        today: '2027-03-04',
        checkedAt: '2027-03-04T11:00:00.000Z',
        outcomes: { [assessor.key]: 'not_found' },
        retainedChecks: { [assessor.key]: checkedAt },
      }).holdings[0]?.termEndedOn,
    ).toBe('2027-01-03');
    expect(
      placeDirectoryRows({
        ...assessorFixture.input,
        today: '2027-03-05',
        checkedAt: '2027-03-05T11:00:00.000Z',
        outcomes: { [assessor.key]: 'not_found' },
        retainedChecks: { [assessor.key]: checkedAt },
      }).holdings,
    ).toEqual([]);

    const sheriffFixture = fixture(sheriff);
    expect(sheriff.stop).toBe('2029-01-08');
    // Sheriffs elected in 2022 serve a six-year term (next election 2028); stay seated cleanly in 2027-2028.
    for (const midTermDay of ['2027-03-01', '2027-04-30', '2029-01-07']) {
      const seated = placeDirectoryRows({
        ...sheriffFixture.input,
        today: midTermDay,
      }).holdings;
      expect(seated).toHaveLength(1);
      expect(seated[0]?.termEndedOn).toBeUndefined();
    }
    const heldJan8 = placeDirectoryRows({
      ...sheriffFixture.input,
      today: '2029-01-08',
      checkedAt: '2029-01-08T11:00:00.000Z',
      outcomes: { [sheriff.key]: 'not_found' },
      retainedChecks: { [sheriff.key]: checkedAt },
    }).holdings;
    expect(heldJan8).toHaveLength(1);
    expect(heldJan8[0]?.termEndedOn).toBe('2029-01-07');
    expect(
      placeDirectoryRows({
        ...sheriffFixture.input,
        today: '2029-03-08',
        checkedAt: '2029-03-08T11:00:00.000Z',
        outcomes: { [sheriff.key]: 'not_found' },
        retainedChecks: { [sheriff.key]: checkedAt },
      }).holdings[0]?.termEndedOn,
    ).toBe('2029-01-07');
    expect(
      placeDirectoryRows({
        ...sheriffFixture.input,
        today: '2029-03-09',
        checkedAt: '2029-03-09T11:00:00.000Z',
        outcomes: { [sheriff.key]: 'not_found' },
        retainedChecks: { [sheriff.key]: checkedAt },
      }).holdings,
    ).toEqual([]);
  });

  it('keeps Los Angeles and San Bernardino sheriffs on their charter gubernatorial terms instead of January 2029', () => {
    // Pre-Dec-7 CSSA snapshot predates Los Angeles County's Dec 7, 2026 term start and is rejected.
    expect(caCountyTermWindow(sheriff, 'Los Angeles', '2026-10-30')).toEqual({
      stop: '2026-12-07',
      termEnd: '2026-12-06',
    });
    expect(
      caCountyFact(sheriff, [article, 'Los Angeles', 'Sheriff', name], '2026-12-20'),
    ).toBeNull();

    // Post-Dec-7 Los Angeles snapshot runs through 2030-12-01 (Charter art. IV, § 13), not Jan 2029.
    const la = sheriffCountyFixture({
      county: 'Los Angeles',
      unitKey: 'census:123085',
      fips: '06037',
      slug: 'ca-los-angeles-county-sheriff',
      modified: '2026-12-15T17:00:00+00:00',
      readDay: '2026-12-20',
    });
    for (const day of ['2026-12-20', '2027-03-01', '2029-01-08', '2029-03-09', '2030-12-01']) {
      const seated = placeDirectoryRows({
        ...la.input,
        today: day,
        checkedAt: `${day}T11:00:00.000Z`,
        outcomes: { [sheriff.key]: 'not_found' },
        retainedChecks: { [sheriff.key]: la.readCheckedAt },
      }).holdings;
      expect(seated, day).toHaveLength(1);
      expect(seated[0]?.termEndedOn, day).toBeUndefined();
    }
    expect(
      placeDirectoryRows({
        ...la.input,
        today: '2030-12-02',
        checkedAt: '2030-12-02T11:00:00.000Z',
        outcomes: { [sheriff.key]: 'not_found' },
        retainedChecks: { [sheriff.key]: la.readCheckedAt },
      }).holdings[0]?.termEndedOn,
    ).toBe('2030-12-01');
    expect(
      placeDirectoryRows({
        ...la.input,
        today: '2031-01-30',
        checkedAt: '2031-01-30T11:00:00.000Z',
        outcomes: { [sheriff.key]: 'not_found' },
        retainedChecks: { [sheriff.key]: la.readCheckedAt },
      }).holdings[0]?.termEndedOn,
    ).toBe('2030-12-01');
    expect(
      placeDirectoryRows({
        ...la.input,
        today: '2031-01-31',
        checkedAt: '2031-01-31T11:00:00.000Z',
        outcomes: { [sheriff.key]: 'not_found' },
        retainedChecks: { [sheriff.key]: la.readCheckedAt },
      }).holdings,
    ).toEqual([]);

    // San Bernardino pre-Jan-4 snapshot ends 2027-01-03 (held 60 days through 2027-03-04), not 2029.
    const sbPrior = sheriffCountyFixture({
      county: 'San Bernardino',
      unitKey: 'census:161110',
      fips: '06071',
      slug: 'ca-san-bernardino-county-sheriff',
      modified: article,
      readDay: '2026-12-20',
    });
    expect(
      placeDirectoryRows({ ...sbPrior.input, today: '2027-01-03' }).holdings[0]?.termEndedOn,
    ).toBeUndefined();
    expect(
      caCountyFact(sheriff, [article, 'San Bernardino', 'Sheriff', name], '2027-01-04'),
    ).toBeNull();
    expect(
      placeDirectoryRows({
        ...sbPrior.input,
        today: '2027-01-04',
        checkedAt: '2027-01-04T11:00:00.000Z',
        outcomes: { [sheriff.key]: 'not_found' },
        retainedChecks: { [sheriff.key]: sbPrior.readCheckedAt },
      }).holdings[0]?.termEndedOn,
    ).toBe('2027-01-03');
    expect(
      placeDirectoryRows({
        ...sbPrior.input,
        today: '2027-03-04',
        checkedAt: '2027-03-04T11:00:00.000Z',
        outcomes: { [sheriff.key]: 'not_found' },
        retainedChecks: { [sheriff.key]: sbPrior.readCheckedAt },
      }).holdings[0]?.termEndedOn,
    ).toBe('2027-01-03');
    expect(
      placeDirectoryRows({
        ...sbPrior.input,
        today: '2027-03-05',
        checkedAt: '2027-03-05T11:00:00.000Z',
        outcomes: { [sheriff.key]: 'not_found' },
        retainedChecks: { [sheriff.key]: sbPrior.readCheckedAt },
      }).holdings,
    ).toEqual([]);

    // Post-Jan-4 San Bernardino snapshot runs through 2031-01-05 (Charter art. III, § 303), not Jan 2029.
    const sbCurrent = sheriffCountyFixture({
      county: 'San Bernardino',
      unitKey: 'census:161110',
      fips: '06071',
      slug: 'ca-san-bernardino-county-sheriff',
      modified: '2027-01-10T17:00:00+00:00',
      readDay: '2027-01-10',
    });
    for (const day of ['2027-01-10', '2029-01-08', '2029-03-09', '2031-01-05']) {
      const seated = placeDirectoryRows({
        ...sbCurrent.input,
        today: day,
        checkedAt: `${day}T11:00:00.000Z`,
        outcomes: { [sheriff.key]: 'not_found' },
        retainedChecks: { [sheriff.key]: sbCurrent.readCheckedAt },
      }).holdings;
      expect(seated, day).toHaveLength(1);
      expect(seated[0]?.termEndedOn, day).toBeUndefined();
    }
    expect(
      placeDirectoryRows({
        ...sbCurrent.input,
        today: '2031-01-06',
        checkedAt: '2031-01-06T11:00:00.000Z',
        outcomes: { [sheriff.key]: 'not_found' },
        retainedChecks: { [sheriff.key]: sbCurrent.readCheckedAt },
      }).holdings[0]?.termEndedOn,
    ).toBe('2031-01-05');
    expect(
      placeDirectoryRows({
        ...sbCurrent.input,
        today: '2031-03-06',
        checkedAt: '2031-03-06T11:00:00.000Z',
        outcomes: { [sheriff.key]: 'not_found' },
        retainedChecks: { [sheriff.key]: sbCurrent.readCheckedAt },
      }).holdings[0]?.termEndedOn,
    ).toBe('2031-01-05');
    expect(
      placeDirectoryRows({
        ...sbCurrent.input,
        today: '2031-03-07',
        checkedAt: '2031-03-07T11:00:00.000Z',
        outcomes: { [sheriff.key]: 'not_found' },
        retainedChecks: { [sheriff.key]: sbCurrent.readCheckedAt },
      }).holdings,
    ).toEqual([]);
  });
});
