import { describe, expect, it } from 'vitest';
import { jurisdiction, office } from '../../bundle/testing/rows.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  LA_SOIL_DISTRICTS,
  LA_SOIL_MINUTES_URL,
  SOURCE_IDS,
  findLaSoilMinutesLinks,
  parseLaSoilMinutesEvents,
  readLaSoilDistricts,
  replayLaSoilDistrictEvents,
  resolveLaSoilDistrict,
  resolveLaSoilElectedTermEnd,
} from './la-soil-districts.ts';

const INDEX_HTML = `
<html><body><table>
  <tr><td>05/14/2024</td><td><a href="/boardsAndCommissions/minutes/2024-05-14.pdf">May 14, 2024 Minutes</a></td></tr>
  <tr><td>06/25/2024</td><td><a href="/boardsAndCommissions/minutes/2024-06-25.pdf">June 25, 2024 Minutes</a></td></tr>
  <tr><td>06/24/2025</td><td><a href="/boardsAndCommissions/minutes/2025-06-24.pdf">June 24, 2025 Minutes</a></td></tr>
  <tr><td>10/28/2025</td><td><a href="/boardsAndCommissions/minutes/2025-10-28.pdf">October 28, 2025 Minutes</a></td></tr>
  <tr><td>06/23/2026</td><td><a href="/boardsAndCommissions/minutes/2026-06-23.pdf">June 23, 2026 Minutes</a></td></tr>
</table></body></html>
`;

const JUNE_2024_TEXT = [
  'Louisiana State Soil and Water Conservation Commission',
  'Unopposed Nominees Declared Elected Supervisors (Effective July 1, 2024)',
  'Acadia SWCD | Alex Rivera | 06/30/2024 | Elected',
  "D'Arbonne SWCD | Morgan Chen | 2024 | Elected",
  'Appointed Supervisors (R.S. 3:1205)',
  'Acadia SWCD | Riley Appointed | 06/30/2024 | Appointed',
].join('\n');

const JUNE_2025_TEXT = [
  'Unopposed Nominees Declared Elected Supervisors (Effective July 1, 2025)',
  'Acadia SWCD | Jordan Brooks | 06/30/2025 | Elected',
  'DeSoto SWCD | Casey Patel | 2025 | Elected',
].join('\n');

const OCT_2025_TEXT = [
  'Resignations and Vacancies',
  'Acadia SWCD - Resignation of elected supervisor Alex Rivera',
  'Acadia SWCD - Taylor Vance appointed to fill the unexpired elected seat of Alex Rivera (term ending 06/30/2027)',
  'Acadia SWCD - Avery Commission appointed to appointed supervisor seat',
].join('\n');

const JUNE_2026_TEXT = [
  'Unopposed Nominees Declared Elected Supervisors (Effective July 1, 2026)',
  'Acadia SWCD | Quinn Ellis | 06/30/2026 | Elected',
].join('\n');

describe('Louisiana Soil and Water Conservation Districts minutes reader', () => {
  it('catalogs all 44 statutory districts and resolves common aliases', () => {
    expect(SOURCE_IDS).toEqual(['la-soil-districts']);
    expect(LA_SOIL_DISTRICTS).toHaveLength(44);
    expect(resolveLaSoilDistrict('DeSoto SWCD')?.canonicalName).toBe(
      'De Soto Soil and Water Conservation District',
    );
    expect(resolveLaSoilDistrict("D'Arbonne S&WCD")?.canonicalName).toBe(
      "D'Arbonne Soil and Water Conservation District",
    );
    expect(
      resolveLaSoilDistrict('Saint Landry Soil & Water Conservation District')?.canonicalName,
    ).toBe('St. Landry Soil and Water Conservation District');
    expect(resolveLaSoilDistrict('LaSalle')?.canonicalName).toBe(
      'La Salle Soil and Water Conservation District',
    );
  });

  it('adds three years to the old expiring end year printed in June tables', () => {
    expect(resolveLaSoilElectedTermEnd(2024, 2024)).toBe('2027-06-30');
    expect(resolveLaSoilElectedTermEnd(2025, 2025)).toBe('2028-06-30');
    expect(resolveLaSoilElectedTermEnd(2026, 2026)).toBe('2029-06-30');
    expect(resolveLaSoilElectedTermEnd(2026, 2029)).toBe('2029-06-30');
  });

  it('discovers chronological minutes links from June 2024 onward and replays elected tables, resignations, and interim appointments while excluding appointed seats', () => {
    const links = findLaSoilMinutesLinks(INDEX_HTML);
    expect(links.map((l) => l.meetingDate)).toEqual([
      '2024-06-25',
      '2025-06-24',
      '2025-10-28',
      '2026-06-23',
    ]);

    const events = [
      ...parseLaSoilMinutesEvents('2024-06-25', JUNE_2024_TEXT),
      ...parseLaSoilMinutesEvents('2025-06-24', JUNE_2025_TEXT),
      ...parseLaSoilMinutesEvents('2025-10-28', OCT_2025_TEXT),
      ...parseLaSoilMinutesEvents('2026-06-23', JUNE_2026_TEXT),
    ];

    const rows = replayLaSoilDistrictEvents(events, { readOn: '2026-12-28' });
    const acadia = rows.filter(
      (r) => r.unit.name === 'Acadia Soil and Water Conservation District',
    );
    expect(acadia.map((r) => [r.holder?.full, r.termEnd, r.selection])).toEqual([
      ['Taylor Vance', '2027-06-30', 'elected'],
      ['Jordan Brooks', '2028-06-30', 'elected'],
      ['Quinn Ellis', '2029-06-30', 'elected'],
    ]);
    // Resigned elected supervisor and appointed-seat supervisors never appear as elected holders.
    const holderNames = rows.map((r) => r.holder?.full ?? '');
    expect(holderNames).not.toContain('Alex Rivera');
    expect(holderNames).not.toContain('Riley Appointed');
    expect(holderNames).not.toContain('Avery Commission');
  });

  it('reads minutes through the fetcher and places all three elected supervisors onto the district board', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [LA_SOIL_MINUTES_URL]: { body: INDEX_HTML, contentType: 'text/html' },
      'https://wwwcfprd.doa.louisiana.gov/boardsAndCommissions/minutes/2024-06-25.pdf': {
        body: JUNE_2024_TEXT,
        contentType: 'text/plain',
      },
      'https://wwwcfprd.doa.louisiana.gov/boardsAndCommissions/minutes/2025-06-24.pdf': {
        body: JUNE_2025_TEXT,
        contentType: 'text/plain',
      },
      'https://wwwcfprd.doa.louisiana.gov/boardsAndCommissions/minutes/2025-10-28.pdf': {
        body: OCT_2025_TEXT,
        contentType: 'text/plain',
      },
      'https://wwwcfprd.doa.louisiana.gov/boardsAndCommissions/minutes/2026-06-23.pdf': {
        body: JUNE_2026_TEXT,
        contentType: 'text/plain',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-28T09:00:00.000Z') });
    const read = await readLaSoilDistricts(ctx);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(5);

    const acadiaUnit = jurisdiction('census:992201', {
      state: 'LA',
      kind: 'special_district',
      name: 'Acadia Soil and Water Conservation District',
      census_active: true,
    });
    const acadiaOffice = office('la-acadia-swcd-supervisor', {
      title: 'Acadia Soil and Water Conservation District Supervisor',
      jurisdiction_key: acadiaUnit.source_key,
      office_type_id: 'soil-water-conservation-board',
      seats: 3,
      body_size: 3,
    });
    const holders = read.rows
      .map(directoryHolderOf)
      .filter((r): r is NonNullable<typeof r> => r !== null);
    const placed = placeDirectoryRows({
      today: '2026-12-28',
      checkedAt: '2026-12-28T09:00:00.000Z',
      units: [acadiaUnit],
      records: new Map([[acadiaOffice.slug, acadiaOffice]]),
      offices: [bodyOfficeOf(acadiaOffice)],
      rows: holders,
    });
    expect(placed.holdings).toHaveLength(3);
    expect(placed.holdings.map((h) => h.name).sort()).toEqual([
      'Jordan Brooks',
      'Quinn Ellis',
      'Taylor Vance',
    ]);
  });

  it('parses the live pipeless June table with honorifics and star markers while skipping non-starred appointed supervisors', () => {
    const liveJune2026 = [
      'Louisiana State Soil and Water Conservation Commission — June 23, 2026',
      'Supervisor Elections / Appointments',
      'Acadia  Mr. *Avery Vance  06/30/2026',
      'Acadia  Mr. Devon Appointed  06/30/2026',
      'Bogue Chitto-Pearl River Ms. *Jordan Mercer 06/30/2026',
      'St. Landry Mrs. *Elena Brooks 06/30/2026',
    ].join('\n');

    const events = parseLaSoilMinutesEvents('2026-06-23', liveJune2026);
    expect(events).toHaveLength(3);
    expect(
      events.map((e) => [e.district.shortName, e.name, e.kind === 'elected' ? e.termEnd : null]),
    ).toEqual([
      ['Acadia', 'Avery Vance', '2029-06-30'],
      ['Bogue Chitto-Pearl River', 'Jordan Mercer', '2029-06-30'],
      ['St. Landry', 'Elena Brooks', '2029-06-30'],
    ]);
    expect(events.some((e) => e.name.includes('Appointed'))).toBe(false);
  });
});
