import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { SourceEntrySchema } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import type { BrowserSession } from '../lib/fetch/browser.ts';
import { readManifest } from '../lib/fetch/browser-manifest.ts';
import type {
  FileAnswer,
  PathDriver,
  PathDriverFactory,
  PathPage,
  PathResponse,
} from '../lib/fetch/browser-path.ts';
import { TestClock, makeFetcher, removeStateDirs, robotsAnswer } from '../lib/fetch/test-fakes.ts';
import { repoRoot } from '../lib/paths.ts';
import { createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import type { HostModes } from '../lib/fetch/modes.ts';
import { saveIdOf } from '../owner-saves/match.ts';
import { FIXTURE_ENV, fixtureItem } from '../owner-saves/__fixtures__/zz-fixtures.ts';
import { captureLogger } from '../testing/capture-log.ts';
import {
  COLLECT_LOCAL_POLL_MS,
  COLLECT_LOCAL_WAIT_MS,
  CollectLocalUsageError,
  collectLocalTargets,
  runCollectLocal,
  savedName,
} from './local.ts';
import type { CollectLocalOptions } from './local.ts';

const START = '2026-12-09T15:00:00.000Z';
const ITEM_URL = 'https://www.example.gov/fixture';
const HOST = 'www.example.gov';
const CHALLENGE =
  '<html><head><title>Just a moment...</title></head><body><div id="cf-chl-widget"></div></body></html>';
const COUNCIL = '<html><head></head><body><p>Fixture council page</p></body></html>';

const PAGE_ITEM = fixtureItem({ id: 'zz-local-page', state: 'NC', save_as: 'zz-local-page.html' });

let folder: string;

beforeEach(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), 'collect-local-')));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(folder, { recursive: true, force: true });
  await removeStateDirs();
});

/** A register row of the data file's form; every field not given is the plainest value. */
function sourceRow(
  fields: Partial<Record<keyof SourceEntry, unknown>> & { id: string },
): SourceEntry {
  return SourceEntrySchema.parse({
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
    ...fields,
  });
}

const LOCAL_ROW = sourceRow({
  id: 'zz-local-source',
  owner_item: 'zz-local-page',
  mode: 'browser-local',
  mode_reason: 'challenge_honest_browser',
  mode_checked_on: '2026-12-08',
});

/** What the fake window's first navigation answers. */
type First =
  | {
      readonly kind: 'document';
      readonly status: number;
      readonly body: string;
      readonly contentType?: string;
    }
  | { readonly kind: 'download'; readonly bytes: Uint8Array; readonly url: string };

/** A fake visible window: the first answer is scripted, and every later read shows what `dom` says. */
class FakeWindow {
  /** Every call that would act on the page: a press, a click, typing or a request from the page. */
  readonly interactions: string[] = [];
  readonly navigations: string[] = [];
  built = false;
  closed = false;

  readonly first: First;
  readonly dom: () => string;

  constructor(first: First, dom: () => string = () => COUNCIL) {
    this.first = first;
    this.dom = dom;
  }

  response(url: string, first: Extract<First, { kind: 'document' }>): PathResponse {
    return {
      status: () => first.status,
      url: () => url,
      body: () => Promise.resolve(Buffer.from(first.body, 'utf8')),
      headersArray: () =>
        Promise.resolve([{ name: 'content-type', value: first.contentType ?? 'text/html' }]),
    };
  }

  page(): PathPage {
    let at = 'about:blank';
    const acted = (name: string) => () => {
      this.interactions.push(name);
      return Promise.reject(new Error('the run never acts on the page'));
    };
    const page: PathPage & Record<'click' | 'type' | 'fill' | 'press', () => Promise<never>> = {
      goto: acted('goto'),
      settle: () => Promise.resolve(),
      content: () => Promise.resolve(this.dom()),
      url: () => at,
      navigateForFile: (url): Promise<FileAnswer> => {
        this.navigations.push(url);
        at = url;
        if (this.first.kind === 'download') {
          return Promise.resolve({
            kind: 'download',
            bytes: this.first.bytes,
            url: this.first.url,
          });
        }
        return Promise.resolve({ kind: 'document', response: this.response(url, this.first) });
      },
      pressForDownload: acted('pressForDownload'),
      fetchInPage: acted('fetchInPage'),
      click: acted('click'),
      type: acted('type'),
      fill: acted('fill'),
      press: acted('press'),
      close: () => Promise.resolve(),
    };
    return page;
  }

  factory(): PathDriverFactory {
    return () => {
      this.built = true;
      const driver: PathDriver = {
        newPage: () => Promise.resolve(this.page()),
        formSession: () => Promise.reject(new Error('no form session in this fake')),
        close: () => {
          this.closed = true;
          return Promise.resolve();
        },
      };
      return Promise.resolve(driver);
    };
  }
}

type Ran = Awaited<ReturnType<typeof runCollectLocal>> & {
  ctx: RunContext;
  printed: string[];
  errors: string[];
  lines: { raw: string; parsed: Record<string, unknown> }[];
};

type RunOptions = Partial<Omit<CollectLocalOptions, 'fetcher' | 'browser' | 'driver' | 'clock'>> & {
  readonly env?: Partial<PipelineEnv>;
  readonly clock?: TestClock;
};

async function run(window: FakeWindow, opts: RunOptions = {}): Promise<Ran> {
  const { env, clock: given, ...rest } = opts;
  const clock = given ?? new TestClock(START);
  const made = await makeFetcher({
    clock,
    hostDailyCap: 0,
    handler: (_req, url) => robotsAnswer(url),
  });
  const { log, lines } = captureLogger();
  const ctx = createRunContext({
    env: { ...FIXTURE_ENV, ...env },
    now: new Date(START),
    bucket: made.bucket,
    fetcher: made.fetcher,
    log,
  });
  const printed: string[] = [];
  const errors: string[] = [];
  const result = await runCollectLocal(ctx, {
    fetcher: made.fetcher,
    state: null,
    item: null,
    source: null,
    dir: folder,
    items: [PAGE_ITEM],
    sources: [LOCAL_ROW],
    snapshots: [],
    hostModes: {},
    browser: (): Promise<BrowserSession> => Promise.reject(new Error('no form session here')),
    driver: window.factory(),
    print: (line) => {
      printed.push(line);
    },
    printError: (line) => {
      errors.push(line);
    },
    ...rest,
    clock,
  });
  return { ...result, ctx, printed, errors, lines };
}

function events(lines: Ran['lines'], event: string) {
  return lines.filter((line) => line.parsed.event === event).map((line) => line.parsed);
}

async function filesIn(dir: string): Promise<string[]> {
  return existsSync(dir) ? (await readdir(dir)).sort() : [];
}

describe('collect-local, one item', () => {
  it('a challenged first document prints the waiting line and, once the page changes, saves it', async () => {
    const clock = new TestClock(START);
    const changesAt = clock.now() + 30_000;
    const window = new FakeWindow({ kind: 'document', status: 403, body: CHALLENGE }, () =>
      clock.now() >= changesAt ? COUNCIL : CHALLENGE,
    );
    const ran = await run(window, { clock });
    expect(ran.printed[0]).toBe(`collect_local.waiting zz-local-page ${HOST}`);
    // It read the window every five seconds until the page changed, 30 s in.
    expect(clock.sleeps).toEqual(Array.from({ length: 6 }, () => COLLECT_LOCAL_POLL_MS));
    expect(ran.items).toEqual([
      {
        item: 'zz-local-page',
        result: 'saved',
        file: { folder: 'nc', name: 'zz-local-page.html' },
        bytes: Buffer.byteLength(COUNCIL),
      },
    ]);
    expect(await readFile(join(folder, 'nc', 'zz-local-page.html'), 'utf8')).toBe(COUNCIL);
    expect(ran.exitCode).toBe(0);
    // The loader stored the save from the folder.
    expect(ran.loaded).toBe(1);
    expect(ran.printed).toContain('  saved zz-local-page: nc/zz-local-page.html');
    expect(events(ran.lines, 'collect_local.waiting')).toEqual([
      expect.objectContaining({ host: HOST, marker: 'cloudflare' }),
    ]);
    expect(window.navigations).toEqual([ITEM_URL]);
    expect(window.closed).toBe(true);
  });

  it('writes one browser_local manifest row with the key the loader stores the save at', async () => {
    const window = new FakeWindow({ kind: 'document', status: 200, body: COUNCIL });
    const ran = await run(window);
    expect(ran.printed.some((line) => line.startsWith('collect_local.waiting'))).toBe(false);
    const rows = await readManifest(ran.ctx.bucket, ran.ctx.runId);
    const sha256 = createHash('sha256').update(COUNCIL).digest('hex');
    expect(rows).toEqual([
      {
        source_id: 'zz-local-source',
        url: ITEM_URL,
        final_url: ITEM_URL,
        fetched_at: START,
        via: 'browser_local',
        user_agent: expect.stringMatching(/\S/),
        status: 200,
        sha256,
        bytes: Buffer.byteLength(COUNCIL),
        content_type: 'text/html',
        key: bucketKeys.ownerSave('nc', saveIdOf(sha256), 'html'),
        capture: null,
        run_id: ran.ctx.runId,
      },
    ]);
    expect(
      await ran.ctx.bucket.getBytes(bucketKeys.ownerSave('nc', saveIdOf(sha256), 'html')),
    ).not.toBeNull();
  });

  it('after ten minutes of a challenge the item is left and the summary names it', async () => {
    const clock = new TestClock(START);
    const window = new FakeWindow(
      { kind: 'document', status: 403, body: CHALLENGE },
      () => CHALLENGE,
    );
    const ran = await run(window, { clock });
    expect(clock.now() - Date.parse(START)).toBe(COLLECT_LOCAL_WAIT_MS);
    expect(clock.sleeps.every((ms) => ms === COLLECT_LOCAL_POLL_MS)).toBe(true);
    expect(ran.items).toEqual([
      { item: 'zz-local-page', result: 'left', reason: 'challenge_timeout' },
    ]);
    expect(ran.printed).toContain('  left zz-local-page: save by hand (challenge_timeout)');
    expect(ran.printed).toContain(
      'collect-local: saved 0, loaded 0, left 1, queue fetched 0, queue left 0',
    );
    expect(ran.exitCode).toBe(1);
    expect(await filesIn(join(folder, 'nc'))).toEqual([]);
    expect(await readManifest(ran.ctx.bucket, ran.ctx.runId)).toEqual([]);
  });

  it('a 403 page that never changes is waited on as a challenge and never saved', async () => {
    const plain = '<html><body>Forbidden</body></html>';
    const window = new FakeWindow({ kind: 'document', status: 403, body: plain }, () => plain);
    const ran = await run(window);
    expect(ran.printed[0]).toBe(`collect_local.waiting zz-local-page ${HOST}`);
    expect(ran.items).toEqual([
      { item: 'zz-local-page', result: 'left', reason: 'challenge_timeout' },
    ]);
  });

  it('nothing is clicked, pressed or typed into while the owner deals with the check', async () => {
    const clock = new TestClock(START);
    const changesAt = clock.now() + 120_000;
    const window = new FakeWindow(
      {
        kind: 'document',
        status: 200,
        body: CHALLENGE.replace('Just a moment...', '_Incapsula_Resource'),
      },
      () => (clock.now() >= changesAt ? COUNCIL : CHALLENGE),
    );
    const ran = await run(window, { clock });
    expect(ran.items[0]?.result).toBe('saved');
    expect(window.interactions).toEqual([]);
  });

  it('a saved file takes the dated name when the item pattern allows one, else its save_as', async () => {
    const dated = fixtureItem({
      id: 'zz-local-page',
      state: 'NC',
      save_as: 'zz-local-page.html',
      name_pattern: '^zz-local-page-\\d{8}\\.html$',
    });
    const ran = await run(new FakeWindow({ kind: 'document', status: 200, body: COUNCIL }), {
      items: [dated],
    });
    expect(ran.items[0]).toMatchObject({
      result: 'saved',
      file: { folder: 'nc', name: 'zz-local-page-20261209.html' },
    });
    expect(await filesIn(join(folder, 'nc'))).toEqual(['zz-local-page-20261209.html']);

    expect(savedName(PAGE_ITEM, 'html', new Date(START), [PAGE_ITEM])).toBe('zz-local-page.html');
    // A PDF item has no name for a rendered page: it is left for the owner to save.
    const pdf = fixtureItem({ id: 'zz-local-page', state: 'NC', save_as: 'zz-local-page.pdf' });
    expect(savedName(pdf, 'html', new Date(START), [pdf])).toBeNull();
  });

  it('a page whose item has no name for it is left, and nothing is written', async () => {
    const pdf = fixtureItem({ id: 'zz-local-page', state: 'NC', save_as: 'zz-local-page.pdf' });
    const ran = await run(new FakeWindow({ kind: 'document', status: 200, body: COUNCIL }), {
      items: [pdf],
    });
    expect(ran.items).toEqual([
      { item: 'zz-local-page', result: 'left', reason: 'no_name_for_html' },
    ]);
    expect(await filesIn(join(folder, 'nc'))).toEqual([]);
  });

  it('a downloaded table with a voter-file column is refused and never written (R5)', async () => {
    const list = fixtureItem({ id: 'zz-local-page', state: 'NC', save_as: 'zz-local-list.csv' });
    const bytes = new Uint8Array(Buffer.from('Voter ID,Name,County\n1,Fixture,Fixture\n'));
    const ran = await run(
      new FakeWindow({ kind: 'download', bytes, url: 'https://www.example.gov/list.csv' }),
      { items: [list] },
    );
    expect(ran.items).toEqual([{ item: 'zz-local-page', result: 'refused', reason: 'voter_file' }]);
    expect(await filesIn(join(folder, 'nc'))).toEqual([]);
    expect(events(ran.lines, 'collect_local.voter_file_refused')).toEqual([
      expect.objectContaining({ host: HOST }),
    ]);
    expect(ran.loaded).toBe(0);
    expect(ran.lines.some((line) => line.raw.includes('Fixture'))).toBe(false);
  });

  it('a downloaded file without a voter column is saved under its item name', async () => {
    const list = fixtureItem({ id: 'zz-local-page', state: 'NC', save_as: 'zz-local-list.csv' });
    const body = 'county,office\nFixture County,Fixture Office\n';
    const ran = await run(
      new FakeWindow({
        kind: 'download',
        bytes: new Uint8Array(Buffer.from(body)),
        url: 'https://www.example.gov/list.csv',
      }),
      { items: [list] },
    );
    expect(ran.items[0]).toMatchObject({
      result: 'saved',
      file: { folder: 'nc', name: 'zz-local-list.csv' },
    });
    expect(await readFile(join(folder, 'nc', 'zz-local-list.csv'), 'utf8')).toBe(body);
  });
});

describe('collect-local, the run', () => {
  it('in CI it exits 2 with collect_local.ci_refused before any window opens', async () => {
    const window = new FakeWindow({ kind: 'document', status: 200, body: COUNCIL });
    const ran = await run(window, { env: { isCi: true } });
    expect(ran.exitCode).toBe(2);
    expect(events(ran.lines, 'collect_local.ci_refused')).toHaveLength(1);
    expect(window.built).toBe(false);
  });

  it('refuses an owner folder inside the repository before any window opens', async () => {
    const window = new FakeWindow({ kind: 'document', status: 200, body: COUNCIL });
    const ran = await run(window, { dir: join(repoRoot(), 'pipeline') });
    expect(ran.exitCode).toBe(2);
    expect(ran.errors).toEqual(['OWNER_SAVES_DIR is a folder outside the repository']);
    expect(window.built).toBe(false);
  });

  it('needs OWNER_SAVES_DIR when an item is to be saved', async () => {
    const window = new FakeWindow({ kind: 'document', status: 200, body: COUNCIL });
    const ran = await run(window, { dir: null });
    expect(ran.exitCode).toBe(2);
    expect(ran.errors).toEqual(['collect-local saves into OWNER_SAVES_DIR, which is not set']);
    expect(window.built).toBe(false);
  });

  it('with nothing browser-local and nothing queued it opens no window', async () => {
    const window = new FakeWindow({ kind: 'document', status: 200, body: COUNCIL });
    const ran = await run(window, { sources: [sourceRow({ id: 'zz-plain' })] });
    expect(ran.exitCode).toBe(0);
    expect(ran.items).toEqual([]);
    expect(window.built).toBe(false);
    expect(events(ran.lines, 'local_fetch.none')).toHaveLength(1);
  });
});

describe('collectLocalTargets', () => {
  const OHIO = fixtureItem({ id: 'zz-ohio-page', state: 'OH' });
  const CLOSED = fixtureItem({ id: 'zz-closed-page', state: 'NC', closed: true });
  const ITEMS = [PAGE_ITEM, OHIO, CLOSED];
  const BROWSER_ROW = sourceRow({
    id: 'zz-browser-source',
    url: 'https://records.example.gov/',
    owner_item: 'zz-ohio-page',
    mode: 'browser',
    mode_reason: 'script_rendered',
    mode_checked_on: '2026-12-01',
  });
  const CLOSED_ROW = sourceRow({
    id: 'zz-closed-source',
    url: 'https://closed.example.gov/',
    owner_item: 'zz-closed-page',
    mode: 'browser-local',
    mode_reason: 'challenge_honest_browser',
    mode_checked_on: '2026-12-08',
  });
  const SOURCES = [LOCAL_ROW, BROWSER_ROW, CLOSED_ROW];
  const ids = (input: Partial<Parameters<typeof collectLocalTargets>[0]>) =>
    collectLocalTargets({
      items: ITEMS,
      sources: SOURCES,
      hostModes: {},
      item: null,
      source: null,
      state: null,
      ...input,
    }).targets.map((target) => target.item.id);

  it('takes the open items whose source is browser-local, by the register or the host modes', () => {
    expect(ids({})).toEqual(['zz-local-page']);
    const modes: HostModes = {
      'records.example.gov': {
        mode: 'browser-local',
        consecutive_challenges: 2,
        last_result: 'challenge',
        last_checked_at: '2026-12-08T02:37:00.000Z',
        since: '2026-12-08T02:37:00.000Z',
      },
    };
    expect(ids({ hostModes: modes })).toEqual(['zz-local-page', 'zz-ohio-page']);
    expect(ids({ hostModes: modes, state: 'OH' })).toEqual(['zz-ohio-page']);
    expect(
      collectLocalTargets({
        items: ITEMS,
        sources: SOURCES,
        hostModes: {},
        item: null,
        source: null,
        state: null,
      }).queue,
    ).toBe(true);
  });

  it('--item and --source name one item and skip the queue', () => {
    const byItem = collectLocalTargets({
      items: ITEMS,
      sources: SOURCES,
      hostModes: {},
      item: 'zz-ohio-page',
      source: null,
      state: null,
    });
    expect(byItem.targets.map((target) => [target.item.id, target.source?.id])).toEqual([
      ['zz-ohio-page', 'zz-browser-source'],
    ]);
    expect(byItem.queue).toBe(false);
    expect(ids({ source: 'zz-local-source' })).toEqual(['zz-local-page']);
    expect(() => ids({ item: 'zz-missing-item' })).toThrow(CollectLocalUsageError);
    expect(() => ids({ source: 'zz-missing-source' })).toThrow(CollectLocalUsageError);
    const bare = sourceRow({ id: 'zz-bare-source' });
    expect(() =>
      collectLocalTargets({
        items: ITEMS,
        sources: [bare],
        hostModes: {},
        item: null,
        source: 'zz-bare-source',
        state: null,
      }),
    ).toThrow('source zz-bare-source names no owner item');
  });
});
