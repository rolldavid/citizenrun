import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { fixtureContext } from '../../../templates/__fixtures__/zz-fake-fetcher.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  HI_CSC_AFFIDAVIT_URL,
  HI_CSC_EXPENDITURE_AFFIDAVIT_SELECT,
  HI_CSC_EXPENDITURE_AFFIDAVIT_URL,
  HI_CSC_FINANCE_SOURCE_ID,
  HI_CSC_ORG_REPORTS_URL,
  createHiCscFinance,
  extractHiElectionYear,
  joinHiEarlyToNominations,
  normaliseHiOfficeLabel,
  parseHiCscFinance,
  sanitizeHiCscRows,
} from './adapter.ts';
import { parseHiBallotLegalNamesHtml } from './ballot-legal-names.ts';

function buildParseContext(): ParseContext {
  return {
    state: 'HI',
    today: '2026-12-30',
    checkedAt: '2026-12-30T12:00:00.000Z',
    jurisdictions: [
      { key: 'state:HI', name: 'Hawaii', kind: 'state', parentKey: null },
      {
        key: 'tiger:place:1571550',
        name: 'Urban Honolulu CDP',
        kind: 'city',
        parentKey: 'state:HI',
      },
      { key: 'tiger:county:15009', name: 'Maui County', kind: 'county', parentKey: 'state:HI' },
    ],
    districts: [],
    offices: [
      {
        slug: 'hi-governor',
        title: 'Governor of Hawaii',
        officeTypeId: 'governor',
        jurisdictionKey: 'state:HI',
        districtKey: 'state:HI',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'hi-state-senate-district-12',
        title: 'Hawaii State Senate District 12',
        officeTypeId: 'state-senate',
        jurisdictionKey: 'state:HI',
        districtKey: 'tiger:sldu:15012',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'hi-honolulu-city-council-district-iv',
        title: 'Honolulu City Council District IV',
        officeTypeId: 'city-council',
        jurisdictionKey: 'tiger:place:1571550',
        districtKey: 'parent_fallback:honolulu:4',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'hi-maui-county-mayor',
        title: 'Maui County Mayor',
        officeTypeId: 'county-executive',
        jurisdictionKey: 'tiger:county:15009',
        districtKey: 'tiger:county:15009',
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [],
    tracks: [],
    officeholders: [],
  };
}

function fakeStreamFetcher(responses: Readonly<Record<string, string>>): Fetcher {
  const stream: Fetcher['stream'] = async (req: FetchRequest, consume) => {
    const key = Object.keys(responses).find((prefix) => req.url.startsWith(prefix));
    const payload = key === undefined ? undefined : responses[key];
    if (payload === undefined) {
      return { kind: 'error', status: 404, reason: 'http_status' };
    }
    const body = Readable.from([Buffer.from(payload, 'utf8')]);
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
      bytes: Buffer.byteLength(payload, 'utf8'),
      aborted: outcome === 'abort',
    };
  };
  return { stream } as unknown as Fetcher;
}

describe('hi-csc-finance adapter', () => {
  it('sanitizes Hawaii CSC datasets, strips all private contact columns, and emits filed / committee_registered', async () => {
    const affidavitRows = [
      {
        reg_no: 'CC10001',
        candidate_name: 'Rivera, Alex*',
        office: 'Governor',
        party: 'Democratic',
        election_period: '2026-2028',
        filing_date: '2026-12-15T00:00:00.000',
        status: 'Active',
        address_1: 'PRIVATE_STREET_REDACTED',
        email: 'fixture@example.test',
        phone: 'PRIVATE_PHONE_REDACTED',
        treasurer_name: 'Treasurer Secret',
      },
      {
        reg_no: 'CC10002',
        candidate_name: 'Chen, Jordan',
        office: 'Honolulu Council',
        district: '4',
        county: 'Honolulu',
        election_year: '2028',
        status: 'Active',
      },
    ];
    const orgReportRows = [
      {
        reg_no: 'CC10001',
        candidate_name: 'Rivera, Alex',
        office: 'Governor',
        election_period: '2026-2028',
        status: 'Active',
      },
      {
        reg_no: 'CC10003',
        candidate_name: 'Patel, Morgan',
        office: 'Senate',
        district: '12',
        party: 'Republican',
        election_year: '2028',
        status: 'Active',
        bank_name: 'PRIVATE_BANK_REDACTED',
      },
      {
        reg_no: 'CC10004',
        candidate_name: 'Brooks, Taylor',
        office: 'Mayor',
        county: 'Maui',
        election_year: '2028',
        status: 'Active',
      },
      {
        reg_no: 'CC10005',
        candidate_name: 'Old, Closed',
        office: 'House',
        district: '1',
        election_year: '2028',
        status: 'Terminated',
      },
    ];

    const fetcher = fakeStreamFetcher({
      [HI_CSC_AFFIDAVIT_URL]: JSON.stringify(affidavitRows),
      [HI_CSC_EXPENDITURE_AFFIDAVIT_URL]: JSON.stringify([]),
      [HI_CSC_ORG_REPORTS_URL]: JSON.stringify(orgReportRows),
    });
    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const run = fixtureContext({ bucket, fetcher, now: new Date(parse.checkedAt) });
    const adapter = createHiCscFinance({ fetcher });

    const snap = await adapter.fetch({ run, parse, previous: null });
    expect(snap).not.toBeNull();
    if (snap === null) throw new Error('expected snapshot');
    expect(adapter.id).toBe(HI_CSC_FINANCE_SOURCE_ID);

    const raw = await bucket.getBytes(snap.bodyKey);
    expect(raw).not.toBeNull();
    if (raw === null) throw new Error('expected raw snapshot bytes');
    const storedText = Buffer.from(raw).toString('utf8');
    expect(storedText).not.toContain('PRIVATE_STREET_REDACTED');
    expect(storedText).not.toContain('PRIVATE_PHONE_REDACTED');
    expect(storedText).not.toContain('PRIVATE_BANK_REDACTED');
    expect(storedText).not.toContain('fixture@example.test');

    const parsed = adapter.parse(raw, parse);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(4);
    expectNoPersonalData(parsed.rows);

    const byName = new Map(parsed.rows.map((r) => [r.row.name, r]));
    expect(byName.get('Rivera, Alex')?.row.status).toBe('filed');
    expect(byName.get('Rivera, Alex')?.officeHint).toBe('hi-governor');
    expect(byName.get('Chen, Jordan')?.officeHint).toBe('hi-honolulu-city-council-district-iv');
    expect(byName.get('Patel, Morgan')?.row.status).toBe('committee_registered');
    expect(byName.get('Patel, Morgan')?.officeHint).toBe('hi-state-senate-district-12');
    expect(byName.get('Brooks, Taylor')?.officeHint).toBe('hi-maui-county-mayor');

    // Second fetch with identical content returns null (unchanged).
    const repeat = await adapter.fetch({
      run,
      parse,
      previous: {
        url: snap.url,
        rawKey: snap.bodyKey,
        sha256: snap.sha256,
        etag: null,
        lastModified: null,
        fetchedAt: snap.fetchedAt,
      },
    });
    expect(repeat).toBeNull();
  });

  it('reads live Hawaii CSC affidavit_filing_date and statement_of_intent_filing_date fields', () => {
    const records = sanitizeHiCscRows({
      affidavitRows: [
        {
          reg_no: 'CC20001',
          candidate_name: 'Santos, Avery',
          office: 'Governor',
          election_period: '2026-2028',
          affidavit_filing_date: '2026-12-18T00:00:00.000',
          status: 'Active',
        },
        {
          reg_no: 'CC20002',
          candidate_name: 'Okafor, Taylor',
          office: 'Senate',
          district: '12',
          election_period: '2026-2028',
          statement_of_intent_filing_date: '2026-12-22T00:00:00.000',
          status: 'Active',
        },
      ],
      orgReportRows: [],
      minYear: 2026,
    });
    const byReg = new Map(records.map((r) => [r.regNo, r]));
    expect(byReg.get('CC20001')?.filedOn).toBe('2026-12-18');
    expect(byReg.get('CC20002')?.filedOn).toBe('2026-12-22');

    const parsed = parseHiCscFinance(
      Buffer.from(JSON.stringify({ version: 1, records }), 'utf8'),
      buildParseContext(),
    );
    const byName = new Map(parsed.rows.map((r) => [r.row.name, r]));
    expect(byName.get('Santos, Avery')?.row.filed_on).toBe('2026-12-18');
    expect(byName.get('Okafor, Taylor')?.row.filed_on).toBe('2026-12-22');
  });

  it('normalizes HI offices and rejects invalid snapshot JSON or host challenges', async () => {
    expect(normaliseHiOfficeLabel('LT. GOVERNOR')).toBe('Lieutenant Governor');
    expect(normaliseHiOfficeLabel('OHA')).toBe('Office of Hawaiian Affairs');
    expect(normaliseHiOfficeLabel('HONOLULU COUNCIL')).toBe('Honolulu City Council');
    expect(sanitizeHiCscRows({ affidavitRows: [], orgReportRows: [], minYear: 2028 })).toEqual([]);
    expect(() => parseHiCscFinance(Buffer.from('not-json'), buildParseContext())).toThrow(
      FilingFormatError,
    );

    const challengedFetcher = {
      stream: () => Promise.resolve({ kind: 'challenge' as const }),
    } as unknown as Fetcher;
    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const run = fixtureContext({
      bucket,
      fetcher: challengedFetcher,
      now: new Date(parse.checkedAt),
    });
    await expect(
      createHiCscFinance({ fetcher: challengedFetcher }).fetch({ run, parse, previous: null }),
    ).rejects.toThrow(FilingFetchError);
  });

  it('observes 3fbc-bviy expenditure affidavits independently with strict $select, keeps election=2026 from spilling to 2028, and preserves multi-contest reg_no rows', async () => {
    // Explicit election: '2026' must take precedence over election_period: '2026-2028'.
    expect(extractHiElectionYear('2026', '2026-2028', null, 2026)).toBe(2026);
    expect(extractHiElectionYear('', '2026-2028', null, 2026)).toBe(2028);

    const requestedUrls: string[] = [];
    const expenditureRows = [
      {
        reg_no: 'CC30001',
        candidate_name: 'Rivera, Alice',
        office: 'Senate',
        district: '18',
        county: null,
        election: '2026',
        election_period: '2026-2028',
        affidavit_filing_date: '2026-03-10T00:00:00.000',
        expenditure_limit_per_election: '50000',
      },
      // Same reg_no spanning a second contest must NOT be dropped.
      {
        reg_no: 'CC30001',
        candidate_name: 'Rivera, Alice',
        office: 'House',
        district: '35',
        county: null,
        election: '2026',
        election_period: '2026-2028',
        affidavit_filing_date: '2026-03-15T00:00:00.000',
        expenditure_limit_per_election: '25000',
      },
    ];
    const orgReportRows = [
      {
        reg_no: 'CC30001',
        candidate_name: 'Rivera, Alice',
        office: 'Senate',
        district: '18',
        election: '2026',
        election_period: '2026-2028',
        statement_of_intent_filing_date: '2026-04-02T00:00:00.000',
        status: 'Active',
      },
    ];

    const records = sanitizeHiCscRows({
      affidavitRows: [],
      expenditureAffidavitRows: expenditureRows,
      orgReportRows,
      minYear: 2026,
    });

    // All 3 independent records preserved: Senate 18 expenditure_affidavit, Senate 18 org_report, House 35 expenditure_affidavit.
    expect(records).toHaveLength(3);
    const senExp = records.find(
      (r) => r.office === 'Senate' && r.district === '18' && r.kind === 'expenditure_affidavit',
    );
    const senOrg = records.find(
      (r) => r.office === 'Senate' && r.district === '18' && r.kind === 'org_report',
    );
    const houseExp = records.find(
      (r) => r.office === 'House' && r.district === '35' && r.kind === 'expenditure_affidavit',
    );
    expect(senExp?.electionYear).toBe(2026);
    expect(senExp?.filedOn).toBe('2026-03-10');
    expect(senExp?.expenditureLimitPerElection).toBe('50000');
    expect(senOrg?.electionYear).toBe(2026);
    expect(senOrg?.filedOn).toBe('2026-04-02');
    expect(houseExp?.electionYear).toBe(2026);
    expect(houseExp?.filedOn).toBe('2026-03-15');

    // Verify fetchHiCscFinance requests 3fbc-bviy with strict allowlisted $select and transientStream: true.
    const spyStream: Fetcher['stream'] = async (req, consume) => {
      requestedUrls.push(req.url);
      expect(req.transientStream).toBe(true);
      const payload = req.url.startsWith(HI_CSC_EXPENDITURE_AFFIDAVIT_URL)
        ? JSON.stringify(expenditureRows)
        : req.url.startsWith(HI_CSC_ORG_REPORTS_URL)
          ? JSON.stringify(orgReportRows)
          : JSON.stringify([]);
      const body = Readable.from([Buffer.from(payload, 'utf8')]);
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
        bytes: Buffer.byteLength(payload, 'utf8'),
        aborted: outcome === 'abort',
      };
    };
    const spyFetcher = { stream: spyStream } as unknown as Fetcher;

    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const run = fixtureContext({ bucket, fetcher: spyFetcher, now: new Date(parse.checkedAt) });
    const snap = await createHiCscFinance({ fetcher: spyFetcher }).fetch({
      run,
      parse,
      previous: null,
    });
    expect(snap).not.toBeNull();
    const expReqUrl = requestedUrls.find((u) => u.startsWith(HI_CSC_EXPENDITURE_AFFIDAVIT_URL));
    expect(expReqUrl).toBeDefined();
    expect(decodeURIComponent(expReqUrl ?? '')).toContain(
      `$select=${HI_CSC_EXPENDITURE_AFFIDAVIT_SELECT.join(',')}`,
    );
  });

  it('joins early CSC affidavits and intentions to ballot/legal nominations strictly by (contest, cycle, exactNameTokenSet) and holds non-exact rows as review leads', () => {
    const html = `<html><head><title>2026 Ballot and Legal Names</title></head><body>
      <h1>2026 Ballot and Legal Names</h1>
      <table>
        <tr><th>Contests</th><th>Party</th><th>Ballot Name</th><th>Legal Name</th></tr>
        <tr><td>State Senator, Dist 12</td><td>DEMOCRATIC</td><td>RIVERA, Alice</td><td>RIVERA, Alice</td></tr>
        <tr><td>Honolulu City Council, District IV</td><td>NONPARTISAN SPECIAL</td><td>PATEL, Jordan</td><td>PATEL, Jordan Kai</td></tr>
      </table>
    </body></html>`;
    const nominations = parseHiBallotLegalNamesHtml(html, { expectedYear: 2026 }).rows;

    const earlyRecords = sanitizeHiCscRows({
      affidavitRows: [],
      expenditureAffidavitRows: [
        {
          reg_no: 'CC40001',
          candidate_name: 'Alice Rivera',
          office: 'Senate',
          district: '12',
          election: '2026',
          affidavit_filing_date: '2026-02-14T00:00:00.000',
        },
        {
          reg_no: 'CC40002',
          candidate_name: 'Jordan Kai Patel',
          office: 'Honolulu Council',
          district: '4',
          county: 'Honolulu',
          election: '2026',
          affidavit_filing_date: '2026-02-20T00:00:00.000',
        },
        {
          reg_no: 'CC40003',
          candidate_name: 'Devon Carter',
          office: 'Senate',
          district: '12',
          election: '2026',
          affidavit_filing_date: '2026-02-25T00:00:00.000',
        },
      ],
      orgReportRows: [],
      minYear: 2026,
    });

    const joined = joinHiEarlyToNominations(earlyRecords, nominations);
    expect(joined.matched).toHaveLength(2);
    expect(joined.matched.every((m) => m.affidavitOnly)).toBe(true);
    expect(joined.matched.find((m) => m.early.regNo === 'CC40001')?.matchedVia).toBe('ballot_name');
    expect(joined.matched.find((m) => m.early.regNo === 'CC40002')?.matchedVia).toBe('legal_name');

    expect(joined.reviewLeads).toHaveLength(1);
    expect(joined.reviewLeads[0]?.early.regNo).toBe('CC40003');
    expect(joined.reviewLeads[0]?.reason).toBe('no_exact_name_token_match');
  });
});
