import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { GA_CLERKS, parseGaClerks, readGaClerks } from './ga-clerks.ts';
import { gaCounties } from './ga-sheriffs.ts';

const today = '2026-12-20',
  checkedAt = today + 'T15:30:00.000Z',
  stamp = 'Wed, 09 Dec 2026 19:40:10 GMT';
function book(party = 'Democrat') {
  return gaCounties.filter(Boolean).map((county, i) => {
    const first = i === 0 ? 'Taylor M.' : 'Vacant';
    return {
      id: String(i + 1),
      county,
      name: 'Sample, ' + first,
      main_information: {
        clerk_first: first,
        clerk_last: 'Sample',
        display_clerk_name: first + ' Sample',
        courts_managed: 'Superior, State, Juvenile',
        political_party: party,
        year_elected: '1997',
        email: 'omit@example.org',
        chief_deputy: 'Private Helper',
        address1: 'Private Road',
      },
    };
  });
}
function fixture(marker = 'Democratic') {
  const u = jurisdiction('census:999001', {
    state: 'GA',
    kind: 'county',
    name: 'Appling County',
    census_active: true,
  });
  const o = office('ga-sample', {
    title: u.name + ' Clerk of Superior Court',
    jurisdiction_key: u.source_key,
    district_key: 'tiger:county:13001',
    office_type_id: 'county-row-other',
    seats: 1,
    partisan: true,
  });
  const ref = officeRef(o.slug, {
    county_geoid: '13001',
    jurisdiction_key: u.source_key,
    jurisdiction_kind: 'county',
    office_type_id: 'county-row-other',
    template_key: 'clerk-of-superior-court',
    district_key: o.district_key,
    seats: 1,
  });
  const data = parseGaClerks(book(marker), stamp, today);
  if (data.kind !== 'ok' || !data.rows[0]) throw Error('Fixture not parsed');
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
    outcomes: { [GA_CLERKS.key]: 'ok' } as const,
  };
  return { input, r, u, o, ref };
}
describe('Georgia Superior Court Clerks', () => {
  it('requires a single current county clerk and uses only the exact party column', () => {
    for (const [printed, party] of [
      ['Democrat', 'democratic'],
      ['Democratic', 'democratic'],
      ['Republican', 'republican'],
      ['Independent', undefined],
      ['Republican?', undefined],
      ['N/A', undefined],
    ] as const) {
      const { input, r } = fixture(printed);
      const result = placeDirectoryRows(input);
      expect(result.holdings).toHaveLength(1);
      expect(result.holdings[0]).toMatchObject({
        officeKey: 'ga-sample',
        name: 'Taylor M. Sample',
        since: null,
        termEnd: null,
        proof: { checked_at: checkedAt, source_url: GA_CLERKS.url },
      });
      expect(result.holdings[0]?.rosterParty).toBe(party);
      expect(r.as_of).toBe('2026-12-09');
      expect(JSON.stringify([input.rows, result])).not.toMatch(/Private|@example|Republican\?/);
    }
  });
  it('rejects incomplete or ambiguous coverage, mismatched display names and courts, and stale sources', () => {
    const rows = book(),
      one = rows[0],
      two = rows[1];
    if (!one || !two) throw Error('No fixture');
    for (const modified of [
      null,
      '',
      'Wed, 09 Dec 2020 19:40:10 GMT',
      'Mon, 21 Dec 2026 19:40:10 GMT',
      '2026-12-09',
    ]) {
      expect(parseGaClerks(rows, modified, today).kind).toBe('format');
    }
    for (const raw of [
      rows.slice(0, -1),
      [one, one, ...rows.slice(2)],
      [{ ...one, id: two.id }, ...rows.slice(1)],
      [one, { ...two, name: one.name, main_information: one.main_information }, ...rows.slice(2)],
      [{ ...one, name: 'Other, Taylor' }, ...rows.slice(1)],
      ...[
        { clerk_first: 'Taylor' },
        { clerk_last: 'Other' },
        { display_clerk_name: 'Another Sample' },
        { year_elected: '2027' },
        { courts_managed: 'State, Juvenile' },
        { courts_managed: 'Superior Deputy' },
      ].map((p) => [
        { ...one, main_information: { ...one.main_information, ...p } },
        ...rows.slice(1),
      ]),
    ])
      expect(parseGaClerks(raw, stamp, today).kind).toBe('format');
    const suffixed = book();
    if (suffixed[0]) {
      suffixed[0] = {
        ...suffixed[0],
        name: 'Sample, Jr., Taylor M.',
        main_information: {
          ...suffixed[0].main_information,
          clerk_last: 'Sample, Jr.',
          display_clerk_name: 'Taylor M. Sample, Jr.',
        },
      };
    }
    const parsedSuffix = parseGaClerks(suffixed, stamp, today);
    expect(parsedSuffix.kind === 'ok' && parsedSuffix.rows[0]?.holder).toMatchObject({
      full: 'Taylor M. Sample, Jr.',
      suffix: 'jr',
    });
    const badSuffix = book();
    if (badSuffix[0]) {
      badSuffix[0] = {
        ...badSuffix[0],
        name: 'Sample, Esq., Taylor M.',
        main_information: {
          ...badSuffix[0].main_information,
          clerk_last: 'Sample, Esq.',
          display_clerk_name: 'Taylor M. Sample, Esq.',
        },
      };
    }
    expect(parseGaClerks(badSuffix, stamp, today).kind).toBe('format');
  });
  it('revalidates the exact court, geography, dates and direct evidence on replay', () => {
    const { input, r, o, ref, u } = fixture();
    expect(placeDirectoryRows({ ...input, today: '2026-12-28' }).holdings).toHaveLength(1);
    for (const override of [
      { rows: [r, r] },
      { refs: [ref, ref] },
      { units: [u, u] },
      { checkedAt: '2026-12-21T11:00:00.000Z' },
      { outcomes: { [r.directory]: 'refused' } as const },
      ...[
        { template_key: 'sheriff' },
        { district_key: 'tiger:county:13003' },
        { county_geoid: '13003' },
        { seats: 2 },
        { office_type_id: 'county-clerk' },
      ].map((p) => ({ refs: [{ ...ref, ...p }] })),
      ...[{ placeholder: true }, { title: 'Appling County Clerk of State Court' }].map((p) => ({
        records: new Map([[o.slug, { ...o, ...p }]]),
      })),
      ...[
        { as_of: '2026-12-08' },
        { term_start: '1997' },
        { name: 'Other Sample' },
        { roster_party: 'republican' as const },
        { quote: r.quote.replace('Democratic', 'Republican') },
        { source_url: GA_CLERKS.file },
        { office_title: 'Sheriff' },
      ].map((p) => ({ rows: [{ ...r, ...p }] })),
    ])
      expect(placeDirectoryRows({ ...input, ...override }).holdings).toEqual([]);
    for (const override of [
      { records: new Map([[o.slug, { ...o, partisan: false }]]) },
      { outcomes: {} },
    ]) {
      const result = placeDirectoryRows({ ...input, ...override });
      expect(result.holdings).toHaveLength(1);
      expect(result.holdings[0]?.rosterParty).toBeUndefined();
    }
  });
  it('reads only the reviewed file with its Last-Modified header, without caching contacts', async () => {
    const sources = await loadSources();
    expect(sources.find((e) => e.id === GA_CLERKS.key)).toMatchObject({
      state: 'GA',
      url: GA_CLERKS.url,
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
        const bytes = Buffer.from(JSON.stringify(book()));
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: stamp,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          bytes: bytes.length,
          finalUrl: calls.length === 1 ? req.url : 'https://example.org/',
          status: 200,
          aborted: false,
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(checkedAt) });
    expect((await readGaClerks(ctx)).kind).toBe('ok');
    expect((await readGaClerks(ctx)).kind).toBe('fetch_error');
    expect((await readGaClerks({ ...ctx, today: '2027-02-01' })).kind).toBe('fetch_error');
    expect((await readGaClerks({ ...ctx, today: '2029-01-01' })).kind).toBe('not_found');
    expect(calls).toEqual([GA_CLERKS.file, GA_CLERKS.file, GA_CLERKS.file]);
  });
});
