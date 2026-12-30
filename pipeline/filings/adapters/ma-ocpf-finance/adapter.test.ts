import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { fixtureContext } from '../../../templates/__fixtures__/zz-fake-fetcher.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  MA_OCPF_CANDIDATES_FEED_URL,
  MA_OCPF_FINANCE_SOURCE_ID,
  createMaOcpfFinance,
  extractMaOcpfCandidates,
  parseMaOcpfFinance,
} from './adapter.ts';

function buildParseContext(): ParseContext {
  return {
    state: 'MA',
    today: '2026-12-30',
    checkedAt: '2026-12-30T12:00:00.000Z',
    jurisdictions: [
      { key: 'state:MA', name: 'Massachusetts', kind: 'state', parentKey: null },
      { key: 'tiger:place:2507000', name: 'Boston city', kind: 'city', parentKey: 'state:MA' },
    ],
    districts: [],
    offices: [
      {
        slug: 'ma-governor',
        title: 'Governor of Massachusetts',
        officeTypeId: 'governor',
        jurisdictionKey: 'state:MA',
        districtKey: 'state:MA',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ma-boston-mayor',
        title: 'Mayor of Boston',
        officeTypeId: 'mayor',
        jurisdictionKey: 'tiger:place:2507000',
        districtKey: 'tiger:place:2507000',
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [],
    tracks: [],
    officeholders: [],
  };
}

function fakeFetcher(payload: string, contentType = 'application/json'): Fetcher {
  const stream: Fetcher['stream'] = async (req: FetchRequest, consume) => {
    expect(req.url).toBe(MA_OCPF_CANDIDATES_FEED_URL);
    const body = Readable.from([Buffer.from(payload, 'utf8')]);
    const outcome = await consume(body, {
      status: 200,
      contentType,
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

describe('ma-ocpf-finance adapter', () => {
  it('streams Massachusetts OCPF recentlyOrganized API JSON/CSV/TSV feeds in memory, strips contact & bank fields, and emits committee_registered', async () => {
    expect(MA_OCPF_CANDIDATES_FEED_URL).toBe(
      'https://api.ocpf.us/filers/recentlyOrganized/C?category=C',
    );
    const jsonFeed = JSON.stringify([
      {
        cpfId: 18001,
        firstName: 'Alex',
        lastName: 'Rivera',
        officeSoughtDescription: 'Statewide',
        districtName: 'Governor',
        partyAffiliation: 'Democratic',
        electionYear: '2028',
        organizationDate: '2026-12-11T00:00:00',
        streetAddress: 'PRIVATE_STREET_REDACTED',
        email: 'fixture@example.test',
        depositoryBankName: 'PRIVATE_BANK_REDACTED',
      },
      {
        cpfId: 18002,
        firstName: 'Jordan',
        lastName: 'Chen',
        officeSoughtDescription: 'Mayor',
        municipality: 'Boston',
        partyAffiliation: 'Unenrolled',
        electionYear: '2028',
        organizationDate: '12/18/2026',
      },
      {
        cpfId: 18003,
        firstName: 'Closed',
        lastName: 'Account',
        officeSoughtDescription: 'Statewide',
        districtName: 'Governor',
        status: 'Dissolved',
        electionYear: '2028',
      },
    ]);

    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const fetcher = fakeFetcher(jsonFeed);
    const run = fixtureContext({ bucket, fetcher, now: new Date(parse.checkedAt) });
    const adapter = createMaOcpfFinance({ fetcher });

    const snap = await adapter.fetch({ run, parse, previous: null });
    expect(snap).not.toBeNull();
    if (snap === null) throw new Error('expected snapshot');
    expect(adapter.id).toBe(MA_OCPF_FINANCE_SOURCE_ID);

    const raw = await bucket.getBytes(snap.bodyKey);
    if (raw === null) throw new Error('expected raw snapshot bytes');
    const storedText = Buffer.from(raw).toString('utf8');
    expect(storedText).not.toContain('PRIVATE_STREET_REDACTED');
    expect(storedText).not.toContain('PRIVATE_BANK_REDACTED');
    expect(storedText).not.toContain('fixture@example.test');

    const parsed = adapter.parse(raw, parse);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(2);
    expectNoPersonalData(parsed.rows);

    const byName = new Map(parsed.rows.map((r) => [r.row.name, r]));
    expect(byName.get('Alex Rivera')?.officeHint).toBe('ma-governor');
    expect(byName.get('Alex Rivera')?.row.status).toBe('committee_registered');
    expect(byName.get('Alex Rivera')?.row.filed_on).toBe('2026-12-11');
    expect(byName.get('Jordan Chen')?.officeHint).toBe('ma-boston-mayor');
    expect(byName.get('Jordan Chen')?.row.party).toBe('independent');

    // Also verifies TSV (`reports.txt`) extraction.
    const tsv = [
      'CPF_ID\tOCPF_Candidate_First_Name\tOCPF_Candidate_Last_Name\tOCPF_Office\tOCPF_District\tReport_Year',
      '18009\tMorgan\tPatel\tSenate\t1st Suffolk\t2028',
    ].join('\n');
    const fromTsv = extractMaOcpfCandidates(tsv, 2028);
    expect(fromTsv).toHaveLength(1);
    expect(fromTsv[0]?.candidateName).toBe('Morgan Patel');
  });

  it('keeps odd-year 2027 local/municipal candidates in 2027 while rounding state candidates to 2028', () => {
    const payload = JSON.stringify([
      {
        cpfId: 19101,
        firstName: 'Avery',
        lastName: 'Santos',
        officeSoughtDescription: 'Mayor',
        municipality: 'Boston',
        organizationDate: '2027-01-14T00:00:00',
        electionYear: '2027',
      },
      {
        cpfId: 19102,
        firstName: 'Taylor',
        lastName: 'Okafor',
        officeSoughtDescription: 'City Council',
        organizationDate: '2027-02-02T00:00:00',
      },
      {
        cpfId: 19103,
        firstName: 'Casey',
        lastName: 'Brooks',
        officeSoughtDescription: 'State Senate',
        districtName: '1st Suffolk',
        organizationDate: '2027-03-01T00:00:00',
      },
    ]);
    const records = extractMaOcpfCandidates(payload, 2026);
    const byId = new Map(records.map((r) => [r.cpfId, r]));
    expect(byId.get('19101')?.electionYear).toBe(2027);
    expect(byId.get('19102')?.electionYear).toBe(2027);
    expect(byId.get('19103')?.electionYear).toBe(2028);

    const snap = Buffer.from(JSON.stringify({ version: 1, records }), 'utf8');
    const parsed = parseMaOcpfFinance(snap, buildParseContext());
    const rowsByName = new Map(parsed.rows.map((r) => [r.row.name, r]));
    expect(rowsByName.get('Avery Santos')?.row.election_date).toBe('2027-11-02');
    expect(rowsByName.get('Taylor Okafor')?.row.election_date).toBe('2027-11-02');
    expect(rowsByName.get('Casey Brooks')?.row.election_date).toBe('2028-11-07');
  });

  it('rejects HTML pages, invalid snapshots, and fetch challenges', async () => {
    expect(() => extractMaOcpfCandidates('<html>error</html>', 2028)).toThrow(FilingFormatError);
    expect(() => parseMaOcpfFinance(Buffer.from('bad'), buildParseContext())).toThrow(
      FilingFormatError,
    );
    const challenged = {
      stream: () => Promise.resolve({ kind: 'challenge' as const }),
    } as unknown as Fetcher;
    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const run = fixtureContext({ bucket, fetcher: challenged, now: new Date(parse.checkedAt) });
    await expect(
      createMaOcpfFinance({ fetcher: challenged }).fetch({ run, parse, previous: null }),
    ).rejects.toThrow(FilingFetchError);
  });
});
