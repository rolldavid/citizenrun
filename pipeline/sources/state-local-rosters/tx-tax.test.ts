import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { retainTaxCheck, txTaxRotation, txTaxTargets } from '../../stages/local/texas-tax.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  countyDay,
  readTexasTaxGroups,
  taxDay,
  taxRow,
  txTaxDays,
  TX_TAX_INDEX,
  TX_TAX_ROLE,
} from './tx-tax.ts';

const today = '2026-12-26',
  checkedAt = today + 'T11:00:00.000Z';
const name = 'Jamie Q. Example',
  county = 'Anderson County',
  fips = '48001',
  key = 'tx-cpa-tax-2';
const html =
  '<main><h3>Anderson County Tax Notices</h3><h3>Appraisal District</h3><p>Last Updated: 01/10/2026</p><h4>Chief Appraiser: Avery Example</h4><h3>Tax Assessor/Collector</h3><p>Last Updated: 07/12/2025</p><h4>Tax Assessor-Collector: Jamie Q. Example</h4><p>private@example.org</p></main>';

function model() {
  const data = taxRow(html, county, key, today, name);
  const row = data && directoryHolderOf(data);
  if (!row) throw Error();
  const u = jurisdiction('census:990001', {
    state: 'TX',
    kind: 'county',
    name: county,
    census_active: true,
  });
  const o = office('tx-anderson-county-tax-assessor-collector', {
    title: county + ' ' + TX_TAX_ROLE,
    office_type_id: 'county-assessor',
    jurisdiction_key: u.source_key,
    district_key: 'tiger:county:' + fips,
  });
  const ref = officeRef(o.slug, {
    jurisdiction_kind: 'county',
    jurisdiction_key: u.source_key,
    template_key: 'tax-assessor-collector',
    office_type_id: o.office_type_id,
    county_geoid: fips,
    district_key: o.district_key,
  });
  return {
    rows: [row],
    row,
    units: [u],
    records: new Map([[o.slug, o]]),
    offices: [bodyOfficeOf(o)],
    refs: [ref],
    today,
    checkedAt,
  };
}
it('rotates all seven groups without re-dating old observations or rereading blocked hosts', () => {
  const keys = Array.from({ length: 7 }, (_, i) => taxDay('2026-12-' + String(i + 20)));
  expect(new Set(keys)).toEqual(new Set(txTaxDays));
  expect(countyDay(fips)).toBe(key);
  expect(txTaxRotation(today)).toMatchObject({ missing: true });
  expect(txTaxRotation(today, { [key]: 'ok' }).missing).toBe(true);
  expect(txTaxRotation(today).skip).toEqual([]);
  for (const status of ['terms_refused', 'refused', 'ok_partly_refused'])
    expect(txTaxRotation(today, { 'tx-cpa-tax-3': status }).skip).toEqual(txTaxDays);
  const m = model();
  const next = {
    ...m,
    checkedAt: '2027-01-01T03:00:00.000Z',
    today: '2027-01-01',
    attemptedAt: { [key]: checkedAt },
    outcomes: { [key]: 'ok' },
  };
  expect(placeDirectoryRows(next).holdings).toMatchObject([
    {
      since: null,
      termEnd: null,
      proof: { checked_at: checkedAt, source_url: TX_TAX_INDEX + 'anderson.php' },
    },
  ]);
  expect(placeDirectoryRows({ ...next, attemptedAt: {} }).holdings).toEqual([]);
  expect(
    placeDirectoryRows({
      ...next,
      attemptedAt: { [key]: next.checkedAt },
      rows: [{ ...m.row, read_on: next.today }],
    }).holdings,
  ).toHaveLength(1);
  expect(placeDirectoryRows({ ...next, today: '2027-01-03' }).holdings).toEqual([]);
  expect(retainTaxCheck('2027-01-02', m.row)).toBe(true);
  expect(retainTaxCheck('2027-01-03', m.row)).toBe(false);
  expect(retainTaxCheck('2026-12-25', m.row)).toBe(false);
  expect(taxDay('2028-11-07')).toBeUndefined();
});
it('keeps only the actual tax section date and exact corroborated name', () => {
  const m = model();
  expect(m.row).toMatchObject({
    as_of: '2025-07-12',
    read_on: today,
    office_title: TX_TAX_ROLE,
    name,
  });
  expect(JSON.stringify(m.row)).not.toMatch(/private|@|Chief|Appraiser|Avery/);
  // Older valid update dates (e.g. 2024) are accepted without blocking sitting assessors.
  expect(taxRow(html.replace('07/12/2025', '12/31/2024'), county, key, today, name)).toMatchObject({
    asOf: '2024-12-31',
    holder: { full: name },
  });
  for (const stale of ['02/29/2025', '12/27/2026', '2025'])
    expect(taxRow(html.replace('07/12/2025', stale), county, key, today, name)).toBeNull();
  for (const bad of [
    html + html,
    html.replace('Anderson', 'Andrews'),
    html.replace('Tax Assessor/Collector', 'County Taxes'),
    html.replace('</main>', '<h4>Tax Assessor-Collector: Another Example</h4></main>'),
    html.replace('Tax Assessor-Collector:', 'Sheriff/Tax Assessor-Collector:'),
  ])
    expect(taxRow(bad, county, key, today, name)).toBeNull();
  // Allows omitted middle initial between Comptroller and SOS while rejecting conflicting initials/suffixes.
  expect(taxRow(html, county, key, today, 'Jamie Example')?.holder?.full).toBe(name);
  for (const n of ['Jamie X. Example', 'Jamie Q. Example Jr.'])
    expect(taxRow(html, county, key, today, n)).toBeNull();
  expect(
    taxRow(html.replace(name, 'Jamie Q. Example, Jr.'), county, key, today, 'Jamie Q. Example Jr')
      ?.holder,
  ).toMatchObject({ full: 'Jamie Q. Example, Jr.', suffix: 'jr' });
  for (const n of [
    'Deputy Jamie Example',
    'Sheriff Jamie Example',
    'Jamie Example @',
    'Interim Example',
  ])
    expect(taxRow(html.replace(name, n), county, key, today, n)).toBeNull();
});
it('requires a unique active, non-placeholder county assessor and matching boundary, evidence and cohort', () => {
  const m = model();
  expect(txTaxTargets(m)).toMatchObject([{ county, fips }]);
  for (const patch of [
    { template_key: 'sheriff' },
    { office_type_id: 'sheriff' },
    { county_geoid: '48003' },
    { seats: 2 },
    { district_key: 'tiger:county:48003' },
  ]) {
    const changed = { ...m, refs: m.refs.map((r) => ({ ...r, ...patch })) };
    expect(txTaxTargets(changed)).toEqual([]);
    expect(placeDirectoryRows(changed).holdings).toEqual([]);
  }
  for (const patch of [
    { source_url: TX_TAX_INDEX + 'andrews.php' },
    { as_of: today },
    { first: 'Other' },
    { quote: 'County' },
    { term_end: '2028-12-31' },
    { directory: 'tx-cpa-tax-1' },
  ])
    expect(placeDirectoryRows({ ...m, rows: [{ ...m.row, ...patch }] }).holdings).toEqual([]);
  for (const patch of [
    { rows: [m.row, m.row] },
    { refs: [...m.refs, ...m.refs] },
    { units: [...m.units, ...m.units] },
    { records: new Map([...m.records].map(([k, o]) => [k, { ...o, placeholder: true }])) },
  ])
    expect(placeDirectoryRows({ ...m, ...patch }).holdings).toEqual([]);
});
const areas = Array.from({ length: 254 }, (_, i) =>
  i === 0 ? 'Anderson' : 'Fixture' + String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)),
);
function fixture(joint = false, wrong = false, challenge = false) {
  const calls: string[] = [],
    bucket = createMemoryBucket();
  const index = areas
    .map(
      (n, i) =>
        '<a href="' +
        (i === 0 && wrong ? 'other' : n.toLowerCase()) +
        '.php">' +
        String(i + 1).padStart(3, '0') +
        ' ' +
        n +
        '</a>',
    )
    .join('');
  const cards = (page: number) =>
    '<h1>Election Officials, Voter Registrars, and Office Holders</h1><select><option value="Tax assessor-collector">Tax assessor-collector (254)</option></select><div class="election-official-page">' +
    areas
      .slice(page * 50, page * 50 + 50)
      .map(
        (n) =>
          '<div class="card"><div class="ctop"><span class="badge">Tax assessor-collector</span></div><h3 class="official-county">' +
          n +
          ' County</h3><p class="official-name">' +
          name +
          '</p><div class="official-title">' +
          (joint ? 'Sheriff/' : '') +
          TX_TAX_ROLE +
          '</div></div>',
      )
      .join('') +
    '</div>';
  const fetcher: Fetcher = {
    ...fakeFetcher(bucket, {}),
    async stream(req, consume) {
      expect(req.transientStream).toBe(true);
      calls.push(req.url);
      if (challenge && req.url.endsWith('/anderson.php')) return { kind: 'challenge', status: 403 };
      const page = new URL(req.url).searchParams.get('page');
      const bytes = Buffer.from(
        req.url === TX_TAX_INDEX
          ? index
          : page === null
            ? req.url.endsWith('/fixtureab.php')
              ? html.replace('Anderson', 'FixtureAB')
              : html
            : cards(Number(page)),
      );
      const r = await consume(Readable.from([bytes]), {
        status: 200,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.length,
      });
      return {
        kind: 'streamed',
        status: 200,
        finalUrl: req.url,
        bytes: bytes.length,
        aborted: r === 'abort',
      };
    },
  };
  return { ctx: fixtureContext({ bucket, fetcher, now: new Date(checkedAt) }), calls };
}
it('streams only the selected group from confirmed links and never a combined office', async () => {
  const targets = [
    { county, fips },
    { county: 'FixtureAB County', fips: '48003' },
  ];
  const { ctx, calls } = fixture();
  const skip = new Set(txTaxDays.filter((k) => k !== key && k !== countyDay('48003')));
  expect(await readTexasTaxGroups(ctx, targets, new Set(txTaxDays))).toEqual([]);
  expect(calls).toHaveLength(0);
  expect(await readTexasTaxGroups(ctx, targets, skip)).toMatchObject([
    { kind: 'ok', directory: key, rows: [{ officeTitle: TX_TAX_ROLE, holder: { full: name } }] },
    {
      kind: 'ok',
      directory: countyDay('48003'),
      rows: [{ directory: countyDay('48003'), readOn: today }],
    },
  ]);
  expect(calls).toHaveLength(9);
  expect(calls.slice(-2)).toEqual([TX_TAX_INDEX + 'anderson.php', TX_TAX_INDEX + 'fixtureab.php']);
  for (const f of [fixture(true), fixture(false, true)]) {
    expect(await readTexasTaxGroups(f.ctx, targets, skip)).toMatchObject([{ kind: 'format' }]);
    expect(f.calls).toHaveLength(7);
  }
  const blocked = fixture(false, false, true);
  expect(await readTexasTaxGroups(blocked.ctx, targets, skip)).toMatchObject([{ kind: 'refused' }]);
  expect(blocked.calls).toHaveLength(8);
});
