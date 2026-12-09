import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OwnerSaveSidecarSchema } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { SourceEntrySchema } from '../lib/data-files.ts';
import type { BrowserSession } from '../lib/fetch/browser.ts';
import { readManifest } from '../lib/fetch/browser-manifest.ts';
import type { PathDriver, PathPage } from '../lib/fetch/browser-path.ts';
import { TestClock, makeFetcher, removeStateDirs, robotsAnswer } from '../lib/fetch/test-fakes.ts';
import { createRunContext } from '../lib/runner.ts';
import { readOwnerSavesIndex } from '../owner-saves/index-file.ts';
import { FIXTURE_ENV, fixtureItem } from '../owner-saves/__fixtures__/zz-fixtures.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { runCollectLocal } from './local.ts';

const START = '2026-12-09T15:00:00.000Z';
const ITEM_URL = 'https://www.example.gov/fixture';
const CHALLENGE = '<html><head><title>Just a moment...</title></head><body></body></html>';
const COUNCIL = '<html><head></head><body><p>Fixture council page</p></body></html>';

let folder: string;

beforeEach(async () => {
  await resetStorage();
  folder = await realpath(await mkdtemp(join(tmpdir(), 'collect-local-int-')));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
  await removeStateDirs();
});

/** A visible window whose first document is a challenge until the clock passes `changesAt`. */
function challengedWindow(clock: TestClock, changesAt: number): PathDriver {
  const page: PathPage = {
    goto: () => Promise.reject(new Error('not used')),
    settle: () => Promise.resolve(),
    content: () => Promise.resolve(clock.now() >= changesAt ? COUNCIL : CHALLENGE),
    url: () => ITEM_URL,
    navigateForFile: (url) =>
      Promise.resolve({
        kind: 'document',
        response: {
          status: () => 403,
          url: () => url,
          body: () => Promise.resolve(Buffer.from(CHALLENGE, 'utf8')),
          headersArray: () => Promise.resolve([{ name: 'content-type', value: 'text/html' }]),
        },
      }),
    pressForDownload: () => Promise.reject(new Error('the run never presses')),
    fetchInPage: () => Promise.reject(new Error('the run never requests from the page')),
    close: () => Promise.resolve(),
  };
  return {
    newPage: () => Promise.resolve(page),
    formSession: () => Promise.reject(new Error('no form session in this fake')),
    close: () => Promise.resolve(),
  };
}

describe('collect-local and the owner-saves loader', () => {
  it('the saved page reaches the owner-saves index through the loader', async () => {
    const { bucket } = await getTestBucket('data');
    const clock = new TestClock(START);
    const made = await makeFetcher({
      bucket,
      clock,
      hostDailyCap: 0,
      handler: (_req, url) => robotsAnswer(url),
    });
    const { log } = captureLogger();
    const ctx = createRunContext({
      env: FIXTURE_ENV,
      now: new Date(START),
      bucket,
      fetcher: made.fetcher,
      log,
    });
    const item = fixtureItem({ id: 'zz-local-page', state: 'NC', save_as: 'zz-local-page.html' });
    const source = SourceEntrySchema.parse({
      id: 'zz-local-source',
      kind: 'adapter',
      name: 'Fixture source',
      publisher: 'Fixture publisher',
      url: ITEM_URL,
      terms_url: null,
      terms_read_on: null,
      basis: 'Fixture basis.',
      licence_spdx: null,
      attribution: null,
      robots_checked_on: null,
      ci_status: 'unknown',
      notes: null,
      owner_item: 'zz-local-page',
      mode: 'browser-local',
      mode_reason: 'challenge_honest_browser',
      mode_checked_on: '2026-12-08',
    });
    const printed: string[] = [];
    const result = await runCollectLocal(ctx, {
      fetcher: made.fetcher,
      state: null,
      item: null,
      source: null,
      dir: folder,
      items: [item],
      sources: [source],
      snapshots: [],
      browser: (): Promise<BrowserSession> => Promise.reject(new Error('no form session here')),
      clock,
      driver: () => Promise.resolve(challengedWindow(clock, clock.now() + 20_000)),
      print: (line) => {
        printed.push(line);
      },
      printError: (line) => {
        throw new Error(`no problem is told here: ${line}`);
      },
    });
    expect(printed[0]).toBe('collect_local.waiting zz-local-page www.example.gov');
    expect(result.exitCode).toBe(0);
    expect(result.loaded).toBe(1);

    const index = await readOwnerSavesIndex(ctx);
    expect(index?.saves.map((save) => [save.folder, save.item_id, save.via, save.name])).toEqual([
      ['nc', 'zz-local-page', 'folder', 'zz-local-page.html'],
    ]);
    const save = index?.saves[0];
    if (save === undefined) {
      throw new Error('no save');
    }
    // The stored copy is the page the window showed once the owner got past the check.
    const stored = await bucket.getBytes(bucketKeys.ownerSave('nc', save.save_id, 'html'));
    expect(Buffer.from(stored ?? new Uint8Array()).toString('utf8')).toBe(COUNCIL);
    expect(
      await bucket.getJson(bucketKeys.ownerSaveSidecar('nc', save.save_id), OwnerSaveSidecarSchema),
    ).toMatchObject({ folder: 'nc', name: 'zz-local-page.html', sha256: save.sha256 });
    // The provenance row names the key the loader stored the save at.
    const rows = await readManifest(bucket, ctx.runId);
    expect(rows).toEqual([
      expect.objectContaining({
        source_id: 'zz-local-source',
        via: 'browser_local',
        sha256: save.sha256,
        key: bucketKeys.ownerSave('nc', save.save_id, 'html'),
      }),
    ]);
  });
});
