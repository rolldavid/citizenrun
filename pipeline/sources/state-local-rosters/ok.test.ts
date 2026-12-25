import { expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import type { RunContext } from '../../lib/runner.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { okCards, okCounties, okCurrent, okPrinted, readOklahoma } from './ok.ts';

const site = okCounties.find((s) => s.fips === '40003');
if (!site) throw new Error('Missing test county');
const today = '2026-12-20';
const entries = [
  ['Court Clerk -', 'Court Clerk', 'Alex Test'],
  ['Clerk -', 'County Clerk', 'Jamie Fixture'],
  ['Sheriff -', 'County Sheriff', 'Avery Example'],
  ['Treasurer -', 'County Treasurer', 'Taylor Sample'],
  ['Assessor -', 'County Assessor', 'Reese Example'],
  ['District 1 -', 'Commissioner District 1', 'Finley Sample'],
  ['District 2 -', 'Commissioner District 2', 'Morgan Fixture'],
  ['District 3 -', 'Commissioner District 3', 'Jordan Test'],
] as const;
const line = (x: number, y: number, str: string) => ({ x, y, str, width: 25 });
const page = [
  line(72, 720, site.county),
  line(72, 610, 'Commissioners:'),
  ...entries.flatMap(([label, , name], i) => {
    const y = 700 - i * 20;
    return [line(i >= 5 ? 93 : 72, y, label), line(140, y, name), line(236, y, ', private')];
  }),
];
const cards = entries
  .map(
    ([, role, name]) =>
      '<a href="/offices/' +
      role.toLowerCase().replaceAll(' ', '-') +
      '"><div class="personnel__content"><span class="personnel__name">' +
      name +
      '</span><span class="personnel__office">' +
      role +
      '</span></div></a>',
  )
  .join('');
const html =
  '<div class="footer-logo"><div class="tagline">Alfalfa County</div><div class="contact">private@example.org</div></div><div class="card"><h3 class="title_page">Meet the County Officials</h3>' +
  cards +
  '</div>';
const review = (doc = html, day = today) =>
  okCards(doc, site, okPrinted([page])?.index ?? new Map(), day);
function records(doc = html, day = today) {
  const result = review(doc, day);
  if (result.kind !== 'ok') throw new Error(result.kind);
  return result.rows;
}
it('keeps only independently matching official names and roles, without party or contact data', () => {
  expect(new Set(okCounties.map((s) => s.fips)).size).toBe(27);
  expect(records()).toHaveLength(8);
  expect(JSON.stringify(records())).not.toMatch(/private|example.org/);
  expect(records().every((r) => !r.party && !r.termStart && !r.termEnd)).toBe(true);
  for (const other of ['Jamie F. Fixture', 'Alex Test', 'Vacant Position', 'Interim Clerk']) {
    expect(records(html.replace('Jamie Fixture', other))).toHaveLength(7);
  }
  expect(records(html.replace('/offices/court-clerk', '/offices/county-clerk'))).toHaveLength(7);
  expect(review(html.replace('Alfalfa County', 'Other County')).kind).toBe('format');
  expect(review(html.replace('County Treasurer', 'County Clerk')).kind).toBe('format');
  expect(review(html + '<a href="/terms">Terms</a>').kind).toBe('terms_refused');
  expect(okPrinted([page, page])).toBeNull();
  expect(okPrinted([page.filter((r) => r.str !== 'Commissioners:')])?.index.size).toBe(5);
});
it('keeps 2026 cycle through 2027-01-03, treasurers through 2027-07-01, and 2024 cycle through 2028', () => {
  expect(records(html, '2027-01-03')).toHaveLength(8);
  expect(records(html, '2027-01-04').map((r) => r.officeTitle)).toEqual([
    'Court Clerk',
    'County Clerk',
    'County Sheriff',
    'County Treasurer',
    'Commissioner District 2',
  ]);
  expect(records(html, '2027-07-02').map((r) => r.officeTitle)).toEqual([
    'Court Clerk',
    'County Clerk',
    'County Sheriff',
    'Commissioner District 2',
  ]);
  expect(okCurrent('County Clerk', '2029-01-01')).toBe(false);
  expect(okCurrent('Unknown', today)).toBe(false);
});
it('binds clerk types and numbered districts by template, county FIPS, exact title and capacity', () => {
  const unit = jurisdiction('census:990000', {
    name: site.county,
    kind: 'county',
    state: 'OK',
    census_active: true,
  });
  const rows = records()
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  const specs = [
    ['Court Clerk', 'county-row-other', 'court-clerk'],
    ['Clerk', 'county-clerk', 'county-clerk'],
    ['Commissioner, District 2', 'county-commission', 'county-commissioner-district-2'],
  ] as const;
  const offices = specs.map(([label, type, key], i) =>
    office(key, {
      jurisdiction_key: unit.source_key,
      office_type_id: type,
      title: site.county + ' ' + label,
      seats: 1,
      district_key:
        i === 2
          ? 'parent_fallback:' + unit.source_key + ':district-2'
          : 'tiger:county:' + site.fips,
    }),
  );
  const refs = offices.map((o) =>
    officeRef(o.slug, {
      jurisdiction_kind: 'county',
      jurisdiction_key: unit.source_key,
      office_type_id: o.office_type_id,
      template_key: o.slug,
      county_geoid: site.fips,
      district_key: o.district_key,
    }),
  );
  const m = {
    today,
    checkedAt: today + 'T12:00:00.000Z',
    units: [unit],
    rows,
    refs,
    offices: offices.map(bodyOfficeOf),
    records: new Map(offices.map((o) => [o.slug, o])),
  };
  expect(placeDirectoryRows(m).holdings.map((h) => [h.officeKey, h.seatLabel])).toEqual([
    ['court-clerk', null],
    ['county-clerk', null],
    ['county-commissioner-district-2', 'District 2'],
  ]);
  for (const bad of [
    { county_geoid: '40009' },
    { seats: 2 },
    { district_key: 'tiger:county:40001' },
    { office_type_id: 'trial-judge' },
  ]) {
    expect(
      placeDirectoryRows({ ...m, refs: refs.map((r) => ({ ...r, ...bad })) }).holdings,
    ).toEqual([]);
  }
  for (const bad of [
    { read_on: '2026-12-21' },
    { source_url: 'https://example.org/' },
    { quote: 'Someone Else' },
    { seat: 'District 1' },
    { last: 'Wrong' },
  ]) {
    expect(
      placeDirectoryRows({ ...m, rows: rows.map((r) => ({ ...r, ...bad })) }).holdings,
    ).toEqual([]);
  }
  expect(placeDirectoryRows({ ...m, rows: rows.concat(rows) }).holdings).toEqual([]);
  expect(placeDirectoryRows({ ...m, today: '2026-12-28' }).holdings).toHaveLength(3);
});
it('shares one reviewed download per run and stops when the file changes', async () => {
  let calls = 0;
  const ctx = {
    today,
    fetcher: {
      async stream(
        req: { url: string; transientStream: boolean },
        consume: (b: Uint8Array[]) => Promise<void>,
      ) {
        calls++;
        expect(req.transientStream).toBe(true);
        await consume([Uint8Array.of(1)]);
        return { kind: 'streamed', status: 200, aborted: false, finalUrl: req.url };
      },
    },
  } as unknown as RunContext;
  expect((await readOklahoma(ctx, site)).kind).toBe('format');
  expect((await readOklahoma(ctx, site)).kind).toBe('format');
  expect(calls).toBe(1);
  expect((await readOklahoma({ ...ctx, today: '2029-01-01' }, site)).kind).toBe('not_found');
});

it('accepts only the seven published Kingfisher roles without supplying an absent sheriff', () => {
  const king = okCounties.find((s) => s.fips === '40073');
  if (!king) throw new Error('Missing county');
  const seven = html.replace('County Sheriff', 'Other Office');
  expect(review(seven).kind).toBe('format');
  const data = seven.replace(site.county, king.county);
  const book =
    okPrinted([page.map((t) => (t.str === site.county ? { ...t, str: king.county } : t))])?.index ??
    new Map();
  const r = okCards(data, king, book, today);
  if (r.kind !== 'ok') throw new Error(r.kind);
  expect(r.rows).toHaveLength(7);
  expect(r.rows.some((row) => row.officeTitle === 'County Sheriff')).toBe(false);
  expect(okCards(data.replace('Court Clerk', 'Unknown'), king, book, today).kind).toBe('format');
});

it('retains Woodward’s printed assessor title and rejects repeated versions of one role', () => {
  const wood = okCounties.find((s) => s.fips === '40153');
  if (!wood) throw new Error('Missing county');
  const data = html
    .replace(site.county, wood.county)
    .replace('County Assessor', 'Assessor')
    .replace('county-assessor', 'assessor');
  const book =
    okPrinted([page.map((t) => (t.str === site.county ? { ...t, str: wood.county } : t))])?.index ??
    new Map();
  const r = okCards(data, wood, book, today);
  if (r.kind !== 'ok') throw new Error(r.kind);
  expect(r.rows.find((row) => row.officeTitle === 'Assessor')?.quote).toBe(
    'Woodward County … Reese Example … Assessor',
  );
  expect(okCards(data.replace('County Treasurer', 'County Assessor'), wood, book, today).kind).toBe(
    'format',
  );
});
