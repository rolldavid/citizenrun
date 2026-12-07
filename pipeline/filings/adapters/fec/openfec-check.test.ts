import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../../lib/runner.ts';
import { scriptedRun } from '../../../sources/dataset.fixtures.ts';
import type { Answer } from '../../../sources/dataset.fixtures.ts';
import type { CandidateFacts } from './candidate-master.ts';
import { compareWithFile, openFecCandidateCheck, openFecCandidatesUrl } from './openfec-check.ts';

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
