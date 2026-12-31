import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import {
  ID_SUNSHINE_API_URL,
  ID_SUNSHINE_FORBIDDEN_HOST,
  ID_SUNSHINE_SOURCE_ID,
  classifyIdSunshineCategory,
  extractIdSunshinePage,
  fetchIdSunshineCandidates,
  idSunshineCandidates,
  parseIdSunshineCandidates,
} from './adapter.ts';

const EMPTY_PARSE_CTX = {
  state: 'ID',
  today: '2026-12-31',
  checkedAt: '2026-12-31T12:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('id-sunshine-candidates adapter', () => {
  it('exposes expected FilingAdapter metadata and covers local offices', () => {
    expect(idSunshineCandidates.id).toBe(ID_SUNSHINE_SOURCE_ID);
    expect(idSunshineCandidates.state).toBe('ID');
    expect(idSunshineCandidates.coversLocalOffices).toBe(true);
  });

  it('classifies city, school, highway, college, county, and state offices accurately', () => {
    expect(classifyIdSunshineCategory('City Council Seat 2', 'City of Boise')).toBe('city');
    expect(classifyIdSunshineCategory('School Board Trustee Zone 3', 'Boise School District')).toBe(
      'school',
    );
    expect(
      classifyIdSunshineCategory('Highway District Commissioner', 'Ada County Highway District'),
    ).toBe('highway');
    expect(classifyIdSunshineCategory('Board of Trustees', 'College of Western Idaho')).toBe(
      'college',
    );
    expect(classifyIdSunshineCategory('County Commissioner District 1', 'Ada County')).toBe(
      'county',
    );
    expect(classifyIdSunshineCategory('State Representative District 17A', null)).toBe('state');
  });

  it('paginates ALL pages, filters locally by year (2027 & 2029), drops PII, never calls run.voteidaho.gov, and is idempotent', async () => {
    const requestedUrls: string[] = [];
    const requestedPages: number[] = [];

    // Page 1 returns 2025/2026 noise + 2027 city & school candidates (simulating API ignoring year filter).
    // Page 2 returns 2027 highway/college + 2029 city/county candidates with personal contact fields.
    const pages: Record<number, { totalCount: number; data: Record<string, unknown>[] }> = {
      1: {
        totalCount: 5,
        data: [
          {
            candidateId: '100',
            candidateName: 'Elena Novak',
            office: 'City Council',
            jurisdiction: 'City of Meridian',
            electionYear: '2025',
            party: 'Nonpartisan',
            mailingAddress: '100 Example St, Meridian, ID 83642',
            email: 'old@example.invalid',
            phone: '208-555-0100',
          },
          {
            candidateId: '201',
            candidateName: 'Alex Mercer',
            office: 'Mayor',
            jurisdiction: 'City of Boise',
            electionYear: '2027',
            party: 'Nonpartisan',
            mailingAddress: '123 Pine St, Boise, ID 83702',
            email: 'amercer@example.invalid',
            phone: '(208) 555-0101',
          },
          {
            candidateId: '202',
            candidateName: 'Jordan Vance',
            office: 'School Board Trustee',
            district: 'Zone 2',
            jurisdiction: 'West Ada School District',
            electionYear: '2027',
            party: 'Nonpartisan',
            mailingAddress: '200 Example Rd, Meridian, ID 83646',
            email: 'jvance@example.invalid',
            phone: '208-555-0102',
          },
        ],
      },
      2: {
        totalCount: 5,
        data: [
          {
            candidateId: '203',
            candidateName: 'Morgan Ellis',
            office: 'Highway District Commissioner',
            district: 'Subdistrict 1',
            jurisdiction: 'Ada County Highway District',
            electionYear: '2027',
            party: 'Nonpartisan',
            mailingAddress: 'Sample PO Box 404, Boise, ID 83701',
            email: 'mellis@example.invalid',
            phone: '208-555-0103',
          },
          {
            candidateId: '301',
            candidateName: 'Casey Lin',
            office: 'City Council Seat 4',
            jurisdiction: 'City of Idaho Falls',
            electionYear: '2029',
            party: 'Nonpartisan',
            mailingAddress: '300 Example Ave, Idaho Falls, ID 83402',
            email: 'clin@example.invalid',
            phone: '208-555-0104',
          },
        ],
      },
    };

    const fetcher: Fetcher = {
      fetch: () => Promise.resolve({ kind: 'error', status: 500, reason: 'network' }),
      async stream(req, consumer) {
        requestedUrls.push(req.url);
        expect(req.method).toBe('POST');
        expect(req.url).toBe(ID_SUNSHINE_API_URL);
        expect(req.url).not.toContain(ID_SUNSHINE_FORBIDDEN_HOST);
        const bodyJson = JSON.parse(new TextDecoder().decode(req.body)) as { pageNumber: number };
        requestedPages.push(bodyJson.pageNumber);
        const resp = pages[bodyJson.pageNumber] ?? { totalCount: 5, data: [] };
        const bytes = Buffer.from(JSON.stringify(resp), 'utf8');
        const outcome = await consumer(Readable.from([bytes]), {
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: bytes.length,
          aborted: outcome === 'abort',
        };
      },
      download: () => Promise.resolve({ kind: 'error', status: 500, reason: 'network' }),
    };

    const bucket = createMemoryBucket();
    const ctx = {
      run: { ...filingsRunContext({ bucket, now: new Date('2026-12-31T12:00:00.000Z') }), fetcher },
      parse: EMPTY_PARSE_CTX,
      previous: null,
    };

    const snap1 = await fetchIdSunshineCandidates(ctx, { pageSize: 3, minYear: 2027 });
    expect(snap1).not.toBeNull();
    if (snap1 === null) return;
    expect(requestedPages).toEqual([1, 2]);
    expect(requestedUrls.every((u) => u === ID_SUNSHINE_API_URL)).toBe(true);

    // Verify stored snapshot contains ZERO addresses, emails, or phones.
    const rawBytes = await bucket.getBytes(snap1.bodyKey);
    expect(rawBytes).not.toBeNull();
    if (rawBytes === null) return;
    const rawText = new TextDecoder().decode(rawBytes);
    expect(rawText).not.toContain('123 Pine St');
    expect(rawText).not.toContain('Sample PO Box 404');
    expect(rawText).not.toContain('@example.invalid');
    expect(rawText).not.toContain('555-0101');
    expect(rawText).not.toContain('Elena Novak'); // 2025 filtered out locally!

    // Parse snapshot: strictly `committee_registered`, NEVER `filed`.
    const parsed = parseIdSunshineCandidates(rawBytes, EMPTY_PARSE_CTX);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(4);
    expectNoPersonalData(parsed.rows);
    for (const item of parsed.rows) {
      expect(item.row.status).toBe('committee_registered');
      expect(item.row.status).not.toBe('filed');
    }
    expect(parsed.rows.map((r) => [r.row.name, r.row.election_date])).toEqual([
      ['Alex Mercer', '2027-11-02'],
      ['Jordan Vance', '2027-11-02'],
      ['Morgan Ellis', '2027-11-02'],
      ['Casey Lin', '2029-11-06'],
    ]);

    // Same-day second run produces identical SHA-256 -> returns null (idempotent!).
    const snap2 = await fetchIdSunshineCandidates(
      {
        ...ctx,
        previous: {
          url: snap1.url,
          rawKey: snap1.bodyKey,
          sha256: snap1.sha256,
          etag: null,
          lastModified: null,
          fetchedAt: snap1.fetchedAt,
        },
      },
      { pageSize: 3, minYear: 2027 },
    );
    expect(snap2).toBeNull();
  });

  it('rejects malformed payloads cleanly', () => {
    expect(() => extractIdSunshinePage({ unexpected: true }, { minYear: 2027 })).toThrow();
    expect(() =>
      parseIdSunshineCandidates(new TextEncoder().encode('not-json'), EMPTY_PARSE_CTX),
    ).toThrow();
  });
});
