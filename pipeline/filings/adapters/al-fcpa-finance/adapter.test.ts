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
  AL_FCPA_CANDIDATES_CSV_URL,
  AL_FCPA_FINANCE_SOURCE_ID,
  createAlFcpaFinance,
  extractAlFcpaCandidatesFromCsv,
  parseAlFcpaFinance,
} from './adapter.ts';

function buildParseContext(): ParseContext {
  return {
    state: 'AL',
    today: '2026-12-30',
    checkedAt: '2026-12-30T12:00:00.000Z',
    jurisdictions: [
      { key: 'state:AL', name: 'Alabama', kind: 'state', parentKey: null },
      {
        key: 'tiger:county:01073',
        name: 'Jefferson County',
        kind: 'county',
        parentKey: 'state:AL',
      },
    ],
    districts: [],
    offices: [
      {
        slug: 'al-governor',
        title: 'Governor of Alabama',
        officeTypeId: 'governor',
        jurisdictionKey: 'state:AL',
        districtKey: 'state:AL',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'al-state-senate-district-15',
        title: 'Alabama State Senate District 15',
        officeTypeId: 'state-senate',
        jurisdictionKey: 'state:AL',
        districtKey: 'tiger:sldu:01015',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'al-jefferson-county-sheriff',
        title: 'Jefferson County Sheriff',
        officeTypeId: 'sheriff',
        jurisdictionKey: 'tiger:county:01073',
        districtKey: 'tiger:county:01073',
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [],
    tracks: [],
    officeholders: [],
  };
}

function fakeCsvFetcher(csvText: string): Fetcher {
  const stream: Fetcher['stream'] = async (req: FetchRequest, consume) => {
    expect(req.url).toBe(AL_FCPA_CANDIDATES_CSV_URL);
    const body = Readable.from([Buffer.from(csvText, 'utf8')]);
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
      bytes: Buffer.byteLength(csvText, 'utf8'),
      aborted: outcome === 'abort',
    };
  };
  return { stream } as unknown as Fetcher;
}

describe('al-fcpa-finance adapter', () => {
  it('strips donor and private contact columns in memory and emits committee_registered rows', async () => {
    const csv = [
      'OrgID,CommitteeType,Status,CandidateFirstName,CandidateLastName,Office,District,County,Party,ElectionYear,RegisteredDate,Address,Email,Phone,ContributorName',
      '4001,Principal Campaign Committee,Active,Alex,Rivera,Governor,,,Democratic,2028,2026-12-10,PRIVATE_STREET_REDACTED,fixture@example.test,PRIVATE_PHONE_REDACTED,Donor Secret',
      '4002,Principal Campaign Committee,Active,Jordan,Chen,State Senate,15,,Republican,2028,12/15/2026,PRIVATE_STREET_2,fixture@example.test,PRIVATE_PHONE_2,Donor Two',
      '4003,Principal Campaign Committee,Active,Morgan,Patel,Sheriff,,Jefferson County,Democratic,2028,2026-12-20,,,',
      '4004,Political Action Committee,Active,PAC,Org,Governor,,,Republican,2028,2026-12-20,,,',
      '4005,Principal Campaign Committee,Dissolved,Old,Filer,Governor,,,Democratic,2028,2026-12-20,,,',
    ].join('\n');

    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const fetcher = fakeCsvFetcher(csv);
    const run = fixtureContext({ bucket, fetcher, now: new Date(parse.checkedAt) });
    const adapter = createAlFcpaFinance({ fetcher });

    const snap = await adapter.fetch({ run, parse, previous: null });
    expect(snap).not.toBeNull();
    if (snap === null) throw new Error('expected snapshot');
    expect(adapter.id).toBe(AL_FCPA_FINANCE_SOURCE_ID);

    const raw = await bucket.getBytes(snap.bodyKey);
    if (raw === null) throw new Error('expected raw snapshot bytes');
    const storedText = Buffer.from(raw).toString('utf8');
    expect(storedText).not.toContain('PRIVATE_STREET_REDACTED');
    expect(storedText).not.toContain('Donor Secret');
    expect(storedText).not.toContain('fixture@example.test');

    const parsed = adapter.parse(raw, parse);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(3);
    expectNoPersonalData(parsed.rows);

    const byName = new Map(parsed.rows.map((r) => [r.row.name, r]));
    expect(byName.get('Alex Rivera')?.officeHint).toBe('al-governor');
    expect(byName.get('Alex Rivera')?.row.status).toBe('committee_registered');
    expect(byName.get('Jordan Chen')?.officeHint).toBe('al-state-senate-district-15');
    expect(byName.get('Morgan Patel')?.officeHint).toBe('al-jefferson-county-sheriff');
  });

  it('keeps odd-year 2027 municipal and county candidates in 2027 while rounding state candidates to 2028', () => {
    const csv = [
      'OrgID,CommitteeType,Status,CandidateFirstName,CandidateLastName,Office,District,County,Party,ElectionYear,RegisteredDate',
      '4101,Principal Campaign Committee,Active,Avery,Santos,Mayor,,,Nonpartisan,2027,2027-01-12',
      '4102,Principal Campaign Committee,Active,Taylor,Okafor,City Council,2,Jefferson County,Nonpartisan,2027,2027-02-01',
      '4103,Principal Campaign Committee,Active,Casey,Brooks,Governor,,,Democratic,2027,2027-02-15',
    ].join('\n');
    const records = extractAlFcpaCandidatesFromCsv(csv, 2026);
    const byId = new Map(records.map((r) => [r.orgId, r]));
    expect(byId.get('4101')?.electionYear).toBe(2027);
    expect(byId.get('4102')?.electionYear).toBe(2027);
    expect(byId.get('4103')?.electionYear).toBe(2028);

    const parsed = parseAlFcpaFinance(
      Buffer.from(JSON.stringify({ version: 1, records }), 'utf8'),
      buildParseContext(),
    );
    const rowsByName = new Map(parsed.rows.map((r) => [r.row.name, r]));
    expect(rowsByName.get('Avery Santos')?.row.election_date).toBe('2027-11-02');
    expect(rowsByName.get('Taylor Okafor')?.row.election_date).toBe('2027-11-02');
    expect(rowsByName.get('Casey Brooks')?.row.election_date).toBe('2028-11-07');
  });

  it('rejects HTML error pages, invalid snapshots, and disallowed fetches', async () => {
    expect(() => extractAlFcpaCandidatesFromCsv('<html>error</html>', 2028)).toThrow(
      FilingFormatError,
    );
    expect(() => parseAlFcpaFinance(Buffer.from('bad'), buildParseContext())).toThrow(
      FilingFormatError,
    );
    const refusedFetcher = {
      stream: () => Promise.resolve({ kind: 'disallowed' as const }),
    } as unknown as Fetcher;
    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const run = fixtureContext({ bucket, fetcher: refusedFetcher, now: new Date(parse.checkedAt) });
    await expect(
      createAlFcpaFinance({ fetcher: refusedFetcher }).fetch({ run, parse, previous: null }),
    ).rejects.toThrow(FilingFetchError);

    const forbiddenFetcher = {
      isForbidden: () => false,
      stream: () => Promise.reject(new ForbiddenHostError('fcpa.alabamavotes.gov')),
    } as unknown as Fetcher;
    await expect(
      createAlFcpaFinance({ fetcher: forbiddenFetcher }).fetch({ run, parse, previous: null }),
    ).rejects.toMatchObject({ name: 'FilingFetchError', reason: 'disallowed' });
  });
});
