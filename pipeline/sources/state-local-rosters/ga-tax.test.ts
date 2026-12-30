import { Readable } from 'node:stream';
import { expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { gaCounties } from './ga-sheriffs.ts';
import { GA_TAX, parseGaTax, readGaTax } from './ga-tax.ts';

const today = '2026-12-21',
  checkedAt = today + 'T12:00:00.000Z',
  stamp = 'Thu, 17 Dec 2026 12:09:06 GMT';
const counties = gaCounties.filter(Boolean);
const table =
  '<main><h1>County Tag Offices</h1><h2>Search for County Tag Offices - 2025</h2><table><thead><tr><th>Link</th><th>Description</th></tr></thead><tbody>' +
  counties
    .map(
      (n, i) =>
        '<tr><td><a href="https://example.org/">' +
        n +
        '</a></td><td>' +
        (['Taylor B. Example', 'Jamie Sample', 'Vacant', 'Luca Test'][i] ?? 'Not Listed') +
        ', County Tax Commissioner</td></tr>',
    )
    .join('') +
  '</tbody></table></main>';
const confirm =
  "<h1>Who's Who in Your County</h1><section><h4>Georgia Sheriffs</h4><p>Appling County - Different Official</p></section><section><h4>Georgia Tax Commissioners</h4><p>Purpose of the office</p><p>" +
  counties
    .map(
      (n, i) =>
        n +
        ' County - ' +
        (['Taylor Example', 'Jamie Sample', 'Different Example', 'Luca Example'][i] ??
          'Not Listed'),
    )
    .join('<br>') +
  '</p></section><footer>ignore@example.org</footer>';

it('requires both current public lists and unique full names within a county and across counties', () => {
  const read = parseGaTax(table, stamp, confirm, today);
  if (read.kind !== 'ok') throw Error('Bad fixture');
  expect(read.rows.map((r) => r.unit.name)).toEqual(['Appling County', 'Atkinson County']);
  expect(read.rows[0]).toMatchObject({
    officeTitle: 'Tax Commissioner',
    asOf: '2026-12-17',
    sourceUrl: GA_TAX.url,
    holder: { full: 'Taylor B. Example' },
    termStart: null,
    termEnd: null,
    party: null,
  });
  expect(JSON.stringify(read)).not.toMatch(/example\.org|Different|Luca|Sheriff/);
  for (const bad of [
    'Taylor C. Example',
    'Taylor Example Jr.',
    'Taylor B. Other',
    'T. Example',
    'Interim Taylor Example',
    'Vacant',
    'Taylor Example @example.org',
  ]) {
    const held = parseGaTax(table, stamp, confirm.replace('Taylor Example', bad), today);
    expect(held.kind === 'ok' && held.rows.map((r) => r.unit.name)).toEqual(['Atkinson County']);
  }
  for (const held of [
    parseGaTax(table.replace('Luca Test', 'Taylor Example'), stamp, confirm, today),
    parseGaTax(table, stamp, confirm.replace('Luca Example', 'Taylor Example'), today),
  ])
    expect(held.kind === 'ok' && held.rows.map((r) => r.unit.name)).toEqual(['Atkinson County']);
  const fifth = parseGaTax(
    table.replace('Jamie Sample', 'Jamie Sample, V'),
    stamp,
    confirm.replace('Jamie Sample', 'Jamie Sample, V'),
    today,
  );
  expect(
    fifth.kind === 'ok' && fifth.rows.find((r) => r.unit.name === 'Atkinson County')?.holder,
  ).toMatchObject({ full: 'Jamie Sample, V', suffix: 'v' });
});

it('rejects missing counties, changed roles, editions, expired dates and ambiguous sections', () => {
  for (const bad of [
    table.replace('2025', '2024'),
    table.replace('Atkinson', 'Appling'),
    table.replace('County Tax Commissioner', 'County Commissioner'),
    table.replace('</table>', ''),
    table.replace('<tbody>', '<tbody hidden>'),
  ])
    expect(parseGaTax(bad, stamp, confirm, today).kind).toBe('format');
  for (const bad of [
    confirm.replace('Georgia Tax Commissioners', 'Georgia Probate Judges'),
    confirm.replace('Atkinson County', 'Appling County'),
    confirm.replace('Appling County - Taylor Example', ''),
    confirm.replace('<section><h4>Georgia Tax', '<section hidden><h4>Georgia Tax'),
    confirm + confirm,
  ])
    expect(parseGaTax(table, stamp, bad, today).kind).toBe('format');
  for (const bad of [
    null,
    'Wed, 16 Dec 2026 12:00:00 GMT',
    'Fri, 25 Dec 2026 12:00:00 GMT',
    '2026-12-17',
  ])
    expect(parseGaTax(table, bad, confirm, today).kind).toBe('format');
  expect(parseGaTax(table, stamp, confirm, '2027-02-01').kind).toBe('ok');
  expect(parseGaTax(table, stamp, confirm, '2028-12-31').kind).toBe('ok');
  expect(parseGaTax(table, stamp, confirm, '2029-01-01').kind).toBe('format');
});

it('joins only exact county, template and role with original proof, withholding stale or failed receipts', () => {
  const got = parseGaTax(table, stamp, confirm, today);
  if (got.kind !== 'ok' || !got.rows[0]) throw Error('Bad fixture');
  const row = directoryHolderOf(got.rows[0]);
  if (!row) throw Error('No stored row');
  const u = jurisdiction('census:999001', {
    state: 'GA',
    kind: 'county',
    name: 'Appling County',
    census_active: true,
  });
  const o = office('ga-sample', {
    title: 'Appling County Tax Commissioner',
    jurisdiction_key: u.source_key,
    district_key: 'tiger:county:13001',
    office_type_id: 'county-treasurer',
    seats: 1,
    partisan: true,
  });
  const ref = officeRef(o.slug, {
    county_geoid: '13001',
    jurisdiction_key: u.source_key,
    jurisdiction_kind: 'county',
    office_type_id: 'county-treasurer',
    template_key: 'tax-commissioner',
    district_key: o.district_key,
    seats: 1,
  });
  const input = {
    today,
    checkedAt,
    rows: [row],
    records: new Map([[o.slug, o]]),
    offices: [bodyOfficeOf(o)],
    refs: [ref],
    units: [u],
    outcomes: { [GA_TAX.key]: 'ok' },
  };
  const result = placeDirectoryRows(input);
  expect(result.holdings).toHaveLength(1);
  expect(result.holdings[0]).toMatchObject({
    name: 'Taylor B. Example',
    officeKey: o.slug,
    since: null,
    termEnd: null,
    proof: { checked_at: checkedAt, source_url: GA_TAX.url },
  });
  expect(result.holdings[0]?.rosterParty).toBeUndefined();
  expect(placeDirectoryRows({ ...input, today: '2026-12-29' }).holdings).toHaveLength(1);
  // A failed fetch with a prior retained check carries the verified holder forward rather than dropping it.
  const carriedFetchError = placeDirectoryRows({
    ...input,
    outcomes: { [GA_TAX.key]: 'fetch_error' },
    retainedChecks: { [GA_TAX.key]: checkedAt },
  }).holdings;
  expect(carriedFetchError).toHaveLength(1);
  expect(carriedFetchError[0]?.carried).toBe(true);
  for (const override of [
    { rows: [row, row] },
    { refs: [ref, ref] },
    { units: [u, u] },
    { outcomes: {} },
    { outcomes: { [GA_TAX.key]: 'refused' } },
    { outcomes: { [GA_TAX.key]: 'fetch_error' } },
    { checkedAt: '2026-12-22T12:00:00.000Z' },
    { records: new Map([[o.slug, { ...o, placeholder: true }]]) },
    ...[
      { template_key: 'clayton-tax-commissioner' },
      { office_type_id: 'county-clerk' },
      { seats: 2 },
      { county_geoid: '13003' },
      { district_key: 'tiger:county:13003' },
    ].map((change) => ({ refs: [{ ...ref, ...change }] })),
    ...[
      { as_of: '2026-12-16' },
      { source_url: GA_TAX.check },
      { roster_party: 'democratic' as const },
      { term_start: '2025' },
      { name: 'Different Example' },
      { quote: row.quote.replace('Appling', 'Atkinson') },
      { unit_name: 'Atkinson County' },
    ].map((change) => ({ rows: [{ ...row, ...change }] })),
  ])
    expect(placeDirectoryRows({ ...input, ...override }).holdings).toEqual([]);
});

it('reads only registered direct pages in memory, stops on refusal or redirect and avoids a stale primary', async () => {
  const entries = await loadSources();
  for (const [id, url] of [
    [GA_TAX.key, GA_TAX.url],
    ['ga-coag-officers', GA_TAX.check],
  ])
    expect(entries.find((r) => r.id === id)).toMatchObject({ state: 'GA', url, cadence: 'weekly' });
  const bucket = createMemoryBucket();
  let mode = 'normal';
  const calls: string[] = [];
  const fetcher: Fetcher = {
    ...fakeFetcher(bucket, {}),
    async stream(req, consume) {
      calls.push(req.url);
      expect(req.followRedirect?.('https://example.org/')).toBe(false);
      expect(req.transientStream).toBe(true);
      if (mode === 'blocked' || (mode === 'second' && req.url === GA_TAX.check))
        return { kind: 'challenge', status: 403 };
      const bytes = Buffer.from(req.url === GA_TAX.url ? table : confirm);
      await consume(Readable.from([bytes]), {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        etag: null,
        lastModified: mode === 'future' ? 'Mon, 21 Dec 2026 17:00:00 GMT' : stamp,
        contentRange: null,
        contentLength: bytes.length,
      });
      return {
        kind: 'streamed',
        bytes: bytes.length,
        status: 200,
        finalUrl: mode === 'redirect' ? 'https://example.org/' : req.url,
        aborted: false,
      };
    },
  };
  const ctx = fixtureContext({ bucket, fetcher, now: new Date(checkedAt) });
  for (const [attempt, wanted, n] of [
    ['normal', 'ok', 2],
    ['blocked', 'refused', 1],
    ['second', 'refused', 2],
    ['redirect', 'fetch_error', 1],
    ['future', 'format', 1],
  ] as const) {
    calls.length = 0;
    mode = attempt;
    expect((await readGaTax(ctx)).kind).toBe(wanted);
    expect(calls).toEqual([GA_TAX.url, GA_TAX.check].slice(0, n));
  }
});
