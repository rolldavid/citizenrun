import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { DataBucket } from '../../../lib/bucket.ts';
import {
  BrowserManifestRowSchema,
  createManifestWriter,
} from '../../../lib/fetch/browser-manifest.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../../../lib/fetch/test-fakes.ts';
import type { Scripted } from '../../../lib/fetch/test-fakes.ts';
import type { TransportRequest } from '../../../lib/fetch/transport.ts';
import type { BrowserPath } from '../../../lib/fetch/types.ts';
import { captureLogger } from '../../../testing/capture-log.ts';
import { filingsRunContext } from '../../../testing/filings.ts';
import type { CollectContext } from '../../types.ts';
import {
  collectStamp,
  embeddedArrayText,
  ncSbeCountyBoards,
  readCountyBoards,
} from './nc-sbe-county-boards.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const PAGE = readFileSync(join(FIXTURES, 'nc-sbe-county-boards.html'), 'utf8');
/** A real bot-detection answer (403) of another host, standing for any challenged page. */
const ACCESS_DENIED = readFileSync(
  join(import.meta.dirname, '../../../lib/fetch/recipes/__fixtures__/nh-export-access-denied.html'),
  'utf8',
);
const NOW = '2026-12-09T20:30:15.000Z';
const KEY = 'collected/nc-sbe-county-boards/20261209T203015Z.json';
const META = 'collected/nc-sbe-county-boards/20261209T203015Z.meta.json';
const NO_BROWSER = (): Promise<BrowserPath> => Promise.reject(new Error('no browser in this test'));

async function setup(page?: Scripted) {
  const handler = (_req: TransportRequest, url: URL): Scripted => {
    if (url.pathname === '/robots.txt') {
      return robotsAnswer(url);
    }
    return (
      page ?? { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: PAGE }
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
    state: 'NC',
    local: false,
  };
  return { ...made, ctx, manifest, lines };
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

describe('the North Carolina county boards recipe', () => {
  it('is a json recipe whose copy goes to collected/', () => {
    expect(ncSbeCountyBoards).toMatchObject({
      id: 'nc-sbe-county-boards',
      sourceId: 'nc-sbe-county-boards',
      state: 'NC',
      kind: 'json',
      hosts: ['vt.ncsbe.gov'],
      sink: 'collected',
    });
    expect(collectStamp(new Date(NOW))).toBe('20261209T203015Z');
  });

  it('copies the counties the page carries to collected/, with the manifest row as its sidecar', async () => {
    const { ctx, bucket, manifest, transport, lines } = await setup();
    const outcome = await ncSbeCountyBoards.run(ctx);
    expect(outcome).toMatchObject({ result: 'saved', rows: 2 });
    expect(transport.pages().map((req) => `${req.method} ${req.path}`)).toEqual(['GET /BOEInfo/']);
    expect(await keysUnder(bucket, 'collected/')).toEqual([KEY, META]);
    const stored = JSON.parse(
      Buffer.from((await bucket.getBytes(KEY)) ?? new Uint8Array()).toString('utf8'),
    ) as Record<string, unknown>[];
    expect(stored.map((row) => [row.ID, row.Name, row.WebsiteAddr])).toEqual([
      [1, 'ALAMANCE', 'https://elections.alamancecountync.gov/'],
      [2, 'ALEXANDER', 'https://alexandercountync.gov/departments/board-of-elections/'],
    ]);
    // Fields beyond the checked ones are kept as the page has them.
    expect(stored[0]?.OfficeHours).toBe('M-F 8:00AM - 5:00PM (6:30AM - 7:30PM ELECTION DAY)');
    const rows = manifest.rows();
    expect(rows).toEqual([
      expect.objectContaining({
        source_id: 'nc-sbe-county-boards',
        url: 'https://vt.ncsbe.gov/BOEInfo/',
        via: 'http',
        status: 200,
        key: KEY,
        content_type: 'application/json',
        capture: null,
        fetched_at: NOW,
      }),
    ]);
    expect(await bucket.getJson(META, BrowserManifestRowSchema)).toEqual(rows[0]);
    if (outcome.result === 'saved') {
      expect(outcome.files[0]).toMatchObject({ key: KEY, sha256: rows[0]?.sha256, via: 'http' });
    }
    // Nothing of the page reaches the cache, and no log line carries a county's data.
    expect(await keysUnder(bucket, 'cache/raw/')).toEqual([]);
    expect(lines.some((line) => line.raw.includes('ALAMANCE'))).toBe(false);
  });

  it('a challenged page ends with the challenge and stores nothing', async () => {
    const { ctx, bucket, manifest } = await setup({
      status: 403,
      headers: { 'content-type': 'text/html' },
      body: ACCESS_DENIED,
    });
    expect(await ncSbeCountyBoards.run(ctx)).toMatchObject({
      result: 'challenge',
      host: 'vt.ncsbe.gov',
    });
    expect(await keysUnder(bucket, 'collected/')).toEqual([]);
    expect(manifest.rows()).toEqual([]);
  });

  it('refuses data whose fields hold a voter-file column', async () => {
    const withVoterColumn = PAGE.replace('{"ID":1,', '{"Voter ID":"0","ID":1,');
    const { ctx, bucket, manifest, lines } = await setup({
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: withVoterColumn,
    });
    expect(await ncSbeCountyBoards.run(ctx)).toEqual({
      result: 'disallowed',
      reason: 'voter_file',
    });
    expect(await keysUnder(bucket, 'collected/')).toEqual([]);
    expect(manifest.rows()).toEqual([]);
    expect(lines.filter((line) => line.parsed.event === 'browser.voter_file_refused')).toHaveLength(
      1,
    );
  });

  it('a page without the county data is a format error', async () => {
    const { ctx, bucket } = await setup({
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: '<html><body><select id="County"></select></body></html>',
    });
    expect(await ncSbeCountyBoards.run(ctx)).toEqual({
      result: 'error',
      reason: 'format:no_county_data',
    });
    expect(await keysUnder(bucket, 'collected/')).toEqual([]);
  });
});

describe('embeddedArrayText and readCountyBoards', () => {
  it('reads the array to its own closing bracket, brackets and quotes inside strings included', () => {
    const html =
      '<script>window.x = [{"a":"] } [","b":"say \\"]\\""},{"c":[1,2]}];\nwindow.y = [3];</script>';
    const text = embeddedArrayText(html, 'window.x');
    expect(text).toBe('[{"a":"] } [","b":"say \\"]\\""},{"c":[1,2]}]');
    expect(z.array(z.unknown()).parse(JSON.parse(text ?? 'null'))).toHaveLength(2);
  });

  it('is null for a missing variable, a variable not set to an array, or an array that never closes', () => {
    expect(embeddedArrayText('<script>window.y = [];</script>', 'window.x')).toBeNull();
    expect(embeddedArrayText('<script>window.x = 3;</script>', 'window.x')).toBeNull();
    expect(embeddedArrayText('<script>window.x = [{"a":1}</script>', 'window.x')).toBeNull();
  });

  it('refuses an array of the wrong shape and text that is not JSON', () => {
    expect(readCountyBoards('<script>window.boeinfoCountyData = [{"ID":1}];</script>')).toEqual({
      kind: 'format',
      reason: 'county_data_shape',
    });
    expect(readCountyBoards('<script>window.boeinfoCountyData = [{ID:1}];</script>')).toEqual({
      kind: 'format',
      reason: 'county_data_not_json',
    });
    expect(readCountyBoards('<script>window.boeinfoCountyData = [];</script>')).toEqual({
      kind: 'format',
      reason: 'county_data_shape',
    });
  });
});
