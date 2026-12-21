// collect-local (PIPE-local-fetch as amended by D-1005; D-987, D-990): the owner's own run, never
// a CI job. Each owner item whose source only the owner's browser can open is opened in a visible
// Chrome window that sends the pipeline's user agent and passes the same host lock. When the first
// document is a challenge the run waits while the owner deals with it; the tool never clicks, types
// or solves anything (D-1005 item 2). The page, or the file the source's recipe collects through
// the same window, is written into the owner's folder under the item's name with a provenance row,
// and the folder is loaded through the owner-saves loader. The fetch queue of the hosts blocked
// from CI is then finished as PIPE-local-fetch finishes it, its pages through the same window.
// A URL whose effective mode is `manual`, or whose host's terms were read as a refusal, is never
// loaded here: the owner saves it from their own browser (ruling R2; A9).
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  TERMS_DECISIONS_FILE,
  TermsDecisionsFileSchema,
  crawlRegistriesDir,
} from '../crawl/registry-schema.ts';
import type { SnapshotSource, SourceEntry } from '../lib/data-files.ts';
import { indexCitationPages } from './citation-pages.ts';
import { pendingPages, queuedSite } from './queue-pages.ts';
import { sourceHostRules } from '../lib/data-files.ts';
import type { OwnerSaveItem } from '../lib/data-files-owner-saves.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { createManifestWriter } from '../lib/fetch/browser-manifest.ts';
import type { RunManifestWriter } from '../lib/fetch/browser-manifest.ts';
import {
  documentChallenge,
  hostOf,
  readDocument,
  refusePathFromRows,
} from '../lib/fetch/browser.ts';
import type { BrowserSession, RouteGate } from '../lib/fetch/browser.ts';
import { openBrowserPath, playwrightDriver } from '../lib/fetch/browser-path.ts';
import type { PathDriver, PathDriverFactory, PathPage } from '../lib/fetch/browser-path.ts';
import { CHALLENGE_SCAN_CHARS, classifyChallenge } from '../lib/fetch/challenge.ts';
import type { ChallengeMarker } from '../lib/fetch/challenge.ts';
import { systemClock } from '../lib/fetch/clock.ts';
import type { Clock } from '../lib/fetch/clock.ts';
import type { PipelineFetcher } from '../lib/fetch/fetcher.ts';
import { readHostModes } from '../lib/fetch/host-modes.ts';
import { NO_MODE_RULES, effectiveMode } from '../lib/fetch/modes.ts';
import type { HostModes, ModeRules } from '../lib/fetch/modes.ts';
import type { BrowserPath } from '../lib/fetch/types.ts';
import {
  UNTRUSTED_FILE_MAX_BYTES,
  UNTRUSTED_PAGE_MAX_BYTES,
  checkUntrusted,
  declaredKind,
  sniffKind,
} from '../lib/fetch/untrusted.ts';
import { runLocalFetch } from '../lib/local-fetch.ts';
import type { RunContext } from '../lib/runner.ts';
import { readYamlFile } from '../lib/yaml.ts';
import { runOwnerSavesLoad } from '../owner-saves/load.ts';
import { extOf, matchSave, saveIdOf } from '../owner-saves/match.ts';
import { OwnerFolderError, scanOwnerFolder } from '../owner-saves/scan.ts';
import type { CollectOutcome, CollectRecipe } from './types.ts';

/** How long the run waits for the owner while the window shows a challenge. */
export const COLLECT_LOCAL_WAIT_MS = 600_000;
/** How often the window is read during that wait. */
export const COLLECT_LOCAL_POLL_MS = 5_000;
/**
 * The status a document read during the wait is scanned as. The window's later documents have no
 * response the run can read, so every body marker counts, whatever status the page was sent with.
 */
const WAIT_SCAN_STATUS = 403;

/** A save name the owner's folder takes: the form of `save_as`, never a path. */
const SAVE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,199}$/;

export type CollectLocalOptions = {
  readonly fetcher: PipelineFetcher;
  /** `--state`: only that state's items and queue entries. */
  readonly state: string | null;
  /** `--item`: that owner item only. */
  readonly item: string | null;
  /** `--source`: that source's owner item or queued browser-local site only. */
  readonly source: string | null;
  /** OWNER_SAVES_DIR: the owner's folder, outside the repository. */
  readonly dir: string | null;
  readonly items: readonly OwnerSaveItem[];
  readonly sources: readonly SourceEntry[];
  /** The entries of data/snapshot-sources.yaml, for the blocked ones PIPE-local-fetch takes. */
  readonly snapshots: readonly SnapshotSource[];
  /** The headless form session the snapshot archiver uses for a blocked snapshot source. */
  readonly browser: () => Promise<BrowserSession>;
  /** The collect recipes by source (PIPE-collect); a source without one is rendered. */
  readonly recipes?: readonly CollectRecipe[];
  /** The hosts' recorded modes; read from the bucket when absent. */
  readonly hostModes?: HostModes;
  /** The hosts `terms-decisions.yaml` refuses; read from the crawl registries when absent. */
  readonly termsRefusedHosts?: readonly string[];
  readonly clock?: Clock;
  /** Another browser than the owner's Chrome: a test's fake. */
  readonly driver?: PathDriverFactory;
  /** Where the run's lines for the owner go: the waiting lines and the summary. */
  readonly print: (line: string) => void;
  /** Where a usage or folder problem is told, before anything runs. */
  readonly printError: (line: string) => void;
  /** The owner-saves loader; a test may give another. */
  readonly load?: typeof runOwnerSavesLoad;
  /** The repository root the owner's folder must lie outside of; tests give another. */
  readonly repo?: string;
};

/** What became of one item. */
export type ItemOutcome =
  | {
      readonly item: string;
      readonly result: 'saved';
      /**
       * The file written into the owner's folder; null when a recipe's files stay at the keys their
       * consumer reads (a candidate list in raw/filings/, a bulk file at its dataset edition).
       */
      readonly file: { readonly folder: string; readonly name: string } | null;
      readonly bytes: number;
    }
  | { readonly item: string; readonly result: 'left' | 'refused'; readonly reason: string };

export type CollectLocalResult = {
  readonly exitCode: 0 | 1 | 2;
  readonly items: readonly ItemOutcome[];
  /** The owner's folder's matched files the loader holds after the run. */
  readonly loaded: number;
  readonly queue: { readonly fetched: number; readonly left: number };
};

/** An item the run opens, with the register row that names it (null when none does). */
export type LocalTarget = { readonly item: OwnerSaveItem; readonly source: SourceEntry | null };

/** A `--item` or `--source` the data files do not have; the command exits 2. */
export class CollectLocalUsageError extends Error {
  override readonly name = 'CollectLocalUsageError';
}

/** Why an item or a queued URL is never loaded: the owner saves it from their own browser. */
export const MANUAL_MODE = 'manual_mode';

/** Decides whether collect-local may load a URL at all. */
export type LocalGate = {
  /** True when the URL's effective mode is `manual`, or its host's terms were read as a refusal. */
  readonly refuses: (url: string) => boolean;
};

function hostOrNull(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The gate of a run: the register's mode rules with the hosts' recorded modes, and the hosts whose
 * terms `terms-decisions.yaml` refuses. A URL that is not a URL is refused.
 */
export function localGate(input: {
  readonly sources: readonly SourceEntry[];
  readonly hostModes: HostModes;
  readonly termsRefusedHosts: readonly string[];
}): LocalGate {
  const rules: ModeRules = sourceHostRules(input.sources).modeRules ?? NO_MODE_RULES;
  const refused = new Set(input.termsRefusedHosts.map((host) => host.toLowerCase()));
  return {
    refuses: (url) => {
      const host = hostOrNull(url);
      return (
        host === null ||
        refused.has(host) ||
        effectiveMode(url, rules, input.hostModes).mode === 'manual'
      );
    },
  };
}

/** The hosts `terms-decisions.yaml` refuses; none when the file is absent. */
export async function readTermsRefusedHosts(
  dir: string = crawlRegistriesDir(),
): Promise<readonly string[]> {
  const path = join(dir, TERMS_DECISIONS_FILE);
  if (!existsSync(path)) {
    return [];
  }
  const rows = await readYamlFile(path, TermsDecisionsFileSchema);
  return rows.filter((row) => row.decision === 'refuse').map((row) => row.host);
}

/**
 * True when collect-local must not open the item: its URL, or its source's URL, is refused by the
 * gate, its source is `manual`, or its source's recipe reaches a refused host.
 */
function refusesTarget(gate: LocalGate, target: LocalTarget, recipe: CollectRecipe | undefined) {
  const { item, source } = target;
  return (
    gate.refuses(item.url) ||
    (source !== null && (source.mode === 'manual' || gate.refuses(source.url))) ||
    (recipe?.hosts ?? []).some((host) => gate.refuses(`https://${host}/`))
  );
}

/**
 * The items the run opens, and whether it finishes the fetch queue after them. With `item`, that
 * item; with `source`, that source's `owner_item`; otherwise every open owner item whose source's
 * effective mode (the register and the recorded host modes) is `browser-local`, then the queue.
 * `state` keeps only that state's items.
 */
export function collectLocalTargets(input: {
  readonly items: readonly OwnerSaveItem[];
  readonly sources: readonly SourceEntry[];
  readonly hostModes: HostModes;
  readonly item: string | null;
  readonly source: string | null;
  readonly state: string | null;
}): {
  readonly targets: readonly LocalTarget[];
  readonly queue: boolean;
  readonly site?: { readonly host: string; readonly state: string | null };
} {
  const byId = new Map(input.items.map((item) => [item.id, item]));
  const inState = (item: OwnerSaveItem) => input.state === null || item.state === input.state;
  if (input.item !== null) {
    const item = byId.get(input.item);
    if (item === undefined) {
      throw new CollectLocalUsageError(`no owner item ${input.item} in data/owner-saves.yaml`);
    }
    const source = input.sources.find((entry) => entry.owner_item === item.id) ?? null;
    return { targets: inState(item) ? [{ item, source }] : [], queue: false };
  }
  if (input.source !== null) {
    const source = input.sources.find((entry) => entry.id === input.source);
    if (source === undefined) {
      throw new CollectLocalUsageError(`no source ${input.source} in data/sources.yaml`);
    }
    const item = source.owner_item === undefined ? undefined : byId.get(source.owner_item);
    if (item === undefined) {
      const host = queuedSite(
        source,
        sourceHostRules(input.sources).modeRules ?? NO_MODE_RULES,
        input.hostModes,
      );
      if (host) return { targets: [], queue: true, site: { host, state: source.state ?? null } };
      throw new CollectLocalUsageError(`source ${source.id} names no owner item`);
    }
    return { targets: inState(item) ? [{ item, source }] : [], queue: false };
  }
  const rules: ModeRules = sourceHostRules(input.sources).modeRules ?? NO_MODE_RULES;
  const seen = new Set<string>();
  const targets: LocalTarget[] = [];
  for (const source of input.sources) {
    const item = source.owner_item === undefined ? undefined : byId.get(source.owner_item);
    if (item === undefined || item.closed || !inState(item) || seen.has(item.id)) {
      continue;
    }
    if (effectiveMode(source.url, rules, input.hostModes).mode !== 'browser-local') {
      continue;
    }
    seen.add(item.id);
    targets.push({ item, source });
  }
  return { targets, queue: true };
}

/** The headed browser path and the window it was built on, opened on first use. */
type Window = {
  readonly path: BrowserPath;
  readonly driver: PathDriver;
  readonly gate: RouteGate;
};

function headedWindow(
  ctx: RunContext,
  opts: CollectLocalOptions,
  manifest: RunManifestWriter,
  clock: Clock,
): { open: () => Promise<Window>; close: () => Promise<void> } {
  let opened: Promise<Window> | null = null;
  const rules = sourceHostRules(opts.sources).modeRules ?? NO_MODE_RULES;
  return {
    open() {
      opened ??= (async () => {
        // The window's pages and the recipes' path share one context and one gate, so what the
        // owner did in the window holds for the recipe that follows.
        const built: { value: { driver: PathDriver; gate: RouteGate } | null } = { value: null };
        const path = await openBrowserPath(opts.fetcher, ctx.log, {
          bucket: ctx.bucket,
          manifest,
          hostCap: 0,
          runId: ctx.runId,
          headed: true,
          refusePath: refusePathFromRows(opts.sources),
          sourceIdFor: (url) => effectiveMode(url, rules, {}).sourceId,
          clock,
          driver: async (fetcher, gate, driverOpts) => {
            const driver = await (opts.driver ?? playwrightDriver)(fetcher, gate, driverOpts);
            built.value = { driver, gate };
            return driver;
          },
        });
        if (built.value === null) {
          await path.close();
          throw new Error('the browser path opened without its window');
        }
        return { path, ...built.value };
      })();
      return opened;
    },
    async close() {
      const window = opened;
      opened = null;
      if (window === null) {
        return;
      }
      let made: Window;
      try {
        made = await window;
      } catch {
        // A window that failed to open holds nothing.
        return;
      }
      // Closing the path closes the window and writes the manifest.
      await made.path.close();
    },
  };
}

/** What the run saves for an item: the bytes and where they came from. */
type Content = {
  readonly bytes: Uint8Array;
  readonly contentType: string | null;
  readonly finalUrl: string;
  readonly status: number | null;
  /** The key a recipe stored the file at, deleted when the file is refused. */
  readonly bucketKey: string | null;
};

type Left = { readonly left: string };

/** The page's document as text, or null while it cannot be read (a navigation in progress). */
async function domOf(page: PathPage): Promise<string | null> {
  try {
    return await page.content();
  } catch {
    return null;
  }
}

/**
 * Waits up to COLLECT_LOCAL_WAIT_MS while the window shows a challenge, reading it every
 * COLLECT_LOCAL_POLL_MS. The window has moved on when its document carries no challenge marker and
 * is not the document the challenge showed. Nothing is pressed or typed: the owner may act, the
 * run only reads. Each read starts a new step of the gate, so a reload the owner or the check makes
 * is not taken for a reload loop. True when the window moved on.
 */
async function waitForOwner(page: PathPage, gate: RouteGate, clock: Clock): Promise<boolean> {
  const firstUrl = page.url();
  const firstDom = await domOf(page);
  const deadline = clock.now() + COLLECT_LOCAL_WAIT_MS;
  gate.begin();
  while (clock.now() < deadline) {
    await clock.sleep(Math.min(COLLECT_LOCAL_POLL_MS, deadline - clock.now()));
    gate.begin();
    const dom = await domOf(page);
    if (dom === null) {
      continue;
    }
    const marker = classifyChallenge({
      status: WAIT_SCAN_STATUS,
      bodyHead: dom.slice(0, CHALLENGE_SCAN_CHARS),
    });
    if (marker !== null || (page.url() === firstUrl && dom === firstDom)) {
      continue;
    }
    return true;
  }
  return false;
}

function isHtml(contentType: string | null): boolean {
  const type = (contentType ?? 'text/html').split(';')[0]?.trim().toLowerCase() ?? '';
  return type === 'text/html' || type === 'application/xhtml+xml';
}

/** The path of a URL, for the extension it declares; '' when it is not a URL. */
function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
}

/** The extension of a saved file: what its bytes are, and for text what it was declared as. */
export function savedExtension(bytes: Uint8Array, contentType: string | null, url: string): string {
  const sniffed = sniffKind(bytes);
  switch (sniffed) {
    case 'pdf':
    case 'zip':
    case 'xlsx':
    case 'html':
    case 'json':
      return sniffed;
    case 'gzip':
      return 'gz';
    case 'binary':
      return 'bin';
    case 'text': {
      const declared = declaredKind(contentType, pathOf(url));
      return declared === 'csv' ? 'csv' : declared === 'html' ? 'html' : 'txt';
    }
  }
}

/** `save_as` without its extension. */
function stemOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? name : name.slice(0, dot);
}

/**
 * The name a saved file takes in the item's folder: a dated name (`<save_as stem>-YYYYMMDD.<ext>`)
 * when it fits the item's `name_pattern`, else `save_as` or one of `also_named` with the file's
 * extension. Only a name the loader matches to this item is taken; null when none is.
 */
export function savedName(
  item: OwnerSaveItem,
  ext: string,
  savedAt: Date,
  items: readonly OwnerSaveItem[],
): string | null {
  const day = savedAt.toISOString().slice(0, 10).replaceAll('-', '');
  const candidates: string[] = [];
  if (item.name_pattern !== null) {
    candidates.push(`${stemOf(item.save_as)}-${day}.${ext}`);
  }
  candidates.push(item.save_as, ...item.also_named);
  return (
    candidates.find(
      (name) =>
        SAVE_NAME.test(name) &&
        extOf(name) === ext &&
        matchSave(item.folder, name, items)?.id === item.id,
    ) ?? null
  );
}

type ItemRun = {
  readonly ctx: RunContext;
  readonly opts: CollectLocalOptions;
  readonly dir: string;
  readonly window: () => Promise<Window>;
  readonly manifest: RunManifestWriter;
  readonly clock: Clock;
  readonly print: (line: string) => void;
  readonly gate: LocalGate;
};

function left(item: OwnerSaveItem, reason: string): ItemOutcome {
  return { item: item.id, result: 'left', reason };
}

/**
 * The file a recipe's outcome saved, read back from where the recipe stored it. Only an outcome of
 * one file is saved under the item's name: several files are never saved under one name, so the
 * item is left (`multi_file_recipe`) and the files stay where the recipe stored them.
 */
async function recipeContent(ctx: RunContext, outcome: CollectOutcome): Promise<Content | Left> {
  switch (outcome.result) {
    case 'saved':
    case 'unchanged': {
      if (outcome.files.length > 1) {
        return { left: 'multi_file_recipe' };
      }
      const file = outcome.files[0];
      if (file === undefined) {
        return { left: 'recipe_saved_nothing' };
      }
      const bytes = await ctx.bucket.getBytes(file.key);
      if (bytes === null) {
        return { left: 'recipe_file_missing' };
      }
      return {
        bytes,
        contentType: file.contentType,
        finalUrl: file.finalUrl,
        status: null,
        bucketKey: file.key,
      };
    }
    case 'challenge':
      return { left: 'challenge' };
    case 'disallowed':
    case 'not_enabled':
    case 'error':
      return { left: `recipe_${outcome.result}` };
  }
}

/** Opens the item in the window and reads what it shows, waiting for the owner at a challenge. */
async function windowContent(run: ItemRun, item: OwnerSaveItem): Promise<Content | Left> {
  const window = await run.window();
  const host = hostOf(item.url);
  const page = await window.driver.newPage();
  try {
    window.gate.begin();
    const answer = await page.navigateForFile(item.url, UNTRUSTED_FILE_MAX_BYTES);
    if (answer.kind === 'failed') {
      return { left: window.gate.mainAbort() ?? 'failed' };
    }
    if (answer.kind === 'download') {
      return answer.bytes === null
        ? { left: 'too_large' }
        : {
            bytes: answer.bytes,
            contentType: null,
            finalUrl: answer.url,
            status: null,
            bucketKey: null,
          };
    }
    const doc = await readDocument(answer.response);
    let marker: ChallengeMarker | null = documentChallenge(doc, {
      reloadLoop: window.gate.reloadLoop(),
      firstToHost: true,
    });
    if (marker === null && (doc.status < 200 || doc.status >= 300)) {
      return { left: 'http_status' };
    }
    if (marker === null && !isHtml(doc.contentType)) {
      return {
        bytes: doc.body,
        contentType: doc.contentType,
        finalUrl: answer.response.url(),
        status: doc.status,
        bucketKey: null,
      };
    }
    let status: number | null = doc.status;
    if (marker === null) {
      await page.settle();
      // The rendered document is scanned too: Incapsula serves its interstitial with a 200.
      marker = classifyChallenge({
        status: doc.status,
        bodyHead: ((await domOf(page)) ?? '').slice(0, CHALLENGE_SCAN_CHARS),
      });
    }
    if (marker !== null) {
      run.print(`collect_local.waiting ${item.id} ${host}`);
      run.ctx.log.info('collect_local.waiting', { host, marker });
      if (!(await waitForOwner(page, window.gate, run.clock))) {
        run.ctx.log.info('collect_local.wait_ended', { host, marker });
        return { left: 'challenge_timeout' };
      }
      // The document the owner reached has no response the run can read.
      status = null;
      await page.settle();
    }
    const dom = await domOf(page);
    if (dom === null) {
      return { left: 'unreadable' };
    }
    return {
      bytes: new Uint8Array(Buffer.from(dom, 'utf8')),
      contentType: 'text/html',
      finalUrl: page.url(),
      status,
      bucketKey: null,
    };
  } finally {
    await page.close().catch(() => undefined);
    window.gate.releaseAll();
  }
}

/** One item: the window, the recipe when the source has one, then the save and its provenance. */
async function collectItem(run: ItemRun, target: LocalTarget): Promise<ItemOutcome> {
  const { ctx, opts } = run;
  const { item, source } = target;
  const host = hostOf(item.url);
  const started = run.clock.now();
  const recipe =
    source === null
      ? undefined
      : opts.recipes?.find((candidate) => candidate.sourceId === source.id);
  if (refusesTarget(run.gate, target, recipe)) {
    // Ruling R2, A9: a manual or terms-refused page is the owner's to save by hand; never loaded.
    ctx.log.info('collect_local.item', { host, result: 'refused', reason: MANUAL_MODE });
    return { item: item.id, result: 'refused', reason: MANUAL_MODE };
  }

  let content: Content | Left = await windowContent(run, item);
  if (!('left' in content) && recipe !== undefined) {
    const window = await run.window();
    const outcome = await recipe.run({
      run: ctx,
      fetcher: opts.fetcher,
      browser: () => Promise.resolve(window.path),
      manifest: run.manifest,
      state: item.state,
      local: true,
    });
    if (recipe.kind === 'check') {
      // A check reads a flag and saves no file: the page the window shows is the item's save.
      ctx.log.info('collect_local.check', { host, result: outcome.result });
    } else if (
      recipe.sink !== 'collected' &&
      (outcome.result === 'saved' || outcome.result === 'unchanged') &&
      outcome.files.length > 0
    ) {
      // A candidate list stays at its raw/filings/ key only (7.1 rule 8), and a bulk file at its
      // dataset edition, where its consumer reads it (ruling R6): no copy is made.
      ctx.log.info('collect_local.item', {
        host,
        result: 'saved',
        sink: recipe.sink,
        files: outcome.files.length,
      });
      return {
        item: item.id,
        result: 'saved',
        file: null,
        bytes: outcome.files.reduce((sum, file) => sum + file.bytes, 0),
      };
    } else {
      content = await recipeContent(ctx, outcome);
    }
  }
  if ('left' in content) {
    ctx.log.info('collect_local.item', { host, result: 'left', reason: content.left });
    return left(item, content.left);
  }

  const savedAt = new Date(run.clock.now());
  const ext = savedExtension(content.bytes, content.contentType, content.finalUrl);
  const name = savedName(item, ext, savedAt, opts.items);
  if (name === null) {
    // None of the item's names is a name for this kind of file.
    ctx.log.info('collect_local.item', { host, result: 'left', reason: 'no_name', ext });
    return left(item, `no_name_for_${ext}`);
  }
  const verdict = checkUntrusted(
    content.bytes,
    declaredKind(content.contentType, name),
    ext === 'html' ? UNTRUSTED_PAGE_MAX_BYTES : UNTRUSTED_FILE_MAX_BYTES,
  );
  if (verdict.action === 'refuse') {
    if (content.bucketKey !== null) {
      await ctx.bucket.delete([content.bucketKey]);
    }
    if (verdict.reason === 'voter_file') {
      // Ruling R5: no voter file is saved or loaded.
      ctx.log.warn('collect_local.voter_file_refused', { host });
      return { item: item.id, result: 'refused', reason: 'voter_file' };
    }
    ctx.log.info('collect_local.item', { host, result: 'left', reason: verdict.reason });
    return left(item, verdict.reason);
  }
  await mkdir(join(run.dir, item.folder), { recursive: true });
  await writeFile(join(run.dir, item.folder, name), content.bytes);
  const sha256 = createHash('sha256').update(content.bytes).digest('hex');
  run.manifest.add({
    source_id: source?.id ?? null,
    url: item.url,
    final_url: content.finalUrl,
    fetched_at: savedAt.toISOString(),
    via: 'browser_local',
    user_agent: opts.fetcher.userAgent,
    status: content.status,
    sha256,
    bytes: content.bytes.byteLength,
    content_type: verdict.contentType,
    // The key the loader stores the save at.
    key: bucketKeys.ownerSave(item.folder, saveIdOf(sha256), extOf(name)),
    capture: null,
    run_id: ctx.runId,
  });
  ctx.log.info('collect_local.item', {
    host,
    result: 'saved',
    bytes: content.bytes.byteLength,
    durationMs: run.clock.now() - started,
  });
  return {
    item: item.id,
    result: 'saved',
    file: { folder: item.folder, name },
    bytes: content.bytes.byteLength,
  };
}

function summaryLines(result: CollectLocalResult): string[] {
  const saved = result.items.filter((outcome) => outcome.result === 'saved');
  const lines = [
    `collect-local: saved ${String(saved.length)}, loaded ${String(result.loaded)}, ` +
      `left ${String(result.items.length - saved.length)}, queue fetched ` +
      `${String(result.queue.fetched)}, queue left ${String(result.queue.left)}`,
  ];
  for (const outcome of result.items) {
    switch (outcome.result) {
      case 'saved':
        lines.push(
          outcome.file === null
            ? `  saved ${outcome.item}: at the keys its consumer reads`
            : `  saved ${outcome.item}: ${outcome.file.folder}/${outcome.file.name}`,
        );
        break;
      case 'left':
        lines.push(`  left ${outcome.item}: save by hand (${outcome.reason})`);
        break;
      case 'refused':
        lines.push(`  refused ${outcome.item}: ${outcome.reason}`);
        break;
    }
  }
  return lines;
}

const NOTHING_DONE = { items: [], loaded: 0, queue: { fetched: 0, left: 0 } } as const;

/** `pnpm pipeline collect-local` and its alias `fetch --hosts blocked` (A8, A9). */
export async function runCollectLocal(
  ctx: RunContext,
  opts: CollectLocalOptions,
): Promise<CollectLocalResult> {
  const print = opts.print;
  if (ctx.isCi) {
    ctx.log.error('collect_local.ci_refused');
    return { exitCode: 2, ...NOTHING_DONE };
  }
  const clock = opts.clock ?? systemClock;
  const hostModes = opts.hostModes ?? (await readHostModes(ctx.bucket));
  const gate = localGate({
    sources: opts.sources,
    hostModes,
    termsRefusedHosts: opts.termsRefusedHosts ?? (await readTermsRefusedHosts()),
  });
  let selected: ReturnType<typeof collectLocalTargets>;
  try {
    selected = collectLocalTargets({
      items: opts.items,
      sources: opts.sources,
      hostModes,
      item: opts.item,
      source: opts.source,
      state: opts.state,
    });
  } catch (error) {
    if (error instanceof CollectLocalUsageError) {
      opts.printError(error.message);
      return { exitCode: 2, ...NOTHING_DONE };
    }
    throw error;
  }
  const dir = opts.dir;
  if (selected.targets.length > 0) {
    if (dir === null) {
      opts.printError('collect-local saves into OWNER_SAVES_DIR, which is not set');
      return { exitCode: 2, ...NOTHING_DONE };
    }
    try {
      // The folder is checked before any request: absolute, present and outside the repository.
      await scanOwnerFolder(dir, opts.repo === undefined ? {} : { repo: opts.repo });
    } catch (error) {
      if (error instanceof OwnerFolderError) {
        opts.printError(error.message);
        return { exitCode: 2, ...NOTHING_DONE };
      }
      throw error;
    }
  }
  ctx.log.info('collect_local.start', {
    items: selected.targets.length,
    queue: selected.queue,
  });

  const manifest = createManifestWriter(ctx.bucket, ctx.runId);
  const window = headedWindow(ctx, opts, manifest, clock);
  const outcomes: ItemOutcome[] = [];
  let queue = { fetched: 0, left: 0 };
  let queueExit: 0 | 1 = 0;
  let loaded = 0;
  try {
    if (dir !== null) {
      const run: ItemRun = { ctx, opts, dir, window: window.open, manifest, clock, print, gate };
      for (const target of selected.targets) {
        outcomes.push(await collectItem(run, target));
      }
    }
    if (selected.queue) {
      const pending = await pendingPages(
        ctx.bucket,
        sourceHostRules(opts.sources).modeRules ?? NO_MODE_RULES,
        hostModes,
        selected.site,
      );
      const done = await runLocalFetch(ctx, {
        pending,
        state: opts.state,
        snapshots: opts.snapshots,
        browser: opts.browser,
        pages: async () => (await window.open()).path,
        refuses: gate.refuses,
      });
      queue = { fetched: done.fetched, left: done.left };
      queueExit = done.exitCode;
    }
  } finally {
    await window.close();
    await manifest.flush();
    await indexCitationPages(ctx.bucket, manifest.rows());
  }
  const wrote = outcomes.some((outcome) => outcome.result === 'saved' && outcome.file !== null);
  if (wrote && dir !== null) {
    const { counts } = await (opts.load ?? runOwnerSavesLoad)(ctx, {
      from: 'dir',
      dir,
      items: opts.items,
      ...(opts.repo === undefined ? {} : { repo: opts.repo }),
    });
    loaded = counts.files_matched - counts.files_waiting;
  }
  const allSaved = outcomes.every((outcome) => outcome.result === 'saved');
  const result: CollectLocalResult = {
    exitCode: allSaved && queueExit === 0 ? 0 : 1,
    items: outcomes,
    loaded,
    queue,
  };
  for (const line of summaryLines(result)) {
    print(line);
  }
  ctx.log.info('collect_local.done', {
    saved: outcomes.filter((outcome) => outcome.result === 'saved').length,
    left: outcomes.filter((outcome) => outcome.result !== 'saved').length,
    loaded,
    queueFetched: queue.fetched,
    queueLeft: queue.left,
    exitCode: result.exitCode,
  });
  return result;
}
