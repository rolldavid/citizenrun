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
  it('streams Massachusetts OCPF JSON/CSV/TSV feeds in memory, strips contact & bank fields, and emits committee_registered', async () => {
    const jsonFeed = JSON.stringify({
      items: [
        {
          CPF_ID: '18001',
          OCPF_Candidate_First_Name: 'Alex',
          OCPF_Candidate_Last_Name: 'Rivera',
          OCPF_Office: 'Statewide',
          OCPF_District: 'Governor',
          Party: 'Democratic',
          Election_Year: '2028',
          Organization_Date: '2026-12-11',
          Street_Address: 'PRIVATE_STREET_REDACTED',
          Email: 'fixture@example.test',
          OCPF_Depository_Bank_Name: 'PRIVATE_BANK_REDACTED',
        },
        {
          CPF_ID: '18002',
          OCPF_Candidate_First_Name: 'Jordan',
          OCPF_Candidate_Last_Name: 'Chen',
          OCPF_Office: 'Mayor',
          Municipality: 'Boston',
          Party: 'Unenrolled',
          Election_Year: '2028',
          Organization_Date: '12/18/2026',
        },
        {
          CPF_ID: '18003',
          OCPF_Candidate_First_Name: 'Closed',
          OCPF_Candidate_Last_Name: 'Account',
          OCPF_Office: 'Statewide',
          OCPF_District: 'Governor',
          Status: 'Dissolved',
          Election_Year: '2028',
        },
      ],
    });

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
