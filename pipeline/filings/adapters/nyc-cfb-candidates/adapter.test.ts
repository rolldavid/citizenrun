import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { fixtureContext } from '../../../templates/__fixtures__/zz-fake-fetcher.ts';
import { NYC_LIBRARY_PAGE } from '../../../sources/states/ny-nyccfb.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  NYC_CFB_SOURCE_ID,
  createNycCfbCandidates,
  discoverNycCfbCsvUrls,
  extractNycCfbCandidatesFromCsv,
  parseNycCfbCandidates,
} from './adapter.ts';

function buildParseContext(): ParseContext {
  return {
    state: 'NY',
    today: '2026-12-30',
    checkedAt: '2026-12-30T12:00:00.000Z',
    jurisdictions: [
      { key: 'state:NY', name: 'New York', kind: 'state', parentKey: null },
      { key: 'tiger:place:3651000', name: 'New York city', kind: 'city', parentKey: 'state:NY' },
    ],
    districts: [],
    offices: [
      {
        slug: 'ny-nyc-mayor',
        title: 'New York City Mayor',
        officeTypeId: 'mayor',
        jurisdictionKey: 'tiger:place:3651000',
        districtKey: 'tiger:place:3651000',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ny-nyc-council-district-4',
        title: 'New York City Council District 4',
        officeTypeId: 'city-council',
        jurisdictionKey: 'tiger:place:3651000',
        districtKey: 'parent_fallback:nyc:4',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ny-nyc-brooklyn-borough-president',
        title: 'Brooklyn Borough President',
        officeTypeId: 'county-executive',
        jurisdictionKey: 'tiger:county:36047',
        districtKey: 'tiger:county:36047',
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [],
    tracks: [],
    officeholders: [],
  };
}

function fakeMapFetcher(pages: Readonly<Record<string, string>>): Fetcher {
  const stream: Fetcher['stream'] = async (req: FetchRequest, consume) => {
    const payload = pages[req.url];
    if (payload === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
    const body = Readable.from([Buffer.from(payload, 'utf8')]);
    const outcome = await consume(body, {
      status: 200,
      contentType: 'text/plain',
      etag: null,
      lastModified: null,
      contentRange: null,
      contentLength: null,
    });
    return {
      kind: 'streamed',
      status: 200,
      finalUrl: req.url,
      bytes: Buffer.byteLength(payload, 'utf8'),
      aborted: outcome === 'abort',
    };
  };
  return { stream } as unknown as Fetcher;
}

describe('nyc-cfb-candidates adapter', () => {
  it('discovers upcoming NYC CFB analysis CSVs, strips contact columns, and emits committee_registered', async () => {
    const csvUrl = 'https://www.nyccfb.info/datalibrary/EC2029_FinancialAnalysis.csv';
    const libraryHtml = `<a href="/datalibrary/EC2025_FinancialAnalysis.csv">2025</a><a href="${csvUrl}">2029</a>`;
    const csv = [
      'el_cycle,office,cand_name,cand_id,boro_dist,STRNO,STRNAME,EMAIL,PHONE',
      '2029,1,"Rivera, Alex (ID:901-P)",901,(),PRIVATE_NO,PRIVATE_ST,fixture@example.test,PRIVATE_PHONE',
      '2029,5,"Chen, Jordan (ID:902-P)",902,(04),PRIVATE_NO,PRIVATE_ST,fixture@example.test,PRIVATE_PHONE',
      '2029,4,"Patel, Morgan (ID:903-P)",903,(K),PRIVATE_NO,PRIVATE_ST,fixture@example.test,PRIVATE_PHONE',
      '2029,6,"Undeclared, Person",904,(),PRIVATE_NO,PRIVATE_ST,fixture@example.test,PRIVATE_PHONE',
    ].join('\n');

    expect(discoverNycCfbCsvUrls(libraryHtml, 2026)).toEqual([csvUrl]);

    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const fetcher = fakeMapFetcher({ [NYC_LIBRARY_PAGE]: libraryHtml, [csvUrl]: csv });
    const run = fixtureContext({ bucket, fetcher, now: new Date(parse.checkedAt) });
    const adapter = createNycCfbCandidates({ fetcher });

    const snap = await adapter.fetch({ run, parse, previous: null });
    expect(snap).not.toBeNull();
    if (snap === null) throw new Error('expected snapshot');
    expect(adapter.id).toBe(NYC_CFB_SOURCE_ID);

    const raw = await bucket.getBytes(snap.bodyKey);
    if (raw === null) throw new Error('expected raw snapshot bytes');
    const storedText = Buffer.from(raw).toString('utf8');
    expect(storedText).not.toContain('PRIVATE_ST');
    expect(storedText).not.toContain('fixture@example.test');

    const parsed = adapter.parse(raw, parse);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(3);
    expectNoPersonalData(parsed.rows);

    const byName = new Map(parsed.rows.map((r) => [r.row.name, r]));
    expect(byName.get('Rivera, Alex')?.officeHint).toBe('ny-nyc-mayor');
    expect(byName.get('Chen, Jordan')?.officeHint).toBe('ny-nyc-council-district-4');
    expect(byName.get('Patel, Morgan')?.officeHint).toBe('ny-nyc-brooklyn-borough-president');
  });

  it('rejects HTML in CSV, bad snapshots, and blocked requests', async () => {
    expect(() => extractNycCfbCandidatesFromCsv('<html>oops</html>', 2026)).toThrow(
      FilingFormatError,
    );
    expect(() => parseNycCfbCandidates(Buffer.from('bad'), buildParseContext())).toThrow(
      FilingFormatError,
    );
    const blocked = {
      stream: () => Promise.resolve({ kind: 'disallowed' as const }),
    } as unknown as Fetcher;
    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const run = fixtureContext({ bucket, fetcher: blocked, now: new Date(parse.checkedAt) });
    await expect(
      createNycCfbCandidates({ fetcher: blocked }).fetch({ run, parse, previous: null }),
    ).rejects.toThrow(FilingFetchError);

    const empty = parseNycCfbCandidates(
      Buffer.from(JSON.stringify({ version: 1, records: [] }), 'utf8'),
      buildParseContext(),
    );
    expect(empty).toMatchObject({ rows: [], errors: 0, listedEmpty: true });
  });
});
