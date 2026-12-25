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
  laSources,
  laCommittees,
  laOffices,
  laParishes,
  parseLaOfficials,
  readLaOfficials,
} from './la-parishes.ts';
const today = '2026-12-20',
  checkedAt = today + 'T03:00:00.000Z';
const [sheriff] = laOffices;
type Source = (typeof laOffices)[number];
const header =
  'OfficeTitle,OfficeTitleDescription,FirstName,LastName,Suffix,Address,City,State,Zip,Phone,Party,Race,Gender,ExpDate,Parish';
function csv(source: Source = sheriff) {
  const cells = laParishes.map((n, i) => [
    source.title,
    '',
    i === 0 ? 'Taylor' : 'Vacant',
    'Sample',
    '',
    'Private',
    'Private',
    'LA',
    '00000',
    'omit@example.org',
    'Republican',
    'Private',
    'Private',
    source.expiry,
    n.toUpperCase().replace('DE SOTO', 'DESOTO'),
  ]);
  return [header.split(','), ...cells]
    .map((row) => row.map((c) => '"' + c + '"').join(',') + ' ')
    .join('\r\n');
}
function fixture(s: Source = sheriff) {
  const u = jurisdiction('census:999001', {
    state: 'LA',
    kind: 'county',
    name: 'Acadia Parish',
    census_active: true,
  });
  const o = office('la-sample', {
    title: u.name + ' ' + s.title,
    jurisdiction_key: u.source_key,
    district_key: 'tiger:county:22001',
    office_type_id: s.type,
    seats: 1,
  });
  const ref = officeRef(o.slug, {
    county_geoid: '22001',
    jurisdiction_key: u.source_key,
    jurisdiction_kind: 'county',
    office_type_id: s.type,
    template_key: s.template,
    district_key: o.district_key,
    seats: 1,
  });
  const data = parseLaOfficials(s, csv(s), today);
  if (data.kind !== 'ok' || !data.rows[0]) throw Error('Fixture did not parse');
  const r = directoryHolderOf(data.rows[0]);
  if (!r) throw Error('Fixture not stored');
  const input = {
    today,
    checkedAt,
    rows: [r],
    outcomes: { [s.key]: 'ok' },
    records: new Map([[o.slug, o]]),
    offices: [bodyOfficeOf(o)],
    refs: [ref],
    units: [u],
  };
  return { input, r, u, o, ref };
}
describe('Louisiana Office exports', () => {
  it.each(laOffices)(
    'retains a single current $title with explicit expiration and no other personal fields',
    (s) => {
      const { input } = fixture(s);
      const result = placeDirectoryRows(input);
      expect(result.holdings).toHaveLength(1);
      const [mm, dd, yyyy] = s.expiry.split('/');
      const proof = {
        source_url: s.url,
        checked_at: checkedAt,
        quote: [s.title, 'Taylor', 'Sample', 'Republican', s.expiry, 'ACADIA'].join(' … '),
      };
      expect(result.holdings[0]).toMatchObject({
        officeKey: 'la-sample',
        name: 'Taylor Sample',
        rosterParty: 'republican',
        since: null,
        termEnd: [yyyy, mm, dd].join('-'),
        proof,
        termEndProof: proof,
      });
      expect(JSON.stringify([input.rows, result, parseLaOfficials(s, csv(s), today)])).not.toMatch(
        /Private|@example/,
      );
    },
  );
  it('retains a printed given name with a quoted nickname without guessing a first name', () => {
    const d = parseLaOfficials(sheriff, csv().replace('Taylor', "Taylor 'Tay'"), today);
    expect(d.kind === 'ok' && d.rows[0]?.holder).toMatchObject({
      first: 'Taylor',
      last: 'Sample',
      nickname: 'Tay',
      full: "Taylor 'Tay' Sample",
    });
    expect(d.kind === 'ok' && d.rows[0]?.quote).toContain("Taylor 'Tay'");
    const curly = parseLaOfficials(sheriff, csv().replace('Taylor', 'Taylor ‘Tay’'), today);
    expect(curly.kind === 'ok' && curly.rows[0]?.holder?.nickname).toBe('Tay');
    const particle = parseLaOfficials(sheriff, csv().replace('"Sample"', '"St. Pierre"'), today);
    expect(particle.kind === 'ok' && particle.rows[0]?.holder).toMatchObject({
      first: 'Taylor',
      last: 'St. Pierre',
      full: 'Taylor St. Pierre',
    });
    expect(parseLaOfficials(sheriff, csv().replace('"Sample"', '"Smith Jones"'), today).kind).toBe(
      'format',
    );
    expect(parseLaOfficials(sheriff, csv().replace('Taylor', "'Tay'"), today).kind).toBe('format');
  });
  it('rejects drift, partial files, wrong offices, unknown and duplicate parishes', () => {
    const f = csv();
    expect(laParishes).toHaveLength(64);
    for (const bad of [
      f.replace('OfficeTitle', 'Office'),
      f.replace('Sheriff', 'Clerk of Court'),
      f.replace('""', '"City"'),
      f.replace('ALLEN', 'ACADIA'),
      f.replace('ACADIA', 'Unknown'),
      f.split('\r\n').slice(0, 60).join('\r\n'),
      f + '\r\n"',
      f.replace('DESOTO', 'DE SOTO COUNTY'),
    ])
      expect(parseLaOfficials(sheriff, bad, today).kind).toBe('format');
  });
  it('rejects blank, nonstandard and expired terms, interim names and ambiguous identities', () => {
    const f = csv();
    for (const bad of [
      f.replace(sheriff.expiry, ''),
      f.replace(sheriff.expiry, '06/30/2026'),
      f.replace(sheriff.expiry, '07/01/2028'),
      f.replace('Taylor', 'Acting Taylor'),
      f.replace('Taylor', 'Taylor@example.org'),
      f.replace('Vacant', 'Taylor'),
      f.replace('Sample', 'Interim'),
    ])
      expect(parseLaOfficials(sheriff, bad, today).kind).toBe('format');
    expect(parseLaOfficials(sheriff, f, '2028-07-01').kind).toBe('format');
  });
  it('keeps only regular parishes, including the stated DESOTO spelling', () => {
    const f = csv().replace('ACADIA', 'SWAP').replace('DESOTO', 'ACADIA').replace('SWAP', 'DESOTO');
    const d = parseLaOfficials(sheriff, f, today);
    expect(d.kind === 'ok' && d.rows[0]?.unit.name).toBe('De Soto');
    const saintVariant = parseLaOfficials(
      sheriff,
      csv()
        .replace('ACADIA', 'SWAP')
        .replace('ST. BERNARD', 'ACADIA')
        .replace('SWAP', 'SAINT BERNARD')
        .replace('LASALLE', 'LA SALLE'),
      today,
    );
    expect(saintVariant.kind === 'ok' && saintVariant.rows[0]?.unit.name).toBe('St. Bernard');
    for (const name of ['LAFAYETTE', 'ORLEANS', 'TERREBONNE', 'EAST BATON ROUGE'])
      expect(
        parseLaOfficials(
          sheriff,
          f.replace('DESOTO', 'SWAP').replace(name, 'DESOTO').replace('SWAP', name),
          today,
        ).kind,
      ).toBe('format');
  });
  it('fails closed on geographic ambiguity, inconsistent office evidence, stale or refused cache rows', () => {
    const { input, r, u, ref, o } = fixture();
    expect(placeDirectoryRows({ ...input, today: '2026-12-28' }).holdings).toHaveLength(1);
    for (const override of [
      { rows: [r, r] },
      { refs: [ref, ref] },
      { units: [u, u] },
      { units: [{ ...u, state: 'MS' }] },
      { units: [{ ...u, census_active: false }] },
      { today: '2026-12-19' },
      { checkedAt: '2026-12-21T10:00:00.000Z' },
      { outcomes: { [r.directory]: 'refused' } as const },
      ...[
        { county_geoid: '22003' },
        { template_key: 'assessor' },
        { office_type_id: 'county-clerk' },
        { seats: 2 },
        { district_key: 'tiger:county:22003' },
      ].map((p) => ({ refs: [{ ...ref, ...p }] })),
      ...[
        { placeholder: true },
        { title: 'Acadia Parish Coroner' },
        { district_key: 'tiger:county:22003' },
      ].map((p) => ({ records: new Map([[o.slug, { ...o, ...p }]]) })),
      ...[
        { term_start: '2024-07-01' },
        { term_end: null },
        { source_url: 'https://example.org/' },
        { seat: '1' },
        { quote: r.quote.replace('ACADIA', 'ALLEN') },
        { name: 'Other Sample' },
        { office_title: 'Coroner' },
        { body_size: 2 },
        { unit_kind: 'city' as const },
      ].map((p) => ({ rows: [{ ...r, ...p }] })),
    ])
      expect(placeDirectoryRows({ ...input, ...override }).holdings).toEqual([]);
  });
  it('limits retrieval to reviewed pages, declines redirects and stops after expiration', async () => {
    const sources = await loadSources();
    for (const source of laSources)
      expect(sources.find((e) => e.id === source.key)).toMatchObject({
        state: 'LA',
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
        const bytes = Buffer.from(csv());
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/csv',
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
    expect((await readLaOfficials(ctx, sheriff)).kind).toBe('ok');
    redirect = true;
    expect((await readLaOfficials(ctx, sheriff)).kind).toBe('fetch_error');
    expect((await readLaOfficials(ctx, { ...sheriff })).kind).toBe('not_found');
    expect((await readLaOfficials({ ...ctx, today: '2028-07-01' }, sheriff)).kind).toBe(
      'not_found',
    );
    expect(calls).toEqual([sheriff.url, sheriff.url]);
  });
});

type Committee = (typeof laCommittees)[number];
const [dem, rep] = laCommittees;
function pecCsv(s: Committee, place = 'ACADIA', given = ['Taylor', 'Jordan']) {
  const lines = laParishes.flatMap((name) => {
    const parish = name.toUpperCase();
    return (parish === place ? given : ['Vacant', 'Vacant']).map((g) =>
      [
        s.title,
        'at Large',
        g,
        'Example',
        '',
        'Private',
        'Private',
        'LA',
        '00000',
        'omit@example.org',
        s.marker,
        'Private',
        'Private',
        s.expiry,
        parish,
      ].join(','),
    );
  });
  return [header, ...lines].join('\n');
}
function committeeFixture(s: Committee = dem) {
  const d = parseLaOfficials(s, pecCsv(s), today);
  if (d.kind !== 'ok') throw Error('Committee fixture failed');
  const rows = d.rows.map(directoryHolderOf).filter((r) => r !== null);
  const u = jurisdiction('party:LA:22001:' + s.party, {
    state: 'LA',
    kind: 'party',
    name: 'Acadia Parish ' + s.label + ' Party',
  });
  const o = office('la-party-' + s.party, {
    title: u.name + ' Executive Committee, Member at Large',
    jurisdiction_key: u.source_key,
    district_key: 'county_approx:' + u.source_key,
    office_type_id: 'party-committee',
    seats: 5,
    partisan: true,
  });
  const ref = officeRef(o.slug, {
    county_geoid: '22001',
    jurisdiction_key: u.source_key,
    jurisdiction_kind: 'party',
    office_type_id: 'party-committee',
    template_key: s.template,
    district_key: o.district_key,
    seats: 5,
  });
  const input = {
    today,
    checkedAt,
    rows,
    records: new Map([[o.slug, o]]),
    offices: [bodyOfficeOf(o)],
    refs: [ref],
    units: [u],
    outcomes: { [s.key]: 'ok' },
  };
  return { input, u, o, ref };
}
describe('Louisiana at-large parish committee seats', () => {
  it.each(laCommittees)(
    'requires a separately stated affiliation and regular end date for $title',
    (s) => {
      const { input, o } = committeeFixture(s);
      const held = placeDirectoryRows(input).holdings;
      expect(held).toHaveLength(2);
      expect(held[0]).toMatchObject({
        officeKey: o.slug,
        rosterParty: s.party,
        termEnd: '2028-04-03',
        since: null,
        proof: {
          quote: [s.title, 'at Large', 'Taylor', 'Example', s.marker, s.expiry, 'ACADIA'].join(
            ' … ',
          ),
        },
      });
      expect(JSON.stringify(held)).not.toMatch(/Private|@example/);
      expect(
        placeDirectoryRows({ ...input, outcomes: {} }).holdings[0]?.rosterParty,
      ).toBeUndefined();
    },
  );
  it('withholds all unusual parish rules, over-capacity groups, mismatched titles and district or division seats', () => {
    for (const s of laCommittees) {
      const f = pecCsv(s);
      for (const bad of [
        f.replace('at Large', 'District 1'),
        f.replace('at Large', 'Division A'),
        f.replace(s.title, 'Member'),
        f.replaceAll(s.marker, 'No Party'),
        f.replaceAll(s.expiry, '04/02/2028'),
        pecCsv(s, 'ACADIA', ['Taylor', 'Taylor']),
        pecCsv(s, 'ACADIA', ['Taylor', 'Jordan', 'Vacant', 'Vacant', 'Vacant', 'Vacant']),
        ...['LAFAYETTE', 'JEFFERSON', 'ORLEANS'].map((n) => pecCsv(s, n)),
      ])
        expect(parseLaOfficials(s, bad, today).kind).toBe('format');
    }
    expect(parseLaOfficials(dem, pecCsv(dem, 'CADDO'), today).kind).toBe('format');
    expect(parseLaOfficials(rep, pecCsv(rep, 'CADDO'), today).kind).toBe('ok');
  });
  it('rejects conflicting identities, changed proof, stale data and the wrong party unit or office', () => {
    const { input, u, ref, o } = committeeFixture();
    const other = committeeFixture(rep).input;
    expect(placeDirectoryRows({ ...input, today: '2026-12-28' }).holdings).toHaveLength(2);
    for (const change of [
      { rows: [...input.rows, ...input.rows] },
      { rows: [...input.rows, ...other.rows] },
      { rows: input.rows.map((r) => ({ ...r, quote: r.quote.replace('Democrat', 'Republican') })) },
      { rows: input.rows.map((r) => ({ ...r, quote: r.quote.replace('at Large', 'District 2') })) },
      { units: [{ ...u, source_key: 'party:LA:22001:republican' }] },
      { units: [{ ...u, kind: 'county' as const, census_active: true }] },
      { today: '2028-04-04' },
      { refs: [{ ...ref, seats: 6 }] },
      { refs: [{ ...ref, county_geoid: '22003' }] },
      { records: new Map([[o.slug, { ...o, partisan: false }]]) },
      { outcomes: { [dem.key]: 'refused' } },
    ])
      expect(placeDirectoryRows({ ...input, ...change }).holdings).toEqual([]);
  });
});
