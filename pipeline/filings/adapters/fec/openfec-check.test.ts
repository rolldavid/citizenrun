import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../../lib/runner.ts';
import { scriptedRun } from '../../../sources/dataset.fixtures.ts';
import type { Answer } from '../../../sources/dataset.fixtures.ts';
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

  it('a malformed response returns failed', async () => {
    const { ctx } = scriptedRun(
      () => ({ kind: 'body', contentType: 'application/json', body: '{"bad": true}' }),
      NOW,
    );
    expect(await openFecForm2Filings(withKey(ctx, KEY), { minReceiptDate: '2026-11-04' })).toEqual({
      status: 'skipped',
      reason: 'failed',
    });
  });
});
