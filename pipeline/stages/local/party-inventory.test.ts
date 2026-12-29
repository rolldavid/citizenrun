import { describe, it, expect } from 'vitest';
import { SnapshotSidecarSchema } from '../../crawlers/archiver.ts';
import { bodySha256 } from '../../filings/raw-snapshot.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { partyInventory, compareWaSchedule, waSchedule } from './party-inventory.ts';

const key = 'party:WA:53001:democratic';
const unit = {
  name: 'Example County Democratic Party',
  kind: 'party',
  state: 'WA',
  source_key: key,
} as const;
const office = {
  slug: 'test',
  district_key: 'tiger:vtd:53001000123',
  jurisdiction_key: key,
  title: unit.name + ' Precinct Committee Officer, Precinct A',
  placeholder: false,
  seats: 1,
  term_years: 2,
  party_selection: 'primary_ballot',
  office_type_id: 'party-precinct-committee',
} as const;
const header = 'District,Lead County,County,Office,Term,Incumbent,Filing Fee';
const a =
  'A,Example,Example,Precinct Committee Officer – Democratic,"2-year Regular term, Partisan",Private marker,$0.00';
const csv = (...rows: string[]) => Buffer.from([header, ...rows].join('\n'));

describe('party inventory', () => {
  it('uses reviewed Washington maps without counting a second county office', () => {
    const mapped = { ...office, district_key: 'precinct:WA:53001:AD00000123' };
    const approx = { ...office, district_key: 'county_approx:' + key };
    expect(partyInventory([mapped, approx])).toMatchObject({ precinct_vtd: 1, county_approx: 0 });
    expect(compareWaSchedule(csv(a), [mapped, approx], [unit])?.exact_labels).toBe(1);
    expect(
      compareWaSchedule(
        csv(a),
        [{ ...mapped, district_key: 'precinct:WA:53001:SP00000123' }],
        [unit],
      )?.exact_labels,
    ).toBe(0);
    expect(compareWaSchedule(csv(a), [mapped, office], [unit])?.exact_labels).toBe(0);
  });
  it('partitions modeled offices without counting stand-ins as modeled precincts', () => {
    const approx = { ...office, district_key: 'county_approx:' + key };
    expect(
      partyInventory([
        office,
        approx,
        { ...office, placeholder: true },
        { ...office, office_type_id: 'party-committee' },
        { ...office, office_type_id: 'mayor' },
      ]),
    ).toEqual({
      placeholder: 1,
      county_approx: 0,
      precinct_vtd: 1,
      other_precinct: 0,
      other_party: 1,
    });
    expect(compareWaSchedule(csv(a), [approx, office], [unit])?.exact_labels).toBe(1);
    expect(compareWaSchedule(csv(a), [approx], [unit])).toMatchObject({
      county_approx: 1,
      exact_labels: 0,
    });
  });
  it('matches exact labels only, independent of any text in the incumbent column', () => {
    const stats = compareWaSchedule(csv(a), [office], [unit]);
    expect(stats).toMatchObject({ source_rows: 1, exact_labels: 1 });
    expect(JSON.stringify(stats)).not.toContain('Private');
    expect(
      compareWaSchedule(
        csv(
          a
            .replace('Private marker', '')
            .replace(
              'Precinct Committee Officer – Democratic',
              'Democrat Precinct Committee Officer',
            ),
        ),
        [office],
        [unit],
      ),
    ).toEqual(stats);
    expect(
      compareWaSchedule(
        csv(
          a
            .replace('Private marker', '')
            .replace(
              'Precinct Committee Officer – Democratic',
              'Democratic Precinct Committee Officer',
            ),
        ),
        [office],
        [unit],
      ),
    ).toEqual(stats);
    expect(compareWaSchedule(csv(a.replace('–', '—')), [office], [unit])).toEqual(stats);
    expect(compareWaSchedule(csv(a.replace('Private marker', 'Vacant')), [office], [unit])).toEqual(
      stats,
    );
    expect(compareWaSchedule(csv(a, a.replace('$0.00', '$1.00')), [office], [unit])).toMatchObject({
      duplicate_rows: 1,
      duplicate_keys: 1,
      exact_labels: 0,
    });
  });
  it('does not transfer a label across parties, counties, or conflicting office records', () => {
    for (const row of [
      a.replace('A,', '01A,'),
      a.replace('Democratic', 'Republican'),
      a.replace('Example,', 'Other,'),
      a.replace('2-year', '4-year'),
      a.replace('$0.00', '$5.00'),
    ])
      expect(compareWaSchedule(csv(row), [office], [unit])?.exact_labels).toBe(0);
    for (const changed of [
      { placeholder: true },
      { district_key: 'tiger:vtd:53003000123' },
      { seats: 2 },
      { term_years: 4 },
      { party_selection: null },
      { title: 'Precinct A' },
    ])
      expect(compareWaSchedule(csv(a), [{ ...office, ...changed }], [unit])?.exact_labels).toBe(0);
    expect(compareWaSchedule(csv(a), [office, office], [unit])?.ambiguous).toBe(1);
    expect(compareWaSchedule(csv(a), [office], [unit, unit])?.exact_labels).toBe(0);
    expect(compareWaSchedule(csv('broken'), [office], [unit])).toBeNull();
    expect(
      compareWaSchedule(
        Buffer.from(header.replace('Incumbent', 'Holder') + '\n' + a),
        [office],
        [unit],
      ),
    ).toBeNull();
  });
  it('requires a recent, authentic, digest-matched capture and resolves unchanged copies', async () => {
    const bucket = createMemoryBucket(),
      bytes = csv(a),
      url = 'https://voter.votewa.gov/ScheduledRaces.aspx';
    const body = 'raw/filings/WA/2026-12-17/wa-scheduled-races/094729Z';
    const meta = {
      url,
      fetched_at: '2026-12-17T09:47:29.000Z',
      status: 200,
      bytes: bytes.length,
      sha256: bodySha256(bytes),
      etag: null,
      last_modified: null,
    };
    const read = (day = '2026-12-20') =>
      waSchedule(bucket, new Date(day + 'T10:00:00Z'), [office], [unit]);
    expect(await read()).toEqual({ unavailable: 1 });
    await bucket.putBytes(body + '.csv', bytes, 'text/csv');
    await bucket.putJson(body + '.json', SnapshotSidecarSchema.parse(meta), SnapshotSidecarSchema);
    expect(await read()).toMatchObject({ exact_labels: 1 });
    expect(await read('2026-12-16')).toEqual({ invalid_capture: 1 });
    expect(await read('2026-12-25')).toEqual({ unavailable: 1 });
    const newer = body.replace('12-17', '12-18') + '.json';
    const latest = { ...meta, fetched_at: '2026-12-18T09:47:29.000Z', unchanged: true as const };
    await bucket.putJson(newer, { ...latest, url: 'https://example.test/' }, SnapshotSidecarSchema);
    expect(await read()).toEqual({ invalid_capture: 1 });
    await bucket.putJson(newer, latest, SnapshotSidecarSchema);
    expect(await read()).toMatchObject({ exact_labels: 1 });
    await bucket.putBytes(body + '.csv', csv(a.replace('A,', 'B,')), 'text/csv');
    expect(await read()).toEqual({ invalid_capture: 1 });
  });

  it('accepts per-year ScheduledRaces.aspx?y=YEAR captures and selects the even-year PCO export', async () => {
    const bucket = createMemoryBucket();
    const pcoBytes = csv(a);
    const oddYearBytes = csv(
      'City of Example,Example,Example,Council Position 1,"4-year Regular term, Nonpartisan",Alex Stone,$50.00',
    );
    const putYear = async (year: number, bytes: Uint8Array, customUrl?: string) => {
      const base = `raw/filings/WA/2026-12-26/wa-scheduled-races/200000Z-${String(year)}`;
      await bucket.putBytes(base + '.csv', bytes, 'text/csv');
      await bucket.putJson(
        base + '.json',
        SnapshotSidecarSchema.parse({
          url: customUrl ?? `https://voter.votewa.gov/ScheduledRaces.aspx?y=${String(year)}`,
          fetched_at: '2026-12-26T20:00:00.000Z',
          status: 200,
          bytes: bytes.length,
          sha256: bodySha256(bytes),
          etag: null,
          last_modified: null,
        }),
        SnapshotSidecarSchema,
      );
    };

    for (const year of [2026, 2027, 2028, 2029, 2030, 2031, 2032]) {
      await putYear(year, year % 2 === 0 ? pcoBytes : oddYearBytes);
    }

    // In Dec 2026, picks the 2026 even-year export; in Jan 2027, picks the 2028 even-year export.
    expect(
      await waSchedule(bucket, new Date('2026-12-27T10:00:00Z'), [office], [unit]),
    ).toMatchObject({ source_rows: 1, exact_labels: 1 });
    expect(
      await waSchedule(bucket, new Date('2027-01-01T10:00:00Z'), [office], [unit]),
    ).toMatchObject({ source_rows: 1, exact_labels: 1 });

    // Rejects a mismatched year URL or an unexpected host.
    const badBucket = createMemoryBucket();
    const base = 'raw/filings/WA/2026-12-26/wa-scheduled-races/200000Z-2028';
    await badBucket.putBytes(base + '.csv', pcoBytes, 'text/csv');
    await badBucket.putJson(
      base + '.json',
      SnapshotSidecarSchema.parse({
        url: 'https://voter.votewa.gov/ScheduledRaces.aspx?y=2026',
        fetched_at: '2026-12-26T20:00:00.000Z',
        status: 200,
        bytes: pcoBytes.length,
        sha256: bodySha256(pcoBytes),
        etag: null,
        last_modified: null,
      }),
      SnapshotSidecarSchema,
    );
    expect(await waSchedule(badBucket, new Date('2026-12-27T10:00:00Z'), [office], [unit])).toEqual(
      { invalid_capture: 1 },
    );
  });
});
