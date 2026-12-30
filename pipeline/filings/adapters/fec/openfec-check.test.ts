import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../../lib/runner.ts';
import { scriptedRun } from '../../../sources/dataset.fixtures.ts';
import type { Answer } from '../../../sources/dataset.fixtures.ts';
import { captureLogger } from '../../../testing/capture-log.ts';
import type { CandidateFacts } from './candidate-master.ts';
import {
  compareWithFile,
  openFecCandidateCheck,
  openFecCandidatesUrl,
  openFecForm2Filings,
  openFecForm2FilingsUrl,
} from './openfec-check.ts';

const KEY = 'fixture-openfec-key';
const NOW = new Date('2026-12-07T09:29:00.000Z');

const house = (state: string, district: string, party: string | null): CandidateFacts => ({
  kind: 'H',
  state,
  district,
  party,
});

/** The file side: three candidates of the cycle, two of them new today. */
const FILE: ReadonlyMap<string, CandidateFacts> = new Map([
  ['H8NC04001', house('NC', '04', 'democratic')],
  ['H8NC04002', house('NC', '04', 'republican')],
  ['H8WA01003', house('WA', '01', 'democratic')],
]);
const NEW_IN_FILE: ReadonlySet<string> = new Set(['H8NC04002', 'H8WA01003']);

/** A fixture page of OpenFEC's candidates endpoint, built for the test (ids are fictional). */
function page(results: readonly Record<string, string>[], pages: number): Answer {
  return {
    kind: 'body',
    contentType: 'application/json',
    body: JSON.stringify({ pagination: { pages, page: 1, per_page: 100 }, results }),
  };
}

function withKey(ctx: RunContext, key: string | null): RunContext {
  return { ...ctx, env: { ...ctx.env, FEC_API_KEY: key } };
}

describe('the OpenFEC cross-check', () => {
  it('counts the candidates in one source and not the other, and the disagreements', () => {
    const api = new Map([
      ['H8NC04001', house('NC', '04', 'democratic')],
      ['H8NC04002', house('NC', '05', 'republican')],
      ['H8TX07004', house('TX', '07', 'democratic')],
    ]);
    expect(compareWithFile(api, FILE, NEW_IN_FILE)).toEqual({
      inApiNotInFile: 1,
      inFileNotInApi: 1,
      disagreeing: 1,
    });
  });

  it('no key set returns skipped with no request', async () => {
    const { ctx, fetcher } = scriptedRun(() => undefined, NOW);
    expect(
      await openFecCandidateCheck(withKey(ctx, null), { file: FILE, newInFile: NEW_IN_FILE }),
    ).toEqual({ status: 'skipped', reason: 'no_key' });
    expect(fetcher.requests).toEqual([]);
  });

  it('reads every page with the key in its header and never in the URL', async () => {
    const pages: Answer[] = [
      page(
        [
          { candidate_id: 'H8NC04001', office: 'H', state: 'NC', district: '04', party: 'DEM' },
          { candidate_id: 'H8NC04002', office: 'H', state: 'NC', district: '05', party: 'REP' },
        ],
        2,
      ),
      page(
        [{ candidate_id: 'H8TX07004', office: 'H', state: 'TX', district: '07', party: 'DEM' }],
        2,
      ),
    ];
    const { ctx, fetcher } = scriptedRun((url) => {
      const n = Number(new URL(url).searchParams.get('page'));
      return pages[n - 1];
    }, NOW);
    const result = await openFecCandidateCheck(withKey(ctx, KEY), {
      file: FILE,
      newInFile: NEW_IN_FILE,
    });
    expect(result).toEqual({
      status: 'checked',
      since: '2026-12-06',
      apiCandidates: 3,
      inApiNotInFile: 1,
      inFileNotInApi: 1,
      disagreeing: 1,
    });
    expect(fetcher.requests.map((request) => request.url)).toEqual([
      openFecCandidatesUrl('2026-12-06', 1),
      openFecCandidatesUrl('2026-12-06', 2),
    ]);
    for (const request of fetcher.requests) {
      expect(request.url).not.toContain(KEY);
      expect(request.url).toContain('min_first_file_date=2026-12-06');
      expect(request.url).toContain('office=H&office=S');
      expect(request.req.headers).toEqual({ 'X-Api-Key': KEY });
      expect(request.req.class).toBe('api');
    }
  });

  it('a 429 stops the check for the run', async () => {
    const { ctx, fetcher } = scriptedRun(
      () => ({ kind: 'error', status: 429, reason: 'http_status' }),
      NOW,
    );
    const run = withKey(ctx, KEY);
    expect(await openFecCandidateCheck(run, { file: FILE, newInFile: NEW_IN_FILE })).toEqual({
      status: 'skipped',
      reason: 'rate_limited',
    });
    expect(await openFecCandidateCheck(run, { file: FILE, newInFile: NEW_IN_FILE })).toEqual({
      status: 'skipped',
      reason: 'rate_limited',
    });
    expect(fetcher.requests).toHaveLength(1);
  });

  it('an answer that is not the candidates list is a failed check', async () => {
    const { ctx } = scriptedRun(
      () => ({ kind: 'body', contentType: 'application/json', body: '{"results": "no"}' }),
      NOW,
    );
    expect(
      await openFecCandidateCheck(withKey(ctx, KEY), { file: FILE, newInFile: NEW_IN_FILE }),
    ).toEqual({ status: 'skipped', reason: 'failed' });
  });
});

describe('OpenFEC Form 2 filings', () => {
  function f2Page(results: readonly Record<string, unknown>[], pages: number): Answer {
    return {
      kind: 'body',
      contentType: 'application/json',
      body: JSON.stringify({ pagination: { pages, page: 1, per_page: 100 }, results }),
    };
  }

  it('no key set returns skipped with no request', async () => {
    const { ctx, fetcher } = scriptedRun(() => undefined, NOW);
    expect(await openFecForm2Filings(withKey(ctx, null), { minReceiptDate: '2026-11-04' })).toEqual(
      { status: 'skipped', reason: 'no_key' },
    );
    expect(fetcher.requests).toEqual([]);
  });

  it('reads all pages including paper filings with the key in the header only', async () => {
    const pages: Answer[] = [
      f2Page(
        [
          {
            candidate_id: 'H6NC04001',
            candidate_name: 'FIXTURE, ALICE',
            office: 'H',
            state: 'NC',
            party: 'DEM',
            election_year: 2028,
            receipt_date: '2026-12-05T00:00:00',
            file_number: 2060100,
            sub_id: '4120520260000001',
            means_filed: 'e-file',
            amendment_indicator: 'N',
            bank_depository_street_1: '999 Private Lane',
          },
          {
            candidate_id: 'P80001234',
            candidate_name: 'FIXTURE, PRES',
            office: 'P',
            state: 'US',
            party: 'IND',
            election_year: 2028,
            receipt_date: '2026-12-05T00:00:00',
            file_number: 2060101,
            sub_id: '4120520260000002',
            means_filed: 'e-file',
            amendment_indicator: 'N',
          },
        ],
        2,
      ),
      f2Page(
        [
          {
            candidate_id: 'S6NC00999',
            candidate_name: 'FIXTURE, BOB',
            office: 'S',
            state: 'NC',
            party: null,
            election_year: 2028,
            receipt_date: '2026-11-12T00:00:00',
            file_number: null,
            sub_id: '4111220260000009',
            means_filed: 'paper',
            amendment_indicator: 'N',
          },
        ],
        2,
      ),
    ];
    const { ctx, fetcher } = scriptedRun((url) => {
      const n = Number(new URL(url).searchParams.get('page'));
      return pages[n - 1];
    }, NOW);
    const result = await openFecForm2Filings(withKey(ctx, KEY), { minReceiptDate: '2026-11-04' });
    expect(result).toEqual({
      status: 'ok',
      since: '2026-11-04',
      truncated: false,
      complete: true,
      cursorAdvanced: true,
      verifiedPages: 2,
      missingPages: [],
      malformedItems: 0,
      diagnostics: [],
      pageUrls: [openFecForm2FilingsUrl('2026-11-04', 1), openFecForm2FilingsUrl('2026-11-04', 2)],
      filings: [
        {
          candidateId: 'H6NC04001',
          candidateName: 'FIXTURE, ALICE',
          office: 'H',
          state: 'NC',
          partyCode: 'DEM',
          electionYear: 2028,
          receiptDate: '2026-12-05',
          fileNumber: 2060100,
          subId: '4120520260000001',
          meansFiled: 'e-file',
          amendmentIndicator: 'N',
        },
        {
          candidateId: 'S6NC00999',
          candidateName: 'FIXTURE, BOB',
          office: 'S',
          state: 'NC',
          partyCode: '',
          electionYear: 2028,
          receiptDate: '2026-11-12',
          fileNumber: null,
          subId: '4111220260000009',
          meansFiled: 'paper',
          amendmentIndicator: 'N',
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('999 Private Lane');
    for (const request of fetcher.requests) {
      expect(request.url).not.toContain(KEY);
      expect(request.url).toContain('form_type=F2');
      expect(request.url).toContain('office=H&office=S');
      expect(request.url).toContain('min_receipt_date=2026-11-04');
      expect(request.req.headers).toEqual({ 'X-Api-Key': KEY });
      expect(request.req.class).toBe('api');
    }
  });

  it('a 429 stops Form 2 paging for the run', async () => {
    const { ctx, fetcher } = scriptedRun(
      () => ({ kind: 'error', status: 429, reason: 'http_status' }),
      NOW,
    );
    const run = withKey(ctx, KEY);
    expect(await openFecForm2Filings(run, { minReceiptDate: '2026-11-04' })).toEqual({
      status: 'skipped',
      reason: 'rate_limited',
    });
    expect(await openFecForm2Filings(run, { minReceiptDate: '2026-11-04' })).toEqual({
      status: 'skipped',
      reason: 'rate_limited',
    });
    expect(fetcher.requests).toHaveLength(1);
  });

  it('a malformed response returns failed with bounded schema_rejected diagnostic', async () => {
    const { ctx } = scriptedRun(
      () => ({ kind: 'body', contentType: 'application/json', body: '{"bad": true}' }),
      NOW,
    );
    const result = await openFecForm2Filings(withKey(ctx, KEY), { minReceiptDate: '2026-11-04' });
    expect(result).toMatchObject({
      status: 'skipped',
      reason: 'failed',
      failureKind: 'schema_rejected',
    });
    if (result.status === 'skipped') {
      expect(result.diagnostics).toHaveLength(1);
      expect(result.diagnostics?.[0]).toMatchObject({
        pageOrdinal: 1,
        issuePath: 'pagination',
        issueType: 'invalid_type',
      });
    }
  });

  it('distinguishes missing cached bytes, invalid JSON, and schema rejection with bounded logs only', async () => {
    const secretContact = '123 Main St 555-0142 private@example.invalid';

    // 1. Missing cached bytes
    {
      const { log, lines } = captureLogger();
      const { ctx, bucket } = scriptedRun(
        () => ({
          kind: 'body',
          contentType: 'application/json',
          body: '{"pagination":{"pages":1},"results":[]}',
        }),
        NOW,
      );
      const missingBucket = { ...bucket, getBytes: () => Promise.resolve(null) };
      const run: RunContext = { ...withKey(ctx, KEY), bucket: missingBucket, log };
      const res = await openFecForm2Filings(run, { minReceiptDate: '2026-11-04' });
      expect(res).toMatchObject({
        status: 'skipped',
        reason: 'failed',
        failureKind: 'missing_cached_bytes',
        diagnostics: [
          {
            pageOrdinal: 1,
            responseDigest: null,
            issuePath: '$body',
            issueType: 'missing_cached_bytes',
          },
        ],
      });
      const warn = lines.find((line) => line.parsed['event'] === 'openfec.f2_skipped');
      expect(warn?.parsed).toMatchObject({
        kind: 'missing_cached_bytes',
        pageOrdinal: 1,
        responseDigest: null,
        issuePath: '$body',
        issueType: 'missing_cached_bytes',
      });
    }

    // 2. Invalid JSON (must never log body or personal contact data)
    {
      const { log, lines } = captureLogger();
      const badBody = `{not valid json ${secretContact}`;
      const expectedDigest = createHash('sha256').update(badBody).digest('hex');
      const { ctx } = scriptedRun(
        () => ({ kind: 'body', contentType: 'application/json', body: badBody }),
        NOW,
      );
      const res = await openFecForm2Filings(
        { ...withKey(ctx, KEY), log },
        {
          minReceiptDate: '2026-11-04',
        },
      );
      expect(res).toMatchObject({
        status: 'skipped',
        reason: 'failed',
        failureKind: 'invalid_json',
        diagnostics: [
          {
            pageOrdinal: 1,
            responseDigest: expectedDigest,
            issuePath: '$body',
            issueType: 'invalid_json',
          },
        ],
      });
      const rawLogs = lines.map((line) => line.raw).join('\n');
      expect(rawLogs).not.toContain('123 Main St');
      expect(rawLogs).not.toContain('555-0142');
      expect(rawLogs).not.toContain('private@example.invalid');
      expect(rawLogs).not.toContain('not valid json');
    }

    // 3. Schema rejection on page envelope
    {
      const { log, lines } = captureLogger();
      const badEnvelope = JSON.stringify({
        pagination: { pages: 'not-a-number' },
        results: [],
        private_note: secretContact,
      });
      const expectedDigest = createHash('sha256').update(badEnvelope).digest('hex');
      const { ctx } = scriptedRun(
        () => ({ kind: 'body', contentType: 'application/json', body: badEnvelope }),
        NOW,
      );
      const res = await openFecForm2Filings(
        { ...withKey(ctx, KEY), log },
        {
          minReceiptDate: '2026-11-04',
        },
      );
      expect(res).toMatchObject({
        status: 'skipped',
        reason: 'failed',
        failureKind: 'schema_rejected',
        diagnostics: [
          {
            pageOrdinal: 1,
            responseDigest: expectedDigest,
            issuePath: 'pagination.pages',
            issueType: 'invalid_type',
          },
        ],
      });
      const rawLogs = lines.map((line) => line.raw).join('\n');
      expect(rawLogs).not.toContain('123 Main St');
      expect(rawLogs).not.toContain('not-a-number');
    }
  });

  it('retains both valid rows around a malformed item, marks coverage incomplete, and blocks cursor advance', async () => {
    const { log, lines } = captureLogger();
    const pageBody = JSON.stringify({
      pagination: { pages: 1, page: 1, per_page: 100 },
      results: [
        {
          candidate_id: 'H8ZZ01001',
          candidate_name: 'SAMPLE, ALEX',
          office: 'H',
          state: 'NC',
          party: 'DEM',
          election_year: 2028,
          receipt_date: '2026-12-01T00:00:00',
          file_number: 2070001,
          sub_id: '4120120260001',
          means_filed: 'e-file',
          amendment_indicator: 'N',
        },
        {
          candidate_id: 'H8ZZ01002',
          candidate_name: 'BROKEN, JORDAN',
          office: 'H',
          state: 'NC',
          party: 'REP',
          election_year: 'bad-year-2028',
          receipt_date: '2026-12-02T00:00:00',
          file_number: 2070002,
          street_address: '123 Main St',
          email: 'broken@example.invalid',
          phone: '555-0199',
        },
        {
          candidate_id: 'S8ZZ00003',
          candidate_name: 'FIXTURE, CASEY',
          office: 'S',
          state: 'WA',
          party: 'IND',
          election_year: 2028,
          receipt_date: '2026-12-03T00:00:00',
          file_number: 2070003,
          sub_id: '4120320260003',
          means_filed: 'paper',
          amendment_indicator: 'N',
        },
      ],
    });
    const expectedDigest = createHash('sha256').update(pageBody).digest('hex');
    const { ctx } = scriptedRun(
      () => ({ kind: 'body', contentType: 'application/json', body: pageBody }),
      NOW,
    );
    const result = await openFecForm2Filings(
      { ...withKey(ctx, KEY), log },
      {
        minReceiptDate: '2026-11-04',
      },
    );
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.filings.map((f) => f.candidateId)).toEqual(['H8ZZ01001', 'S8ZZ00003']);
    expect(result.complete).toBe(false);
    expect(result.cursorAdvanced).toBe(false);
    expect(result.verifiedPages).toBe(0);
    expect(result.malformedItems).toBe(1);
    expect(result.missingPages).toEqual([]);
    expect(result.diagnostics).toEqual([
      {
        pageOrdinal: 1,
        responseDigest: expectedDigest,
        issuePath: 'results.1.election_year',
        issueType: 'invalid_type',
      },
    ]);
    const rawLogs = lines.map((line) => line.raw).join('\n');
    expect(rawLogs).not.toContain('123 Main St');
    expect(rawLogs).not.toContain('broken@example.invalid');
    expect(rawLogs).not.toContain('555-0199');
    expect(rawLogs).not.toContain('bad-year-2028');
  });

  it('on a missing later page, retains earlier valid observations, marks coverage incomplete, and stops cursor advance', async () => {
    const { log } = captureLogger();
    const { ctx } = scriptedRun((url) => {
      const pageNum = Number(new URL(url).searchParams.get('page'));
      if (pageNum === 1) {
        return f2Page(
          [
            {
              candidate_id: 'H8NC04010',
              candidate_name: 'MOCK, MORGAN',
              office: 'H',
              state: 'NC',
              party: 'DEM',
              election_year: 2028,
              receipt_date: '2026-12-04T00:00:00',
              file_number: 2070010,
              sub_id: '4120420260010',
              means_filed: 'e-file',
              amendment_indicator: 'N',
            },
          ],
          2,
        );
      }
      return { kind: 'error', status: 503, reason: 'http_status' };
    }, NOW);
    const result = await openFecForm2Filings(
      { ...withKey(ctx, KEY), log },
      {
        minReceiptDate: '2026-11-04',
      },
    );
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.filings.map((f) => f.candidateId)).toEqual(['H8NC04010']);
    expect(result.complete).toBe(false);
    expect(result.cursorAdvanced).toBe(false);
    expect(result.verifiedPages).toBe(1);
    expect(result.missingPages).toEqual([2]);
    expect(result.malformedItems).toBe(0);
    expect(result.diagnostics).toEqual([
      {
        pageOrdinal: 2,
        responseDigest: null,
        issuePath: '$page',
        issueType: 'missing_page',
      },
    ]);
  });

  it('refuses to advance cursor when an amendment link is unverified or pagination shifts mid-walk', async () => {
    const { ctx } = scriptedRun((url) => {
      const pageNum = Number(new URL(url).searchParams.get('page'));
      if (pageNum === 1) {
        return f2Page(
          [
            {
              candidate_id: 'H8NC04020',
              candidate_name: 'AMEND, TAYLOR',
              office: 'H',
              state: 'NC',
              party: 'REP',
              election_year: 2028,
              receipt_date: '2026-12-05T00:00:00',
              file_number: null,
              sub_id: null,
              means_filed: 'paper',
              amendment_indicator: 'A',
            },
          ],
          2,
        );
      }
      return {
        kind: 'body',
        contentType: 'application/json',
        body: JSON.stringify({
          pagination: { pages: 3, page: 2, per_page: 100 },
          results: [],
        }),
      };
    }, NOW);
    const result = await openFecForm2Filings(withKey(ctx, KEY), { minReceiptDate: '2026-11-04' });
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.complete).toBe(false);
    expect(result.cursorAdvanced).toBe(false);
    expect(result.diagnostics.map((d) => d.issueType)).toEqual([
      'amendment_unverified',
      'pagination_unverified',
    ]);
  });
});
