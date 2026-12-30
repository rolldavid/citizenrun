import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext } from '../../types.ts';
import {
  NEENAH_ELECTION_INFO_URL,
  NEENAH_FILING_CLOSE_DATE,
  NEENAH_FILINGS_URL,
  checkNeenahFilingUrlStaleness,
  discoverNeenahFilingsPdfUrl,
  parseNeenahFilingDateFromUrl,
} from './parse.ts';
import {
  WI_LOCAL_2027_SOURCE_ID,
  extractEauClairePdfEntries,
  extractNeenahPdfEntries,
  fetchWiLocal2027,
  parseWiLocal2027,
  resolveNeenahFilingsUrl,
  wiLocal2027,
} from './adapter.ts';

describe('wi-local-2027 adapter', () => {
  it('registers metadata and parses Neenah, Eau Claire, and combined clerk envelopes', () => {
    expect(wiLocal2027.id).toBe(WI_LOCAL_2027_SOURCE_ID);
    expect(wiLocal2027.state).toBe('WI');
    expect(wiLocal2027.coversLocalOffices).toBe(true);

    const neenahEntries = extractNeenahPdfEntries([
      'District 1',
      'Casey Example 12/05/2026',
      'Notifications of Noncandidacy',
      'Robin Sitting 12/18/2026',
    ]);
    expect(neenahEntries).toHaveLength(2);

    const eauClaireEntries = extractEauClairePdfEntries([
      'District 3',
      'Incumbent: Avery Sitting Noncandidacy 12/18/2026',
      'Taylor Runner Approved 12/10/2026',
    ]);
    expect(eauClaireEntries).toHaveLength(2);

    const combined = parseWiLocal2027(
      new TextEncoder().encode(
        JSON.stringify({
          kind: 'combined',
          neenah: { entries: neenahEntries },
          eauClaire: { entries: eauClaireEntries },
        }),
      ),
    );
    expect(combined.rows).toHaveLength(2);
    expectNoPersonalData(combined.rows);
    expect(combined.rows.map((r) => r.row.name)).toEqual(['Casey Example', 'Taylor Runner']);
    expect(combined.rows[1]?.row.status).toBe('qualified');
    expect(combined.listedEmpty).toBeUndefined();
  });

  it('never reports listedEmpty on sitting-roster HTML or unreadable inputs', () => {
    const rosterHtml = `<table><tr><td><strong>Pat Member</strong> 1st Aldermanic District – Term Expiration: April 2027</td></tr></table>`;
    expect(() => parseWiLocal2027(new TextEncoder().encode(rosterHtml))).toThrow(FilingFormatError);
    expect(() =>
      parseWiLocal2027(new TextEncoder().encode('<html><body>empty</body></html>')),
    ).toThrow(FilingFormatError);
    expect(() => parseWiLocal2027(new TextEncoder().encode('%PDF-1.7 raw bytes'))).toThrow(
      FilingFormatError,
    );
  });

  it('fails closed when neither clerk PDF is readable and leaves zero raw PDFs in bucket', async () => {
    const bucket = createMemoryBucket();
    const failingFetcher: Fetcher = {
      fetch: () => Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' }),
      download: () => Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' }),
      stream: () => Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' }),
    };
    const ctx = {
      run: {
        bucket,
        now: new Date('2026-12-30T12:00:00.000Z'),
        today: '2026-12-30',
        fetcher: failingFetcher,
        log: { info: () => {}, warn: () => {}, error: () => {} },
      },
      parse: {
        state: 'WI',
        today: '2026-12-30',
        checkedAt: '2026-12-30T12:00:00.000Z',
        jurisdictions: [],
        districts: [],
        offices: [],
        elections: [],
        tracks: [],
        officeholders: [],
      },
      previous: null,
    } as unknown as AdapterContext;

    await expect(fetchWiLocal2027(ctx, failingFetcher)).rejects.toThrow(FilingFetchError);
    const stored: string[] = [];
    for await (const obj of bucket.list('')) stored.push(obj.key);
    expect(stored).toEqual([]);
    // Verify Readable import stays exercised for transient stream contract.
    expect(Readable.from([])).toBeDefined();
  });

  it('discovers newer Neenah clerk-index PDF links over older pinned filenames and emits stale-date warnings', async () => {
    const indexHtml = `
      <html><body>
        <ul>
          <li><a href="/wp-content/uploads/2026/12/2027-Candidate-Listing-Spring-Election-updated-12-27-2026-1.pdf">2027 Candidate Listing Spring Election</a></li>
          <li><a href="/wp-content/uploads/2027/01/2027-Candidate-Listing-Spring-Election-updated-01-04-2027.pdf">2027 Candidate Listing Spring Election (Updated)</a></li>
          <li><a href="/wp-content/uploads/2026/12/Polling-Places-2027.pdf">Polling Places</a></li>
        </ul>
      </body></html>
    `;
    const discovered = discoverNeenahFilingsPdfUrl(indexHtml, NEENAH_ELECTION_INFO_URL);
    expect(discovered).toEqual({
      url: 'https://www.ci.neenah.wi.us/wp-content/uploads/2027/01/2027-Candidate-Listing-Spring-Election-updated-01-04-2027.pdf',
      versionDate: '2027-01-04',
      linkText: '2027 Candidate Listing Spring Election (Updated)',
    });
    expect(parseNeenahFilingDateFromUrl(NEENAH_FILINGS_URL)).toBe('2026-12-27');
    expect(checkNeenahFilingUrlStaleness(discovered?.url ?? '')).toMatchObject({
      stale: true,
      versionDate: '2027-01-04',
      filingCloseDate: NEENAH_FILING_CLOSE_DATE,
    });
    expect(
      checkNeenahFilingUrlStaleness(
        'https://www.ci.neenah.wi.us/wp-content/uploads/2027/01/2027-Candidate-Listing-Spring-Election-updated-01-05-2027.pdf',
      ),
    ).toMatchObject({
      stale: false,
      versionDate: '2027-01-05',
      warning: null,
    });

    const bucket = createMemoryBucket();
    const cacheKey = 'cache/raw/neenah-index.html';
    await bucket.putBytes(cacheKey, new TextEncoder().encode(indexHtml), 'text/html');
    const warnings: { readonly event: string; readonly fields: Record<string, unknown> }[] = [];
    const seenStreamUrls: string[] = [];
    const fetcher: Fetcher = {
      fetch: (req) => {
        if (req.url === NEENAH_ELECTION_INFO_URL) {
          return Promise.resolve({
            kind: 'ok',
            finalUrl: NEENAH_ELECTION_INFO_URL,
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            sha256: 'abc',
            bytes: indexHtml.length,
            cacheKey,
          });
        }
        return Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' });
      },
      download: () => Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' }),
      stream: (req) => {
        seenStreamUrls.push(req.url);
        return Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' });
      },
    };
    const ctx = {
      run: {
        bucket,
        now: new Date('2027-01-06T12:00:00.000Z'),
        today: '2027-01-06',
        fetcher,
        log: {
          info: () => {},
          warn: (event: string, fields: Record<string, unknown>) => {
            warnings.push({ event, fields });
          },
          error: () => {},
        },
      },
      parse: {
        state: 'WI',
        today: '2027-01-06',
        checkedAt: '2027-01-06T12:00:00.000Z',
        jurisdictions: [],
        districts: [],
        offices: [],
        elections: [],
        tracks: [],
        officeholders: [],
      },
      previous: null,
    } as unknown as AdapterContext;

    const resolved = await resolveNeenahFilingsUrl(ctx, fetcher);
    expect(resolved.discoveredFromIndex).toBe(true);
    expect(resolved.url).toBe(
      'https://www.ci.neenah.wi.us/wp-content/uploads/2027/01/2027-Candidate-Listing-Spring-Election-updated-01-04-2027.pdf',
    );
    expect(resolved.staleWarning).toContain('2027-01-04');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({
      event: 'wi_local_2027.stale_candidate_list',
      fields: {
        city: 'neenah',
        versionDate: '2027-01-04',
        filingCloseDate: '2027-01-05',
        discoveredFromIndex: true,
      },
    });

    // fetchWiLocal2027 tries the discovered URL first before falling back to NEENAH_FILINGS_URL.
    await expect(fetchWiLocal2027(ctx, fetcher)).rejects.toThrow(FilingFetchError);
    expect(seenStreamUrls[0]).toBe(
      'https://www.ci.neenah.wi.us/wp-content/uploads/2027/01/2027-Candidate-Listing-Spring-Election-updated-01-04-2027.pdf',
    );
    expect(seenStreamUrls).toContain(NEENAH_FILINGS_URL);
  });
});
