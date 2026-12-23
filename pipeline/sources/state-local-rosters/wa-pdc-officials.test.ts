import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  WA_PDC_F1_SOURCE_PAGE,
  WA_PDC_OFFICIALS,
  parseWaJurisdiction,
  parseWaPdcOfficials,
  parseWaSeat,
  readWaPdcOfficials,
  waPdcFilingWindow,
  waPdcOfficialsUrl,
  waPdcRowOfficeTitle,
} from './wa-pdc-officials.ts';

const NOW = new Date('2026-12-21T16:00:00.000Z');
const TODAY = '2026-12-21';

describe('waPdcFilingWindow & waPdcOfficialsUrl', () => {
  it('switches the active annual F-1 filing window after the April 15 deadline', () => {
    expect(waPdcFilingWindow('2026-03-10')).toEqual({
      minReceiptDate: '2025-01-01',
      minPeriodEnd: '2024-12-31',
    });
    expect(waPdcFilingWindow('2026-04-16')).toEqual({
      minReceiptDate: '2026-01-01',
      minPeriodEnd: '2025-12-31',
    });
  });

  it('requests ONLY public officeholder columns and never candidacies, financial json or contact PII', () => {
    const url = decodeURIComponent(waPdcOfficialsUrl(TODAY, 0));
    expect(url).toContain(
      '$select=id,person_id,name,receipt_date,period_start,period_end,url,offices',
    );
    expect(url).toContain("offices != '[]'");
    expect(url).toContain("receipt_date >= '2026-01-01T00:00:00.000'");
    expect(url).toContain("period_end >= '2025-12-31T00:00:00.000'");
    for (const forbidden of [
      'candidacies',
      'certification_name',
      'certification_email',
      'certification_phone',
      'history',
      ',json',
    ]) {
      expect(url, forbidden).not.toContain(forbidden);
    }
  });
});

describe('parseWaJurisdiction & parseWaSeat', () => {
  it('normalizes WA PDC cities, towns, counties, school districts and special districts', () => {
    expect(parseWaJurisdiction('CITY OF FIXTUREVILLE *', ['city', 'town'])).toEqual({
      name: 'Fixtureville',
      kind: 'city',
    });
    expect(parseWaJurisdiction('TOWN OF PINECREST', ['city', 'town'])).toEqual({
      name: 'Pinecrest',
      kind: 'town',
    });
    expect(parseWaJurisdiction('SAMPLE CO', ['county'])).toEqual({
      name: 'Sample',
      kind: 'county',
    });
    expect(parseWaJurisdiction('MAPLETON SD 403 *', ['school_district'])).toEqual({
      name: 'Mapleton SD 403',
      kind: 'school_district',
    });
    expect(parseWaJurisdiction('MAPLETON PUBLIC SCHOOLS', ['school_district'])).toEqual({
      name: 'Mapleton Public Schools',
      kind: 'school_district',
    });
    expect(parseWaJurisdiction('PORT OF CEDAR BAY', ['special_district'])).toEqual({
      name: 'Port of Cedar Bay',
      kind: 'special_district',
    });
  });

  it('extracts concise seat labels from PDC position strings', () => {
    expect(parseWaSeat('City Council Member Position 4')).toBe('Position 4');
    expect(parseWaSeat('City Council Member Position 04')).toBe('Position 4');
    expect(parseWaSeat('City Council Member Pos. 2')).toBe('Position 2');
    expect(parseWaSeat('Commissioner District No. 2')).toBe('District 2');
    expect(parseWaSeat('Commissioner Dist. 03')).toBe('District 3');
    expect(parseWaSeat('Subdistrict 2')).toBe('District 2');
    expect(parseWaSeat('Sub-District 03')).toBe('District 3');
    expect(parseWaSeat('Commissioner 2')).toBe('Position 2');
    expect(parseWaSeat('School Director 4')).toBe('Position 4');
    expect(parseWaSeat('03')).toBe('Position 3');
    expect(parseWaSeat('0')).toBeNull();
    expect(parseWaSeat('Council Member Seat A')).toBe('Seat A');
    expect(parseWaSeat('Council Member At-Large')).toBe('At Large');
    expect(parseWaSeat('')).toBeNull();
  });

  it('maps Washington county row officers to canonical county office titles', () => {
    expect(waPdcRowOfficeTitle('King', 'County Assessor')).toBe('King County Assessor');
    expect(waPdcRowOfficeTitle('King County', 'County Prosecutor')).toBe(
      'King County Prosecuting Attorney',
    );
    expect(waPdcRowOfficeTitle('Pierce', 'County Sheriff')).toBe('Pierce County Sheriff');
    expect(waPdcRowOfficeTitle('Pierce', 'Mayor')).toBeNull();
  });
});

describe('parseWaPdcOfficials', () => {
  it('emits sitting local elected officials while strictly dropping non-elected, past, historical and PII fields', () => {
    const sample = [
      // Valid sitting city council member (address/city/postcode MUST be dropped).
      {
        id: '200001',
        person_id: 'P-101',
        name: 'Morgan Example',
        receipt_date: '2026-04-10T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        url: {
          url: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#200001',
        },
        offices: JSON.stringify([
          {
            office: 'CITY COUNCIL MEMBER',
            jurisdiction: 'CITY OF FIXTUREVILLE *',
            position: 'City Council Member Position 2',
            start_date: '2024-01-01',
            end_date: '',
            appointed_until: '',
            address: '123 Private Home Rd',
            city: 'Fixtureville',
            state: 'WA',
            postcode: '98001',
          },
          // Non-elected role on the same filing: MUST be skipped.
          {
            office: 'STATE BOARD/COMMISSION MEMBER',
            jurisdiction: 'DEMO BOARD',
            position: '',
            start_date: '2022-01-01',
            end_date: '',
          },
        ]),
      },
      // Outgoing official who filed earlier in 2026 without end_date, then filed an exit F-1 with end_date.
      {
        id: '200002',
        person_id: 'P-102',
        name: 'Taylor Synthetic',
        receipt_date: '2026-03-15T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        url: {
          url: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#200002',
        },
        offices: JSON.stringify([
          {
            office: 'MAYOR',
            jurisdiction: 'CITY OF FIXTUREVILLE',
            position: '',
            start_date: '2022-01-01',
            end_date: '',
          },
        ]),
      },
      {
        id: '200009',
        person_id: 'P-102',
        name: 'Taylor Synthetic',
        receipt_date: '2026-10-05T00:00:00.000',
        period_start: '2026-01-01T00:00:00.000',
        period_end: '2026-09-30T00:00:00.000',
        url: {
          url: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#200009',
        },
        offices: JSON.stringify([
          {
            office: 'MAYOR',
            jurisdiction: 'CITY OF FIXTUREVILLE',
            position: '',
            start_date: '2022-01-01',
            end_date: '2026-09-30',
          },
        ]),
      },
      // Late historical 2023 filing received in 2026: MUST be rejected by period_end window!
      {
        id: '200003',
        person_id: 'P-103',
        name: 'Jordan Historical',
        receipt_date: '2026-11-12T00:00:00.000',
        period_start: '2023-01-01T00:00:00.000',
        period_end: '2023-12-31T00:00:00.000',
        url: {
          url: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#200003',
        },
        offices: JSON.stringify([
          {
            office: 'COUNTY SHERIFF',
            jurisdiction: 'SAMPLE CO',
            position: '',
            start_date: '2020-01-01',
            end_date: '',
          },
        ]),
      },
      // Professional staff & charter review commissioner: MUST be excluded!
      {
        id: '200004',
        person_id: 'P-104',
        name: 'Casey Staffer',
        receipt_date: '2026-04-02T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        offices: JSON.stringify([
          {
            office: 'PROFESSIONAL STAFF',
            jurisdiction: 'GOVERNOR, OFFICE OF',
            position: '',
            start_date: '2024-01-01',
            end_date: '',
          },
          {
            office: 'COUNTY CHARTER REVIEW COMMISSIONER',
            jurisdiction: 'SAMPLE CO',
            position: 'District 1',
            start_date: '2025-01-01',
            end_date: '',
          },
        ]),
      },
      // Sitting county commissioner + school director with expired appointment after period_end (dropped).
      {
        id: '200005',
        person_id: 'P-105',
        name: 'Riley Placeholder',
        receipt_date: '2026-04-12T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        url: { url: 'https://untrusted.example.test/bad' },
        offices: JSON.stringify([
          {
            office: 'COUNTY COMMISSIONER',
            jurisdiction: 'SAMPLE CO',
            position: 'Commissioner District No. 3',
            start_date: '2023-01-01',
            end_date: '',
            appointed_until: '2024-12-31',
          },
          {
            office: 'SCHOOL DIRECTOR',
            jurisdiction: 'MAPLETON SD 403',
            position: 'School Director Position 1',
            start_date: '2025-06-01',
            end_date: '',
            appointed_until: '2026-06-30',
          },
        ]),
      },
    ];

    const parsed = parseWaPdcOfficials(sample, { readOn: TODAY });
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedConflicts).toBe(0);
    expect(parsed?.rows).toHaveLength(2);

    const serialized = JSON.stringify(parsed?.rows);
    expect(serialized).not.toContain('123 Private Home Rd');
    expect(serialized).not.toContain('98001');

    expect(parsed?.rows[0]).toMatchObject({
      directory: WA_PDC_OFFICIALS.key,
      unit: { state: 'WA', name: 'Fixtureville', kind: 'city', county: null },
      officeTitle: 'City Council Member',
      bodyName: 'City Council',
      seat: 'Position 2',
      holder: { full: 'Morgan Example', first: 'Morgan', last: 'Example' },
      termStart: '2024-01-01',
      termEnd: null,
      sourceUrl: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#200001',
      asOf: '2026-04-10',
    });
    expect(parsed?.rows[1]).toMatchObject({
      unit: { state: 'WA', name: 'Sample', kind: 'county', county: null },
      officeTitle: 'County Commissioner',
      seat: 'District 3',
      holder: { full: 'Riley Placeholder' },
      // Untrusted URL falls back to the vetted dataset page.
      sourceUrl: WA_PDC_F1_SOURCE_PAGE,
    });
  });

  it('resolves unambiguous single-seat handovers and drops ambiguous conflicts', () => {
    const sample = [
      // Handover: Avery filed for 2025, Alex started 2026-01-01 (after Avery's period_end 2025-12-31).
      {
        id: '300001',
        person_id: 'P-201',
        name: 'Avery Outgoing',
        receipt_date: '2026-04-01T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        offices: JSON.stringify([
          {
            office: 'MAYOR',
            jurisdiction: 'CITY OF HANDOVER',
            position: '',
            start_date: '2022-01-01',
            end_date: '',
          },
        ]),
      },
      {
        id: '300002',
        person_id: 'P-202',
        name: 'Alex Incoming',
        receipt_date: '2026-01-12T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        offices: JSON.stringify([
          {
            office: 'MAYOR',
            jurisdiction: 'CITY OF HANDOVER',
            position: '',
            start_date: '2026-01-01',
            end_date: '',
          },
        ]),
      },
      // Ambiguous conflict: both claim Position 4 with overlapping 2025 periods and no handover.
      {
        id: '300003',
        person_id: 'P-203',
        name: 'Quinn First',
        receipt_date: '2026-04-03T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        offices: JSON.stringify([
          {
            office: 'CITY COUNCIL MEMBER',
            jurisdiction: 'CITY OF CONFLICT',
            position: 'City Council Member Position 4',
            start_date: '2024-01-01',
            end_date: '',
          },
        ]),
      },
      {
        id: '300004',
        person_id: 'P-204',
        name: 'Drew Second',
        receipt_date: '2026-04-04T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        offices: JSON.stringify([
          {
            office: 'CITY COUNCIL MEMBER',
            jurisdiction: 'CITY OF CONFLICT',
            position: 'City Council Member Position 4',
            start_date: '2024-01-01',
            end_date: '',
          },
        ]),
      },
    ];

    const parsed = parseWaPdcOfficials(sample, { readOn: TODAY });
    expect(parsed).not.toBeNull();
    expect(parsed?.droppedConflicts).toBe(3);
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Handover', 'Mayor', 'Alex Incoming'],
    ]);
  });
});

describe('readWaPdcOfficials', () => {
  it('fetches via SoQL through the fetcher and returns clean sitting local official rows', async () => {
    const bucket = createMemoryBucket();
    const url = waPdcOfficialsUrl(TODAY, 0);
    const payload = JSON.stringify([
      {
        id: '400001',
        person_id: 'P-301',
        name: 'Sam Example',
        receipt_date: '2026-04-14T00:00:00.000',
        period_start: '2025-01-01T00:00:00.000',
        period_end: '2025-12-31T00:00:00.000',
        url: {
          url: 'https://my.pdc.wa.gov/public/registrations/financial-affairs-disclosure#400001',
        },
        offices: JSON.stringify([
          {
            office: 'FIRE COMMISSIONER',
            jurisdiction: 'SAMPLE FIRE PROT DIST 01',
            position: 'Fire Commissioner Position 1',
            start_date: '2022-01-01',
            end_date: '',
          },
        ]),
      },
    ]);
    const fetcher = fakeFetcher(bucket, {
      [url]: { body: Buffer.from(payload, 'utf8'), contentType: 'application/json' },
    });
    const read = await readWaPdcOfficials(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(fetcher.requests.map((req) => [req.url, req.class, req.state])).toEqual([
      [url, 'api', 'WA'],
    ]);
    expect(read).toMatchObject({
      kind: 'ok',
      directory: WA_PDC_OFFICIALS.key,
      counts: { documents: 1, rows: 1, holders: 1, droppedContact: 0, unread: 0 },
    });
  });
});
