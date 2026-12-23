import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  UT_USBE_SCHOOLS_API_URL,
  UT_USBE_SCHOOL_WEBSITES,
  normalizeUtDistrictName,
  officialUtSchoolDistrictUrl,
  parseUtUsbeSchoolWebsitesJson,
  readUtUsbeSchoolWebsites,
} from './ut-usbe-school-websites.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-22',
    now: new Date('2026-12-22T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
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

describe('Utah USBE public school district websites adapter', () => {
  it('normalizes Utah school district names and collapses school subdomains to district roots', () => {
    expect(normalizeUtDistrictName('Alpine District')).toBe('Alpine School District');
    expect(normalizeUtDistrictName('Salt Lake School District')).toBe('Salt Lake School District');
    expect(normalizeUtDistrictName('Example Charter Academy')).toBeNull();

    expect(officialUtSchoolDistrictUrl('bhs.davis.k12.ut.us')).toBe('https://davis.k12.ut.us/');
    expect(officialUtSchoolDistrictUrl('https://midvale.canyonsdistrict.org/home')).toBe(
      'https://canyonsdistrict.org/',
    );
    expect(officialUtSchoolDistrictUrl('https://sites.google.com/view/test')).toBeNull();
    expect(officialUtSchoolDistrictUrl('https://schools.utah.gov/x')).toBeNull();
  });

  it('derives public district websites while excluding charter, private, and closed rows', () => {
    const payload = JSON.stringify({
      schools: [
        {
          leaName: 'Alpine District',
          isClosed: 'N',
          isCharter: false,
          isPrivate: false,
          url: 'alpineschools.org',
          principalName: 'Jordan Mercer',
          principalEmail: 'mercer@example.edu',
          phone: '801-555-0100',
        },
        {
          leaName: 'Davis District',
          isClosed: 'N',
          isCharter: false,
          isPrivate: false,
          url: 'bhs.davis.k12.ut.us',
        },
        {
          leaName: 'Summit Charter District',
          isClosed: 'N',
          isCharter: true,
          isPrivate: false,
          url: 'summitcharter.org',
        },
        {
          leaName: 'Closed District',
          isClosed: 'Y',
          isCharter: false,
          isPrivate: false,
          url: 'closed.org',
        },
      ],
    });
    const parsed = parseUtUsbeSchoolWebsitesJson(
      payload,
      { sourceUrl: UT_USBE_SCHOOLS_API_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.unit.kind, r.unitSite])).toEqual([
      ['Alpine School District', 'school_district', 'https://alpineschools.org/'],
      ['Davis School District', 'school_district', 'https://davis.k12.ut.us/'],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('555-');
    }
  });

  it('fails closed when fewer than the minimum expected districts are present', async () => {
    const payload = JSON.stringify({
      schools: [
        { leaName: 'Alpine District', isClosed: 'N', isCharter: false, url: 'alpineschools.org' },
      ],
    });
    const ctx = mockContext({ [UT_USBE_SCHOOLS_API_URL]: { status: 200, body: payload } });
    expect(await readUtUsbeSchoolWebsites(ctx)).toEqual({
      kind: 'format',
      directory: UT_USBE_SCHOOL_WEBSITES.key,
      url: UT_USBE_SCHOOLS_API_URL,
    });
  });
});
