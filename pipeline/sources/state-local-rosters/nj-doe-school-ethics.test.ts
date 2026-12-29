import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NJ_DOE_SCHOOL_ETHICS,
  NJ_SCHOOL_ETHICS_API_BASE,
  isExcludedNjSchoolDistrict,
  parseNjCountyDistrictsJson,
  parseNjDistrictBoardRows,
  parseNjDistrictFilingsJson,
  readNjDoeSchoolEthics,
} from './nj-doe-school-ethics.ts';

function streamFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  responses: Readonly<Record<string, { status?: number; body?: string; challenge?: boolean }>>,
  seenUrls: string[],
): Fetcher {
  return {
    ...fakeFetcher(bucket, {}),
    async stream(req, consume) {
      seenUrls.push(req.url);
      expect(req.transientStream).toBe(true);
      const spec = responses[req.url];
      if (spec?.challenge) return { kind: 'challenge', status: 403 };
      const status = spec?.status ?? 200;
      const bytes = Buffer.from(spec?.body ?? '[]', 'utf8');
      await consume(Readable.from([bytes]), {
        status,
        contentType: 'application/json',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status,
        bytes: bytes.length,
        aborted: false,
      };
    },
  };
}

describe('New Jersey School Ethics Commission directory reader', () => {
  it('excludes charters, vocational/special-services, and true appointed Type I districts while accepting elected Type II city boards', () => {
    expect(isExcludedNjSchoolDistrict('Meadowbrook Charter School')).toBe(true);
    expect(isExcludedNjSchoolDistrict('Bergen County Vocational Technical Schools')).toBe(true);
    expect(isExcludedNjSchoolDistrict('Burlington County Special Services')).toBe(true);
    // True mayoral-appointed Type I districts stay excluded.
    expect(isExcludedNjSchoolDistrict('East Orange')).toBe(true);
    expect(isExcludedNjSchoolDistrict('East Orange City School District')).toBe(true);
    expect(isExcludedNjSchoolDistrict('Harrison')).toBe(true);
    expect(isExcludedNjSchoolDistrict('Harrison Town')).toBe(true);
    expect(isExcludedNjSchoolDistrict('Harrison Public Schools')).toBe(true);
    expect(isExcludedNjSchoolDistrict('Union City')).toBe(true);
    expect(isExcludedNjSchoolDistrict('Union City School District')).toBe(true);
    // Elected Type II city boards (previously over-excluded) and Harrison/Union townships are accepted.
    for (const elected of [
      'Atlantic City',
      'Atlantic City School District',
      'Garfield',
      'Garfield City',
      'New Brunswick',
      'New Brunswick Public Schools',
      'Orange',
      'City of Orange',
      'Orange Township',
      'Plainfield',
      'Plainfield City',
      'Trenton',
      'Trenton City',
      'West New York',
      'West New York Town',
      'Harrison Township School District',
      'South Harrison Township School District',
      'Union Township School District',
      'Westfield School District',
      'Cherry Hill Township',
    ]) {
      expect(isExcludedNjSchoolDistrict(elected), elected).toBe(false);
    }
  });

  it('keeps only the newest year and exact Board Member positions while stripping PII and holding oversized boards', () => {
    const districts = parseNjCountyDistrictsJson(
      [
        { districtCode: '5730', districtName: 'Westfield' },
        { districtCode: '9001', districtName: 'Riverfront Charter School' },
        { districtCode: '4200', districtName: 'Plainfield City' },
        { districtCode: '3990', districtName: 'Overcap Regional' },
      ],
      '39',
    );
    expect(districts?.length).toBe(4);
    const westfield = districts?.[0];
    const overcap = districts?.[3];
    if (!westfield || !overcap) throw new Error('missing parsed districts');

    const parsedFilings = parseNjDistrictFilingsJson([
      {
        filingYear: 2026,
        position: 'Board Member',
        firstName: 'Jordan',
        lastName: 'Ellis',
        email: 'jordan.ellis@example.org',
        homeAddress: '123 Oak St, Westfield, NJ 07090',
        documentUrl: 'https://homeroom4.doe.nj.gov/schoolethics/pdf/12345',
      },
      {
        filingYear: 2026,
        position: 'Board Member',
        fullName: 'Patel, Priya',
        phone: '908-555-0199',
      },
      // Duplicate filing in same year should collapse cleanly.
      { filingYear: 2026, position: 'Board Member', fullName: 'Priya Patel' },
      // Non-board-member administrator must be excluded.
      { filingYear: 2026, position: 'Superintendent', fullName: 'Morgan Taylor' },
      // Older year row must be excluded.
      { filingYear: 2025, position: 'Board Member', fullName: 'Retired Former' },
    ]);
    expect(parsedFilings?.length).toBe(5);

    const board = parseNjDistrictBoardRows(westfield, parsedFilings ?? [], {
      sourceUrl: `${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=5730`,
      readOn: '2026-12-24',
    });
    expect(board.rows.map((r) => [r.unit.name, r.unit.county, r.holder?.full, r.asOf])).toEqual([
      ['Westfield School District', 'Union', 'Jordan Ellis', '2026-04-30'],
      ['Westfield School District', 'Union', 'Priya Patel', '2026-04-30'],
    ]);
    const serialized = JSON.stringify(board.rows);
    expect(serialized).not.toContain('jordan.ellis@example.org');
    expect(serialized).not.toContain('123 Oak St');
    expect(serialized).not.toContain('908-555-0199');
    expect(serialized).not.toContain('Morgan Taylor');
    expect(serialized).not.toContain('Retired Former');

    // Oversized board (10 > 9 statutory max) must be held completely.
    const tooMany = Array.from({ length: 10 }, (_, idx) => ({
      filingYear: 2026,
      position: 'Board Member',
      fullName: `Member ${String.fromCharCode(65 + idx)}test`,
    }));
    const held = parseNjDistrictBoardRows(overcap, tooMany, {
      sourceUrl: `${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=3990`,
      readOn: '2026-12-24',
    });
    expect(held.rows).toHaveLength(0);
    expect(held.unread.some((u) => u.includes('held oversized board'))).toBe(true);
  });

  it('streams county districts and filings with transientStream and never opens disclosure PDFs', async () => {
    const bucket = createMemoryBucket();
    const seenUrls: string[] = [];
    const countyUrl = `${NJ_SCHOOL_ETHICS_API_BASE}/county/39/districts`;
    const westfieldUrl = `${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=5730`;
    const charterUrl = `${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=9001`;

    const fetcher = streamFetcher(
      bucket,
      {
        [countyUrl]: {
          body: JSON.stringify([
            { districtCode: '5730', districtName: 'Westfield' },
            { districtCode: '9001', districtName: 'Riverfront Charter School' },
          ]),
        },
        [westfieldUrl]: {
          body: JSON.stringify([
            {
              filingYear: 2026,
              position: 'Board Member',
              fullName: 'Elena Morales',
              documentUrl: 'https://homeroom4.doe.nj.gov/schoolethics/disclosure/99',
            },
            { filingYear: 2026, position: 'Board Member', fullName: 'David Kim' },
          ]),
        },
        [charterUrl]: {
          body: JSON.stringify([
            { filingYear: 2026, position: 'Board Member', fullName: 'Skip Me' },
          ]),
        },
      },
      seenUrls,
    );

    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00Z') });
    const res = await readNjDoeSchoolEthics(ctx, { countyCodes: ['39'] });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.directory).toBe(NJ_DOE_SCHOOL_ETHICS.key);
    expect(res.rows.map((r) => r.holder?.full)).toEqual(['David Kim', 'Elena Morales']);
    // Charter district endpoint and disclosure PDFs must never be requested.
    expect(seenUrls).toEqual([countyUrl, westfieldUrl]);
  });

  it('stops cleanly and returns refused when challenged on the first request', async () => {
    const bucket = createMemoryBucket();
    const seenUrls: string[] = [];
    const countyUrl = `${NJ_SCHOOL_ETHICS_API_BASE}/county/01/districts`;
    const fetcher = streamFetcher(bucket, { [countyUrl]: { challenge: true } }, seenUrls);
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00Z') });

    const res = await readNjDoeSchoolEthics(ctx, { countyCodes: ['01', '03'] });
    expect(res).toEqual({
      kind: 'refused',
      directory: NJ_DOE_SCHOOL_ETHICS.key,
      url: countyUrl,
      status: 403,
    });
    expect(seenUrls).toEqual([countyUrl]);
  });

  it('keeps the prior year when early new-year filings are partial, and advances once comparably complete', () => {
    const districts = parseNjCountyDistrictsJson(
      [{ districtCode: '5730', districtName: 'Westfield' }],
      '39',
    );
    const westfield = districts?.[0];
    if (!westfield) throw new Error('missing parsed district');

    const priorSeven = [
      'Avery Adams',
      'Blake Bennett',
      'Casey Clark',
      'Devon Diaz',
      'Elena Evans',
      'Frank Foster',
      'Grace Grant',
    ].map((fullName) => ({ filingYear: 2026, position: 'Board Member', fullName }));

    const earlyPartial2027 = [
      ...priorSeven,
      { filingYear: 2027, position: 'Board Member', fullName: 'Avery Adams' },
      { filingYear: 2027, position: 'Board Member', fullName: 'Blake Bennett' },
      { filingYear: 2027, position: 'Superintendent', fullName: 'Morgan Taylor' },
    ];

    const kept2026 = parseNjDistrictBoardRows(westfield, earlyPartial2027, {
      sourceUrl: `${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=5730`,
      readOn: '2027-02-01',
    });
    expect(kept2026.rows).toHaveLength(7);
    expect(kept2026.rows.every((r) => r.asOf === '2026-04-30')).toBe(true);

    // Once 6 of 7 members have filed for 2027 (>= 75% of 7), advance to 2027.
    const complete2027 = [
      ...priorSeven,
      ...[
        'Avery Adams',
        'Blake Bennett',
        'Casey Clark',
        'Devon Diaz',
        'Elena Evans',
        'Harper Hayes',
      ].map((fullName) => ({ filingYear: 2027, position: 'Board Member', fullName })),
    ];
    const advanced2027 = parseNjDistrictBoardRows(westfield, complete2027, {
      sourceUrl: `${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=5730`,
      readOn: '2027-04-15',
    });
    expect(advanced2027.rows).toHaveLength(6);
    expect(advanced2027.rows.every((r) => r.asOf === '2027-04-30')).toBe(true);
    expect(advanced2027.rows.map((r) => r.holder?.full)).toContain('Harper Hayes');
  });

  it('hides members whose reported term ended December 31 starting January 1 while keeping continuing terms', () => {
    const districts = parseNjCountyDistrictsJson(
      [{ districtCode: '5730', districtName: 'Westfield' }],
      '39',
    );
    const westfield = districts?.[0];
    if (!westfield) throw new Error('missing parsed district');

    const filings = parseNjDistrictFilingsJson([
      {
        filingYear: 2026,
        position: 'Board Member',
        fullName: 'Avery Adams',
        termEnd: '12/31/2026',
      },
      {
        filingYear: 2026,
        position: 'Board Member',
        fullName: 'Blake Bennett',
        termExpiration: '2026',
      },
      {
        filingYear: 2026,
        position: 'Board Member',
        fullName: 'Casey Clark',
        termEndDate: 'December 2027',
      },
      {
        filingYear: 2026,
        position: 'Board Member',
        fullName: 'Devon Diaz',
        termEnd: '2028-12-31',
      },
      {
        filingYear: 2026,
        position: 'Board Member',
        fullName: 'Elena Evans',
      },
    ]);
    expect(filings).toHaveLength(5);

    // On December 31, 2026, all five members are still active.
    const dec31 = parseNjDistrictBoardRows(westfield, filings ?? [], {
      sourceUrl: `${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=5730`,
      readOn: '2026-12-31',
    });
    expect(dec31.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Avery Adams', '2026-12-31'],
      ['Blake Bennett', '2026-12-31'],
      ['Casey Clark', '2027-12-31'],
      ['Devon Diaz', '2028-12-31'],
      ['Elena Evans', null],
    ]);

    // On January 1, 2027, members whose reported terms ended 2026-12-31 are hidden cleanly.
    const jan1 = parseNjDistrictBoardRows(westfield, filings ?? [], {
      sourceUrl: `${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=5730`,
      readOn: '2027-01-01',
    });
    expect(jan1.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Casey Clark', '2027-12-31'],
      ['Devon Diaz', '2028-12-31'],
      ['Elena Evans', null],
    ]);
    expect(jan1.unread.filter((u) => u.includes('skipped ended term (2026-12-31)'))).toHaveLength(
      2,
    );
    expect(JSON.stringify(jan1.unread)).not.toContain('Avery Adams');
    expect(JSON.stringify(jan1.unread)).not.toContain('Blake Bennett');
  });

  it('seats 9-member boards for elected Type II city districts, holds overfull 10-filer Atlantic City, and skips appointed Type I districts', async () => {
    const nineMembers = [
      'Avery Adams',
      'Blake Bennett',
      'Casey Clark',
      'Devon Diaz',
      'Elena Evans',
      'Frank Foster',
      'Grace Grant',
      'Harper Hayes',
      'Indigo Irving',
    ].map((fullName) => ({ filingYear: 2026, position: 'Board Member', fullName }));

    const tenMembers = [
      ...nineMembers,
      { filingYear: 2026, position: 'Board Member', fullName: 'Jordan Jones' },
    ];

    const bucket = createMemoryBucket();
    const seenUrls: string[] = [];
    const responses: Record<string, { body: string }> = {
      [`${NJ_SCHOOL_ETHICS_API_BASE}/county/01/districts`]: {
        body: JSON.stringify([{ districtCode: '0110', districtName: 'Atlantic City' }]),
      },
      [`${NJ_SCHOOL_ETHICS_API_BASE}/county/03/districts`]: {
        body: JSON.stringify([{ districtCode: '1700', districtName: 'Garfield' }]),
      },
      [`${NJ_SCHOOL_ETHICS_API_BASE}/county/13/districts`]: {
        body: JSON.stringify([
          { districtCode: '1210', districtName: 'East Orange' },
          { districtCode: '3880', districtName: 'Orange Board of Education' },
        ]),
      },
      [`${NJ_SCHOOL_ETHICS_API_BASE}/county/17/districts`]: {
        body: JSON.stringify([
          { districtCode: '2060', districtName: 'Harrison Town' },
          { districtCode: '5240', districtName: 'Union City' },
          { districtCode: '5670', districtName: 'West New York' },
        ]),
      },
      [`${NJ_SCHOOL_ETHICS_API_BASE}/county/21/districts`]: {
        body: JSON.stringify([{ districtCode: '5210', districtName: 'Trenton' }]),
      },
      [`${NJ_SCHOOL_ETHICS_API_BASE}/county/23/districts`]: {
        body: JSON.stringify([{ districtCode: '3530', districtName: 'New Brunswick' }]),
      },
      [`${NJ_SCHOOL_ETHICS_API_BASE}/county/39/districts`]: {
        body: JSON.stringify([{ districtCode: '4160', districtName: 'Plainfield' }]),
      },
      // Atlantic City prints 10 filers for a 9-seat board -> held completely (0 rows).
      [`${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=0110`]: {
        body: JSON.stringify(tenMembers),
      },
      [`${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=1700`]: {
        body: JSON.stringify(nineMembers),
      },
      [`${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=3880`]: {
        body: JSON.stringify(nineMembers),
      },
      [`${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=5670`]: {
        body: JSON.stringify(nineMembers),
      },
      [`${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=5210`]: {
        body: JSON.stringify(nineMembers),
      },
      [`${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=3530`]: {
        body: JSON.stringify(nineMembers),
      },
      [`${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=4160`]: {
        body: JSON.stringify(nineMembers),
      },
    };

    const fetcher = streamFetcher(bucket, responses, seenUrls);
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-27T12:00:00Z') });
    const res = await readNjDoeSchoolEthics(ctx, {
      countyCodes: ['01', '03', '13', '17', '21', '23', '39'],
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    // 6 freed city districts with 9 members each = 54 rows; Atlantic City (10 > 9) is held.
    expect(res.rows).toHaveLength(54);
    const countsByUnit = new Map<string, number>();
    for (const row of res.rows) {
      countsByUnit.set(row.unit.name, (countsByUnit.get(row.unit.name) ?? 0) + 1);
    }
    expect(countsByUnit).toEqual(
      new Map([
        ['Garfield School District', 9],
        ['Orange School District', 9],
        ['West New York School District', 9],
        ['Trenton School District', 9],
        ['New Brunswick School District', 9],
        ['Plainfield School District', 9],
      ]),
    );
    expect(res.unreadLines.some((line) => line.includes('0110') && line.includes('10 > 9'))).toBe(
      true,
    );
    // Appointed Type I districts (East Orange 1210, Harrison Town 2060, Union City 5240) are never fetched.
    expect(seenUrls).not.toContain(`${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=1210`);
    expect(seenUrls).not.toContain(`${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=2060`);
    expect(seenUrls).not.toContain(`${NJ_SCHOOL_ETHICS_API_BASE}/filings?districtCode=5240`);
  });
});
