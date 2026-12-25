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
  it('excludes charters, vocational/special-services, and appointed Type I districts', () => {
    expect(isExcludedNjSchoolDistrict('Meadowbrook Charter School')).toBe(true);
    expect(isExcludedNjSchoolDistrict('Bergen County Vocational Technical Schools')).toBe(true);
    expect(isExcludedNjSchoolDistrict('Burlington County Special Services')).toBe(true);
    expect(isExcludedNjSchoolDistrict('Trenton City')).toBe(true);
    expect(isExcludedNjSchoolDistrict('New Brunswick Public Schools')).toBe(true);
    expect(isExcludedNjSchoolDistrict('Westfield School District')).toBe(false);
    expect(isExcludedNjSchoolDistrict('Cherry Hill Township')).toBe(false);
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
});
