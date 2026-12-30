import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { fixtureContext } from '../../../templates/__fixtures__/zz-fake-fetcher.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  NY_BOE_ACTIVE_FILERS_URL,
  NY_BOE_FINANCE_SOURCE_ID,
  createNyBoeFinance,
  parseNyBoeFinance,
  sanitizeNyBoeRows,
} from './adapter.ts';

function buildParseContext(): ParseContext {
  return {
    state: 'NY',
    today: '2026-12-30',
    checkedAt: '2026-12-30T12:00:00.000Z',
    jurisdictions: [
      { key: 'state:NY', name: 'New York', kind: 'state', parentKey: null },
      { key: 'tiger:county:36029', name: 'Erie County', kind: 'county', parentKey: 'state:NY' },
    ],
    districts: [],
    offices: [
      {
        slug: 'ny-governor',
        title: 'Governor of New York',
        officeTypeId: 'governor',
        jurisdictionKey: 'state:NY',
        districtKey: 'state:NY',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ny-state-senate-district-42',
        title: 'New York State Senate District 42',
        officeTypeId: 'state-senate',
        jurisdictionKey: 'state:NY',
        districtKey: 'tiger:sldu:36042',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ny-erie-county-executive',
        title: 'Erie County Executive',
        officeTypeId: 'county-executive',
        jurisdictionKey: 'tiger:county:36029',
        districtKey: 'tiger:county:36029',
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [],
    tracks: [],
    officeholders: [],
  };
}

function fakeSoqlFetcher(payload: unknown): Fetcher {
  const json = JSON.stringify(payload);
  const stream: Fetcher['stream'] = async (req: FetchRequest, consume) => {
    expect(req.url.startsWith(NY_BOE_ACTIVE_FILERS_URL)).toBe(true);
    expect(req.url).not.toContain('street_address');
    expect(req.url).not.toContain('email');
    const body = Readable.from([Buffer.from(json, 'utf8')]);
    const outcome = await consume(body, {
      status: 200,
      contentType: 'application/json',
      etag: null,
      lastModified: null,
      contentRange: null,
      contentLength: null,
    });
    return {
      kind: 'streamed',
      status: 200,
      finalUrl: req.url,
      bytes: Buffer.byteLength(json, 'utf8'),
      aborted: outcome === 'abort',
    };
  };
  return { stream } as unknown as Fetcher;
}

describe('ny-boe-finance adapter', () => {
  it('requests only allow-listed columns, strips contact fields, and resolves NY state & local offices', async () => {
    const rawRows = [
      {
        filer_id: '10001',
        filer_name: 'Alex Rivera',
        compliance_type_desc: 'CANDIDATE',
        filer_status: 'ACTIVE',
        office_desc: 'Governor',
        election_year: '2028',
        registration_date: '2026-12-12T00:00:00.000',
        street_address: 'PRIVATE_STREET_REDACTED',
        email: 'fixture@example.test',
      },
      {
        filer_id: '10002',
        filer_name: 'Jordan Chen',
        compliance_type_desc: 'CANDIDATE',
        filer_status: 'ACTIVE',
        office_desc: 'State Senator',
        district: '42',
        election_year: '2028',
      },
      {
        filer_id: '10003',
        filer_name: 'Morgan Patel',
        compliance_type_desc: 'CANDIDATE',
        filer_status: 'ACTIVE',
        office_desc: 'County Executive',
        county_desc: 'Erie',
        election_year: '2028',
      },
      {
        filer_id: '10004',
        filer_name: 'Inactive Filer',
        compliance_type_desc: 'CANDIDATE',
        filer_status: 'INACTIVE',
        office_desc: 'Governor',
        election_year: '2028',
      },
    ];

    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const fetcher = fakeSoqlFetcher(rawRows);
    const run = fixtureContext({ bucket, fetcher, now: new Date(parse.checkedAt) });
    const adapter = createNyBoeFinance({ fetcher });

    const snap = await adapter.fetch({ run, parse, previous: null });
    expect(snap).not.toBeNull();
    if (snap === null) throw new Error('expected snapshot');
    expect(adapter.id).toBe(NY_BOE_FINANCE_SOURCE_ID);

    const raw = await bucket.getBytes(snap.bodyKey);
    if (raw === null) throw new Error('expected raw snapshot bytes');
    const storedText = Buffer.from(raw).toString('utf8');
    expect(storedText).not.toContain('PRIVATE_STREET_REDACTED');
    expect(storedText).not.toContain('fixture@example.test');

    const parsed = adapter.parse(raw, parse);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(3);
    expectNoPersonalData(parsed.rows);

    const byName = new Map(parsed.rows.map((r) => [r.row.name, r]));
    expect(byName.get('Alex Rivera')?.officeHint).toBe('ny-governor');
    expect(byName.get('Alex Rivera')?.row.status).toBe('committee_registered');
    expect(byName.get('Jordan Chen')?.officeHint).toBe('ny-state-senate-district-42');
    expect(byName.get('Morgan Patel')?.officeHint).toBe('ny-erie-county-executive');
  });

  it('handles empty arrays, invalid snapshots, and fetch failures', async () => {
    expect(sanitizeNyBoeRows([], 2028)).toEqual([]);
    expect(() => parseNyBoeFinance(Buffer.from('{}'), buildParseContext())).toThrow(
      FilingFormatError,
    );
    const failFetcher = {
      stream: () => Promise.resolve({ kind: 'challenge' as const }),
    } as unknown as Fetcher;
    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const run = fixtureContext({ bucket, fetcher: failFetcher, now: new Date(parse.checkedAt) });
    await expect(
      createNyBoeFinance({ fetcher: failFetcher }).fetch({ run, parse, previous: null }),
    ).rejects.toThrow(FilingFetchError);
  });
});
