import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { Fetcher, StreamResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  buildCivicSitemapUrl,
  buildEgovDocumentSearchUrls,
  buildWpMediaSearchUrls,
  discoverCandidateMediaFiles,
  parseCivicSitemapCandidatePages,
  parseEgovDocumentIndexFiles,
  parseWpMediaCandidateFiles,
  wpMediaSearchTermsForState,
} from './media-finder.ts';

function fakeCtx(responses: Readonly<Record<string, { status: number; body: string }>>): {
  ctx: RunContext;
  requested: string[];
} {
  const requested: string[] = [];
  const fetcher: Fetcher = {
    fetch: () => Promise.reject(new Error('unexpected fetch')),
    download: () => Promise.reject(new Error('unexpected download')),
    async stream(req, consume): Promise<StreamResult> {
      requested.push(req.url);
      const hit = responses[req.url];
      if (hit === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      if (hit.status === 401 || hit.status === 403) {
        return { kind: 'error', status: hit.status, reason: 'http_status' };
      }
      const buf = Buffer.from(hit.body, 'utf8');
      await consume(Readable.from([buf]), {
        status: hit.status,
        contentType: 'application/json',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: buf.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: hit.status,
        bytes: buf.byteLength,
        aborted: false,
      };
    },
  };
  const { log } = captureLogger();
  const ctx = {
    bucket: createMemoryBucket(),
    fetcher,
    log,
    today: '2027-01-04',
    now: new Date('2027-01-04T15:00:00.000Z'),
    isCi: false,
    runId: 'test-media-finder',
  } as unknown as RunContext;
  return { ctx, requested };
}

describe('WordPress media, eGov document-center, and civic sitemap candidate file finder', () => {
  it('includes qualif search term for MS and GA and cand for all states', () => {
    expect(wpMediaSearchTermsForState('MS')).toEqual(['cand', 'qualif']);
    expect(wpMediaSearchTermsForState('GA')).toEqual(['cand', 'qualif']);
    expect(wpMediaSearchTermsForState('OH')).toEqual(['cand']);
    expect(buildWpMediaSearchUrls('https://fixture-county.gov/elections', 'MS')).toEqual([
      'https://fixture-county.gov/wp-json/wp/v2/media?search=cand&per_page=40&_fields=date,title,link,source_url',
      'https://fixture-county.gov/wp-json/wp/v2/media?search=qualif&per_page=40&_fields=date,title,link,source_url',
    ]);
    expect(
      buildEgovDocumentSearchUrls('https://fixture-county.org/elections', { departmentId: 12 }),
    ).toEqual([
      'https://fixture-county.org/egov/apps/document/center.egov?eGov_searchDepartment=12',
      'https://fixture-county.org/egov/apps/document/center.egov?eGov_searchTitle=candidate',
    ]);
    expect(buildCivicSitemapUrl('https://fixture-city.gov/200/Elections')).toBe(
      'https://fixture-city.gov/sitemap',
    );
  });

  it('matches uppercase filenames like CAND27G.pdf, marks unlinked files unofficial, and flags contact-bearing files', () => {
    const json = JSON.stringify([
      {
        id: 101,
        date: '2027-01-04T10:15:00',
        title: { rendered: 'CAND27G Candidate List With Contact Info' },
        source_url: 'https://fixture-county.gov/wp-content/uploads/2027/01/CAND27G.pdf',
      },
      {
        id: 102,
        date: '2027-01-05T11:00:00',
        title: { rendered: '2027 Qualified Candidates' },
        source_url: 'https://fixture-county.gov/wp-content/uploads/2027/01/2027-Qualified.pdf',
      },
      {
        id: 103,
        date: '2027-01-04T09:00:00',
        title: { rendered: 'Park Map' },
        source_url: 'https://fixture-county.gov/wp-content/uploads/2027/01/park-map.pdf',
      },
    ]);

    const linked = new Set([
      'https://fixture-county.gov/wp-content/uploads/2027/01/2027-Qualified.pdf',
    ]);
    const files = parseWpMediaCandidateFiles(json, {
      siteUrl: 'https://fixture-county.gov/',
      linkedUrls: linked,
      electionYear: 2027,
    });

    expect(files).toHaveLength(2);
    expect(files[0]).toMatchObject({
      url: 'https://fixture-county.gov/wp-content/uploads/2027/01/2027-Qualified.pdf',
      uploadedOn: '2027-01-05',
      unofficial: false,
      containsContactWarning: false,
    });
    expect(files[1]).toMatchObject({
      url: 'https://fixture-county.gov/wp-content/uploads/2027/01/CAND27G.pdf',
      uploadedOn: '2027-01-04',
      unofficial: true,
      containsContactWarning: true,
    });
  });

  it('parses eGov document index links and derives upload date from Unix-timestamp document URLs', () => {
    const html = `
      <html><body>
        <a href="/egov/documents/1798934400_4012.pdf">2027 Qualified Candidates List</a>
        <a href="/egov/apps/document/center.egov?view=item&amp;id=9829">2027 Municipal Candidate Filing Report</a>
        <a href="/egov/documents/1798934400_9999.pdf">Dog License Form</a>
      </body></html>
    `;
    const files = parseEgovDocumentIndexFiles(
      html,
      'https://fixture-egov.org/egov/apps/document/center.egov?eGov_searchDepartment=12',
      { electionYear: 2027 },
    );
    expect(files).toHaveLength(2);
    expect(files[0]).toMatchObject({
      url: 'https://fixture-egov.org/egov/documents/1798934400_4012.pdf',
      uploadedOn: '2027-01-03',
      source: 'egov_index',
      unofficial: true,
    });
    expect(files[1]).toMatchObject({
      url: 'https://fixture-egov.org/egov/apps/document/center.egov?view=item&id=9829',
      itemId: '9829',
      source: 'egov_index',
    });
  });

  it('opens the normal page first and stops immediately at the first refusal without probing WP media', async () => {
    const { ctx, requested } = fakeCtx({
      'https://closed-county.gov/elections': { status: 403, body: 'forbidden' },
    });
    const res = await discoverCandidateMediaFiles(ctx, {
      siteUrl: 'https://closed-county.gov/elections',
      state: 'MS',
      systems: ['wp_media', 'egov_index'],
    });
    expect(res).toEqual({
      kind: 'refused',
      siteUrl: 'https://closed-county.gov/elections',
      status: 403,
      reason: 'http_403',
      requestsMade: 1,
    });
    expect(requested).toEqual(['https://closed-county.gov/elections']);
  });

  it('discovers hidden candidate pages from civic /sitemap HTML', () => {
    const html = `
      <html><body>
        <ul>
          <li><a href="/214/Current-Candidates">Current Candidates</a></li>
          <li><a href="/301/Trash-Pickup">Trash Pickup</a></li>
        </ul>
      </body></html>
    `;
    const pages = parseCivicSitemapCandidatePages(html, 'https://fixture-ks.gov/sitemap');
    expect(pages).toEqual([
      {
        url: 'https://fixture-ks.gov/214/Current-Candidates',
        title: 'Current Candidates',
        uploadedOn: null,
        source: 'civic_sitemap',
        unofficial: false,
        containsContactWarning: false,
        itemId: null,
      },
    ]);
  });
});
