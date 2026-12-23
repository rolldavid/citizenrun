import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OR_LIBRARY_DISTRICTS_API_URL,
  OR_LIBRARY_DISTRICTS_PAGE_URL,
  OR_OPENDATA_LIBRARY_DISTRICTS,
  officialOrLibraryDistrictUrl,
  parseOrLibraryDistrictsJson,
  readOrLibraryDistricts,
} from './or-library-websites.ts';
import { rowCarriesContact } from './types.ts';

function mockContext(body: string | null): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        if (body === null || req.url !== OR_LIBRARY_DISTRICTS_API_URL) {
          return Promise.resolve({ kind: 'error', status: 404 });
        }
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'application/json',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Oregon Open Data Public Library Districts Websites adapter', () => {
  it('validates official library district websites and rejects state/social hosts', () => {
    expect(officialOrLibraryDistrictUrl('http://www.pine-library.org/')).toBe(
      'https://www.pine-library.org/',
    );
    expect(officialOrLibraryDistrictUrl('https://www.oregon.gov/library')).toBeNull();
    expect(officialOrLibraryDistrictUrl('https://www.facebook.com/pinelibrary')).toBeNull();
  });

  it('emits only Main Public Library Districts and excludes city libraries and branches', () => {
    const payload = [
      {
        libraryname: 'Pine Valley Library District',
        county: 'Lane',
        type_of_library: 'Public',
        location_type: 'Main',
        website: { url: 'http://www.pine-library.org/' },
      },
      {
        libraryname: 'Cedar County Library Service District',
        county: 'Curry',
        type_of_library: 'Public',
        location_type: 'Main',
        website: { url: 'https://www.cedarlibrary.org/' },
      },
      {
        libraryname: 'Cedar County Library Service District',
        county: 'Curry',
        type_of_library: 'Public',
        location_type: 'Branch',
        website: { url: 'https://www.cedarlibrary.org/branch' },
      },
      {
        libraryname: 'Harbor Public Library',
        county: 'Umatilla',
        type_of_library: 'Public',
        location_type: 'Main',
        website: { url: 'https://www.harborcity.org/library' },
      },
    ];
    const parsed = parseOrLibraryDistrictsJson(payload, {
      sourceUrl: OR_LIBRARY_DISTRICTS_PAGE_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows.map((r) => [r.unit.name, r.unit.county, r.unitSite])).toEqual([
      ['Cedar County Library Service District', 'Curry County', 'https://www.cedarlibrary.org/'],
      ['Pine Valley Library District', 'Lane County', 'https://www.pine-library.org/'],
    ]);
    expect(parsed?.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('reads through the fetcher cleanly', async () => {
    const payload = [
      {
        libraryname: 'Pine Valley Library District',
        county: 'Lane',
        type_of_library: 'Public',
        location_type: 'Main',
        website: { url: 'http://www.pine-library.org/' },
      },
    ];
    const res = await readOrLibraryDistricts(mockContext(JSON.stringify(payload)));
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      expect(res.directory).toBe(OR_OPENDATA_LIBRARY_DISTRICTS.key);
      expect(res.counts).toEqual({
        documents: 1,
        rows: 1,
        holders: 0,
        droppedContact: 0,
        unread: 0,
      });
    }
  });
});
