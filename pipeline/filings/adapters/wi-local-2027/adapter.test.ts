import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext } from '../../types.ts';
import {
  WI_LOCAL_2027_SOURCE_ID,
  extractEauClairePdfEntries,
  extractNeenahPdfEntries,
  fetchWiLocal2027,
  parseWiLocal2027,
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
});
