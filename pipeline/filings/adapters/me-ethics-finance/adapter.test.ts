import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../../lib/fetch/types.ts';
import { ME_ATTACHMENTS_URL } from '../../../sources/finance/me-summary.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { fixtureContext } from '../../../templates/__fixtures__/zz-fake-fetcher.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  ME_ETHICS_FINANCE_SOURCE_ID,
  createMeEthicsFinance,
  extractMeEthicsCandidatesFromCsv,
  parseMeEthicsFinance,
  selectMeCandidateAttachments,
} from './adapter.ts';

function buildParseContext(): ParseContext {
  return {
    state: 'ME',
    today: '2026-12-30',
    checkedAt: '2026-12-30T12:00:00.000Z',
    jurisdictions: [
      { key: 'state:ME', name: 'Maine', kind: 'state', parentKey: null },
      {
        key: 'tiger:county:23005',
        name: 'Cumberland County',
        kind: 'county',
        parentKey: 'state:ME',
      },
    ],
    districts: [],
    offices: [
      {
        slug: 'me-governor',
        title: 'Governor of Maine',
        officeTypeId: 'governor',
        jurisdictionKey: 'state:ME',
        districtKey: 'state:ME',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'me-state-senate-district-27',
        title: 'Maine State Senate District 27',
        officeTypeId: 'state-senate',
        jurisdictionKey: 'state:ME',
        districtKey: 'tiger:sldu:23027',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'me-cumberland-county-sheriff',
        title: 'Cumberland County Sheriff',
        officeTypeId: 'sheriff',
        jurisdictionKey: 'tiger:county:23005',
        districtKey: 'tiger:county:23005',
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [],
    tracks: [],
    officeholders: [],
  };
}

function fakeMapFetcher(
  pages: Readonly<Record<string, string>>,
  finalUrlOverrides: Readonly<Record<string, string>> = {},
): Fetcher {
  const stream: Fetcher['stream'] = async (req: FetchRequest, consume) => {
    const payload = pages[req.url];
    if (payload === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
    const finalUrl = finalUrlOverrides[req.url] ?? req.url;
    if (req.followRedirect !== undefined && finalUrl !== req.url && !req.followRedirect(finalUrl)) {
      return { kind: 'error', status: 302, reason: 'redirect_refused' };
    }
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
      finalUrl,
      bytes: Buffer.byteLength(payload, 'utf8'),
      aborted: outcome === 'abort',
    };
  };
  return { stream } as unknown as Fetcher;
}

describe('me-ethics-finance adapter (CR-60)', () => {
  it('streams Maine Ethics candidate-registration attachments in memory, ignores Primary Cash-on-Hand and Transactions dumps, strips contact columns, and emits committee_registered', async () => {
    const csvUrl =
      'https://maplight.atlassian.net/wiki/download/attachments/2763390977/All_Filers_12282026.csv';
    const listJson = JSON.stringify({
      results: [
        {
          id: 'att-tx',
          title: '2028 All Filers Transactions 12292026 100PM.csv',
          extensions: { fileSize: 99999 },
          _links: { download: '/download/attachments/2763390977/Transactions.csv' },
          version: { when: '2026-12-29T18:00:00.000Z' },
        },
        {
          id: 'att-coh',
          title: 'Primary Cash-on-Hand 12292026 100PM.csv',
          extensions: { fileSize: 55000 },
          _links: { download: '/download/attachments/2763390977/Primary_COH.csv' },
          version: { when: '2026-12-29T18:00:00.000Z' },
        },
        {
          id: 'att-1',
          title: '2028 All Filers 12282026 1130AM.csv',
          extensions: { fileSize: 512 },
          _links: { download: '/download/attachments/2763390977/All_Filers_12282026.csv' },
          version: { when: '2026-12-28T16:30:00.000Z' },
        },
      ],
    });
    const csv = [
      'FilerID,FilerType,Status,FirstName,LastName,Office,District,County,Party,ElectionYear,RegistrationDate,Address,Email,Phone',
      'ME101,Candidate,Active,Alex,Rivera,Governor,,,Democratic,2028,2026-12-10,PRIVATE_STREET_REDACTED,fixture@example.test,PRIVATE_PHONE',
      'ME102,Candidate,Active,Jordan,Chen,State Senator,27,,Republican,2028,12/15/2026,PRIVATE_STREET_2,fixture@example.test,PRIVATE_PHONE_2',
      'ME103,Candidate,Active,Morgan,Patel,Sheriff,,Cumberland County,Unenrolled,2028,2026-12-19,,,',
      'ME104,PAC,Active,Maine,PAC,Governor,,,Democratic,2028,2026-12-19,,,',
    ].join('\n');

    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const fetcher = fakeMapFetcher({ [ME_ATTACHMENTS_URL]: listJson, [csvUrl]: csv });
    const run = fixtureContext({ bucket, fetcher, now: new Date(parse.checkedAt) });
    const adapter = createMeEthicsFinance({ fetcher });

    const snap = await adapter.fetch({ run, parse, previous: null });
    expect(snap).not.toBeNull();
    if (snap === null) throw new Error('expected snapshot');
    expect(adapter.id).toBe(ME_ETHICS_FINANCE_SOURCE_ID);
    expect(snap.url).toBe(csvUrl);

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
    expect(byName.get('Alex Rivera')?.officeHint).toBe('me-governor');
    expect(byName.get('Jordan Chen')?.officeHint).toBe('me-state-senate-district-27');
    expect(byName.get('Morgan Patel')?.officeHint).toBe('me-cumberland-county-sheriff');
    expect(byName.get('Morgan Patel')?.row.party).toBe('independent');
  });

  it('fails visibly on blocked cross-host redirect, Primary Cash-on-Hand-only lists, Transactions-only lists, or zero usable registration records without writing an empty snapshot', async () => {
    const parse = buildParseContext();
    const csvUrl =
      'https://maplight.atlassian.net/wiki/download/attachments/2763390977/All_Filers.csv';

    // 1. Blocked cross-host redirect fails visibly.
    const redirectList = JSON.stringify({
      results: [
        {
          id: 'att-1',
          title: '2028 All Filers 12282026 1130AM.csv',
          extensions: { fileSize: 512 },
          _links: { download: '/download/attachments/2763390977/All_Filers.csv' },
          version: { when: '2026-12-28T16:30:00.000Z' },
        },
      ],
    });
    const redirectBucket = createMemoryBucket();
    const redirectFetcher = fakeMapFetcher(
      { [ME_ATTACHMENTS_URL]: redirectList, [csvUrl]: 'FilerID,Office\n' },
      { [csvUrl]: 'https://evil-cdn.example.net/download/All_Filers.csv' },
    );
    await expect(
      createMeEthicsFinance({ fetcher: redirectFetcher }).fetch({
        run: fixtureContext({
          bucket: redirectBucket,
          fetcher: redirectFetcher,
          now: new Date(parse.checkedAt),
        }),
        parse,
        previous: null,
      }),
    ).rejects.toThrow(FilingFetchError);

    // 2. Only Primary Cash-on-Hand + Transactions available -> fails visibly (never treats COH as registrations).
    const cohAndTxOnly = JSON.stringify({
      results: [
        {
          id: 'att-coh',
          title: 'Primary Cash-on-Hand 12282026 1130AM.csv',
          extensions: { fileSize: 4000 },
          _links: { download: '/download/attachments/2763390977/Primary_COH.csv' },
          version: { when: '2026-12-28T16:30:00.000Z' },
        },
        {
          id: 'att-tx',
          title: 'All Filers Transactions 12282026 1130AM.csv',
          extensions: { fileSize: 9000 },
          _links: { download: '/download/attachments/2763390977/Transactions.csv' },
          version: { when: '2026-12-28T16:30:00.000Z' },
        },
      ],
    });
    const cohBucket = createMemoryBucket();
    const cohFetcher = fakeMapFetcher({ [ME_ATTACHMENTS_URL]: cohAndTxOnly });
    await expect(
      createMeEthicsFinance({ fetcher: cohFetcher }).fetch({
        run: fixtureContext({
          bucket: cohBucket,
          fetcher: cohFetcher,
          now: new Date(parse.checkedAt),
        }),
        parse,
        previous: null,
      }),
    ).rejects.toThrow(FilingFormatError);

    // 3. Candidate registration CSV with 0 usable candidate rows -> fails visibly instead of persisting records: [].
    const emptyCandidatesCsv = [
      'FilerID,FilerType,Status,FirstName,LastName,Office,District,County,Party,ElectionYear,RegistrationDate',
      'ME901,PAC,Active,Only,PAC,Governor,,,Democratic,2028,2026-12-19',
    ].join('\n');
    const emptyBucket = createMemoryBucket();
    const emptyFetcher = fakeMapFetcher({
      [ME_ATTACHMENTS_URL]: redirectList,
      [csvUrl]: emptyCandidatesCsv,
    });
    await expect(
      createMeEthicsFinance({ fetcher: emptyFetcher }).fetch({
        run: fixtureContext({
          bucket: emptyBucket,
          fetcher: emptyFetcher,
          now: new Date(parse.checkedAt),
        }),
        parse,
        previous: null,
      }),
    ).rejects.toThrow(FilingFormatError);
  });

  it('keeps odd-year 2027 municipal and local candidates in 2027 while rounding state candidates to 2028', () => {
    const csv = [
      'FilerID,FilerType,Status,FirstName,LastName,Office,District,County,Party,ElectionYear,RegistrationDate',
      'ME201,Candidate,Active,Avery,Santos,City Council,1,,Unenrolled,2027,2027-01-20',
      'ME202,Candidate,Active,Taylor,Okafor,School Board,,Cumberland County,Nonpartisan,2027,2027-02-04',
      'ME203,Candidate,Active,Casey,Brooks,Governor,,,Democratic,2027,2027-02-10',
    ].join('\n');
    const records = extractMeEthicsCandidatesFromCsv(csv, 2026);
    const byId = new Map(records.map((r) => [r.filerId, r]));
    expect(byId.get('ME201')?.electionYear).toBe(2027);
    expect(byId.get('ME202')?.electionYear).toBe(2027);
    expect(byId.get('ME203')?.electionYear).toBe(2028);

    const parsed = parseMeEthicsFinance(
      Buffer.from(JSON.stringify({ version: 1, records }), 'utf8'),
      buildParseContext(),
    );
    const rowsByName = new Map(parsed.rows.map((r) => [r.row.name, r]));
    expect(rowsByName.get('Avery Santos')?.row.election_date).toBe('2027-11-02');
    expect(rowsByName.get('Taylor Okafor')?.row.election_date).toBe('2027-11-02');
    expect(rowsByName.get('Casey Brooks')?.row.election_date).toBe('2028-11-07');
  });

  it('rejects 1-byte placeholder CSVs, transactions CSV dumps, bad snapshots, and fetch refusals', async () => {
    expect(() => extractMeEthicsCandidatesFromCsv('x', 2028)).toThrow(FilingFormatError);
    expect(() =>
      extractMeEthicsCandidatesFromCsv(
        'FilerID,ContributorName,TransactionAmount,Office\n1,Donor Sample,100.00,Governor\n',
        2028,
      ),
    ).toThrow(FilingFormatError);
    expect(() => parseMeEthicsFinance(Buffer.from('bad'), buildParseContext())).toThrow(
      FilingFormatError,
    );
    const refused = {
      stream: () => Promise.resolve({ kind: 'disallowed' as const }),
    } as unknown as Fetcher;
    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const run = fixtureContext({ bucket, fetcher: refused, now: new Date(parse.checkedAt) });
    await expect(
      createMeEthicsFinance({ fetcher: refused }).fetch({ run, parse, previous: null }),
    ).rejects.toThrow(FilingFetchError);
  });

  it('prefers All Active Filers with Created Date and All Active Candidates over transaction/cash-on-hand files and parses timestamped Created Date', async () => {
    const activeFilersUrl =
      'https://maplight.atlassian.net/wiki/download/attachments/2763390977/All_Active_Filers.csv';
    const activeCandidatesUrl =
      'https://maplight.atlassian.net/wiki/download/attachments/2763390977/All_Active_Candidates.csv';
    const listJson = JSON.stringify({
      results: [
        {
          id: 'att-coh',
          title: 'Primary Cash-on-Hand 12302026 1200PM.csv',
          extensions: { fileSize: 78845 },
          _links: { download: '/download/attachments/2763390977/Primary_COH.csv' },
          version: { when: '2026-12-30T17:12:17.110Z' },
        },
        {
          id: 'att-tx',
          title: '2026 Transactions - All Filers 12302026 1200PM.csv',
          extensions: { fileSize: 36775695 },
          _links: { download: '/download/attachments/2763390977/Transactions.csv' },
          version: { when: '2026-12-30T17:11:25.806Z' },
        },
        {
          id: 'att-ie',
          title: '2026 Independent Expenditures - All Filers 111126 750AM.csv',
          extensions: { fileSize: 951121 },
          _links: { download: '/download/attachments/2763390977/IE.csv' },
          version: { when: '2026-11-11T12:49:38.540Z' },
        },
        {
          id: 'att-tiny',
          title: 'All Active Filers with Created Date 12302026 1205PM.csv',
          extensions: { fileSize: 1 },
          _links: { download: '/download/attachments/2763390977/Tiny.csv' },
          version: { when: '2026-12-30T17:15:00.000Z' },
        },
        {
          id: 'att-cand',
          title: 'All Active Candidates 12302026 1200PM.csv',
          extensions: { fileSize: 31547 },
          _links: { download: '/download/attachments/2763390977/All_Active_Candidates.csv' },
          version: { when: '2026-12-30T17:11:36.447Z' },
        },
        {
          id: 'att-filers',
          title: 'All Active Filers with Created Date 12302026 1200PM.csv',
          extensions: { fileSize: 142688 },
          _links: { download: '/download/attachments/2763390977/All_Active_Filers.csv' },
          version: { when: '2026-12-30T17:11:31.115Z' },
        },
      ],
    });

    const selected = selectMeCandidateAttachments(listJson, '2026-12-30');
    expect(selected.map((a) => a.id)).toEqual(['att-filers', 'att-cand']);

    const csv = [
      'Filer ID,Filer Name,First Name,Last Name,Filer Type,Filer Status,Registration Status,Created Date,Office,District Number,Political Party,Email,Public Phone Number (Candidates),Phone Number (Committees),Treasurer Phone Number,Financing Type,Election Year',
      'f_synth01,"Fixture, Jamie",Jamie,Fixture,Candidate,active,approved,2026-12-16 11:26:36 AM EST,Senator,27,Democratic,fixture@example.test,207-555-0101,,,Traditional,2027',
      'f_synth02,"Sample, Quinn",Quinn,Sample,Candidate,active,approved,2026-12-21 09:27:13 AM EST,Governor,,Democratic,sample@example.test,207-555-0102,,,Traditional,2030',
      'f_synth03,"Maine Sample PAC",,,Political Action Committee,active,approved,2026-01-10 09:00:00 AM EST,,,,pac@example.test,,207-555-0103,207-555-0104,,',
    ].join('\n');

    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const fetcher = fakeMapFetcher({
      [ME_ATTACHMENTS_URL]: listJson,
      [activeFilersUrl]: csv,
      [activeCandidatesUrl]: csv,
    });
    const run = fixtureContext({ bucket, fetcher, now: new Date(parse.checkedAt) });
    const adapter = createMeEthicsFinance({ fetcher });

    const snap = await adapter.fetch({ run, parse, previous: null });
    expect(snap).not.toBeNull();
    if (snap === null) throw new Error('expected snapshot');
    expect(snap.url).toBe(activeFilersUrl);

    const raw = await bucket.getBytes(snap.bodyKey);
    if (raw === null) throw new Error('expected snapshot bytes');
    const stored = Buffer.from(raw).toString('utf8');
    expect(stored).not.toContain('fixture@example.test');
    expect(stored).not.toContain('207-555-0101');

    const parsed = adapter.parse(raw, parse);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(2);
    expectNoPersonalData(parsed.rows);

    const byName = new Map(parsed.rows.map((r) => [r.row.name, r]));
    expect(byName.get('Jamie Fixture')?.row.filed_on).toBe('2026-12-16');
    expect(byName.get('Jamie Fixture')?.row.election_date).toBe('2028-11-07');
    expect(byName.get('Jamie Fixture')?.officeHint).toBe('me-state-senate-district-27');
    expect(byName.get('Quinn Sample')?.row.filed_on).toBe('2026-12-21');
    expect(byName.get('Quinn Sample')?.row.election_date).toBe('2030-11-05');
    expect(byName.get('Quinn Sample')?.officeHint).toBe('me-governor');
  });

  it('follows Atlassian Confluence attachment redirects to api.media.atlassian.com while refusing untrusted hosts', async () => {
    const csvUrl =
      'https://maplight.atlassian.net/wiki/rest/api/content/2763390977/child/attachment/att999/download';
    const mediaCdnUrl =
      'https://api.media.atlassian.com/file/00000000-0000-0000-0000-000000000001/binary?name=All_Active_Filers.csv';
    const listJson = JSON.stringify({
      results: [
        {
          id: 'att999',
          title: 'All Active Filers with Created Date 12302026 1200PM.csv',
          extensions: { fileSize: 512 },
          _links: { download: '/rest/api/content/2763390977/child/attachment/att999/download' },
          version: { when: '2026-12-30T17:11:31.115Z' },
        },
      ],
    });
    const csv = [
      'Filer ID,First Name,Last Name,Filer Type,Filer Status,Office,District Number,Political Party,Election Year,Created Date',
      'f_cdn01,Alex,Rivera,Candidate,active,Governor,,Democratic,2028,2026-12-30 12:00:00 PM EST',
    ].join('\n');

    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const fetcher = fakeMapFetcher(
      { [ME_ATTACHMENTS_URL]: listJson, [csvUrl]: csv },
      { [csvUrl]: mediaCdnUrl },
    );
    const run = fixtureContext({ bucket, fetcher, now: new Date(parse.checkedAt) });
    const adapter = createMeEthicsFinance({ fetcher });

    const snap = await adapter.fetch({ run, parse, previous: null });
    expect(snap).not.toBeNull();
    const raw = snap ? await bucket.getBytes(snap.bodyKey) : null;
    expect(raw).not.toBeNull();
    if (raw === null) return;
    const parsed = adapter.parse(raw, parse);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.row.name).toBe('Alex Rivera');
  });
});
