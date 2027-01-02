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
  GA_SHERIFFS,
  gaCounties,
  gaSheriff,
  gaSheriffNamesMatch,
  parseGaSheriffs,
  readGaSheriffs,
} from './ga-sheriffs.ts';
import type { PdfItem } from './va.ts';

const today = '2026-12-20',
  checkedAt = today + 'T20:00:00.000Z',
  stamp = '2026-08-26T12:42:14+00:00';
const counties = gaCounties.filter(Boolean);
function html() {
  const entries = counties.map(
    (area, i) =>
      '<tr><td>' +
      area.toUpperCase() +
      '</td><td>Sheriff ' +
      (i === 0 ? 'Taylor Sample' : 'Vacant') +
      '</td><td>Private</td><td>omit@example.org</td></tr>',
  );
  return (
    '<meta property="article:modified_time" content="' +
    stamp +
    '"><h1>Sheriffs by County</h1><table><tr><th>County</th><th>Sheriff</th><th>Address</th><th>Phone Number</th></tr>' +
    entries.join('') +
    '</table>'
  );
}
function book(term = '(2025-2028 Term)', name = 'Taylor Sample', dy = 17) {
  const cell = (str: string, y = 100): PdfItem => ({ x: 158, y, width: 10, str });
  const pages: PdfItem[][] = Array.from({ length: 100 }, () => []);
  pages[0] = [cell('2026')];
  pages[17] = [cell('Sheriffs of Georgia'), cell(term)];
  for (const [i, area] of counties.entries()) {
    const y = 700 - (i % 5) * 122;
    pages[17 + Math.floor(i / 5)]?.push(
      cell(area + ' County', y),
      cell('Sheriff ' + (i === 0 ? name : 'Vacant'), y - dy),
    );
  }
  return pages;
}
function fixture() {
  const u = jurisdiction('census:999001', {
    state: 'GA',
    kind: 'county',
    name: 'Appling County',
    census_active: true,
  });
  const o = office('ga-sample', {
    title: u.name + ' ' + 'Sheriff',
    jurisdiction_key: u.source_key,
    district_key: 'tiger:county:13001',
    office_type_id: 'sheriff',
    seats: 1,
  });
  const ref = officeRef(o.slug, {
    county_geoid: '13001',
    jurisdiction_key: u.source_key,
    jurisdiction_kind: 'county',
    office_type_id: 'sheriff',
    template_key: 'sheriff',
    district_key: o.district_key,
    seats: 1,
  });
  const data = parseGaSheriffs(html(), book(), today);
  if (data.kind !== 'ok' || !data.rows[0]) throw Error('Fixture did not parse');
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
  };
  return { input, r, u, o, ref };
}

describe('Georgia sheriff register', () => {
  it('matches by exact name, county and role without deriving personal dates from the cycle', () => {
    expect(counties).toHaveLength(159);
    const { input } = fixture();
    const result = placeDirectoryRows(input);
    expect(result.holdings).toHaveLength(1);
    expect(result.holdings[0]).toMatchObject({
      officeKey: 'ga-sample',
      name: 'Taylor Sample',
      since: null,
      termEnd: null,
      proof: {
        checked_at: checkedAt,
        source_url: GA_SHERIFFS.url,
        quote: ['Sheriffs by County', stamp, 'APPLING', 'Sheriff Taylor Sample'].join(' … '),
      },
    });
    expect(JSON.stringify([input.rows, result])).not.toMatch(/Private|@example/);
    expect(input.rows[0]?.as_of).toBe('2026-08-26');
  });
  it('withholds changed names in either publication, a second county, a stale or future page, shifted rows and the wrong edition', () => {
    for (const doc of [
      html().replace('Taylor', 'River'),
      html().replace('APPLING', 'ATKINSON'),
      html().replace('Phone Number', 'Position'),
      html().replace(stamp, '2026-12-21T01:00:00Z'),
      html().replace(stamp, '2025-10-10T00:00:00Z'),
      html().replace('Taylor', 'Vacant'),
    ])
      expect(parseGaSheriffs(doc, book(), today).kind).toBe('format');
    for (const pdf of [
      book('(2021-2024 Term)'),
      book(undefined, 'Jordan Sample'),
      book(undefined, undefined, 18),
    ])
      expect(parseGaSheriffs(html(), pdf, today).kind).toBe('format');
    expect(parseGaSheriffs(html(), book(), '2027-02-01').kind).toBe('ok');
    expect(parseGaSheriffs(html(), book(), '2028-12-31').kind).toBe('ok');
    expect(parseGaSheriffs(html(), book(), '2029-01-01').kind).toBe('format');
  });
  it('excludes small consolidated offices, vacancies, appointments and counties held for suspension review', () => {
    for (const area of [
      'CHATTAHOOCHEE',
      'WEBSTER',
      'TOWNS',
      'BURKE',
      'HALL',
      'MADISON',
      'SPALDING',
      'APPLING CITY',
    ])
      expect(
        gaSheriff(['Sheriffs by County', stamp, area, 'Sheriff Taylor Sample'], today),
      ).toBeNull();
    for (const name of [
      'Interim Taylor Sample',
      'TBD Example',
      'Sheriff Elect',
      'Taylor Sample 2',
      'Vacant Seat',
      'Deputy Taylor',
      'Acting Taylor',
      'Taylor@example.org',
    ])
      expect(
        gaSheriff(['Sheriffs by County', stamp, 'APPLING', 'Sheriff ' + name], today),
      ).toBeNull();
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
        { county_geoid: '13003' },
        { template_key: 'assessor' },
        { office_type_id: 'county-clerk' },
        { seats: 2 },
        { district_key: 'tiger:county:13003' },
      ].map((p) => ({ refs: [{ ...ref, ...p }] })),
      ...[
        { placeholder: true },
        { title: 'Appling County Coroner' },
        { district_key: 'tiger:county:13003' },
      ].map((p) => ({ records: new Map([[o.slug, { ...o, ...p }]]) })),
      ...[
        { term_start: '2025-01-01' },
        { term_end: '2028' },
        { source_url: 'https://example.org/' },
        { seat: '1' },
        { quote: r.quote.replace('APPLING', 'ATKINSON') },
        { name: 'Other Sample' },
        { office_title: 'Coroner' },
        { body_size: 2 },
        { unit_kind: 'city' as const },
      ].map((p) => ({ rows: [{ ...r, ...p }] })),
    ])
      expect(placeDirectoryRows({ ...input, ...override }).holdings).toEqual([]);
  });

  it('refuses a redirected response and reads nothing after review expires', async () => {
    const sources = await loadSources();
    expect(sources.find((e) => e.id === GA_SHERIFFS.key)).toMatchObject({
      state: 'GA',
      url: GA_SHERIFFS.url,
      cadence: 'weekly',
    });
    const bucket = createMemoryBucket(),
      calls: string[] = [];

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
          finalUrl: 'https://example.org/',
          status: 200,
          aborted: false,
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(checkedAt) });

    expect((await readGaSheriffs(ctx)).kind).toBe('fetch_error');
    expect((await readGaSheriffs({ ...ctx, today: '2027-02-01' })).kind).toBe('fetch_error');
    expect((await readGaSheriffs({ ...ctx, today: '2029-01-01' })).kind).toBe('not_found');
    expect(calls).toEqual([GA_SHERIFFS.url, GA_SHERIFFS.url]);
  });

  it('accepts matching surname and first initial between page and book while withholding different people', async () => {
    expect(gaSheriffNamesMatch('Sheriff Taylor A. Sample', 'Sheriff Taylor Sample')).toBe(true);
    expect(gaSheriffNamesMatch('Sheriff T. Sample', 'Sheriff Taylor Sample')).toBe(true);
    expect(gaSheriffNamesMatch('Sheriff Taylor Sample Jr.', 'Sheriff Taylor Sample')).toBe(true);
    expect(gaSheriffNamesMatch('Sheriff Taylor "Tay" Sample', 'Sheriff Taylor Sample')).toBe(true);
    // Different first initial (e.g. nickname-only) or different surname is still withheld.
    expect(gaSheriffNamesMatch('Sheriff Bob Sample', 'Sheriff Robert Sample')).toBe(false);
    expect(gaSheriffNamesMatch('Sheriff Taylor Other', 'Sheriff Taylor Sample')).toBe(false);

    // Live page with middle initial matches book without middle initial.
    const pageWithMiddle = html().replace('Sheriff Taylor Sample', 'Sheriff Taylor M. Sample');
    const parsed = parseGaSheriffs(pageWithMiddle, book(), today);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind === 'ok') {
      expect(parsed.rows).toHaveLength(1);
      expect(parsed.rows[0]?.holder?.full).toBe('Taylor M. Sample');
    }

    // Source register marks georgiasheriffs.org as plain HTTP so cloud requests proceed.
    const sources = await loadSources();
    expect(sources.find((e) => e.id === GA_SHERIFFS.key)).toMatchObject({
      mode: 'http',
      hosts: ['georgiasheriffs.org'],
    });
  });
});
