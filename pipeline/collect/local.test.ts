import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { SnapshotSourceSchema, SourceEntrySchema } from '../lib/data-files.ts';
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
import { citationText, indexCitationPages } from './citation-pages.ts';
import { groundCited, type GroundItem, type GroundedMark } from '../templates/ground.ts';
import { ruleReceipts } from '../templates/rule-checks.ts';
import { groundStatutes } from '../stages/s03-pay.ts';
import { loadStatutePayFile } from '../pay/data-files.ts';
import type { RunContext } from '../lib/runner.ts';
import type { HostModes } from '../lib/fetch/modes.ts';
import { HostRegistry, queueForLocalFetch, readQueue } from '../lib/fetch/hosts.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { saveIdOf } from '../owner-saves/match.ts';
import { FIXTURE_ENV, fixtureItem } from '../owner-saves/__fixtures__/zz-fixtures.ts';
import { captureLogger } from '../testing/capture-log.ts';
import {
  COLLECT_LOCAL_POLL_MS,
  COLLECT_LOCAL_WAIT_MS,
  CollectLocalUsageError,
  MANUAL_MODE,
  collectLocalTargets,
  localGate,
  readTermsRefusedHosts,
  runCollectLocal,
  savedName,
} from './local.ts';
import type { CollectLocalOptions } from './local.ts';
import { COLLECT_RECIPES } from './registry.ts';
import type { CollectOutcome, CollectRecipe, CollectedFile } from './types.ts';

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
  /** Writes state into the run's bucket before the run: blocked hosts and their queues. */
  readonly prepare?: (bucket: DataBucket) => Promise<void>;
  /** Every URL the fetcher was asked for, robots.txt included. */
  readonly requested?: string[];
};

async function run(window: FakeWindow, opts: RunOptions = {}): Promise<Ran> {
  const { env, clock: given, prepare, requested, ...rest } = opts;
  const clock = given ?? new TestClock(START);
  const made = await makeFetcher({
    clock,
    hostDailyCap: 0,
    handler: (_req, url) => {
      requested?.push(url.href);
      return robotsAnswer(url);
    },
  });
  await prepare?.(made.bucket);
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
    termsRefusedHosts: [],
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

/** A register row of a page whose terms forbid automated collection: the owner saves it by hand. */
const MANUAL_ROW = sourceRow({
  id: 'zz-manual-source',
  url: 'https://manual.example.gov/page',
  owner_item: 'zz-manual-page',
  mode: 'manual',
  mode_reason: 'terms_forbid',
  mode_checked_on: '2026-12-08',
});
const MANUAL_ITEM = fixtureItem({
  id: 'zz-manual-page',
  state: 'NC',
  url: 'https://manual.example.gov/page',
  save_as: 'zz-manual-page.html',
});

describe('collect-local never loads a manual or terms-refused page (R2, A9)', () => {
  it('--item of a manual source is refused as manual_mode and no window opens', async () => {
    const window = new FakeWindow({ kind: 'document', status: 200, body: COUNCIL });
    const ran = await run(window, {
      item: 'zz-manual-page',
      items: [PAGE_ITEM, MANUAL_ITEM],
      sources: [LOCAL_ROW, MANUAL_ROW],
    });
    expect(ran.items).toEqual([{ item: 'zz-manual-page', result: 'refused', reason: MANUAL_MODE }]);
    expect(ran.printed).toContain(`  refused zz-manual-page: ${MANUAL_MODE}`);
    expect(ran.exitCode).toBe(1);
    expect(window.built).toBe(false);
    expect(window.navigations).toEqual([]);
    expect(await filesIn(join(folder, 'nc'))).toEqual([]);
  });

  it('--source of a page whose host the terms decisions refuse is refused, whatever its mode', async () => {
    const window = new FakeWindow({ kind: 'document', status: 200, body: COUNCIL });
    const ran = await run(window, { source: 'zz-local-source', termsRefusedHosts: [HOST] });
    expect(ran.items).toEqual([{ item: 'zz-local-page', result: 'refused', reason: MANUAL_MODE }]);
    expect(window.built).toBe(false);
  });

  it('a default run refuses a browser-local item on a terms-refused host and loads nothing', async () => {
    const window = new FakeWindow({ kind: 'document', status: 200, body: COUNCIL });
    const ran = await run(window, { termsRefusedHosts: ['WWW.EXAMPLE.GOV'] });
    expect(ran.items).toEqual([{ item: 'zz-local-page', result: 'refused', reason: MANUAL_MODE }]);
    expect(window.navigations).toEqual([]);
  });

  it('a queued URL on a manual or terms-refused host is left in the queue and never loaded', async () => {
    const window = new FakeWindow({ kind: 'document', status: 200, body: COUNCIL });
    const requested: string[] = [];
    const queued = [
      'https://manual.example.gov/page',
      'https://refused.example.gov/page',
      'https://refused.example.gov/report.pdf',
    ];
    const ran = await run(window, {
      sources: [MANUAL_ROW],
      items: [MANUAL_ITEM],
      termsRefusedHosts: ['refused.example.gov'],
      requested,
      prepare: async (bucket) => {
        const registry = new HostRegistry(bucket);
        await registry.load();
        for (const host of ['manual.example.gov', 'refused.example.gov']) {
          registry.markBlocked(host, 403, 'challenge', START);
        }
        await registry.save();
        for (const url of queued) {
          await queueForLocalFetch(bucket, new URL(url).hostname, {
            url,
            class: 'crawl',
            state: 'NC',
            purpose: 'cache',
            queued_at: START,
          });
        }
      },
    });
    expect(ran.queue).toEqual({ fetched: 0, left: 3 });
    expect(window.built).toBe(false);
    expect(requested).toEqual([]);
    expect(events(ran.lines, 'local_fetch.refused')).toHaveLength(3);
    expect(events(ran.lines, 'local_fetch.refused')[0]).toMatchObject({ reason: MANUAL_MODE });
    expect((await readQueue(ran.ctx.bucket, 'manual.example.gov')).map((e) => e.url)).toEqual(
      queued.slice(0, 1),
    );
    expect((await readQueue(ran.ctx.bucket, 'refused.example.gov')).map((e) => e.url)).toEqual(
      queued.slice(1),
    );
  });

  it('a blocked snapshot entry whose page is refused is left out of the run, with no request', async () => {
    const window = new FakeWindow({ kind: 'document', status: 200, body: COUNCIL });
    const requested: string[] = [];
    const snapshot = (source: string, url: string) =>
      SnapshotSourceSchema.parse({
        source,
        state: 'NC',
        always: true,
        blocked: true,
        recipe: { kind: 'get', url },
      });
    const ran = await run(window, {
      sources: [MANUAL_ROW],
      items: [MANUAL_ITEM],
      termsRefusedHosts: ['refused.example.gov'],
      snapshots: [
        snapshot('zz-manual-list', 'https://manual.example.gov/page'),
        snapshot('zz-refused-list', 'https://refused.example.gov/list'),
      ],
      requested,
    });
    expect(requested).toEqual([]);
    expect(window.built).toBe(false);
    expect(
      events(ran.lines, 'local_fetch.refused').map((line) => [line.source, line.host, line.reason]),
    ).toEqual([
      ['zz-manual-list', 'manual.example.gov', MANUAL_MODE],
      ['zz-refused-list', 'refused.example.gov', MANUAL_MODE],
    ]);
    expect(ran.exitCode).toBe(0);
  });

  it('the gate refuses a manual URL, a terms-refused host and a non-URL, and nothing else', () => {
    const gate = localGate({
      sources: [LOCAL_ROW, MANUAL_ROW],
      hostModes: {},
      termsRefusedHosts: ['refused.example.gov'],
    });
    expect(gate.refuses('https://manual.example.gov/page')).toBe(true);
    expect(gate.refuses('https://refused.example.gov/any')).toBe(true);
    expect(gate.refuses('not a url')).toBe(true);
    expect(gate.refuses(ITEM_URL)).toBe(false);
    expect(gate.refuses('https://manual.example.gov/other')).toBe(false);
  });

  it("reads the refused hosts from the repository's terms decisions", async () => {
    const hosts = await readTermsRefusedHosts();
    expect(hosts).not.toContain('dos.fl.gov');
    expect(hosts).not.toContain('www.cookcountyclerkil.gov');
    expect(hosts).not.toContain('holmeselectionsfl.gov');
    expect(hosts).not.toContain('www.colesco.illinois.gov');
    expect(hosts).not.toContain('sos.mn.gov');
    expect(hosts).not.toContain('files-backend.assets.thrillshare.com');

    const dir = await mkdtemp(join(tmpdir(), 'terms-decisions-'));
    try {
      await writeFile(
        join(dir, 'terms-decisions.yaml'),
        [
          '- host: allowed.example.gov',
          '  decision: allow',
          "  sentence: 'Official public government website allowed for civic collection.'",
          "  read_on: '2026-12-24'",
          '- host: compiled.private.example',
          '  decision: refuse',
          "  sentence: 'Private compiled database whose terms forbid automated collection.'",
          "  read_on: '2026-12-24'",
        ].join('\n'),
        'utf8',
      );
      expect(await readTermsRefusedHosts(dir)).toEqual(['compiled.private.example']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

/** A file a fake recipe stored. */
function collected(key: string, bytes: number): CollectedFile {
  return {
    key,
    sha256: '0'.repeat(64),
    bytes,
    contentType: 'text/csv',
    url: 'https://www.example.gov/export',
    finalUrl: 'https://www.example.gov/export',
    fetchedAt: START,
    via: 'browser_local',
    capture: null,
  };
}

function fakeRecipe(
  kind: CollectRecipe['kind'],
  sink: CollectRecipe['sink'],
  outcome: CollectOutcome,
): CollectRecipe {
  return {
    id: 'zz-local-recipe',
    sourceId: 'zz-local-source',
    state: 'NC',
    kind,
    hosts: [HOST],
    sink,
    run: () => Promise.resolve(outcome),
  };
}

describe('collect-local, a source with a recipe', () => {
  const GENERIC = fixtureItem({
    id: 'zz-local-page',
    state: 'NC',
    save_as: 'zz-local-page.html',
    name_pattern: '^zz-local-page(-[a-z0-9-]+)?\\.(html|pdf|csv|xlsx|xls|zip|txt)$',
  });

  it('several files are never saved under one name: the item is left multi_file_recipe', async () => {
    const recipe = fakeRecipe('json', 'collected', {
      result: 'saved',
      files: [
        collected('collected/zz-local-source/2016.csv', 10),
        collected('collected/zz-local-source/2024.csv', 20),
      ],
      rows: null,
    });
    const ran = await run(new FakeWindow({ kind: 'document', status: 200, body: COUNCIL }), {
      items: [GENERIC],
      recipes: [recipe],
    });
    expect(ran.items).toEqual([
      { item: 'zz-local-page', result: 'left', reason: 'multi_file_recipe' },
    ]);
    expect(await filesIn(join(folder, 'nc'))).toEqual([]);
  });

  it("a bulk export's files stay at their dataset editions: nothing is copied under the item's name", async () => {
    const recipe = fakeRecipe('json', 'dataset', {
      result: 'saved',
      files: [
        collected('datasets/zz-local/2016-TCON/export.csv', 10),
        collected('datasets/zz-local/2024-TCON/export.csv', 20),
      ],
      rows: null,
    });
    const ran = await run(new FakeWindow({ kind: 'document', status: 200, body: COUNCIL }), {
      items: [GENERIC],
      recipes: [recipe],
    });
    expect(ran.items).toEqual([{ item: 'zz-local-page', result: 'saved', file: null, bytes: 30 }]);
    expect(ran.printed).toContain('  saved zz-local-page: at the keys its consumer reads');
    expect(await filesIn(join(folder, 'nc'))).toEqual([]);
    expect(ran.exitCode).toBe(0);
  });

  it("with the registry's recipes, Ohio's flag check still saves the window's page", async () => {
    const ohio = sourceRow({
      id: 'oh-cfs',
      owner_item: 'zz-local-page',
      mode: 'browser-local',
      mode_reason: 'challenge_honest_browser',
      mode_checked_on: '2026-12-08',
    });
    const ran = await run(new FakeWindow({ kind: 'document', status: 200, body: COUNCIL }), {
      items: [GENERIC],
      sources: [ohio],
      recipes: COLLECT_RECIPES,
    });
    expect(ran.items).toEqual([
      {
        item: 'zz-local-page',
        result: 'saved',
        file: { folder: 'nc', name: 'zz-local-page-20261209.html' },
        bytes: Buffer.byteLength(COUNCIL),
      },
    ]);
    expect(events(ran.lines, 'collect_local.check')).toHaveLength(1);
  });

  it('a check recipe saves no file, so the page the window shows is the save', async () => {
    for (const outcome of [
      { result: 'not_enabled', reason: 'feature_flag_off' },
      { result: 'saved', files: [], rows: null },
    ] as const) {
      const ran = await run(new FakeWindow({ kind: 'document', status: 200, body: COUNCIL }), {
        items: [GENERIC],
        recipes: [fakeRecipe('check', 'collected', outcome)],
      });
      expect(ran.items).toEqual([
        {
          item: 'zz-local-page',
          result: 'saved',
          file: { folder: 'nc', name: 'zz-local-page-20261209.html' },
          bytes: Buffer.byteLength(COUNCIL),
        },
      ]);
      expect(ran.exitCode).toBe(0);
      expect(events(ran.lines, 'collect_local.check')).toEqual([
        expect.objectContaining({ host: HOST, result: outcome.result }),
      ]);
      await rm(join(folder, 'nc'), { recursive: true, force: true });
    }
  });
});

class QueueWindow extends FakeWindow {
  override page(): PathPage {
    let at = 'about:blank';
    return {
      ...super.page(),
      url: () => at,
      goto: (url) => {
        this.navigations.push(url);
        at = url;
        if (this.first.kind !== 'document') throw new Error('unexpected file request');
        return Promise.resolve(this.response(url, this.first));
      },
    };
  }
}

describe('queued public pages on a browser-local host', () => {
  const host = 'www.example.gov';
  const site = sourceRow({
    id: 'zz-local-laws',
    kind: 'crawl_host',
    hosts: [host],
    state: 'NC',
    url: 'https://' + host + '/',
  });
  const modes: HostModes = {
    [host]: {
      mode: 'browser-local',
      consecutive_challenges: 2,
      last_result: 'challenge',
      last_checked_at: START,
      since: START,
    },
  };
  const urls = [ITEM_URL, ITEM_URL + '/other', ITEM_URL + '?form=test', ITEM_URL + '.pdf'];
  async function prepare(bucket: DataBucket) {
    for (const url of urls)
      await queueForLocalFetch(bucket, host, {
        url,
        class: 'crawl',
        state: url.endsWith('/other') ? 'SC' : 'NC',
        purpose: 'cache',
        queued_at: START,
      });
  }
  it('a named site takes only its own queued public pages and no other state or blocked hosts', async () => {
    const window = new QueueWindow({ kind: 'document', status: 200, body: COUNCIL });
    const result = await run(window, {
      items: [],
      dir: null,
      sources: [site],
      source: site.id,
      hostModes: modes,
      prepare: async (bucket) => {
        await prepare(bucket);
        const registry = new HostRegistry(bucket);
        await registry.load();
        registry.markBlocked('other.example.gov', 403, 'challenge', START);
        await registry.save();
        await queueForLocalFetch(bucket, 'other.example.gov', {
          url: 'https://other.example.gov/page',
          class: 'crawl',
          state: 'NC',
          purpose: 'cache',
          queued_at: START,
        });
      },
    });
    expect(result.errors).toEqual([]);
    expect(result.queue).toEqual({ fetched: 1, left: 0 });
    expect(window.navigations).toEqual([ITEM_URL]);
    expect((await readQueue(result.ctx.bucket, host)).map((e) => e.url)).toEqual(urls.slice(1));
    expect(await readQueue(result.ctx.bucket, 'other.example.gov')).toHaveLength(1);
  });
  it('a normal state pass includes unflagged hosts with an active local mode', async () => {
    const window = new QueueWindow({ kind: 'document', status: 200, body: COUNCIL });
    const result = await run(window, {
      items: [],
      sources: [site],
      state: 'NC',
      hostModes: modes,
      prepare,
    });
    expect(result.queue).toEqual({ fetched: 1, left: 0 });
    expect(window.navigations).toEqual([ITEM_URL]);
  });
  it('retains pending pages on a terms hold or a no-longer-local site without opening a window', async () => {
    for (const hostModes of [modes, {}]) {
      const window = new QueueWindow({ kind: 'document', status: 200, body: COUNCIL });
      const result = await run(window, {
        items: [],
        sources: [site],
        state: 'NC',
        hostModes,
        termsRefusedHosts: hostModes === modes ? [host] : [],
        prepare,
      });
      expect(result.queue.fetched).toEqual(0);
      expect(window.built).toBe(false);
      expect(await readQueue(result.ctx.bucket, host)).toHaveLength(urls.length);
    }
  });
});

describe('the cloud handoff from the public legal queue', () => {
  const host = 'www.leg.state.nv.us';
  const site = sourceRow({
    id: 'nv-leg',
    kind: 'crawl_host',
    hosts: [host],
    state: 'NV',
    url: 'https://' + host + '/',
    mode: 'browser-local',
    mode_reason: 'challenge_honest_browser',
    mode_checked_on: '2026-12-08',
  });
  const url = site.url + 'NRS/NRS-003.html';
  const quote =
    'Until the first Monday in January 2027, the annual base salary of each district judge is $160,000.';
  async function fixture(chapter = '3') {
    const html =
      '<html><body><h1>CHAPTER ' +
      chapter +
      ' - DISTRICT COURTS</h1><p>' +
      quote +
      '</p></body></html>';
    const ran = await run(
      new QueueWindow({ kind: 'document', status: 200, body: html }, () => html),
      {
        items: [],
        dir: null,
        sources: [site],
        source: site.id,
        prepare: (bucket) =>
          queueForLocalFetch(bucket, host, {
            url,
            class: 'crawl',
            state: 'NV',
            purpose: 'cache',
            queued_at: START,
          }),
      },
    );
    expect(ran.queue).toEqual({ fetched: 1, left: 0 });
    const [row] = await readManifest(ran.ctx.bucket, ran.ctx.runId);
    if (!row?.key) throw new Error('missing collected page');
    return { row, ctx: { ...ran.ctx, now: new Date(Date.parse(START) + 86400000) }, html };
  }
  it('reads several approved sections with one visit and keeps other links off the network', async () => {
    const chapter = site.url + 'NRS/NRS-318.html';
    const addresses = [
      'NRS318Sec095',
      'NRS318Sec100',
      'NRS318Sec101',
      'NRS318Sec102',
      'NRS318Sec297',
      'NRS999Sec095',
      'other',
      'NRS318Sec099?key=X',
    ].map((key) => chapter + '#' + key);
    const html = [
      '<html><body><h1>CHAPTER 318 - DISTRICTS</h1>',
      '<a href="#NRS318Sec101">See section 101</a>',
      '<p><a name="NRS318Sec095"></a>First set of duties.</p>',
      '<p><a id="NRS318Sec100"></a>Second set of duties.</p>',
      '<p hidden><a name="NRS318Sec102"></a>Former amount.</p>',
      '<p><a name="NRS318Sec297"></a>Duplicate.</p>',
      '<p><a name="NRS318Sec297"></a>Duplicate.</p>',
      '</body></html>',
    ].join('');
    const window = new QueueWindow({ kind: 'document', status: 200, body: html }, () => html);
    const ran = await run(window, {
      items: [],
      dir: null,
      sources: [site],
      source: site.id,
      prepare: async (bucket) => {
        for (const link of [...addresses, chapter])
          await queueForLocalFetch(bucket, host, {
            url: link,
            class: 'crawl',
            state: 'NV',
            purpose: 'cache',
            queued_at: START,
          });
      },
    });
    expect(ran.queue).toEqual({ fetched: 1, left: 0 });
    expect(window.navigations).toEqual([chapter]);
    expect((await readQueue(ran.ctx.bucket, host)).map((e) => e.url)).toEqual(addresses.slice(5));
    const ctx = { ...ran.ctx, now: new Date(Date.parse(START) + 86400000) };
    const results = await Promise.all(addresses.map((link) => citationText(ctx, 'NV', link, null)));
    expect(results[0]?.text).toContain('First set of duties.');
    expect(results[0]?.text).not.toContain('Second set');
    expect(results[1]?.text).toContain('Second set of duties.');
    expect(results.slice(2).every((row) => !row)).toBe(true);
  });

  it.each([
    ['Const/NvConst.html', 'THE CONSTITUTION OF THE STATE OF NEVADA', true],
    ['Const/NvConst.html', 'View the following contents of the Nevada Legislature', false],
    ['CityCharters/CtyHCC.html', '[Rev. 4/15/2026] HENDERSON CITY CHARTER Chapter 1', true],
    ['CityCharters/CtyLasVegasCC.html', 'NORTH LAS VEGAS CITY CHARTER Chapter 1', false],
    ['CityCharters/CtyCCCC.html', 'CARSON CITY CHARTER Chapter 5', true],
    ['CityCharters/CtyBCC.html', 'CITY CHARTERS PREFACE BOULDER CITY CHARTER Ch. 8', true],
    ['CityCharters/CtyBCC.html', 'CITY CHARTERS PREFACE', false],
    ['CityCharters/CtyFakeCC.html', 'FAKE CITY CHARTER Chapter 1', false],
    ['CityCharters/CtyHCC.html#profile', 'HENDERSON CITY CHARTER Chapter 1', false],
  ] as const)('checks %s against its own document heading %s', async (path, title, ok) => {
    const source = site.url + path;
    const html = '<html><body><h1>' + title + '</h1><p>' + quote + '</p></body></html>';
    const window = new QueueWindow({ kind: 'document', status: 200, body: html }, () => html);
    const ran = await run(window, {
      items: [],
      dir: null,
      sources: [site],
      source: site.id,
      prepare: (bucket) =>
        queueForLocalFetch(bucket, host, {
          url: source,
          class: 'crawl',
          state: 'NV',
          purpose: 'cache',
          queued_at: START,
        }),
    });
    const ctx = { ...ran.ctx, now: new Date(Date.parse(START) + 86400000) };
    const result = await citationText(ctx, 'NV', source, null);
    expect(!!result).toBe(ok);
    expect(await citationText(ctx, 'UT', source, null)).toBeNull();
  });

  it('uses one hash-checked capture in the template and salary reader with the original date', async () => {
    const { ctx, row } = await fixture();
    const page = await citationText(ctx, 'NV', url, null);
    expect(page?.text).toContain(quote);
    expect(page?.savedAt).toBe(row.fetched_at);
    const local = {
      ...ctx,
      fetcher: {
        ...ctx.fetcher,
        fetch: () =>
          Promise.resolve({
            kind: 'disallowed',
            reason: 'local_only',
            localBrowser: true,
          } as const),
      },
    };
    const state = 'NV';
    const marks = await groundCited(
      local,
      [{ path: 'seat', node: { quote, source_url: url, citation: 'NRS 3' } }],
      { state, previous: null },
    );
    expect(marks['seat']).toMatchObject({ grounded: true, checked_at: row.fetched_at });
    const probe = {
      path: 'c'.repeat(64),
      node: { source_url: url, quote, citation: 'NRS 3' },
      elections: 1,
      tracks: 0,
      fields: 0,
    };
    const wrong = {
      ...probe,
      path: 'd'.repeat(64),
      node: { ...probe.node, quote: quote.replace('160,000', '160,001') },
    };
    const browserRules = new Map<GroundItem, GroundedMark>();
    const rules = await groundCited(local, [probe, wrong], {
      state,
      previous: null,
      rulePaths: new Set([probe.path, wrong.path]),
      browserRules,
    });
    const [receipt, miss] = ruleReceipts(state, [probe, wrong], rules, ctx.now, browserRules);
    expect(receipt).toMatchObject({ reason: 'grounded', checked_at: row.fetched_at });
    expect(miss?.reason).toBe('not_found');
    expect(ruleReceipts(state, [probe], rules, ctx.now)[0]?.reason).toBe('refused');
    expect(ruleReceipts('UT', [probe], rules, ctx.now, browserRules)[0]?.reason).toBe('refused');
    expect(ruleReceipts(state, [{ ...probe }], rules, ctx.now, browserRules)[0]?.reason).toBe(
      'refused',
    );
    expect(
      ruleReceipts(state, [probe], structuredClone(rules), ctx.now, browserRules)[0]?.reason,
    ).toBe('refused');
    for (const delta of [-1, 7 * 86400000]) {
      const shifted = new Date(Date.parse(row.fetched_at) + delta);
      expect(ruleReceipts(state, [probe], rules, shifted, browserRules)[0]?.reason).toBe('refused');
    }
    const file = await loadStatutePayFile(state);
    if (!file) throw new Error('missing bases');
    const grounded = await groundStatutes(local, state, file.entries, { rows: [], pages: [] });
    expect(grounded.rows.find((x) => x.key === 'district-court-base')?.grounded.pay).toMatchObject({
      grounded: true,
      checked_at: row.fetched_at,
    });
    expect(grounded.rows.find((x) => x.key === 'appeals-court-base')?.grounded.pay?.grounded).toBe(
      false,
    );
    const held = await groundCited(
      {
        ...local,
        fetcher: {
          ...local.fetcher,
          fetch: () => Promise.resolve({ kind: 'disallowed', reason: 'local_only' } as const),
        },
      },
      [{ path: 'seat', node: { quote, source_url: url, citation: 'NRS 3' } }],
      { state, previous: null },
    );
    expect(held['seat']?.grounded).toBe(false);
  });
  it('does not reuse a later failure, redirect, stale, future, superseded or incorrect chapter', async () => {
    const { ctx, row } = await fixture();
    expect(await citationText(ctx, 'WA', url, null)).toBeNull();
    expect(await citationText(ctx, 'NV', url, ctx.now.toISOString())).toBeNull();
    for (const delta of [-1, 7 * 86400000])
      expect(
        await citationText(
          { ...ctx, now: new Date(Date.parse(row.fetched_at) + delta) },
          'NV',
          url,
          null,
        ),
      ).toBeNull();
    for (const extra of [
      { status: 404 },
      { final_url: url + '?other' },
      { bytes: 42 },
      { sha256: 'f'.repeat(64) },
    ]) {
      await indexCitationPages(ctx.bucket, [{ ...row, ...extra }]);
      expect(await citationText(ctx, 'NV', url, null)).toBeNull();
    }
    const wrong = await fixture('2');
    expect(await citationText(wrong.ctx, 'NV', url, null)).toBeNull();
  });
});
