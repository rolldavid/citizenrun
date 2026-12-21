import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, it, expect } from 'vitest';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { CLALLAM_PCOS, parseClallam, readClallam } from './wa-pco.ts';

const day = '2026-12-20';
function fixture(n = 67) {
  const rows = Array.from({ length: n }, (_, i) => {
    const place =
      i === 0
        ? 'EXAMPLE'
        : i === 1
          ? 'FORKS'
          : 'DEMO ' +
            String.fromCharCode(65 + Math.floor(i / 26)) +
            String.fromCharCode(65 + (i % 26));
    return (
      '<tr><td>' +
      place +
      ' / ' +
      String(201 + i) +
      '</td><td>' +
      (i === 0 ? 'Alex Example' : i === 1 ? 'Casey Sample' : 'Vacant') +
      '</td></tr>'
    );
  });
  return (
    '<title>Current PCOs - Clallam County Democrats</title><h2>2026-2028 Precinct Committee Officers</h2><table><tr><th>Precinct Name / Number</th><th>Precinct Committee Officer</th></tr>' +
    rows.join('') +
    '</table>'
  );
}
function parsed(html = fixture()) {
  const result = parseClallam(html, day);
  if (result.kind !== 'ok') throw Error('Expected current roster');
  return result.rows;
}
describe('Washington precinct officers from a current term roster', () => {
  it('requires the serving page, reviewed term and all precincts', () => {
    expect(parsed().map((r) => r.seat)).toEqual(['EXAMPLE', 'FORKS 202']);
    for (const html of [
      fixture(66),
      fixture(68),
      fixture().replace('Current PCOs', 'Election Results'),
      fixture().replace('2026-2028', '2024-2026'),
      fixture().replace('Name / Number', 'Office'),
      fixture().replace('EXAMPLE / 201', 'EXAMPLE'),
    ])
      expect(parseClallam(html, day).kind).toBe('format');
    for (const other of ['2026-11-30', '2028-12-01'])
      expect(parseClallam(fixture(), other).kind).toBe('format');
    expect(parseClallam(fixture() + '<a>Terms of use</a>', day).kind).toBe('refused');
  });
  it('withholds duplicate numbers and names even against a vacancy and omits contact or status fields', () => {
    for (const changed of [
      fixture().replace(' / 203', ' / 201'),
      fixture().replace('DEMO AC', 'EXAMPLE'),
      fixture().replace('Alex Example', 'Vacant Seat'),
      fixture().replace('Alex Example', 'Alex Example sample@example.test'),
    ])
      expect(parsed(changed).map((r) => r.seat)).toEqual(['FORKS 202']);
    expect(parseClallam(fixture().replace('Alex Example', 'Casey Sample'), day).kind).toBe(
      'format',
    );
  });
  it('binds one party, exact title and VTD number without inventing tenure', () => {
    const row = parsed()[0];
    if (!row) throw Error('missing roster row');
    const saved = directoryHolderOf(row);
    if (!saved) throw Error('missing stored row');
    const unit = BJurisdictionSchema.parse({
      name: row.unit.name,
      kind: 'party',
      state: 'WA',
      source_key: 'party:WA:53009:democratic',
      census_id: null,
      parent_key: null,
      population: null,
      website: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: true,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    });
    const office = {
      slug: 'fixture',
      jurisdictionKey: unit.source_key,
      officeTypeId: 'party-precinct-committee',
      seats: 1,
      label: null,
    };
    const rec = {
      title: unit.name + ' Precinct Committee Officer, Precinct EXAMPLE',
      district_key: 'tiger:vtd:53009000201',
      placeholder: false,
    };
    const input = {
      units: [unit],
      rows: [saved],
      offices: [office],
      records: new Map([[office.slug, rec]]),
      today: day,
      checkedAt: day + 'T15:00:00Z',
    };
    expect(placeDirectoryRows(input).holdings).toMatchObject([
      {
        officeKey: office.slug,
        seatLabel: 'EXAMPLE',
        since: null,
        termEnd: null,
        proof: { source_url: CLALLAM_PCOS.url },
      },
    ]);
    const mapped = { ...rec, district_key: 'precinct:WA:53009:CM00000201', partisan: true };
    const withMap = (record: typeof mapped) =>
      placeDirectoryRows({ ...input, records: new Map([[office.slug, record]]) }).holdings;
    expect(withMap(mapped)).toHaveLength(1);
    expect(withMap({ ...mapped, partisan: false })).toEqual([]);
    expect(
      withMap({ ...mapped, district_key: 'precinct:WA:53009:CM00000201'.slice(0, -1) + '7' }),
    ).toEqual([]);
    expect(
      withMap({
        ...mapped,
        district_key: 'precinct:WA:53009:CM00000201'.replace(/:53\d{3}:[A-Z]{2}/u, ':53033:KI'),
      }),
    ).toEqual([]);
    expect(withMap({ ...mapped, title: mapped.title + ' WRONG' })).toEqual([]);
    for (const change of [
      { units: [unit, unit] },
      { units: [{ ...unit, source_key: 'party:WA:53009:republican' }] },
      { offices: [{ ...office, seats: 2 }] },
      { offices: [{ ...office, officeTypeId: 'party-committee' }] },
      { today: '2026-12-28' },
      { rows: [saved, saved] },
      { rows: [{ ...saved, source_url: 'https://example.test' }] },
      { rows: [{ ...saved, quote: row.quote.replace('201', '202') }] },
      { rows: [{ ...saved, term_start: '2026-12-01' }] },
    ])
      expect(placeDirectoryRows({ ...input, ...change }).holdings).toEqual([]);
    for (const diff of [
      { placeholder: true },
      { district_key: 'tiger:vtd:53009000202' },
      { district_key: 'county_approx:' + unit.source_key },
      { title: rec.title + ' NORTH' },
    ])
      expect(
        placeDirectoryRows({ ...input, records: new Map([[office.slug, { ...rec, ...diff }]]) })
          .holdings,
      ).toEqual([]);
  });
  it('does not retry or cache a refusal', async () => {
    const bucket = createMemoryBucket();
    let calls = 0;
    const fetcher = {
      ...fakeFetcher(bucket, {}),
      stream: () => {
        calls++;
        return Promise.resolve({
          kind: 'error' as const,
          status: 403,
          reason: 'http_status' as const,
        });
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(day) });
    expect((await readClallam(ctx)).kind).toBe('refused');
    expect(calls).toBe(1);
    expect(bucket.keys()).toEqual([]);
  });
});
