import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  OR_OGEC_LOOKUP_URL,
  OR_OGEC_OFFICIALS,
  OR_OGEC_RECORDS_URL,
  buildOrOgecCsvUrl,
  parseOrOgecCsv,
  parseOrOgecLookupJson,
  readOrOgecOfficials,
} from './or-ogec-officials.ts';

const SAMPLE_LOOKUP = [
  {
    JurisdictionCategoryID: 1,
    JurisdictionCategoryName: 'City',
    JurisdictionID: 101,
    JurisdictionName: 'City of Bend',
    JurisdictionOfficeID: 501,
    JurisdictionOfficeName: 'City Councilor',
  },
  {
    JurisdictionCategoryID: 1,
    JurisdictionCategoryName: 'City',
    JurisdictionID: 101,
    JurisdictionName: 'City of Bend',
    JurisdictionOfficeID: 502,
    JurisdictionOfficeName: 'Planning Commission',
  },
  {
    JurisdictionCategoryID: 1,
    JurisdictionCategoryName: 'City',
    JurisdictionID: 101,
    JurisdictionName: 'City of Bend',
    JurisdictionOfficeID: 503,
    JurisdictionOfficeName: 'Municipal Judge',
  },
  {
    JurisdictionCategoryID: 1,
    JurisdictionCategoryName: 'City',
    JurisdictionID: 102,
    JurisdictionName: 'City of Portland',
    JurisdictionOfficeID: 504,
    JurisdictionOfficeName: 'City Councilor',
  },
  {
    JurisdictionCategoryID: 2,
    JurisdictionCategoryName: 'School District',
    JurisdictionID: 201,
    JurisdictionName: 'Beaverton School District 48J',
    JurisdictionOfficeID: 601,
    JurisdictionOfficeName: 'School Board Member',
  },
  {
    JurisdictionCategoryID: 3,
    JurisdictionCategoryName: 'Port',
    JurisdictionID: 301,
    JurisdictionName: 'Port of Astoria',
    JurisdictionOfficeID: 701,
    JurisdictionOfficeName: 'Port Commissioner',
  },
  {
    JurisdictionCategoryID: 3,
    JurisdictionCategoryName: 'Port',
    JurisdictionID: 302,
    JurisdictionName: 'Port of Portland',
    JurisdictionOfficeID: 702,
    JurisdictionOfficeName: 'Port Commissioner',
  },
];

describe('Oregon OGEC SEI filers directory reader', () => {
  it('filters lookup targets to elected city councils (excluding Portland), school boards, and elected ports', () => {
    const targets = parseOrOgecLookupJson(SAMPLE_LOOKUP);
    expect(targets).not.toBeNull();
    expect(
      targets?.map((t) => [t.unitKind, t.normalizedUnitName, t.normalizedOfficeTitle]),
    ).toEqual([
      ['city', 'Bend', 'City Councilor'],
      ['school_district', 'Beaverton School District 48J', 'School Board Member'],
      ['special_district', 'Port of Astoria', 'Port Commissioner'],
    ]);
  });

  it('dates records to April 15, drops profile links and contact fields, and holds oversized boards', () => {
    const targets = parseOrOgecLookupJson(SAMPLE_LOOKUP) ?? [];
    const school = targets.find((t) => t.unitKind === 'school_district');
    if (!school) throw new Error('missing school target');

    const csv = [
      'First Name,Last Name,Year,Office,Jurisdiction,ProfileUrl,Email',
      'Hannah,Lopez,2026,,,https://apps.oregon.gov/OGEC/EFS/Profile/999,hannah@example.org',
      'Marcus,Grant,2026,,,https://apps.oregon.gov/OGEC/EFS/Profile/998,marcus@example.org',
      'Old,Filer,2025,,,https://apps.oregon.gov/OGEC/EFS/Profile/997,old@example.org',
    ].join('\n');

    const parsed = parseOrOgecCsv(csv, school, {
      sourceUrl: buildOrOgecCsvUrl(school, 2026),
      readOn: '2026-12-24',
      filingYear: 2026,
    });
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.asOf])).toEqual([
      ['Beaverton School District 48J', 'School Board Member', 'Hannah Lopez', '2026-04-15'],
      ['Beaverton School District 48J', 'School Board Member', 'Marcus Grant', '2026-04-15'],
    ]);
    const serialized = JSON.stringify(parsed?.rows);
    expect(serialized).not.toContain('hannah@example.org');
    expect(serialized).not.toContain('Profile/999');
    expect(serialized).not.toContain('Old Filer');

    // A 23-row school board must be held cleanly (cap is 9).
    const oversizedCsv = [
      'First Name,Last Name,Year',
      ...Array.from(
        { length: 23 },
        (_, i) => `Member,Number${String.fromCharCode(65 + (i % 26))}${i < 26 ? 'x' : 'y'},2026`,
      ),
    ].join('\n');
    const held = parseOrOgecCsv(oversizedCsv, school, {
      sourceUrl: buildOrOgecCsvUrl(school, 2026),
      readOn: '2026-12-24',
      filingYear: 2026,
    });
    expect(held?.rows).toHaveLength(0);
    expect(held?.unread.some((u) => u.includes('held oversized board'))).toBe(true);
  });

  it('streams landing, lookup JSON, and per-office CSVs with transientStream: true without opening profiles', async () => {
    const bucket = createMemoryBucket();
    const seenUrls: string[] = [];
    const targets = parseOrOgecLookupJson(SAMPLE_LOOKUP) ?? [];
    const responses: Record<string, string> = {
      [OR_OGEC_RECORDS_URL]: '<html><body>OGEC Records</body></html>',
      [OR_OGEC_LOOKUP_URL]: JSON.stringify(SAMPLE_LOOKUP),
    };
    for (const t of targets) {
      const url = buildOrOgecCsvUrl(t, 2026);
      if (t.unitKind === 'city') {
        responses[url] = 'First Name,Last Name,Year\nMelanie,Kebler,2026\nMegan,Perkins,2026\n';
      } else if (t.unitKind === 'school_district') {
        responses[url] = 'First Name,Last Name,Year\nSunita,Garg,2026\n';
      } else {
        responses[url] = 'First Name,Last Name,Year\nDirk,Rohne,2026\n';
      }
    }

    const fetcher: Fetcher = {
      ...fakeFetcher(bucket, {}),
      async stream(req, consume) {
        seenUrls.push(req.url);
        expect(req.transientStream).toBe(true);
        const bytes = Buffer.from(responses[req.url] ?? '', 'utf8');
        await consume(Readable.from([bytes]), {
          status: 200,
          contentType: req.url.includes('GetCSVReport') ? 'text/csv' : 'application/json',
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
          aborted: false,
        };
      },
    };

    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00Z') });
    const res = await readOrOgecOfficials(ctx, { filingYear: 2026 });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.directory).toBe(OR_OGEC_OFFICIALS.key);
    expect(res.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.asOf])).toEqual([
      ['Bend', 'City Councilor', 'Megan Perkins', '2026-04-15'],
      ['Bend', 'City Councilor', 'Melanie Kebler', '2026-04-15'],
      ['Beaverton School District 48J', 'School Board Member', 'Sunita Garg', '2026-04-15'],
      ['Port of Astoria', 'Port Commissioner', 'Dirk Rohne', '2026-04-15'],
    ]);
    expect(seenUrls.some((u) => u.includes('Profile'))).toBe(false);
    expect(seenUrls).toHaveLength(5);
  });
});
