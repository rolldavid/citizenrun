import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext } from '../../types.ts';
import {
  MO_ST_LOUIS_2027_SOURCE_ID,
  extractStLouisPdfEntries,
  fetchMoStLouis2027,
  moStLouis2027,
  parseMoStLouis2027,
} from './adapter.ts';

describe('mo-st-louis-2027 adapter', () => {
  it('registers metadata, extracts PDF lines, and parses primary, school, and combined envelopes', () => {
    expect(moStLouis2027.id).toBe(MO_ST_LOUIS_2027_SOURCE_ID);
    expect(moStLouis2027.state).toBe('MO');
    expect(moStLouis2027.coversLocalOffices).toBe(true);

    const primaryEntries = extractStLouisPdfEntries([
      'ALDERPERSON, WARD 3 (TO FILL UNEXPIRED TERM)',
      '* Avery Example 12/15/2026',
    ]);
    const schoolEntries = extractStLouisPdfEntries([
      'ST. LOUIS PUBLIC SCHOOLS BOARD OF EDUCATION',
      '* Jordan School 12/16/2026',
    ]);
    expect(primaryEntries).toHaveLength(1);
    expect(schoolEntries).toHaveLength(1);

    const parsed = parseMoStLouis2027(
      new TextEncoder().encode(
        JSON.stringify({
          kind: 'combined',
          primary: { headerDate: '2026-12-28', entries: primaryEntries },
          school: { headerDate: '2026-12-28', entries: schoolEntries },
        }),
      ),
    );
    expect(parsed.rows).toHaveLength(2);
    expectNoPersonalData(parsed.rows);
    expect(parsed.rows[0]?.officeHint).toBe('mo-st-louis-city-st-louis-alderperson-ward-3');
    expect(parsed.rows[0]?.electionKind).toBe('primary');
    expect(parsed.rows[1]?.electionKind).toBe('general');
    expect(parsed.rows[1]?.row.name).toBe('Jordan School');

    expect(() => parseMoStLouis2027(new TextEncoder().encode('%PDF-1.7 raw bytes'))).toThrow(
      FilingFormatError,
    );
  });

  it('streams both PDFs in memory and leaves zero raw PDFs in bucket when fetches fail', async () => {
    const bucket = createMemoryBucket();
    const seenUrls: string[] = [];
    const failingFetcher: Fetcher = {
      fetch: () => Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' }),
      download: () => Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' }),
      stream: (req) => {
        seenUrls.push(req.url);
        return Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' });
      },
    };
    const ctx = {
      run: {
        bucket,
        now: new Date('2026-12-30T12:00:00.000Z'),
        today: '2026-12-30',
        fetcher: failingFetcher,
      },
      parse: {
        state: 'MO',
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

    await expect(fetchMoStLouis2027(ctx, failingFetcher)).rejects.toThrow(FilingFetchError);
    expect(seenUrls).toHaveLength(2);
    const stored: string[] = [];
    for await (const obj of bucket.list('')) stored.push(obj.key);
    expect(stored).toEqual([]);
  });
});
