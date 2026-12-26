// Official Indiana Code HTML ZIP reader and quote grounder.
// Indiana General Assembly `/laws/<year>/ic/titles/<title>` routes serve a minimal JavaScript
// shell over HTTP, while the official `<year>-Indiana-Code-html.zip` archive at
// `https://iga.in.gov/ic/<year>/<year>-Indiana-Code-html.zip` serves the complete HTML text of
// every title, article, chapter, and section over plain HTTP. This module resolves Indiana Code
// URLs via `resolveCanonicalBulkRoute`, streams ZIP lookups with `yauzl`, and grounds quotes using
// `isQuoteGrounded` while preserving each template's citizen-facing `source_url`.
import { Readable } from 'node:stream';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { storeText, textSha256 } from '../crawlers/text-store.ts';
import { isQuoteGrounded, textKeys } from '../extract/grounding.ts';
import type { TextKeys } from '../extract/grounding.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { indianaCodeHtmlZipUrl, resolveCanonicalBulkRoute } from '../lib/fetch/bulk-routes.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { listZip, openZipEntry, toTempFile } from '../lib/zip.ts';
import type { CitedNode } from './cited.ts';

/** Cap for the official Indiana Code HTML ZIP archive (~43 MB uncompressed HTML compressed). */
export const INDIANA_CODE_ZIP_MAX_BYTES = 100_000_000;

/** Month (1-indexed) from which a newer summer Indiana Code archive (`year + 1`) is checked first. */
const SUMMER_RELEASE_MONTH = 6;

const INDIANA_HOSTS: ReadonlySet<string> = new Set(['iga.in.gov', 'www.iga.in.gov']);

/** Normalized Indiana Code reference: Title-Article-Chapter(-Section), supporting decimal segments. */
export type IndianaCodeRef = {
  readonly title: string;
  readonly article: string;
  readonly chapter: string;
  readonly section: string | null;
  /** Canonical form, e.g. `IC 36-3-3-2` or `IC 36-7.5-2-3`. */
  readonly normalized: string;
};

/** Parsed metadata from an Indiana Code URL on `iga.in.gov`. */
export type IndianaCodeUrlInfo = {
  readonly kind: 'portal' | 'zip';
  readonly year: number | null;
  readonly title: string | null;
  readonly article: string | null;
  readonly chapter: string | null;
  readonly section: string | null;
};

/** Mirrors `GroundItem` in `ground.ts` without introducing a circular import. */
export type IndianaGroundItem = {
  readonly path: string;
  readonly node: CitedNode;
};

export type IndianaGroundReason =
  | 'grounded'
  | 'not_found'
  | 'refused'
  | 'challenge'
  | 'fetch_error'
  | 'not_https'
  | 'unsupported_type';

/** Mirrors `GroundedMark` in `ground.ts`. */
export type IndianaGroundMark = {
  readonly grounded: boolean;
  readonly checked_at: string | null;
  readonly text_sha256: string | null;
  readonly reason: IndianaGroundReason;
};

/** Normalizes a numeric or decimal Indiana Code segment (`05` -> `5`, `07.5` -> `7.5`). */
export function normalizeCodeSegment(segment: string): string {
  const trimmed = segment.trim();
  const dot = trimmed.indexOf('.');
  if (dot === -1) {
    return trimmed.replace(/^0+(?=\d)/, '');
  }
  const head = trimmed.slice(0, dot).replace(/^0+(?=\d)/, '');
  const tail = trimmed.slice(dot + 1);
  return `${head}.${tail}`;
}

/**
 * Recognizes Indiana Code URLs that should be grounded from the official HTML ZIP:
 * - Interactive JS shell routes: `https://iga.in.gov/laws/<year>/ic/titles/<title>...`
 * - Direct HTML ZIP citations: `https://iga.in.gov/ic/<year>/<year>-Indiana-Code-html.zip`
 *
 * Returns `null` for direct PDF routes (e.g. `Title_4/Article_2/Chapter_1.pdf`) and other hosts.
 */
export function parseIndianaCodeUrl(rawUrl: string): IndianaCodeUrlInfo | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !INDIANA_HOSTS.has(url.hostname.toLowerCase())) {
    return null;
  }
  const zipMatch = /^\/ic\/(\d{4})\/\1-Indiana-Code-html\.zip$/i.exec(url.pathname);
  if (zipMatch?.[1] !== undefined) {
    return {
      kind: 'zip',
      year: Number(zipMatch[1]),
      title: null,
      article: null,
      chapter: null,
      section: null,
    };
  }
  const portalMatch =
    /^\/laws\/(\d{4})\/ic\/titles\/(\d+(?:\.\d+)?)(?:\/articles\/(\d+(?:\.\d+)?)(?:\/chapters\/(\d+(?:\.\d+)?)(?:\/sections\/(\d+(?:\.\d+)?))?)?)?\/?$/i.exec(
      url.pathname,
    );
  if (portalMatch?.[1] !== undefined && portalMatch[2] !== undefined) {
    let article = portalMatch[3] === undefined ? null : normalizeCodeSegment(portalMatch[3]);
    let chapter = portalMatch[4] === undefined ? null : normalizeCodeSegment(portalMatch[4]);
    let section = portalMatch[5] === undefined ? null : normalizeCodeSegment(portalMatch[5]);
    const hashRef = /^#?(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?$/.exec(
      url.hash,
    );
    if (
      hashRef !== null &&
      article === null &&
      hashRef[2] !== undefined &&
      hashRef[3] !== undefined
    ) {
      article = normalizeCodeSegment(hashRef[2]);
      chapter = normalizeCodeSegment(hashRef[3]);
      section = hashRef[4] === undefined ? null : normalizeCodeSegment(hashRef[4]);
    }
    return {
      kind: 'portal',
      year: Number(portalMatch[1]),
      title: normalizeCodeSegment(portalMatch[2]),
      article,
      chapter,
      section,
    };
  }
  return null;
}

/** True when `rawUrl` is an `iga.in.gov` Indiana Code shell or HTML ZIP URL. */
export function isIndianaCodeUrl(rawUrl: string): boolean {
  return parseIndianaCodeUrl(rawUrl) !== null;
}

/**
 * Extracts every Indiana Code citation from a template citation string, handling:
 * - `IC 36-3-3-2(c)`
 * - `IC 36-7.5-2-3(a)` (decimal article)
 * - `IC 8-1-2.2-8(a)` (decimal chapter)
 * - `IC 36-5-2-4.2` (decimal section)
 * - `Ind. Code § 20-23-4-27` and `Indiana Code 20-23-4-27`
 * - Semicolon-separated multi-citations (`IC 3-5-4-11; IC 20-23-4-30`)
 */
export function parseIndianaCodeCitations(citation: string): readonly IndianaCodeRef[] {
  const pattern =
    /\b(?:IC|Ind\.?\s*Code|Indiana\s+Code)\s*(?:§+\s*)?(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?/giu;
  const seen = new Set<string>();
  const refs: IndianaCodeRef[] = [];
  for (const match of citation.matchAll(pattern)) {
    const rawTitle = match[1];
    const rawArticle = match[2];
    const rawChapter = match[3];
    if (rawTitle === undefined || rawArticle === undefined || rawChapter === undefined) continue;
    const title = normalizeCodeSegment(rawTitle);
    const article = normalizeCodeSegment(rawArticle);
    const chapter = normalizeCodeSegment(rawChapter);
    const section = match[4] === undefined ? null : normalizeCodeSegment(match[4]);
    const normalized =
      section === null
        ? `IC ${title}-${article}-${chapter}`
        : `IC ${title}-${article}-${chapter}-${section}`;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    refs.push({ title, article, chapter, section, normalized });
  }
  return refs;
}

/**
 * Resolves the candidate official Indiana Code HTML ZIP URLs for a cited `iga.in.gov` URL using
 * `resolveCanonicalBulkRoute`. From June onward, tries `year + 1` first so newly published summer
 * editions are picked up automatically, then falls back to the cited year.
 */
export function indianaCodeZipCandidateUrls(rawUrl: string, now: Date): readonly string[] {
  const parsed = parseIndianaCodeUrl(rawUrl);
  const currentYear = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const baseYear = parsed?.year ?? currentYear;
  const years: number[] = [];
  if (month >= SUMMER_RELEASE_MONTH && baseYear <= currentYear) {
    years.push(baseYear + 1);
  }
  if (!years.includes(baseYear)) {
    years.push(baseYear);
  }
  const urls: string[] = [];
  for (const year of years) {
    const routed = resolveCanonicalBulkRoute(rawUrl, { year });
    const url =
      routed.matched && routed.routeId === 'in-iga-bulk'
        ? routed.canonicalUrl
        : indianaCodeHtmlZipUrl(year);
    if (!urls.includes(url)) {
      urls.push(url);
    }
  }
  return urls;
}

export type IndianaCodeZipEntryInfo = {
  readonly name: string;
  readonly title: string;
  readonly article: string | null;
  readonly chapter: string | null;
  readonly section: string | null;
};

const HIERARCHICAL_ENTRY =
  /(?:^|\/)Title[ _-]+(\d+(?:\.\d+)?)(?:\/Article[ _-]+(\d+(?:\.\d+)?)(?:\/Chapter[ _-]+(\d+(?:\.\d+)?)(?:\/(?:Section|Sec)[ _-]+(\d+(?:\.\d+)?))?)?)?\.html?$/i;

const FLAT_SECTION_ENTRY =
  /(?:^|\/)(?:IC[ _-]*)?(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?\.html?$/i;

const FLAT_TITLE_ENTRY = /(?:^|\/)(?:IC[ _-]*)?(\d+(?:\.\d+)?)\.html?$/i;

/**
 * Parses an HTML entry path inside the Indiana Code ZIP into its normalized `(title, article,
 * chapter, section)` coordinates. Supports hierarchical (`Title_36/Article_3/Chapter_3.html`),
 * flat section (`IC_36-3-3-2.html`, `36-3-3-2.html`), and single-title (`36.html`, `IC_36.html`)
 * layouts.
 */
export function parseIndianaCodeZipEntryName(entryName: string): IndianaCodeZipEntryInfo | null {
  if (!/\.html?$/i.test(entryName)) return null;
  const hier = HIERARCHICAL_ENTRY.exec(entryName);
  if (hier?.[1] !== undefined) {
    return {
      name: entryName,
      title: normalizeCodeSegment(hier[1]),
      article: hier[2] === undefined ? null : normalizeCodeSegment(hier[2]),
      chapter: hier[3] === undefined ? null : normalizeCodeSegment(hier[3]),
      section: hier[4] === undefined ? null : normalizeCodeSegment(hier[4]),
    };
  }
  const flat = FLAT_SECTION_ENTRY.exec(entryName);
  if (flat?.[1] !== undefined && flat[2] !== undefined && flat[3] !== undefined) {
    return {
      name: entryName,
      title: normalizeCodeSegment(flat[1]),
      article: normalizeCodeSegment(flat[2]),
      chapter: normalizeCodeSegment(flat[3]),
      section: flat[4] === undefined ? null : normalizeCodeSegment(flat[4]),
    };
  }
  const flatTitle = FLAT_TITLE_ENTRY.exec(entryName);
  if (flatTitle?.[1] !== undefined) {
    return {
      name: entryName,
      title: normalizeCodeSegment(flatTitle[1]),
      article: null,
      chapter: null,
      section: null,
    };
  }
  return null;
}

const sectionKey = (t: string, a: string, c: string, s: string): string => `${t}-${a}-${c}-${s}`;
const chapterKey = (t: string, a: string, c: string): string => `${t}-${a}-${c}`;

export type IndianaCodeZipIndex = {
  readonly zipPath: string;
  readonly bySection: ReadonlyMap<string, readonly string[]>;
  readonly byChapter: ReadonlyMap<string, readonly string[]>;
  readonly byTitle: ReadonlyMap<string, readonly string[]>;
  readonly allHtmlEntries: readonly string[];
};

function pushMulti(map: Map<string, string[]>, key: string, value: string): void {
  const existing = map.get(key);
  if (existing === undefined) {
    map.set(key, [value]);
  } else {
    existing.push(value);
  }
}

/**
 * Streams the central directory of an official Indiana Code HTML ZIP once via `listZip` (backed by
 * `yauzl`) and builds fast lookup maps by section, chapter, and title without decompressing any
 * HTML entries upfront.
 */
export async function indexIndianaCodeZip(zipPath: string): Promise<IndianaCodeZipIndex> {
  const entries = await listZip(zipPath);
  const bySection = new Map<string, string[]>();
  const byChapter = new Map<string, string[]>();
  const byTitle = new Map<string, string[]>();
  const allHtmlEntries: string[] = [];

  for (const entry of entries) {
    if (!/\.html?$/i.test(entry.name)) continue;
    allHtmlEntries.push(entry.name);
    const parsed = parseIndianaCodeZipEntryName(entry.name);
    if (parsed === null) continue;
    pushMulti(byTitle, parsed.title, entry.name);
    if (parsed.article !== null && parsed.chapter !== null) {
      pushMulti(byChapter, chapterKey(parsed.title, parsed.article, parsed.chapter), entry.name);
      if (parsed.section !== null) {
        pushMulti(
          bySection,
          sectionKey(parsed.title, parsed.article, parsed.chapter, parsed.section),
          entry.name,
        );
      }
    }
  }

  return { zipPath, bySection, byChapter, byTitle, allHtmlEntries };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Isolates the text of a single cited section (e.g. `IC 36-3-3-2` or `Sec. 2.`) inside a full
 * chapter plain-text extract. Returns `null` when section headings are not present so the caller
 * can evaluate the full chapter text.
 */
export function extractIndianaSectionText(chapterText: string, ref: IndianaCodeRef): string | null {
  if (ref.section === null) return null;
  const fullCode = `${escapeRegExp(ref.title)}-${escapeRegExp(ref.article)}-${escapeRegExp(ref.chapter)}-${escapeRegExp(ref.section)}`;
  const sectionNum = escapeRegExp(ref.section);
  const startPatterns = [
    new RegExp(String.raw`\bIC\s+${fullCode}\b`, 'iu'),
    new RegExp(String.raw`(?:^|\n)\s*Sec\.?\s+${sectionNum}\b`, 'imu'),
  ];
  let startIndex = -1;
  let usedFullCode = false;
  for (const [i, pattern] of startPatterns.entries()) {
    const found = pattern.exec(chapterText);
    if (found !== null) {
      startIndex = found.index;
      usedFullCode = i === 0;
      break;
    }
  }
  if (startIndex === -1) return null;

  const afterStart = chapterText.slice(startIndex + 1);
  const nextPattern = usedFullCode
    ? new RegExp(
        String.raw`\bIC\s+${escapeRegExp(ref.title)}-${escapeRegExp(ref.article)}-${escapeRegExp(ref.chapter)}-(?!${sectionNum}(?!\d|\.))(?:\d+(?:\.\d+)?)`,
        'iu',
      )
    : /(?:^|\n)\s*Sec\.?\s+\d+(?:\.\d+)?\b/imu;
  const nextMatch = nextPattern.exec(afterStart);
  const endIndex = nextMatch === null ? chapterText.length : startIndex + 1 + nextMatch.index;
  const sectionText = chapterText.slice(startIndex, endIndex).trim();
  return sectionText.length > 0 ? sectionText : null;
}

async function readStreamBytes(stream: Readable): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return new Uint8Array(Buffer.concat(chunks));
}

function candidateEntriesForItem(
  index: IndianaCodeZipIndex,
  item: IndianaGroundItem,
): { readonly refs: readonly IndianaCodeRef[]; readonly entries: readonly string[] } {
  const refs = [...parseIndianaCodeCitations(item.node.citation)];
  const urlInfo = parseIndianaCodeUrl(item.node.source_url);
  if (
    refs.length === 0 &&
    urlInfo !== null &&
    urlInfo.title !== null &&
    urlInfo.article !== null &&
    urlInfo.chapter !== null
  ) {
    const normalized =
      urlInfo.section === null
        ? `IC ${urlInfo.title}-${urlInfo.article}-${urlInfo.chapter}`
        : `IC ${urlInfo.title}-${urlInfo.article}-${urlInfo.chapter}-${urlInfo.section}`;
    refs.push({
      title: urlInfo.title,
      article: urlInfo.article,
      chapter: urlInfo.chapter,
      section: urlInfo.section,
      normalized,
    });
  }

  const ordered: string[] = [];
  const addAll = (list: readonly string[] | undefined): void => {
    if (list === undefined) return;
    for (const name of list) {
      if (!ordered.includes(name)) ordered.push(name);
    }
  };

  for (const ref of refs) {
    if (ref.section !== null) {
      addAll(index.bySection.get(sectionKey(ref.title, ref.article, ref.chapter, ref.section)));
    }
    addAll(index.byChapter.get(chapterKey(ref.title, ref.article, ref.chapter)));
  }

  // Fallback when a template omits a chapter citation (e.g. cites only `/laws/2026/ic/titles/14`).
  if (ordered.length === 0) {
    if (urlInfo?.title !== null && urlInfo?.title !== undefined) {
      addAll(index.byTitle.get(urlInfo.title));
    } else if (refs.length > 0) {
      for (const ref of refs) {
        addAll(index.byTitle.get(ref.title));
      }
    } else {
      addAll(index.allHtmlEntries);
    }
  }

  return { refs, entries: ordered };
}

export type GroundFromZipOptions = {
  readonly checkedAt: string;
  /** Optional bucket to persist extracted grounded text under `text_cache/<sha256>`. */
  readonly bucket?: DataBucket;
};

type CachedEntryText = {
  readonly text: string;
  readonly keys: TextKeys;
};

/**
 * Grounds a batch of Indiana Code template items against a local official Indiana Code HTML ZIP
 * file. Streams the ZIP directory once and caches decoded HTML text per accessed entry so repeated
 * quotes across the same chapter (e.g. 126 uses across 32 distinct quotes) decompress each chapter
 * at most once.
 */
export async function groundIndianaCodeItemsFromZip(
  zipPath: string,
  items: readonly IndianaGroundItem[],
  opts: GroundFromZipOptions,
): Promise<Record<string, IndianaGroundMark>> {
  const index = await indexIndianaCodeZip(zipPath);
  const entryCache = new Map<string, CachedEntryText>();
  const shaCache = new Map<string, string>();
  const marks: Record<string, IndianaGroundMark> = {};

  if (index.byTitle.size === 0) {
    for (const item of items) {
      marks[item.path] = {
        grounded: false,
        checked_at: null,
        text_sha256: null,
        reason: 'fetch_error',
      };
    }
    return marks;
  }

  const loadEntry = async (entryName: string): Promise<CachedEntryText> => {
    const cached = entryCache.get(entryName);
    if (cached !== undefined) return cached;
    const stream = await openZipEntry(zipPath, entryName);
    const bytes = await readStreamBytes(stream);
    const text = extractHtmlText(decodeHtml(bytes, 'text/html; charset=utf-8'));
    const entry = { text, keys: textKeys(text) };
    entryCache.set(entryName, entry);
    return entry;
  };

  const persistText = async (text: string): Promise<string> => {
    const cached = shaCache.get(text);
    if (cached !== undefined) return cached;
    const sha = opts.bucket === undefined ? textSha256(text) : await storeText(opts.bucket, text);
    shaCache.set(text, sha);
    return sha;
  };

  for (const item of items) {
    const { refs, entries } = candidateEntriesForItem(index, item);
    let matchedText: string | null = null;
    let lastCheckedText: string | null = null;

    for (const entryName of entries) {
      const { text, keys } = await loadEntry(entryName);
      lastCheckedText = text;
      for (const ref of refs) {
        const section = extractIndianaSectionText(text, ref);
        if (section !== null && isQuoteGrounded(item.node.quote, textKeys(section))) {
          matchedText = section;
          break;
        }
      }
      if (matchedText !== null) break;
      if (isQuoteGrounded(item.node.quote, keys)) {
        matchedText = text;
        break;
      }
    }

    if (matchedText !== null) {
      const sha = await persistText(matchedText);
      marks[item.path] = {
        grounded: true,
        checked_at: opts.checkedAt,
        text_sha256: sha,
        reason: 'grounded',
      };
    } else {
      const sha = lastCheckedText === null ? null : await persistText(lastCheckedText);
      marks[item.path] = {
        grounded: false,
        checked_at: opts.checkedAt,
        text_sha256: sha,
        reason: 'not_found',
      };
    }
  }

  return marks;
}

function refusalReason(result: Exclude<FetchResult, { kind: 'ok' }>): IndianaGroundReason {
  switch (result.kind) {
    case 'disallowed':
      return result.reason === 'not_https' ? 'not_https' : 'refused';
    case 'challenge':
      return 'challenge';
    case 'error':
    case 'not_modified':
      return 'fetch_error';
  }
}

function isZipMediaType(contentType: string | null): boolean {
  const media = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return (
    media === 'application/zip' ||
    media === 'application/x-zip-compressed' ||
    media === 'application/octet-stream' ||
    media === ''
  );
}

type RunZipCacheEntry =
  | { readonly ok: true; readonly zipUrl: string; readonly cacheKey: string }
  | { readonly ok: false; readonly reason: IndianaGroundReason };

const runZipCache = new WeakMap<RunContext, Map<string, Promise<RunZipCacheEntry>>>();

async function resolveRunIndianaCodeZip(
  ctx: RunContext,
  sampleUrl: string,
  state: string | null,
): Promise<RunZipCacheEntry> {
  const candidates = indianaCodeZipCandidateUrls(sampleUrl, ctx.now);
  let lastReason: IndianaGroundReason = 'fetch_error';

  for (const zipUrl of candidates) {
    let result: FetchResult;
    try {
      result = await ctx.fetcher.fetch({
        url: zipUrl,
        class: 'dataset',
        method: 'GET',
        maxBytes: INDIANA_CODE_ZIP_MAX_BYTES,
        ...(state === null ? {} : { state }),
      });
    } catch (error) {
      if (!(error instanceof ForbiddenHostError)) throw error;
      return { ok: false, reason: 'refused' };
    }

    if (result.kind === 'ok') {
      if (!isZipMediaType(result.contentType)) {
        lastReason = 'unsupported_type';
        continue;
      }
      return { ok: true, zipUrl, cacheKey: result.cacheKey };
    }
    lastReason = refusalReason(result);
    if (result.kind === 'disallowed' || result.kind === 'challenge') {
      return { ok: false, reason: lastReason };
    }
  }
  return { ok: false, reason: lastReason };
}

/**
 * Fetches the official Indiana Code HTML ZIP once per run (trying `year + 1` from June onward via
 * `resolveCanonicalBulkRoute`), grounds every Indiana Code item from it while leaving citizen
 * `source_url` links untouched, and cleans up the temporary ZIP file before returning.
 */
export async function groundIndianaCodeItems(
  ctx: RunContext,
  items: readonly IndianaGroundItem[],
  opts: { readonly state?: string | null } = {},
): Promise<Record<string, IndianaGroundMark>> {
  if (items.length === 0) return {};
  const byZipKey = new Map<string, IndianaGroundItem[]>();
  for (const item of items) {
    const candidates = indianaCodeZipCandidateUrls(item.node.source_url, ctx.now);
    const cacheGroupKey = candidates.join('|');
    const existing = byZipKey.get(cacheGroupKey);
    if (existing === undefined) {
      byZipKey.set(cacheGroupKey, [item]);
    } else {
      existing.push(item);
    }
  }

  let cache = runZipCache.get(ctx);
  if (cache === undefined) {
    cache = new Map();
    runZipCache.set(ctx, cache);
  }

  const marks: Record<string, IndianaGroundMark> = {};
  const checkedAt = ctx.now.toISOString();
  const state = opts.state ?? 'IN';

  for (const [cacheGroupKey, group] of byZipKey) {
    const sample = group[0];
    if (sample === undefined) continue;
    let entryPromise = cache.get(cacheGroupKey);
    if (entryPromise === undefined) {
      entryPromise = resolveRunIndianaCodeZip(ctx, sample.node.source_url, state);
      cache.set(cacheGroupKey, entryPromise);
    }
    const fetched = await entryPromise;
    if (!fetched.ok) {
      for (const item of group) {
        marks[item.path] = {
          grounded: false,
          checked_at: null,
          text_sha256: null,
          reason: fetched.reason,
        };
      }
      continue;
    }
    const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
    if (bytes === null) {
      for (const item of group) {
        marks[item.path] = {
          grounded: false,
          checked_at: null,
          text_sha256: null,
          reason: 'fetch_error',
        };
      }
      continue;
    }
    const temp = await toTempFile(Readable.from([Buffer.from(bytes)]), '.zip');
    try {
      const groupMarks = await groundIndianaCodeItemsFromZip(temp.path, group, {
        checkedAt,
        bucket: ctx.bucket,
      });
      Object.assign(marks, groupMarks);
    } finally {
      await temp.remove();
    }
  }

  return marks;
}
