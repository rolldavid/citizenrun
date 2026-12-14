import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SnapshotSidecarSchema } from '../../../crawlers/archiver.ts';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { DataBucket } from '../../../lib/bucket.ts';
import { createManifestWriter } from '../../../lib/fetch/browser-manifest.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../../../lib/fetch/test-fakes.ts';
import type { Scripted } from '../../../lib/fetch/test-fakes.ts';
import type { TransportRequest } from '../../../lib/fetch/transport.ts';
import type { BrowserPath } from '../../../lib/fetch/types.ts';
import { captureLogger } from '../../../testing/capture-log.ts';
import { filingsRunContext } from '../../../testing/filings.ts';
import type { CollectContext } from '../../types.ts';
import {
  NM_SOS_EXPORT_TARGET,
  NM_SOS_FORMAT_CSV,
  NM_SOS_FORMAT_FIELD,
  csvRowCount,
  nmSosCandidateList,
} from './nm-sos-candidate-list.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const PAGE = readFileSync(join(FIXTURES, 'nm-sos-candidate-list.html'), 'utf8');
/** A real bot-detection answer (403) of another host, standing for any challenged page. */
const ACCESS_DENIED = readFileSync(
  join(import.meta.dirname, '../../../lib/fetch/recipes/__fixtures__/nh-export-access-denied.html'),
  'utf8',
);
const NOW = '2026-12-09T20:30:15.000Z';
const KEY = 'raw/filings/NM/2026-12-09/nm-sos/203015Z.csv';
const SIDECAR = 'raw/filings/NM/2026-12-09/nm-sos/203015Z.json';
/**
 * A stand-in for the export written for these tests (the real export holds candidates' contact
 * data and is never a fixture): a header of the grid's own column names and two rows of
 * placeholder words, one with a quoted line break.
 */
const EXPORT_CSV =
  'Contest,District,Filing County,Name,Party,Status\r\n' +
  'fixture contest,1,fixture county,fixture name,fixture party,fixture status\r\n' +
  '"fixture contest\r\nsecond line",2,fixture county,fixture name,fixture party,fixture status\r\n';
const VOTER_CSV = 'Name,Voter ID,Party\r\nfixture name,0,fixture party\r\n';

function hidden(name: string): string {
  const match = new RegExp(`name="${name}" id="[^"]*" value="([^"]*)"`).exec(PAGE);
  if (match?.[1] === undefined) {
    throw new Error(`no ${name} in the fixture`);
  }
  return match[1];
}

const NO_BROWSER = (): Promise<BrowserPath> => Promise.reject(new Error('no browser in this test'));

async function setup(opts: { page?: Scripted; post?: Scripted } = {}) {
  const posts: URLSearchParams[] = [];
  const handler = (req: TransportRequest, url: URL): Scripted => {
    if (url.pathname === '/robots.txt') {
      return robotsAnswer(url);
    }
    if (req.method === 'GET') {
      return (
        opts.page ?? {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
          body: PAGE,
        }
      );
    }
    posts.push(new URLSearchParams(Buffer.from(req.body ?? new Uint8Array()).toString('utf8')));
    return (
      opts.post ?? {
        status: 200,
        headers: { 'content-type': 'text/csv' },
        body: EXPORT_CSV,
      }
    );
  };
  const made = await makeFetcher({ handler });
  const { log, lines } = captureLogger();
  const run = filingsRunContext({ bucket: made.bucket, now: NOW, log });
  const manifest = createManifestWriter(made.bucket, run.runId);
  const ctx: CollectContext = {
    run,
    fetcher: made.fetcher,
    browser: NO_BROWSER,
    manifest,
    state: 'NM',
    local: false,
  };
  return { ...made, ctx, manifest, posts, lines };
}

async function keysUnder(bucket: DataBucket, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  for await (const object of bucket.list(prefix)) {
    keys.push(object.key);
  }
  return keys.sort();
}

afterEach(async () => {
  await removeStateDirs();
});

describe('the New Mexico candidate list recipe', () => {
  it('is a postback recipe of nm-sos whose list goes to raw/filings', () => {
    expect(nmSosCandidateList).toMatchObject({
      id: 'nm-sos-candidate-list',
      sourceId: 'nm-sos',
      state: 'NM',
      kind: 'postback',
      hosts: ['candidateportal.servis.sos.state.nm.us'],
      sink: 'raw_filings',
    });
    expect(KEY).toBe(bucketKeys.rawFilings('NM', '2026-12-09', 'nm-sos', '203015', 'csv'));
  });

  it('posts the export as the page sets it, with CSV chosen, and saves the list to its raw key', async () => {
    const { ctx, bucket, posts, manifest, transport } = await setup();
    const outcome = await nmSosCandidateList.run(ctx);
    expect(outcome).toMatchObject({ result: 'saved', rows: 2 });
    if (outcome.result !== 'saved') {
      throw new Error('not saved');
    }
    expect(outcome.files).toEqual([
      expect.objectContaining({
        key: KEY,
        bytes: Buffer.byteLength(EXPORT_CSV),
        contentType: 'text/csv',
        url: 'https://candidateportal.servis.sos.state.nm.us/CandidateList.aspx',
        via: 'http',
        capture: null,
        fetchedAt: NOW,
      }),
    ]);
    expect(posts).toHaveLength(1);
    const post = posts[0];
    expect(post?.get('__EVENTTARGET')).toBe(NM_SOS_EXPORT_TARGET);
    expect(post?.get(NM_SOS_EXPORT_TARGET)).toBe('Export List');
    expect(post?.get(NM_SOS_FORMAT_FIELD)).toBe(NM_SOS_FORMAT_CSV);
    expect(post?.get('__VIEWSTATE')).toBe('fixture-viewstate');
    expect(post?.get('__EVENTVALIDATION')).toBe(hidden('__EVENTVALIDATION'));
    expect(post?.get('__VIEWSTATEGENERATOR')).toBe('E0DD8FE6');
    // Every other control as the page sets it: the State's own filings, no contest, no party.
    expect(post?.get('ctl00$MainContent$ddlCounty')).toBe('99');
    expect(post?.get('ctl00$MainContent$ddlContest')).toBe('0');
    expect(post?.get('ctl00$MainContent$ddlParty')).toBe('0');
    expect(post?.has('ctl00$MainContent$btnSearch')).toBe(false);
    expect(transport.pages().map((req) => `${req.method} ${req.path}`)).toEqual([
      'GET /CandidateList.aspx',
      'POST /CandidateList.aspx',
    ]);
    expect(Buffer.from((await bucket.getBytes(KEY)) ?? new Uint8Array()).toString('utf8')).toBe(
      EXPORT_CSV,
    );
    expect(await bucket.getJson(SIDECAR, SnapshotSidecarSchema)).toMatchObject({
      url: 'https://candidateportal.servis.sos.state.nm.us/CandidateList.aspx',
      fetched_at: NOW,
      status: 200,
      bytes: Buffer.byteLength(EXPORT_CSV),
    });
    expect(manifest.rows()).toEqual([
      expect.objectContaining({
        source_id: 'nm-sos',
        via: 'http',
        key: KEY,
        status: 200,
        capture: null,
        run_id: ctx.run.runId,
      }),
    ]);
  });

  it('writes only to its raw/filings keys: nothing reaches the cache or collected/', async () => {
    const { ctx, bucket } = await setup();
    await nmSosCandidateList.run(ctx);
    expect(await keysUnder(bucket, 'cache/raw/')).toEqual([]);
    expect(await keysUnder(bucket, 'collected/')).toEqual([]);
    expect(await keysUnder(bucket, 'raw/filings/')).toEqual([KEY, SIDECAR]);
  });

  it('a challenged page ends with the challenge and posts nothing', async () => {
    const { ctx, bucket, posts, manifest } = await setup({
      page: { status: 403, headers: { 'content-type': 'text/html' }, body: ACCESS_DENIED },
    });
    const outcome = await nmSosCandidateList.run(ctx);
    expect(outcome).toMatchObject({
      result: 'challenge',
      host: 'candidateportal.servis.sos.state.nm.us',
    });
    expect(posts).toEqual([]);
    expect(await keysUnder(bucket, 'raw/filings/')).toEqual([]);
    expect(manifest.rows()).toEqual([]);
  });

  it('refuses and deletes an export whose header holds a voter-file column', async () => {
    const { ctx, bucket, manifest, lines } = await setup({
      post: { status: 200, headers: { 'content-type': 'text/csv' }, body: VOTER_CSV },
    });
    expect(await nmSosCandidateList.run(ctx)).toEqual({
      result: 'disallowed',
      reason: 'voter_file',
    });
    expect(await keysUnder(bucket, 'raw/filings/')).toEqual([]);
    expect(manifest.rows()).toEqual([]);
    const refused = lines.filter((line) => line.parsed.event === 'browser.voter_file_refused');
    expect(refused).toHaveLength(1);
    expect(refused[0]?.raw).not.toContain('Voter');
  });

  it('an answer that is a page rather than a CSV is an error and is not kept', async () => {
    const { ctx, bucket } = await setup({
      post: {
        status: 200,
        headers: { 'content-type': 'text/csv' },
        body: `<!DOCTYPE html>\n<html><body>${PAGE}</body></html>`,
      },
    });
    expect(await nmSosCandidateList.run(ctx)).toEqual({ result: 'error', reason: 'not_csv:html' });
    expect(await keysUnder(bucket, 'raw/filings/')).toEqual([]);
  });

  it('a page without the export control is a format error and posts nothing', async () => {
    const { ctx, posts } = await setup({
      page: {
        status: 200,
        headers: { 'content-type': 'text/html' },
        body: PAGE.replaceAll(NM_SOS_EXPORT_TARGET, 'ctl00$MainContent$btnOther'),
      },
    });
    expect(await nmSosCandidateList.run(ctx)).toEqual({
      result: 'error',
      reason: 'format:no_target',
    });
    expect(posts).toEqual([]);
  });

  it('a server error on the export is an error and stores nothing', async () => {
    const { ctx, bucket } = await setup({
      post: { status: 500, headers: { 'content-type': 'text/html' }, body: 'error' },
    });
    expect(await nmSosCandidateList.run(ctx)).toEqual({ result: 'error', reason: 'http_status' });
    expect(await keysUnder(bucket, 'raw/filings/')).toEqual([]);
  });
});

describe('csvRowCount', () => {
  it('counts the data rows, a quoted line break inside one', () => {
    expect(csvRowCount(new Uint8Array(Buffer.from(EXPORT_CSV)))).toBe(2);
    expect(csvRowCount(new Uint8Array(Buffer.from('﻿A,B\r\n')))).toBe(0);
  });
});
