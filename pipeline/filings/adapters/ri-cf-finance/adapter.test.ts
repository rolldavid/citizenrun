import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { ForbiddenHostError } from '../../../lib/fetch/errors.ts';
import type { FetchRequest, Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { fixtureContext } from '../../../templates/__fixtures__/zz-fake-fetcher.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  RI_CF_FILINGS_URL,
  RI_CF_FINANCE_SOURCE_ID,
  createRiCfFinance,
  extractRiCfCandidates,
  parseRiCfFinance,
} from './adapter.ts';

function buildParseContext(): ParseContext {
  return {
    state: 'RI',
    today: '2026-12-30',
    checkedAt: '2026-12-30T12:00:00.000Z',
    jurisdictions: [
      { key: 'state:RI', name: 'Rhode Island', kind: 'state', parentKey: null },
      { key: 'tiger:place:4459000', name: 'Providence city', kind: 'city', parentKey: 'state:RI' },
    ],
    districts: [],
    offices: [
      {
        slug: 'ri-governor',
        title: 'Governor of Rhode Island',
        officeTypeId: 'governor',
        jurisdictionKey: 'state:RI',
        districtKey: 'state:RI',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ri-state-senate-district-3',
        title: 'Rhode Island State Senate District 3',
        officeTypeId: 'state-senate',
        jurisdictionKey: 'state:RI',
        districtKey: 'tiger:sldu:44003',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ri-providence-mayor',
        title: 'Mayor of Providence',
        officeTypeId: 'mayor',
        jurisdictionKey: 'tiger:place:4459000',
        districtKey: 'tiger:place:4459000',
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [],
    tracks: [],
    officeholders: [],
  };
}

function fakeFetcher(bodyText: string): Fetcher {
  const stream: Fetcher['stream'] = async (req: FetchRequest, consume) => {
    expect(req.url).toBe(RI_CF_FILINGS_URL);
    const body = Readable.from([Buffer.from(bodyText, 'utf8')]);
    const outcome = await consume(body, {
      status: 200,
      contentType: 'text/csv',
      etag: null,
      lastModified: null,
      contentRange: null,
      contentLength: null,
    });
    return {
      kind: 'streamed',
      status: 200,
      finalUrl: req.url,
      bytes: Buffer.byteLength(bodyText, 'utf8'),
      aborted: outcome === 'abort',
    };
  };
  return { stream } as unknown as Fetcher;
}

describe('ri-cf-finance adapter', () => {
  it('parses Rhode Island CSV and HTML tables, strips contact fields, and resolves offices', async () => {
    const csv = [
      'OrgId,CommitteeType,Status,FirstName,LastName,Office,District,Municipality,Party,ElectionYear,DateFiled,Address,Email,Phone',
      '501,Candidate,Active,Alex,Rivera,Governor,,,Democratic,2028,2026-12-14,PRIVATE_ADDR_REDACTED,fixture@example.test,PRIVATE_PHONE',
      '502,Candidate,Active,Jordan,Chen,State Senate,3,,Republican,2028,12/18/2026,PRIVATE_ADDR_2,fixture@example.test,PRIVATE_PHONE_2',
      '503,Candidate,Active,Morgan,Patel,Mayor,,Providence,Democratic,2028,2026-12-21,,,',
      '504,PAC,Active,Committee,PAC,Governor,,,Republican,2028,2026-12-21,,,',
    ].join('\n');

    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const fetcher = fakeFetcher(csv);
    const run = fixtureContext({ bucket, fetcher, now: new Date(parse.checkedAt) });
    const adapter = createRiCfFinance({ fetcher });

    const snap = await adapter.fetch({ run, parse, previous: null });
    expect(snap).not.toBeNull();
    if (snap === null) throw new Error('expected snapshot');
    expect(adapter.id).toBe(RI_CF_FINANCE_SOURCE_ID);

    const raw = await bucket.getBytes(snap.bodyKey);
    if (raw === null) throw new Error('expected raw snapshot bytes');
    const storedText = Buffer.from(raw).toString('utf8');
    expect(storedText).not.toContain('PRIVATE_ADDR_REDACTED');
    expect(storedText).not.toContain('fixture@example.test');

    const parsed = adapter.parse(raw, parse);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(3);
    expectNoPersonalData(parsed.rows);

    const byName = new Map(parsed.rows.map((r) => [r.row.name, r]));
    expect(byName.get('Alex Rivera')?.officeHint).toBe('ri-governor');
    expect(byName.get('Jordan Chen')?.officeHint).toBe('ri-state-senate-district-3');
    expect(byName.get('Morgan Patel')?.officeHint).toBe('ri-providence-mayor');

    // Also verifies HTML table parsing.
    const html = `<table><tr><th>Candidate Name</th><th>Office</th><th>District</th><th>Election Year</th><th>Email</th></tr><tr><td>Casey Lin</td><td>State Senate</td><td>3</td><td>2028</td><td>fixture@example.test</td></tr></table>`;
    const fromHtml = extractRiCfCandidates(html, 2028);
    expect(fromHtml).toHaveLength(1);
    expect(fromHtml[0]?.candidateName).toBe('Casey Lin');
  });

  it('keeps odd-year 2027 municipal and local candidates in 2027 while rounding state candidates to 2028', () => {
    const csv = [
      'OrgId,CommitteeType,Status,FirstName,LastName,Office,District,Municipality,Party,ElectionYear,DateFiled',
      '601,Candidate,Active,Avery,Santos,Mayor,,Providence,Democratic,2027,2027-01-18',
      '602,Candidate,Active,Taylor,Okafor,Town Council,2,,Independent,2027,2027-02-05',
      '603,Candidate,Active,Casey,Brooks,Governor,,,Democratic,2027,2027-02-11',
    ].join('\n');
    const records = extractRiCfCandidates(csv, 2026);
    const byId = new Map(records.map((r) => [r.orgId, r]));
    expect(byId.get('601')?.electionYear).toBe(2027);
    expect(byId.get('602')?.electionYear).toBe(2027);
    expect(byId.get('603')?.electionYear).toBe(2028);

    const parsed = parseRiCfFinance(
      Buffer.from(JSON.stringify({ version: 1, records }), 'utf8'),
      buildParseContext(),
    );
    const rowsByName = new Map(parsed.rows.map((r) => [r.row.name, r]));
    expect(rowsByName.get('Avery Santos')?.row.election_date).toBe('2027-11-02');
    expect(rowsByName.get('Taylor Okafor')?.row.election_date).toBe('2027-11-02');
    expect(rowsByName.get('Casey Brooks')?.row.election_date).toBe('2028-11-07');
  });

  it('rejects empty bodies, bad snapshots, and challenged hosts', async () => {
    expect(() => extractRiCfCandidates('', 2028)).toThrow(FilingFormatError);
    expect(() => parseRiCfFinance(Buffer.from('bad'), buildParseContext())).toThrow(
      FilingFormatError,
    );
    const challenged = {
      stream: () => Promise.resolve({ kind: 'challenge' as const }),
    } as unknown as Fetcher;
    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const run = fixtureContext({ bucket, fetcher: challenged, now: new Date(parse.checkedAt) });
    await expect(
      createRiCfFinance({ fetcher: challenged }).fetch({ run, parse, previous: null }),
    ).rejects.toThrow(FilingFetchError);

    const forbiddenFetcher = {
      isForbidden: () => false,
      stream: () => Promise.reject(new ForbiddenHostError('ricampaignfinance.com')),
    } as unknown as Fetcher;
    await expect(
      createRiCfFinance({ fetcher: forbiddenFetcher }).fetch({ run, parse, previous: null }),
    ).rejects.toMatchObject({ name: 'FilingFetchError', reason: 'disallowed' });
  });
});
