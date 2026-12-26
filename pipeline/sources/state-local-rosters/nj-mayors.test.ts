import { Readable } from 'node:stream';
import { describe, it, expect } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { njBoroughSeat, njMayorSeats } from '../../stages/local/nj-mayors.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { boroughFact, boroughRows, NJ_AS_OF, NJ_DCA, NJ_URL, readNjMayors } from './nj-mayors.ts';
import { directoryRow } from './types.ts';

const today = '2026-12-20';
const cells = ['209', 'Sample Borough', 'Bergen', 'Jamie Example', '2023-01-01', '2026-12-31'];
function model() {
  const fact = boroughFact(cells, today);
  if (!fact) throw Error();
  const unit = jurisdiction('census:100001', {
    name: fact.unit,
    kind: 'city',
    state: 'NJ',
    census_active: true,
  });
  const r = officeRef('nj-sample-borough-mayor', {
    jurisdiction_kind: 'city',
    jurisdiction_key: unit.source_key,
    district_key: 'tiger:place:3400001',
    office_type_id: 'mayor',
    seats: 1,
    county_geoid: '34003',
    template_key: 'borough-mayor',
  });
  const o = office(r.slug, {
    title: fact.unit + ' Mayor',
    district_key: r.district_key,
    office_type_id: r.office_type_id,
    jurisdiction_key: unit.source_key,
  });
  const row = directoryHolderOf(
    directoryRow({
      directory: NJ_DCA,
      unit: { name: fact.unit, kind: 'city', state: 'NJ', county: 'Bergen' },
      officeTitle: 'Mayor',
      holder: fact.holder,
      termStart: fact.start,
      termEnd: fact.end,
      readOn: today,
      asOf: NJ_AS_OF,
      sourceUrl: NJ_URL,
      quote: fact.quote,
    }),
  );
  if (!row) throw Error();
  return { today, row, units: [unit], refs: [r], records: new Map([[o.slug, o]]), rows: [row] };
}
describe('NJ DCA borough roster', () => {
  it('keeps only an explicit, current full borough term and exact county', () => {
    const m = model();
    expect(njBoroughSeat(m.row, m)).toEqual({
      unit: 'census:100001',
      slug: 'nj-sample-borough-mayor',
    });
    expect(m.row).toMatchObject({
      term_start: '2023-01-01',
      term_end: '2026-12-31',
      as_of: '2026-07-21',
      read_on: today,
    });
    for (const [i, value] of [
      '301',
      'Sample Township',
      'Ocean',
      'Acting Example',
      '2025-01-01',
      '2026-06-30',
    ].entries())
      expect(boroughFact(cells.with(i, value), today)).toBeNull();
    expect(njBoroughSeat(m.row, { ...m, today: '2026-12-28' })).toEqual({
      unit: 'census:100001',
      slug: 'nj-sample-borough-mayor',
    });
    expect(njBoroughSeat(m.row, { ...m, today: '2027-01-01' })).toEqual({
      unit: 'census:100001',
      slug: 'nj-sample-borough-mayor',
    });
    expect(njBoroughSeat(m.row, { ...m, today: '2027-03-01' })).toEqual({
      unit: 'census:100001',
      slug: 'nj-sample-borough-mayor',
    });
    for (const override of [
      { today: '2027-03-02' },
      { units: [...m.units, ...m.units] },
      { refs: m.refs.map((r) => ({ ...r, county_geoid: '34005' })) },
      { refs: m.refs.map((r) => ({ ...r, template_key: 'city-mayor' })) },
      { refs: m.refs.map((r) => ({ ...r, seats: 2 })) },
      { refs: [...m.refs, ...m.refs] },
    ])
      expect(njBoroughSeat(m.row, { ...m, ...override })).toBeNull();
    for (const override of [
      { term_end: null },
      { quote: m.row.quote.replace('Jamie', 'Taylor') },
      { as_of: '2026-01-01' },
      { source_url: 'https://example.org/' },
      { first: 'Taylor' },
    ])
      expect(njBoroughSeat({ ...m.row, ...override }, m)).toBeNull();
  });
  it('withholds unreviewed or partial batches even if a single assignment looks valid', () => {
    const m = model();
    expect(njMayorSeats(m).size).toBe(0);
    expect(
      placeDirectoryRows({ ...m, offices: [], checkedAt: today + 'T09:00:00.000Z' }).holdings,
    ).toEqual([]);
    expect(boroughRows([], today)).toBeNull();
  });
  it('requests only public role columns in memory and stops before reading an unreviewed update', async () => {
    const bucket = createMemoryBucket(),
      calls: string[] = [];
    let date = '2026-07-22T16:06:25.000Z';
    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        expect(req.transientStream).toBe(true);
        calls.push(req.url);
        const bytes = Buffer.from(
          JSON.stringify(
            req.url.includes('/api/views/')
              ? {
                  id: 'gkt3-i954',
                  attribution: 'NJ Department of Community Affairs',
                  rowsUpdatedAt: Date.parse(date) / 1000,
                }
              : [],
          ),
        );
        const result = await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'application/json',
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
          aborted: result === 'abort',
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(today + 'T11:00:00.000Z') });
    expect((await readNjMayors(ctx)).kind).toBe('format');
    expect(calls.splice(0)).toHaveLength(1);
    date = '2026-07-21T16:06:25.000Z';
    expect((await readNjMayors(ctx)).kind).toBe('format');
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain('mayor_name,term_start,term_end,form');
    expect(calls[1]).not.toMatch(/phone|email|address|fax|zip/iu);
  });

  it('keeps mayors with 2027-2029 term ends live on 2027-01-01 while expiring 2026-12-31 terms', () => {
    const expired = [
      '209',
      'Sample Borough',
      'Bergen',
      'Jamie Example',
      '2023-01-01',
      '2026-12-31',
    ];
    const continuing = [
      '209',
      'Sample Borough',
      'Bergen',
      'Jamie Example',
      '2024-01-01',
      '2027-12-31',
    ];
    expect(boroughFact(expired, '2027-01-01')).toBeNull();
    expect(boroughFact(continuing, '2027-01-01')).toMatchObject({
      start: '2024-01-01',
      end: '2027-12-31',
      holder: { full: 'Jamie Example' },
    });
    expect(boroughFact(continuing, '2028-01-01')).toBeNull();

    const base = model();
    const contFact = boroughFact(continuing, '2027-01-01');
    if (!contFact) throw Error('Expected continuing fact');
    const contRow = directoryHolderOf(
      directoryRow({
        directory: NJ_DCA,
        unit: { name: contFact.unit, kind: 'city', state: 'NJ', county: 'Bergen' },
        officeTitle: 'Mayor',
        holder: contFact.holder,
        termStart: contFact.start,
        termEnd: contFact.end,
        readOn: '2027-01-01',
        asOf: NJ_AS_OF,
        sourceUrl: NJ_URL,
        quote: contFact.quote,
      }),
    );
    if (!contRow) throw Error('Expected continuing holder');
    expect(njBoroughSeat(contRow, { ...base, today: '2027-01-01', rows: [contRow] })).toEqual({
      unit: 'census:100001',
      slug: 'nj-sample-borough-mayor',
    });

    // A 2026-12-31 mayor passes through the 60-day term hold on 2027-01-01..2027-03-01 and expires 2027-03-02.
    expect(boroughFact(expired, '2027-01-01', { holdDays: 60 })).toMatchObject({
      start: '2023-01-01',
      end: '2026-12-31',
    });
    expect(boroughFact(expired, '2027-03-02', { holdDays: 60 })).toBeNull();
  });
});
