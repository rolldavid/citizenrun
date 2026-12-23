import { describe, expect, it } from 'vitest';
import { harness } from '../../crawlers/discover.fixtures.ts';
import {
  CA_SANJOSE_COUNCIL,
  CA_SANJOSE_COUNCIL_URL,
  parseSanJoseCouncilCsv,
  parseSanJoseUpdatedDate,
  readSanJoseCouncil,
} from './ca-sanjose-council.ts';

const HEADER =
  'OBJECTID,FACILITYID,INTID,CITYCOUNCILID,DISTRICT,DISTRICTINT,COUNCILMEMBER,POPULATION,HOUSING_UNITS,CENSUSYEAR,CCDISTAREA,PHONE,DISTRICTURL,LASTUPDATE,NOTES,SHAPE_Length,SHAPE_Area';

const SAMPLE_CSV = [
  `\uFEFF${HEADER}`,
  '11,1,1,1,1,1,Avery Fixture,100000,38000,2020,10,555-0101,https://www.sanjoseca.gov/your-government/departments-offices/mayor-and-city-council/district-1,2025/02/05 21:50:18+00,,1000,2000',
  '12,2,2,2,2,2,Morgan Sample,100000,38000,2020,12,555-0102,https://www.sanjoseca.gov/your-government/departments-offices/mayor-and-city-council/district-2,2026/02/24 18:29:42+00,,1000,2000',
  '13,3,3,3,3,3,Vacant,100000,38000,2020,9,555-0103,https://www.sanjoseca.gov/your-government/departments-offices/mayor-and-city-council/district-3,2025/08/12 22:04:51+00,,1000,2000',
  '14,10,10,10,10,10,Jordan Placeholder,98000,32000,2020,18,555-0110,https://www.sanjoseca.gov/your-government/departments-offices/mayor-and-city-council/district-10,2025/02/05 21:50:18+00,,1000,2000',
].join('\n');

describe('ca-sanjose-council', () => {
  it('normalizes ArcGIS LASTUPDATE timestamps to ISO dates', () => {
    expect(parseSanJoseUpdatedDate('2026/02/24 18:29:42+00')).toBe('2026-02-24');
    expect(parseSanJoseUpdatedDate('2025-08-12T22:04:51Z')).toBe('2025-08-12');
    expect(parseSanJoseUpdatedDate('2026/02/30 00:00:00+00')).toBeNull();
    expect(parseSanJoseUpdatedDate('')).toBeNull();
  });

  it('parses sitting councilmembers by district, skips vacant rows, and drops phone numbers', () => {
    const parsed = parseSanJoseCouncilCsv(SAMPLE_CSV, {
      sourceUrl: CA_SANJOSE_COUNCIL_URL,
      readOn: '2026-12-22',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(3);
    expect(parsed?.unread).toEqual(['District 3: Vacant']);

    const d1 = parsed?.rows.find((r) => r.seat === 'District 1');
    expect(d1).toMatchObject({
      directory: CA_SANJOSE_COUNCIL.key,
      unit: { state: 'CA', name: 'San Jose', kind: 'city', county: 'Santa Clara' },
      officeTitle: 'City Council',
      bodyName: 'City Council',
      seat: 'District 1',
      holder: { full: 'Avery Fixture', first: 'Avery', last: 'Fixture' },
      officePage:
        'https://www.sanjoseca.gov/your-government/departments-offices/mayor-and-city-council/district-1',
      asOf: '2025-02-05',
      readOn: '2026-12-22',
    });

    const d2 = parsed?.rows.find((r) => r.seat === 'District 2');
    expect(d2?.asOf).toBe('2026-02-24');
    expect(d2?.holder?.full).toBe('Morgan Sample');

    for (const row of parsed?.rows ?? []) {
      expect(JSON.stringify(row)).not.toMatch(/555-01/);
    }
  });

  it('returns null for missing required columns, out-of-range districts, or duplicate districts', () => {
    expect(
      parseSanJoseCouncilCsv('DISTRICT,NAME\n1,Avery Fixture\n', {
        sourceUrl: CA_SANJOSE_COUNCIL_URL,
        readOn: '2026-12-22',
      }),
    ).toBeNull();

    const dup = [
      HEADER,
      '1,1,1,1,1,1,Avery Fixture,100,50,2020,10,555-0101,https://www.sanjoseca.gov/d1,2025/02/05 00:00:00+00,,1,1',
      '2,1,1,1,1,1,Morgan Sample,100,50,2020,10,555-0102,https://www.sanjoseca.gov/d1,2025/02/05 00:00:00+00,,1,1',
    ].join('\n');
    expect(
      parseSanJoseCouncilCsv(dup, {
        sourceUrl: CA_SANJOSE_COUNCIL_URL,
        readOn: '2026-12-22',
      }),
    ).toBeNull();

    const badDistrict = [
      HEADER,
      '1,11,11,11,11,11,Avery Fixture,100,50,2020,10,555-0111,https://www.sanjoseca.gov/d11,2025/02/05 00:00:00+00,,1,1',
    ].join('\n');
    expect(
      parseSanJoseCouncilCsv(badDistrict, {
        sourceUrl: CA_SANJOSE_COUNCIL_URL,
        readOn: '2026-12-22',
      }),
    ).toBeNull();
  });

  it('fetches and parses the open-data CSV through the fetcher', async () => {
    const h = harness(
      {
        [CA_SANJOSE_COUNCIL_URL]: { body: SAMPLE_CSV, contentType: 'text/csv; charset=utf-8' },
      },
      new Date('2026-12-22T12:00:00.000Z'),
    );
    const read = await readSanJoseCouncil(h.ctx);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(CA_SANJOSE_COUNCIL.key);
    expect(read.rows).toHaveLength(3);
    expect(read.counts.documents).toBe(1);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.unreadLines).toEqual(['District 3: Vacant']);
  });
});
