import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../../env.ts';
import { SnapshotSidecarSchema } from '../../../crawlers/archiver.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../../../lib/fetch/test-fakes.ts';
import type { Scripted } from '../../../lib/fetch/test-fakes.ts';
import type { TransportRequest } from '../../../lib/fetch/transport.ts';
import type { BrowserManifestRow } from '../../../lib/fetch/types.ts';
import { createRunContext } from '../../../lib/runner.ts';
import { captureLogger } from '../../../testing/capture-log.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { CollectContext } from '../../types.ts';
import {
  SC_EC_HOST,
  collectScCandidates,
  electionIds,
  newestYear,
  readResultsTable,
  scEcRecipe,
} from './sc-ec.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const YEARS = readFileSync(join(FIXTURES, 'sc-ec-years.json'), 'utf8');
const ELECTIONS = readFileSync(join(FIXTURES, 'sc-ec-elections-2026.json'), 'utf8');
const TABLE = readFileSync(join(FIXTURES, 'sc-ec-search-22760.html'), 'utf8');
/** The fixture's table with one header cell renamed to a voter-file column (a test-made variant). */
const VOTER_TABLE = TABLE.replace('>Running Mate</th>', '>Voter ID</th>');
/** A test body standing for a Cloudflare challenge page; not a real answer of this host. */
const CHALLENGE_BODY =
  '<html><head><title>Just a moment...</title></head><body>cf-chl</body></html>';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: null,
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const NOW = '2026-12-09T20:19:00.000Z';

type Posted = { readonly path: string; readonly method: string; readonly body: string };

async function setup(search: (electionId: string) => Scripted) {
  const posted: Posted[] = [];
  const handler = (req: TransportRequest, url: URL): Scripted => {
    if (url.pathname === '/robots.txt') {
      return robotsAnswer(url);
    }
    const body = Buffer.from(req.body ?? new Uint8Array()).toString('utf8');
    posted.push({ path: `${url.pathname}${url.search}`, method: req.method, body });
    const json = { 'content-type': 'application/json; charset=utf-8' };
    if (url.pathname === '/Candidate/GetYearsByElectionType') {
      return { status: 200, headers: json, body: YEARS };
    }
    if (url.pathname === '/Candidate/GetElections') {
      return { status: 200, headers: json, body: ELECTIONS };
    }
    if (url.pathname === '/Candidate/CandidateSearch/' && req.method === 'POST') {
      return search(new URLSearchParams(body).get('ElectionId') ?? '');
    }
    return { status: 404, body: 'not found' };
  };
  const bucket = createMemoryBucket();
  const { fetcher } = await makeFetcher({ handler, bucket });
  const { log, lines } = captureLogger();
  const run = createRunContext({ env: ENV, now: new Date(NOW), bucket, fetcher, log });
  const rows: BrowserManifestRow[] = [];
  const ctx: CollectContext = {
    run,
    fetcher,
    browser: () => Promise.reject(new Error('this recipe never opens a browser')),
    manifest: {
      add: (row) => {
        rows.push(row);
      },
      flush: () => Promise.resolve(),
    },
    state: 'SC',
    local: false,
  };
  return { ctx, bucket, posted, rows, lines };
}

const html = (body: string): Scripted => ({
  status: 200,
  headers: { 'content-type': 'text/html; charset=utf-8' },
  body,
});

afterEach(async () => {
  await removeStateDirs();
});

describe('the answers', () => {
  it('reads the newest year and the election ids of the fixtures', () => {
    expect(newestYear(JSON.parse(YEARS))).toBe(2026);
    expect(electionIds(JSON.parse(ELECTIONS))).toEqual(['22596', '22598', '22760']);
    expect(newestYear([])).toBeNull();
    expect(electionIds({ data: [] })).toBeNull();
  });

  it('reads the results table header and its body rows', () => {
    expect(readResultsTable(TABLE)).toEqual({
      header: [
        'Office',
        'Associated Counties',
        'Name on Ballot',
        'Running Mate',
        'Party',
        'Location of Filing',
        'Candidate Status',
      ],
      rows: 3,
    });
    expect(readResultsTable('<html><body>no table</body></html>')).toBeNull();
  });
});

describe('collectScCandidates', () => {
  it('saves each election of the newest year as a part of the raw/filings copy', async () => {
    const { ctx, bucket, posted, rows, lines } = await setup(() => html(TABLE));
    const outcome = await collectScCandidates(ctx);
    expect(outcome).toMatchObject({ result: 'saved', rows: 9 });
    if (outcome.result !== 'saved') {
      return;
    }
    const prefix = 'raw/filings/SC/2026-12-09/sc-ec/201900Z';
    expect(outcome.files.map((file) => file.key)).toEqual([
      `${prefix}-22596.html`,
      `${prefix}-22598.html`,
      `${prefix}-22760.html`,
    ]);
    expect(outcome.files.every((file) => file.via === 'http' && file.capture === null)).toBe(true);
    // The page's own calls, in order: the years, the year's elections, one search per election.
    expect(posted.map((p) => `${p.method} ${p.path}`)).toEqual([
      'GET /Candidate/GetYearsByElectionType?electionType=General',
      'GET /Candidate/GetElections?electionType=General&year=2026',
      'POST /Candidate/CandidateSearch/',
      'POST /Candidate/CandidateSearch/',
      'POST /Candidate/CandidateSearch/',
    ]);
    const form = new URLSearchParams(posted[4]?.body ?? '');
    expect(Object.fromEntries(form)).toEqual({
      ElectionId: '22760',
      SelectedOffice: '-1',
      SelectedCandidateStatus: 'All',
      CandidateFirstName: '',
      CandidateLastName: '',
      SelectedPoliticalParty: 'All',
      SelectedFilingLocation: 'All',
    });
    const sidecar = await bucket.getJson(`${prefix}-22760.json`, SnapshotSidecarSchema);
    expect(sidecar).toMatchObject({
      url: 'https://vrems.scvotes.sc.gov/Candidate/CandidateSearch/',
    });
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ source_id: 'sc-ec', via: 'http', capture: null });
    // A candidate list never enters the raw cache, and the log carries counts and the host only.
    expect(bucket.keys().filter((key) => key.startsWith('cache/raw/'))).toEqual([]);
    expect(bucket.keys().filter((key) => key.startsWith('raw/filings/'))).toHaveLength(6);
    const done = lines.find((line) => line.parsed['event'] === 'collect.sc_ec')?.parsed;
    expect(done).toMatchObject({ host: SC_EC_HOST, elections: 3, saved: 3, rows: 9 });
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('Buckner');
  });

  it('ends with the challenge when the search answers one', async () => {
    const { ctx, bucket } = await setup(() => ({
      status: 403,
      headers: { 'content-type': 'text/html' },
      body: CHALLENGE_BODY,
    }));
    const outcome = await collectScCandidates(ctx);
    expect(outcome).toMatchObject({ result: 'challenge', host: SC_EC_HOST });
    expect(bucket.keys().filter((key) => key.startsWith('raw/filings/'))).toEqual([]);
  });

  it('refuses and deletes a table with a voter-file column (R5)', async () => {
    const { ctx, bucket } = await setup(() => html(VOTER_TABLE));
    const outcome = await collectScCandidates(ctx);
    expect(outcome).toEqual({ result: 'disallowed', reason: 'voter_file' });
    expect(bucket.keys().filter((key) => key.startsWith('raw/filings/'))).toEqual([]);
  });

  it('keeps no page without the results table', async () => {
    const { ctx, bucket } = await setup(() => html('<html><body>Search</body></html>'));
    const outcome = await collectScCandidates(ctx);
    expect(outcome).toEqual({ result: 'error', reason: 'no_table' });
    expect(bucket.keys().filter((key) => key.startsWith('raw/filings/'))).toEqual([]);
  });

  it('is registered as a candidate-list recipe of the sc-ec row', () => {
    expect(scEcRecipe).toMatchObject({
      sourceId: 'sc-ec',
      state: 'SC',
      sink: 'raw_filings',
      hosts: [SC_EC_HOST],
    });
  });
});
