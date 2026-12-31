import { join } from 'node:path';
import { Readable } from 'node:stream';
import { BOfficeSchema } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { Fetcher, FetchRequest } from '../../lib/fetch/types.ts';
import {
  applyVerifiedBoardSizes,
  loadVerifiedBoardSizes,
  verifiedBoardSizesForState,
} from '../../stages/expand/board-sizes.ts';
import { stateJudgeSeatsBatch2 } from '../../stages/local/state-judges-batch2.ts';
import { OfficeRefRowSchema } from '../../stages/shared/office-ref.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { PA_MDJ, PA_MDJ_URL, parsePaMdjJson, readPaMdj } from './pa-magisterial-judges.ts';

const FIXTURE_PATH = join(
  import.meta.dirname,
  '__fixtures__',
  'pa-magisterial-judges-2026-12-27.json',
);

const TWO_COUNTY_DISTRICT_COUNTIES = [
  'Cameron County',
  'Columbia County',
  'Elk County',
  'Forest County',
  'Franklin County',
  'Fulton County',
  'Juniata County',
  'Montour County',
  'Perry County',
  'Snyder County',
  'Sullivan County',
  'Union County',
  'Warren County',
  'Wyoming County',
] as const;

describe('pa-magisterial-judges', () => {
  it('parses the saved 499-row PA Courts JSON fixture across all 66 counties with zero PII and exact counts', async () => {
    const { bytes } = await readSavedSample(FIXTURE_PATH);
    const jsonText = new TextDecoder('utf-8').decode(bytes);
    const result = parsePaMdjJson(jsonText, { sourceUrl: PA_MDJ_URL, readOn: '2026-12-27' });

    expect(result).not.toBeNull();
    expect(result?.districts).toBe(497);
    expect(result?.counties).toBe(66);
    expect(result?.rows).toHaveLength(483);
    expect(result?.unread).toEqual([]);
    expect(result?.hasMore).toBe(false);

    const byCounty = new Map<string, number>();
    for (const row of result?.rows ?? []) {
      byCounty.set(row.unit.name, (byCounty.get(row.unit.name) ?? 0) + 1);
    }

    // All 14 counties in the seven two-county judicial districts are resolved explicitly.
    let twoCountyTotal = 0;
    for (const county of TWO_COUNTY_DISTRICT_COUNTIES) {
      const count = byCounty.get(county) ?? 0;
      expect(count, county).toBeGreaterThanOrEqual(1);
      twoCountyTotal += count;
    }
    expect(twoCountyTotal).toBe(33);

    // Duplicate vacant + sitting districts map cleanly to the sitting judge without overcounting.
    expect(byCounty.get('Chester County')).toBe(15);
    expect(byCounty.get('Washington County')).toBe(10);
    expect(byCounty.get('Mifflin County')).toBe(3);
    expect(byCounty.get('Allegheny County')).toBe(44);

    const chesterDup = result?.rows.find((row) => row.seat === 'District 15-2-03');
    expect(chesterDup?.unit.name).toBe('Chester County');
    expect(chesterDup?.holder?.full).toBe('Anthony diFrancesca');

    const washingtonDup = result?.rows.find((row) => row.seat === 'District 27-2-01');
    expect(washingtonDup?.unit.name).toBe('Washington County');
    expect(washingtonDup?.holder?.full).toBe('Charles A. Tenny Jr.');

    const mifflinNoPrefix = result?.rows.find((row) => row.seat === 'District 58-3-02');
    expect(mifflinNoPrefix?.unit.name).toBe('Mifflin County');
    expect(mifflinNoPrefix?.holder?.full).toBe('Eric S. Ettinger');

    // Every county's parsed sitting-judge count is at most its verified magisterial district count.
    const boardSizes = verifiedBoardSizesForState(await loadVerifiedBoardSizes(), 'PA');
    const jpSizes = [...boardSizes.sizes.values()].filter(
      (entry) => entry.officeTypeId === 'justice-of-the-peace',
    );
    expect(jpSizes).toHaveLength(66);
    expect(jpSizes.reduce((sum, entry) => sum + entry.seats, 0)).toBe(497);
    const maxSeatsByCounty = new Map<string, number>();
    for (const entry of jpSizes) {
      const match = /in ([A-Za-z]+ County)$/u.exec(entry.derivedFrom ?? '');
      if (match?.[1]) maxSeatsByCounty.set(match[1], entry.seats);
    }
    expect(maxSeatsByCounty.size).toBe(66);
    for (const [county, judgeCount] of byCounty) {
      const seatCap = maxSeatsByCounty.get(county);
      expect(seatCap, county).toBeDefined();
      expect(judgeCount, county).toBeLessThanOrEqual(seatCap ?? 0);
    }
  });

  it('drops address, phone, fax, email, and coordinate fields immediately and guards duplicate/senior/vacant rows', () => {
    const payload = JSON.stringify({
      nextLinkParams: { skip: 600, take: 600, hasMore: false },
      judges: [
        {
          judge: {
            judgeType: 'Magisterial District Judges',
            fullName: 'Honorable Avery D. Bennett  ',
            title: 'Magisterial District Judge',
            firstName: 'Avery',
            middleName: 'D.',
            lastName: 'Bennett',
            lastNameSuffix: null,
            judicialDistrict: '17',
            countyName: 'Snyder',
            magisterialDistrict: '17-3-03',
            address1: '100 Main Street',
            city: 'Selinsgrove',
            state: 'PA',
            zipCode: '17870',
            phone: '570-555-0100',
            fax: '570-555-0199',
            email: 'judge@example.test',
          },
          googleMapsUrl: '100 Main Street, Selinsgrove, PA, 17870, USA',
          latitude: 40.799,
          longitude: -76.86,
        },
        {
          judge: {
            judgeType: 'Magisterial District Judges',
            fullName: '(Vacant)  Previous',
            title: 'Magisterial District Judge',
            firstName: '',
            middleName: '',
            lastName: '(Vacant) Previous',
            lastNameSuffix: null,
            judicialDistrict: '17',
            countyName: 'Snyder',
            magisterialDistrict: '17-3-03',
          },
        },
        {
          judge: {
            judgeType: 'Magisterial District Judges',
            fullName: 'Honorable Jordan Hale',
            title: 'Senior Magisterial District Judge',
            firstName: 'Jordan',
            middleName: null,
            lastName: 'Hale',
            lastNameSuffix: null,
            judicialDistrict: '17',
            countyName: 'Union',
            magisterialDistrict: '17-3-01',
          },
        },
        {
          judge: {
            judgeType: 'Magisterial District Judges',
            fullName: 'Honorable Morgan Lee',
            title: 'Magisterial District Judge',
            firstName: 'Morgan',
            middleName: null,
            lastName: 'Lee',
            lastNameSuffix: null,
            judicialDistrict: '27',
            countyName: 'Washington',
            magisterialDistrict: '27-1-01',
          },
        },
        {
          judge: {
            judgeType: 'Magisterial District Judges',
            fullName: 'Honorable Taylor Quinn',
            title: 'Magisterial District Judge',
            firstName: 'Taylor',
            middleName: null,
            lastName: 'Quinn',
            lastNameSuffix: null,
            judicialDistrict: '27',
            countyName: 'Washington',
            magisterialDistrict: '27-1-01',
          },
        },
      ],
    });

    const result = parsePaMdjJson(payload, { sourceUrl: PA_MDJ_URL, readOn: '2026-12-27' });
    expect(result?.rows).toHaveLength(1);
    expect(result?.rows[0]).toMatchObject({
      directory: PA_MDJ.key,
      unit: { state: 'PA', name: 'Snyder County', kind: 'county', county: null },
      officeTitle: 'Snyder County Magisterial District Judge',
      seat: 'District 17-3-03',
      selection: 'elected',
      quote: 'Snyder County Magisterial District Judge (17-3-03) | Avery D. Bennett',
    });
    expect(result?.rows[0]?.holder?.full).toBe('Avery D. Bennett');
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('100 Main Street');
    expect(serialized).not.toContain('570-555-0100');
    expect(serialized).not.toContain('judge@example.test');
    expect(serialized).not.toContain('17870');
    expect(result?.unread).toEqual(['27-1-01 | duplicate sitting judges in district']);
  });

  it('streams strictly with transientStream: true and places judges onto graduated county offices', async () => {
    const { bytes } = await readSavedSample(FIXTURE_PATH);
    const requests: FetchRequest[] = [];
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('must use transientStream, never fetch')),
      download: () => Promise.reject(new Error('must use transientStream, never download')),
      stream: async (req, consumer) => {
        requests.push(req);
        await consumer(Readable.from([bytes]), {
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.byteLength,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: bytes.byteLength,
          aborted: false,
        };
      },
    };
    const ctx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher,
      now: new Date('2026-12-27T12:00:00.000Z'),
    });
    const read = await readPaMdj(ctx);

    expect(requests).toHaveLength(1);
    expect(requests[0]?.transientStream).toBe(true);
    expect(requests[0]?.url).toBe(PA_MDJ_URL);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.counts).toEqual({
      documents: 1,
      rows: 483,
      holders: 483,
      droppedContact: 0,
      unread: 0,
    });

    // Graduate Chester, Washington, and Snyder county MDJ offices via verified board sizes and
    // verify state-judges-batch2 places their sitting judges while still skipping unsized offices.
    const paBoardSizes = verifiedBoardSizesForState(await loadVerifiedBoardSizes(), 'PA');
    const makeCountyOffice = (slug: string, unitKey: string, county: string): BOffice =>
      BOfficeSchema.parse({
        source_key: slug,
        slug,
        jurisdiction_key: unitKey,
        district_key: `county:${unitKey}`,
        office_type_id: 'justice-of-the-peace',
        title: `${county} Magisterial District Judge`,
        placeholder: true,
        seats: 1,
        body_size: null,
        seats_up_next: null,
        vacant_seats_up_next: null,
        term_years: 6,
        term_limit_terms: null,
        partisan: true,
        party_selection: null,
        electorate: null,
        pay_annual_cents: null,
        pay_kind: null,
        pay_amount_cents: null,
        pay_period: null,
        pay_change_note: null,
        benefits: null,
        hours_per_week: null,
        full_time: null,
        meeting_times: null,
        fits_day_job: null,
        filing_fee_cents: null,
        signatures_required: null,
        where_to_file: null,
        eligibility: null,
        field_meta: {},
      });
    const makeRef = (slug: string, unitKey: string, geoid: string) =>
      OfficeRefRowSchema.parse({
        slug,
        identity: `${unitKey}|magisterial-district-judge|county:${unitKey}`,
        origin: 's04-expand',
        template_key: 'magisterial-district-judge',
        office_type_id: 'justice-of-the-peace',
        jurisdiction_key: unitKey,
        jurisdiction_kind: 'county',
        district_key: `county:${unitKey}`,
        county_geoid: geoid,
        party: null,
        party_selection: null,
        partisan: true,
        schedule: null,
        track_set: null,
        stagger: [],
        stagger_group: null,
        seats: 1,
        body_size: null,
        term_years: 6,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: null,
        population: 100000,
      });

    const graduated = applyVerifiedBoardSizes({
      data: paBoardSizes,
      checkedAt: '2026-12-27T12:00:00.000Z',
      offices: [
        makeCountyOffice('pa-chester-mdj', 'census:133449', 'Chester County'),
        makeCountyOffice('pa-washington-mdj', 'census:173742', 'Washington County'),
        makeCountyOffice('pa-snyder-mdj', 'census:111857', 'Snyder County'),
        makeCountyOffice('pa-unsized-mdj', 'census:999999', 'Unsized County'),
      ],
      officeRefs: [
        makeRef('pa-chester-mdj', 'census:133449', '42029'),
        makeRef('pa-washington-mdj', 'census:173742', '42125'),
        makeRef('pa-snyder-mdj', 'census:111857', '42109'),
        makeRef('pa-unsized-mdj', 'census:999999', '42999'),
      ],
      officePowers: [],
    });

    expect(graduated.sized).toBe(3);
    const units: BJurisdiction[] = [
      {
        source_key: 'census:133449',
        state: 'PA',
        kind: 'county',
        name: 'Chester County',
        census_active: true,
      },
      {
        source_key: 'census:173742',
        state: 'PA',
        kind: 'county',
        name: 'Washington County',
        census_active: true,
      },
      {
        source_key: 'census:111857',
        state: 'PA',
        kind: 'county',
        name: 'Snyder County',
        census_active: true,
      },
      {
        source_key: 'census:999999',
        state: 'PA',
        kind: 'county',
        name: 'Unsized County',
        census_active: true,
      },
    ] as BJurisdiction[];

    const placed = stateJudgeSeatsBatch2({
      read: {
        source: 'directories',
        state: 'PA',
        read_on: '2026-12-27',
        read_at: '2026-12-27T12:00:00.000Z',
        payload: {
          outcomes: { [PA_MDJ.key]: 'ok' },
          rows: read.rows.map((row) => ({
            directory: row.directory,
            unit_name: row.unit.name,
            unit_kind: row.unit.kind,
            office_title: row.officeTitle,
            body_name: null,
            seat: row.seat,
            name: row.holder?.full ?? null,
            first: row.holder?.first ?? null,
            middle: row.holder?.middle ?? null,
            last: row.holder?.last ?? null,
            suffix: row.holder?.suffix ?? null,
            role: null,
            term_start: null,
            term_end: null,
            term_years: null,
            body_size: null,
            meeting_schedule: null,
            unit_site: null,
            body_page: null,
            source_url: row.sourceUrl,
            quote: row.quote,
            read_on: row.readOn,
          })),
        },
      },
      now: new Date('2026-12-27T12:00:00.000Z'),
      refs: graduated.officeRefs,
      records: new Map(graduated.offices.map((o) => [o.slug, o])),
      units,
      blocked: new Set<string>(),
    });

    expect(placed.filter((h) => h.officeKey === 'pa-chester-mdj')).toHaveLength(15);
    expect(placed.filter((h) => h.officeKey === 'pa-washington-mdj')).toHaveLength(10);
    expect(placed.filter((h) => h.officeKey === 'pa-snyder-mdj')).toHaveLength(2);
    expect(placed.filter((h) => h.officeKey === 'pa-unsized-mdj')).toHaveLength(0);
  });
});
