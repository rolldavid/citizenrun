// Year-end volatile pages & county election-board snapshot archiver.
// Stores dated raw copies under `raw/year-end/<ST>/<date>/<entry>/<hhmmss>Z-<part>.<ext>` with
// `.meta.json` sidecars (so `.json` bodies never overwrite their sidecar) and deterministic
// URL-hash part identifiers (so a new item at the top of a listing never shifts existing parts).
// Stops cleanly on any refusal/challenge/error for one URL or host without breaking other entries.
// Never logs URLs, bucket keys, or response body content (entries may contain raw personal data).
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  SlugSchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { parse } from 'yaml';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import { extForContentType } from '../lib/fetch/cache.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import { dataDir } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { loadMoFilingSaves, toYearEndSaveEntries } from './mo-filing-saves.ts';
import { decodeHtml } from './text-decode.ts';

export const YEAR_END_SAVES_FILE = 'year-end-saves.yaml';
const DEFAULT_MAX_FOLLOW = 300;
const HREF_ATTR = /href\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/giu;
const BODY_NAME = /^\d{6}Z-([0-9a-f]{1,16})\.([a-z0-9]{1,10})$/;

const KNOWN_EXTENSIONS: ReadonlySet<string> = new Set([
  'pdf',
  'json',
  'xml',
  'xlsx',
  'csv',
  'html',
  'txt',
]);

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  json: 'application/json',
  xml: 'application/xml',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  html: 'text/html',
  txt: 'text/plain',
};

function compilesRegex(pattern: string): boolean {
  try {
    new RegExp(pattern, 'iu');
    return true;
  } catch {
    return false;
  }
}

export const YearEndRecipeSchema = z.strictObject({
  kind: z.literal('get_list'),
  urls: z.array(SafeUrlSchema).min(1).max(200),
  follow: z
    .string()
    .min(1)
    .max(300)
    .refine(compilesRegex, 'follow must be a valid regular expression')
    .optional(),
  max_follow: z.int().min(1).max(1000).optional(),
  /** Optional inter-request pacing delay in milliseconds for fragile hosts. */
  delay_ms: z.int().min(0).max(30_000).optional(),
  /** Optional retry count for transient network errors (never retries 403/429/challenge/disallowed). */
  retries: z.int().min(0).max(3).optional(),
});
export type YearEndRecipe = z.infer<typeof YearEndRecipeSchema>;

export const YearEndSaveEntrySchema = z
  .strictObject({
    entry: SlugSchema,
    state: StateCodeSchema,
    windows: z
      .array(z.strictObject({ from: IsoDateSchema, to: IsoDateSchema }))
      .min(1)
      .max(20),
    holds_home_addresses: z.boolean().optional(),
    /** True when the host is collected locally rather than from cloud CI runners. */
    local_only: z.boolean().optional(),
    recipe: YearEndRecipeSchema,
  })
  .superRefine((item, ctx) => {
    item.windows.forEach((win, i) => {
      if (win.from > win.to) {
        ctx.addIssue({
          code: 'custom',
          path: ['windows', i],
          message: 'a window ends before it starts',
        });
      }
    });
  });
export type YearEndSaveEntry = z.infer<typeof YearEndSaveEntrySchema>;

export const YearEndSavesFileSchema = z
  .array(YearEndSaveEntrySchema)
  .max(200)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    entries.forEach((item, i) => {
      if (seen.has(item.entry)) {
        ctx.addIssue({ code: 'custom', path: [i, 'entry'], message: 'duplicate entry' });
      }
      seen.add(item.entry);
    });
  });

export const YearEndSidecarSchema = z.strictObject({
  url: z.string().min(1).max(2048),
  part: z.string().regex(/^[0-9a-f]{1,16}$/u),
  fetched_at: IsoInstantSchema,
  status: z.int(),
  etag: z.string().nullable(),
  last_modified: z.string().nullable(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  bytes: z.int().min(0),
  unchanged: z.literal(true).optional(),
});
export type YearEndSidecar = z.infer<typeof YearEndSidecarSchema>;

const YearEndIndexSchema = z.strictObject({
  entry: SlugSchema,
  updated_at: IsoInstantSchema,
  saved_parts: z.array(z.string().regex(/^[0-9a-f]{1,16}$/u)).max(50_000),
});
type YearEndIndex = z.infer<typeof YearEndIndexSchema>;

export type YearEndOutcome = {
  readonly entry: string;
  readonly state: string;
  readonly part: string;
  readonly result: 'saved' | 'unchanged' | 'refused' | 'disallowed' | 'challenge' | 'error';
  readonly reason: string | null;
  readonly bytes: number | null;
  /** True for linked files discovered via `recipe.follow` rather than top-level recipe URLs. */
  readonly followed?: boolean;
  /** True when the entry's window ended while the job did not run, so that this was the last try. */
  readonly late?: boolean;
  /** True when the entry is left for local collection outside cloud CI runners. */
  readonly localOnly?: boolean;
};

/** Minimum share of parts that must be saved/unchanged (9 of 10) for an entry to pass. */
export const MIN_ENTRY_SAVE_RATIO = 0.9;
/** Kept for reference; entry pass/fail now uses `MIN_ENTRY_SAVE_RATIO` (9 of 10 parts). */
export const MAX_ALLOWED_ENTRY_FAILURES = 3;

/** Loads and validates `data/year-end-saves.yaml` merged with online entries from `data/mo-filing-saves.yaml`. */
export async function loadYearEndSaves(dir: string = dataDir()): Promise<YearEndSaveEntry[]> {
  const raw = await readFile(join(dir, YEAR_END_SAVES_FILE), 'utf8');
  const base = YearEndSavesFileSchema.parse(parse(raw));
  const moEntries = toYearEndSaveEntries(await loadMoFilingSaves(dir));
  return YearEndSavesFileSchema.parse([...base, ...moEntries]);
}

/** Deterministic 10-hex-char part id derived from the URL so part names never shift with list order. */
export function urlPartId(url: string): string {
  return createHash('sha256').update(url, 'utf8').digest('hex').slice(0, 10);
}

/** True when `today` falls inside any configured window of `entry`. */
export function isYearEndDue(entry: YearEndSaveEntry, today: string): boolean {
  return entry.windows.some((win) => win.from <= today && today <= win.to);
}

/** True when a window of `entry` ended after the job last ran and before `today`. */
export function endedMeanwhile(
  entry: YearEndSaveEntry,
  today: string,
  missedSince: Date | null,
): boolean {
  const lastRun = missedSince?.toISOString().slice(0, 10);
  return lastRun !== undefined && entry.windows.some((win) => lastRun < win.to && win.to < today);
}

const isKept = ({ result }: YearEndOutcome): boolean =>
  result === 'saved' || result === 'unchanged';

/** The entries whose window ended while the job did not run, and of which a page is gone by now. */
export function lostYearEndEntries(outcomes: readonly YearEndOutcome[]): string[] {
  const lost = outcomes.filter((outcome) => outcome.late === true && !isKept(outcome));
  return [...new Set(lost.map(({ entry }) => entry))].sort(byteOrder);
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function hhmmssOf(now: Date): string {
  return now.toISOString().slice(11, 19).replaceAll(':', '');
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Infers a known extension from a URL path or content-type, else `bin`. */
export function extensionForYearEnd(url: string, contentType: string | null): string {
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    const dot = pathname.lastIndexOf('.');
    if (dot !== -1) {
      const rawExt = pathname.slice(dot + 1);
      if (rawExt === 'htm') return 'html';
      if (KNOWN_EXTENSIONS.has(rawExt)) return rawExt;
    }
  } catch {
    // Fall back to content-type below.
  }
  const lowerCt = (contentType ?? '').toLowerCase();
  if (lowerCt.includes('application/pdf')) return 'pdf';
  if (lowerCt.includes('application/json') || lowerCt.includes('+json')) return 'json';
  if (lowerCt.includes('application/xml') || lowerCt.includes('text/xml')) return 'xml';
  const fromCt = extForContentType(contentType);
  return KNOWN_EXTENSIONS.has(fromCt) ? fromCt : 'bin';
}

const DRIVE_VIEWER_PATH = /^\/file\/d\/([A-Za-z0-9_-]+)(?:\/.*)?$/iu;

/**
 * Rewrites a Google Drive file viewer URL (`/file/d/<id>/view`) to its direct download endpoint
 * (`/uc?export=download&id=<id>`), because the viewer page returns HTTP 200 HTML without the PDF.
 */
export function normalizeFollowUrl(href: string): string {
  try {
    const parsed = new URL(href);
    if (parsed.hostname.toLowerCase() === 'drive.google.com') {
      const match = DRIVE_VIEWER_PATH.exec(parsed.pathname);
      if (match?.[1] !== undefined) {
        return `https://drive.google.com/uc?export=download&id=${match[1]}`;
      }
    }
  } catch {
    return href;
  }
  return href;
}

/** Extracts absolute HTTPS links matching `pattern` from HTML or JSON text, deduplicated in order. */
export function extractFollowLinks(bodyText: string, baseUrl: string, pattern: string): string[] {
  const re = new RegExp(pattern, 'iu');
  const seen = new Set<string>();
  const out: string[] = [];
  const consider = (raw: string): void => {
    const trimmed = raw.trim().replaceAll('&amp;', '&');
    if (
      trimmed === '' ||
      trimmed.startsWith('#') ||
      trimmed.startsWith('mailto:') ||
      trimmed.startsWith('javascript:')
    ) {
      return;
    }
    let resolved: URL;
    try {
      resolved = new URL(trimmed, baseUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return;
    resolved.protocol = 'https:';
    resolved.hash = '';
    const href = resolved.toString();
    if (!SafeUrlSchema.safeParse(href).success) return;
    if (!re.test(href)) return;
    const normalized = normalizeFollowUrl(href);
    if (!SafeUrlSchema.safeParse(normalized).success || seen.has(normalized)) return;
    seen.add(normalized);
    out.push(normalized);
  };

  for (const match of bodyText.matchAll(HREF_ATTR)) {
    const candidate = match[1] ?? match[2] ?? match[3] ?? '';
    consider(candidate);
  }
  // Also discover JSON-escaped or plain URLs inside API responses (such as WP JSON content fields).
  if (bodyText.includes('https://') || bodyText.includes('https:\\/\\/')) {
    const unescaped = bodyText.replaceAll('\\/', '/').replaceAll('\\"', '"');
    for (const match of unescaped.matchAll(/https:\/\/[^\s"'<>\\]+/gu)) {
      consider(match[0]);
    }
  }
  return out;
}

function fromFetchFailure(
  entry: string,
  state: string,
  part: string,
  result: Exclude<FetchResult, { kind: 'ok' }>,
): { outcome: YearEndOutcome; refusedHost: boolean } {
  const base = { entry, state, part, bytes: null };
  switch (result.kind) {
    case 'challenge':
      return {
        outcome: { ...base, result: 'challenge', reason: `http_${String(result.status)}` },
        refusedHost: true,
      };
    case 'disallowed':
      return {
        outcome: { ...base, result: 'disallowed', reason: result.reason },
        refusedHost: result.reason === 'blocked_host',
      };
    case 'not_modified':
      return {
        outcome: { ...base, result: 'unchanged', reason: 'not_modified' },
        refusedHost: false,
      };
    case 'error': {
      const refused = result.status === 403 || result.status === 429;
      return {
        outcome: {
          ...base,
          result: refused ? 'refused' : 'error',
          reason: result.reason,
        },
        refusedHost: refused,
      };
    }
  }
}

async function previousYearEndSidecar(
  ctx: RunContext,
  opts: { state: string; entry: string; part: string; current: string },
): Promise<YearEndSidecar | null> {
  let best: string | null = null;
  for await (const info of ctx.bucket.list(bucketKeys.rawYearEndPrefix(opts.state))) {
    const segments = info.key.split('/');
    if (segments.length !== 6 || segments[4] !== opts.entry || info.key === opts.current) {
      continue;
    }
    const filename = segments[5] ?? '';
    if (filename.endsWith('.meta.json')) continue;
    const match = BODY_NAME.exec(filename);
    if (match === null || match[1] !== opts.part) continue;
    if (best === null || byteOrder(info.key, best) > 0) {
      best = info.key;
    }
  }
  if (best === null) return null;
  const sidecarKey = best.replace(/\.[a-z0-9]+$/u, '.meta.json');
  try {
    return await ctx.bucket.getJson(sidecarKey, YearEndSidecarSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) return null;
    throw error;
  }
}

async function readSavedIndex(ctx: RunContext, entry: string): Promise<Set<string>> {
  try {
    const file = await ctx.bucket.getJson(bucketKeys.yearEndIndex(entry), YearEndIndexSchema);
    return new Set(file?.saved_parts ?? []);
  } catch (error) {
    if (error instanceof BucketJsonError) return new Set();
    throw error;
  }
}

async function writeSavedIndex(
  ctx: RunContext,
  entry: string,
  parts: ReadonlySet<string>,
): Promise<void> {
  const payload: YearEndIndex = {
    entry,
    updated_at: ctx.now.toISOString(),
    saved_parts: [...parts].sort(byteOrder),
  };
  await ctx.bucket.putJson(bucketKeys.yearEndIndex(entry), payload, YearEndIndexSchema);
}

async function archiveOneUrl(
  ctx: RunContext,
  opts: {
    readonly entry: string;
    readonly state: string;
    readonly url: string;
    readonly readBodyForFollow: boolean;
  },
): Promise<{
  readonly outcome: YearEndOutcome;
  readonly refusedHost: boolean;
  readonly bodyText: string | null;
}> {
  const part = urlPartId(opts.url);
  const hhmmss = hhmmssOf(ctx.now);
  let ext = extensionForYearEnd(opts.url, null);
  let key = bucketKeys.rawYearEnd(opts.state, ctx.today, opts.entry, hhmmss, ext, part);

  const result = await ctx.fetcher.download(
    {
      url: opts.url,
      class: 'adapter',
      state: opts.state,
      purpose: `year-end:${opts.entry}`,
    },
    key,
  );
  if (result.kind !== 'ok') {
    const mapped = fromFetchFailure(opts.entry, opts.state, part, result);
    return { ...mapped, bodyText: null };
  }

  let bodyBytes: Uint8Array | null = null;
  const typed = ext === 'bin' ? extensionForYearEnd(opts.url, result.contentType) : ext;
  if (typed !== ext) {
    bodyBytes = await ctx.bucket.getBytes(key);
    const moved = bucketKeys.rawYearEnd(opts.state, ctx.today, opts.entry, hhmmss, typed, part);
    if (bodyBytes !== null) {
      await ctx.bucket.putBytes(
        moved,
        bodyBytes,
        CONTENT_TYPES[typed] ?? 'application/octet-stream',
      );
      await ctx.bucket.delete([key]);
    }
    ext = typed;
    key = moved;
  }

  let bodyText: string | null = null;
  if (opts.readBodyForFollow) {
    bodyBytes ??= await ctx.bucket.getBytes(key);
    if (bodyBytes !== null) {
      bodyText = decodeHtml(bodyBytes, result.contentType);
    }
  }

  const previous = await previousYearEndSidecar(ctx, {
    state: opts.state,
    entry: opts.entry,
    part,
    current: key,
  });
  const unchanged = previous !== null && previous.sha256 === result.sha256;
  if (unchanged) {
    await ctx.bucket.delete([key]);
  }

  await ctx.bucket.putJson(
    bucketKeys.rawYearEndSidecar(opts.state, ctx.today, opts.entry, hhmmss, part),
    {
      url: opts.url,
      part,
      fetched_at: ctx.now.toISOString(),
      status: result.status,
      etag: result.etag,
      last_modified: result.lastModified,
      sha256: result.sha256,
      bytes: result.bytes,
      ...(unchanged ? { unchanged: true as const } : {}),
    },
    YearEndSidecarSchema,
  );

  return {
    outcome: {
      entry: opts.entry,
      state: opts.state,
      part,
      result: unchanged ? 'unchanged' : 'saved',
      reason: null,
      bytes: result.bytes,
    },
    refusedHost: false,
    bodyText,
  };
}

function isLocalOnlyOutcome(outcome: YearEndOutcome): boolean {
  return (
    outcome.localOnly === true ||
    (outcome.result === 'disallowed' && outcome.reason === 'local_only')
  );
}

/**
 * Entries that failed:
 * - late entries whose window ended while the job did not run and at least one part is gone; or
 * - entries that saved/kept strictly fewer than 9 of 10 parts (`succeeded / total < 0.9`),
 *   ignoring outcomes explicitly deferred to local collection (`local_only`).
 * Sorted in byte order.
 */
export function failedYearEndEntries(outcomes: readonly YearEndOutcome[]): string[] {
  const byEntry = new Map<string, { succeeded: number; failed: number }>();
  for (const outcome of outcomes) {
    if (isLocalOnlyOutcome(outcome)) continue;
    const counts = byEntry.get(outcome.entry) ?? {
      succeeded: 0,
      failed: 0,
    };
    const ok = outcome.result === 'saved' || outcome.result === 'unchanged';
    if (ok) {
      counts.succeeded += 1;
    } else {
      counts.failed += 1;
    }
    byEntry.set(outcome.entry, counts);
  }
  const lost = new Set(lostYearEndEntries(outcomes.filter((o) => !isLocalOnlyOutcome(o))));
  const failed: string[] = [];
  for (const [entry, counts] of byEntry) {
    const total = counts.succeeded + counts.failed;
    if (lost.has(entry) || (total > 0 && counts.succeeded / total < MIN_ENTRY_SAVE_RATIO)) {
      failed.push(entry);
    }
  }
  return failed.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
}

/**
 * Exit code for `year-end-snapshots`: 1 when any entry failed (saved fewer than 9 of 10 parts,
 * or lost a part after its window closed); 0 otherwise.
 */
export function yearEndExitCode(outcomes: readonly YearEndOutcome[]): 0 | 1 {
  return failedYearEndEntries(outcomes).length > 0 ? 1 : 0;
}

/** Logs one privacy-safe summary line per year-end snapshot entry (never a URL or key). */
export function logYearEndEntrySummary(
  log: Logger,
  entry: string,
  state: string,
  outcomes: readonly YearEndOutcome[],
): void {
  const counts: Record<string, number> = {};
  let saved = 0;
  let unchanged = 0;
  let failed = 0;
  let followSaved = 0;
  let followFailed = 0;
  for (const outcome of outcomes) {
    counts[outcome.result] = (counts[outcome.result] ?? 0) + 1;
    if (outcome.result === 'saved') {
      saved += 1;
      if (outcome.followed === true) followSaved += 1;
    } else if (outcome.result === 'unchanged') {
      unchanged += 1;
      if (outcome.followed === true) followSaved += 1;
    } else {
      failed += 1;
      if (outcome.followed === true) followFailed += 1;
    }
  }
  const entryFailed = failedYearEndEntries(outcomes).length > 0;
  log[entryFailed ? 'warn' : 'info']('year_end_snapshot.entry_done', {
    entry,
    state,
    parts: outcomes.length,
    ...counts,
    saved,
    unchanged,
    failed,
    followSaved,
    followFailed,
    entryFailed,
  });
}

/**
 * Runs year-end volatile page and PA county result snapshots.
 * Stops cleanly on any refusal per host without aborting other files or entries, tracks saved
 * follow links in a per-entry index so daily follow caps make steady forward progress, and
 * deduplicates unchanged copies by SHA-256.
 */
export async function runYearEndSaves(
  ctx: RunContext,
  entries: readonly YearEndSaveEntry[],
  opts: {
    readonly states: readonly string[] | 'all';
    readonly onlyEntries?: readonly string[] | null;
    readonly force?: boolean;
    /** When the job last ran, on a run that catches up. */
    readonly missedSince?: Date | null;
    /** Optional sleep override for paced entries (defaults to `setTimeout`). */
    readonly sleep?: (ms: number) => Promise<void>;
  },
): Promise<YearEndOutcome[]> {
  const allOutcomes: YearEndOutcome[] = [];
  const refusedHosts = new Set<string>();
  const entryFilter =
    opts.onlyEntries !== undefined && opts.onlyEntries !== null && opts.onlyEntries.length > 0
      ? new Set(opts.onlyEntries)
      : null;
  const sleep =
    opts.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }));

  for (const item of entries) {
    if (opts.states !== 'all' && !opts.states.includes(item.state)) continue;
    if (entryFilter !== null && !entryFilter.has(item.entry)) continue;
    const due = isYearEndDue(item, ctx.today);
    const late = !due && endedMeanwhile(item, ctx.today, opts.missedSince ?? null);
    if (opts.force !== true && !due && !late) continue;

    if (item.local_only === true && ctx.isCi) {
      const localOutcomes: YearEndOutcome[] = item.recipe.urls.map((url) => ({
        entry: item.entry,
        state: item.state,
        part: urlPartId(url),
        result: 'disallowed',
        reason: 'local_only',
        bytes: null,
        localOnly: true,
      }));
      ctx.log.info('year_end_snapshot.entry_local_only', {
        entry: item.entry,
        state: item.state,
        parts: localOutcomes.length,
      });
      allOutcomes.push(...localOutcomes);
      continue;
    }

    const entryOutcomes: YearEndOutcome[] = [];
    const followPattern = item.recipe.follow;
    const maxFollow = item.recipe.max_follow ?? DEFAULT_MAX_FOLLOW;
    const delayMs = item.recipe.delay_ms ?? 0;
    const maxRetries = item.recipe.retries ?? 0;
    const savedParts =
      followPattern === undefined ? new Set<string>() : await readSavedIndex(ctx, item.entry);
    const initialSavedCount = savedParts.size;
    const discoveredFollow: string[] = [];
    const seenFollow = new Set<string>();

    const fetchWithPacing = async (
      url: string,
      readBodyForFollow: boolean,
      isFirstRequest: boolean,
    ): Promise<Awaited<ReturnType<typeof archiveOneUrl>>> => {
      if (!isFirstRequest && delayMs > 0) {
        await sleep(delayMs);
      }
      let res = await archiveOneUrl(ctx, {
        entry: item.entry,
        state: item.state,
        url,
        readBodyForFollow,
      });
      let attempt = 0;
      while (attempt < maxRetries && !res.refusedHost && res.outcome.result === 'error') {
        attempt += 1;
        if (delayMs > 0) {
          await sleep(delayMs);
        }
        res = await archiveOneUrl(ctx, {
          entry: item.entry,
          state: item.state,
          url,
          readBodyForFollow,
        });
      }
      return res;
    };

    let sentInEntry = 0;
    for (const url of item.recipe.urls) {
      const host = hostOf(url);
      const part = urlPartId(url);
      if (host !== null && refusedHosts.has(host)) {
        entryOutcomes.push({
          entry: item.entry,
          state: item.state,
          part,
          result: 'refused',
          reason: 'host_refused_earlier',
          bytes: null,
        });
        continue;
      }
      try {
        const res = await fetchWithPacing(url, followPattern !== undefined, sentInEntry === 0);
        sentInEntry += 1;
        entryOutcomes.push(res.outcome);
        if (res.refusedHost && host !== null) {
          refusedHosts.add(host);
        }
        if (followPattern !== undefined && res.bodyText !== null) {
          for (const link of extractFollowLinks(res.bodyText, url, followPattern)) {
            if (!seenFollow.has(link)) {
              seenFollow.add(link);
              discoveredFollow.push(link);
            }
          }
        }
      } catch {
        sentInEntry += 1;
        entryOutcomes.push({
          entry: item.entry,
          state: item.state,
          part,
          result: 'error',
          reason: 'exception',
          bytes: null,
        });
      }
    }

    if (followPattern !== undefined && discoveredFollow.length > 0) {
      let followedThisRun = 0;
      for (const link of discoveredFollow) {
        if (followedThisRun >= maxFollow) break;
        const part = urlPartId(link);
        if (savedParts.has(part)) continue;
        const host = hostOf(link);
        if (host !== null && refusedHosts.has(host)) {
          entryOutcomes.push({
            entry: item.entry,
            state: item.state,
            part,
            result: 'refused',
            reason: 'host_refused_earlier',
            bytes: null,
            followed: true,
          });
          continue;
        }
        followedThisRun += 1;
        try {
          const res = await fetchWithPacing(link, false, sentInEntry === 0);
          sentInEntry += 1;
          entryOutcomes.push({ ...res.outcome, followed: true });
          if (res.outcome.result === 'saved' || res.outcome.result === 'unchanged') {
            savedParts.add(part);
          }
          if (res.refusedHost && host !== null) {
            refusedHosts.add(host);
          }
        } catch {
          sentInEntry += 1;
          entryOutcomes.push({
            entry: item.entry,
            state: item.state,
            part,
            result: 'error',
            reason: 'exception',
            bytes: null,
            followed: true,
          });
        }
      }
    }

    if (followPattern !== undefined && savedParts.size > initialSavedCount) {
      await writeSavedIndex(ctx, item.entry, savedParts);
    }

    logYearEndEntrySummary(ctx.log, item.entry, item.state, entryOutcomes);
    allOutcomes.push(...entryOutcomes.map((one) => (late ? { ...one, late } : one)));
  }

  return allOutcomes;
}
