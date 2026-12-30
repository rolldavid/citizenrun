// The minutes bodies of a state and their index pages (PIPE-records-minutes steps 2 and 3, D-942
// O-Q). Discovery crawls each unit's own site (PIPE-page-selection steps 1 and 2, at most 12 pages
// a unit) for the page that names minutes and links at least two dated documents, and writes the
// bodies found to `pipeline-state/records/minutes-bodies/<ST>.json`. The daily check keeps per body
// the index page's validators and text hash and the documents seen, in
// `pipeline-state/records/minutes-index/<ST>.ndjson.gz`; no person's name is kept in either.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { registrableDomain } from '../crawlers/discover.ts';
import { RECORDS_PREFIXES } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  AGENDA_KEYWORDS,
  MINUTES_BODY_TYPES,
  MINUTES_DISCOVERY_PAGES,
  MINUTES_KEYWORDS,
  isMinutesDeniedHost,
} from './minutes-policy.ts';
import { isoDate, linkDate } from './minutes-validity.ts';
import { BodyKeySchema } from './rows.ts';

const STATE = /^[A-Z]{2}$/;
const JURISDICTION_KEY = z.string().min(1).max(600);
const HOST = z
  .string()
  .max(253)
  .regex(/^[a-z0-9.-]+$/);
const NDJSON_GZ = 'application/gzip';

// --- the bodies file ---

/** One minutes body (DATA shape of `minutes-bodies/<ST>.json`). */
export const MinutesBodySchema = z.strictObject({
  /** `legistar:minutes-<jurisdiction slug>-<body slug>` (12a 1.3). */
  key: BodyKeySchema.refine((key) => key.startsWith('legistar:minutes-'), 'not a minutes body key'),
  jurisdiction_key: JURISDICTION_KEY,
  /** `<unit name> <body name>`. */
  name: z.string().min(1).max(300),
  office_type_ids: z.array(z.string().min(1).max(80)).min(1).max(10),
  /** The minutes index page. */
  minutes_url: SafeUrlSchema,
  /** The unit's own host (the index page's). */
  official_hosts: z.array(HOST).min(1).max(5),
  discovered_on: IsoDateSchema,
});
export type MinutesBody = z.infer<typeof MinutesBodySchema>;

/** `pipeline-state/records/minutes-bodies/<ST>.json`: the state's bodies and its discovery pass. */
export const MinutesBodiesFileSchema = z
  .strictObject({
    version: z.literal(1),
    state: z.string().regex(STATE),
    /** The day the state's last discovery pass completed; null before the first. */
    completed_on: IsoDateSchema.nullable(),
    /** The pass under way: the day it began and the jurisdictions it has crawled; null between passes. */
    pass: z
      .strictObject({
        started_on: IsoDateSchema,
        tried: z.array(JURISDICTION_KEY).max(200_000),
      })
      .nullable(),
    bodies: z.array(MinutesBodySchema).max(50_000),
  })
  .refine(
    (file) => file.bodies.every((body, i, all) => i === 0 || (all[i - 1]?.key ?? '') < body.key),
    { path: ['bodies'], message: 'bodies sorted by key, each once' },
  );
export type MinutesBodiesFile = z.infer<typeof MinutesBodiesFileSchema>;

export function minutesBodiesKey(state: string): string {
  if (!STATE.test(state)) throw new RangeError('not a state code');
  return `${RECORDS_PREFIXES.state}minutes-bodies/${state}.json`;
}

export function emptyBodiesFile(state: string): MinutesBodiesFile {
  return { version: 1, state, completed_on: null, pass: null, bodies: [] };
}

/** The state's bodies file; null when absent. */
export async function readMinutesBodies(
  bucket: DataBucket,
  state: string,
): Promise<MinutesBodiesFile | null> {
  return bucket.getJson(minutesBodiesKey(state), MinutesBodiesFileSchema);
}

// --- the index state ---

export const MinutesDocumentSchema = z.strictObject({
  url: SafeUrlSchema,
  /** The date the link names. */
  date: IsoDateSchema,
  /** `text`: read, its units' hashes listed; `scanned`: a PDF with no text layer (V6); `ocr_suspect`: a scrambled layer (V6); `unreadable`: neither HTML nor a readable PDF. */
  status: z.enum(['text', 'scanned', 'ocr_suspect', 'unreadable']),
  /** The text units of a `text` document, in order (PIPE-text-extract step 6). */
  text_sha256: z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(20),
  fetched_on: IsoDateSchema,
});
export type MinutesDocument = z.infer<typeof MinutesDocumentSchema>;

/** One body's line of `minutes-index/<ST>.ndjson.gz`. */
export const MinutesIndexRowSchema = z.strictObject({
  body_key: BodyKeySchema,
  index_url: SafeUrlSchema,
  etag: z.string().max(500).nullable(),
  last_modified: z.string().max(100).nullable(),
  /** The hash of the index page's extracted text at its last change. */
  text_sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  last_checked_on: IsoDateSchema.nullable(),
  last_ok_on: IsoDateSchema.nullable(),
  /** Failed daily checks running; three fail the body. */
  failures: z.int().min(0),
  /** How the host refused the fetcher (a challenge, a block), recorded for OI-local-fetches; null when it did not. */
  refused: z
    .enum(['challenge', 'blocked_host', 'needs_browser', 'local_only', 'terms_unread'])
    .nullable(),
  last_agenda_on: IsoDateSchema.nullable(),
  /** The day the host's stated terms were read, null when not read; robots.txt is read by the fetcher. */
  terms_read_on: IsoDateSchema.nullable(),
  documents: z.array(MinutesDocumentSchema).max(2000),
});
export type MinutesIndexRow = z.infer<typeof MinutesIndexRowSchema>;

export function minutesIndexKey(state: string): string {
  if (!STATE.test(state)) throw new RangeError('not a state code');
  return `${RECORDS_PREFIXES.state}minutes-index/${state}.ndjson.gz`;
}

/** The state's index rows by body key; empty when absent. */
export async function readMinutesIndex(
  bucket: DataBucket,
  state: string,
): Promise<Map<string, MinutesIndexRow>> {
  const out = new Map<string, MinutesIndexRow>();
  const found = await bucket.getStream(minutesIndexKey(state));
  if (found === null) return out;
  for await (const row of readNdjsonGz(found.body, MinutesIndexRowSchema)) {
    out.set(row.body_key, row);
  }
  return out;
}

export async function writeMinutesIndex(
  bucket: DataBucket,
  state: string,
  rows: Iterable<MinutesIndexRow>,
): Promise<void> {
  const sorted = [...rows]
    .map((row) => MinutesIndexRowSchema.parse(row))
    .sort((a, b) => (a.body_key < b.body_key ? -1 : a.body_key > b.body_key ? 1 : 0));
  await bucket.putBytes(minutesIndexKey(state), encodeNdjsonGz(sorted), NDJSON_GZ);
}

/** A body's first index row: nothing checked yet. */
export function newIndexRow(body: MinutesBody): MinutesIndexRow {
  return {
    body_key: body.key,
    index_url: body.minutes_url,
    etag: null,
    last_modified: null,
    text_sha256: null,
    last_checked_on: null,
    last_ok_on: null,
    failures: 0,
    refused: null,
    last_agenda_on: null,
    terms_read_on: null,
    documents: [],
  };
}

// --- links ---

export type PageLink = { readonly url: string; readonly anchor: string };

/** Every `a[href]` of a page as an https URL without its fragment, any host, unique, anchor on one line. */
export function pageLinks(html: string, pageUrl: string): PageLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const links: PageLink[] = [];
  $('a[href]').each((_, element) => {
    const href = $(element).attr('href');
    if (href === undefined) return;
    let url: URL;
    try {
      url = new URL(href.trim(), pageUrl);
    } catch {
      return;
    }
    if (url.protocol === 'http:') url.protocol = 'https:';
    if (url.protocol !== 'https:') return;
    url.hash = '';
    const out = url.href;
    if (seen.has(out) || !SafeUrlSchema.safeParse(out).success) return;
    seen.add(out);
    const anchor = $(element).text().replace(/\s+/g, ' ').trim().slice(0, 300);
    links.push({ url: out, anchor });
  });
  return links;
}

/** The page's `<title>` on one line, or null. */
function titleOf(html: string): string | null {
  const title = load(html)('title').first().text().replace(/\s+/g, ' ').trim();
  return title === '' ? null : title;
}

function pathOf(url: string): string {
  try {
    const parsed = new URL(url);
    return decodeURIComponent(`${parsed.pathname}${parsed.search}`);
  } catch {
    return url;
  }
}

/** The date a link names in its anchor, else in its URL; null when neither names one. */
export function linkDateOf(link: PageLink): string | null {
  return linkDate(link.anchor) ?? linkDate(pathOf(link.url));
}

export type IndexLinks = {
  /** The minutes documents dated in the window, on the index page's site, newest first. */
  readonly documents: readonly { readonly url: string; readonly date: string }[];
  /** The newest agenda date the page links, or null. */
  readonly lastAgendaOn: string | null;
  readonly forbiddenPlatform: number;
  readonly offSite: number;
};

/**
 * The links of an index page (step 3): a link to a denied platform is counted and never followed;
 * a dated link whose anchor or URL names an agenda and not minutes only gives the newest agenda
 * date; a dated link whose anchor or URL names minutes, dated in [windowFrom, today] and on the
 * index page's registrable domain, is a minutes document.
 */
export function classifyIndexLinks(
  links: readonly PageLink[],
  indexUrl: string,
  window: { readonly from: string; readonly today: string },
): IndexLinks {
  const site = registrableDomain(new URL(indexUrl).hostname);
  const documents = new Map<string, string>();
  let lastAgendaOn: string | null = null;
  let forbiddenPlatform = 0;
  let offSite = 0;
  for (const link of links) {
    const host = new URL(link.url).hostname;
    if (isMinutesDeniedHost(host)) {
      forbiddenPlatform += 1;
      continue;
    }
    const date = linkDateOf(link);
    if (date === null) continue;
    const path = pathOf(link.url);
    const minutes = MINUTES_KEYWORDS.test(link.anchor) || MINUTES_KEYWORDS.test(path);
    const agenda = !minutes && (AGENDA_KEYWORDS.test(link.anchor) || AGENDA_KEYWORDS.test(path));
    if (agenda) {
      if (date <= window.today && (lastAgendaOn === null || date > lastAgendaOn))
        lastAgendaOn = date;
      continue;
    }
    if (!minutes || date < window.from || date > window.today) continue;
    if (registrableDomain(host) !== site) {
      offSite += 1;
      continue;
    }
    if (!documents.has(link.url)) documents.set(link.url, date);
  }
  return {
    documents: [...documents.entries()]
      .map(([url, date]) => ({ url, date }))
      .sort((a, b) => (a.date === b.date ? (a.url < b.url ? -1 : 1) : a.date > b.date ? -1 : 1)),
    lastAgendaOn,
    forbiddenPlatform,
    offSite,
  };
}

// --- discovery ---

/** A unit discovery may crawl: a government of the state with a validated website and seats the app holds. */
export type MinutesUnit = {
  readonly key: string;
  readonly name: string;
  readonly population: number | null;
  readonly website: string;
  /** The office types of MINUTES_BODY_TYPES with a current holder in the unit. */
  readonly officeTypeIds: readonly string[];
};

const HTML_TYPE = /^(text\/html|application\/xhtml\+xml)\b/i;

/** The HTML of an `ok` result from the cache, or null for any other body. */
export async function htmlOf(ctx: RunContext, result: FetchResult): Promise<string | null> {
  if (result.kind !== 'ok') return null;
  if (result.contentType === null || !HTML_TYPE.test(result.contentType.trim())) return null;
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  return bytes === null ? null : decodeHtml(bytes, result.contentType);
}

/** True when a result is the host refusing the fetcher (a challenge or a block), not a passing error. */
export function refusalOf(result: FetchResult): MinutesIndexRow['refused'] {
  if (result.kind === 'challenge') return 'challenge';
  if (result.kind !== 'disallowed') return null;
  switch (result.reason) {
    case 'blocked_host':
    case 'needs_browser':
    case 'local_only':
    case 'terms_unread':
      return result.reason;
    case 'daily_cap':
    case 'retry_later':
    case 'host_cap':
    case 'election_night':
    case 'election_night_pace':
    case 'not_https':
      return null;
  }
}

/** A link's place in the crawl: minutes words first, then meeting words, then the rest. */
function linkRank(link: PageLink): number {
  const words = `${link.anchor} ${pathOf(link.url)}`;
  if (MINUTES_KEYWORDS.test(words)) return 0;
  if (
    /\b(meetings?|agendas?|council|board|commission|clerk|government|documents?)\b/i.test(words)
  ) {
    return 1;
  }
  return 2;
}

function looksLikeDocument(url: string): boolean {
  return /\.(pdf|docx?|xlsx?|zip)$/i.test(new URL(url).pathname);
}

export type UnitCrawl = {
  readonly index: { readonly url: string; readonly host: string } | null;
  readonly pages: number;
  readonly forbiddenPlatform: number;
  readonly refused: boolean;
};

/**
 * One unit's site (steps 1 and 2 of PIPE-page-selection): the home page, then same-site links to
 * depth 2, minutes words first, at most MINUTES_DISCOVERY_PAGES requests. The index is the first
 * page whose URL, anchor or title names minutes and that links at least two dated documents. A
 * denied host is never requested; a refusal of the home page ends the unit.
 */
export async function crawlUnit(
  ctx: RunContext,
  unit: MinutesUnit,
  state: string,
): Promise<UnitCrawl> {
  const home = new URL(unit.website);
  if (home.protocol === 'http:') home.protocol = 'https:';
  const site = registrableDomain(home.hostname);
  const pending: { link: PageLink; depth: number }[] = [
    { link: { url: home.href, anchor: '' }, depth: 0 },
  ];
  const seen = new Set<string>([home.href]);
  let pages = 0;
  let forbiddenPlatform = 0;
  while (pending.length > 0 && pages < MINUTES_DISCOVERY_PAGES) {
    pending.sort((a, b) => linkRank(a.link) - linkRank(b.link) || a.depth - b.depth);
    const next = pending.shift();
    if (next === undefined) break;
    const host = new URL(next.link.url).hostname;
    if (isMinutesDeniedHost(host)) {
      forbiddenPlatform += 1;
      continue;
    }
    pages += 1;
    let result: FetchResult;
    try {
      result = await ctx.fetcher.fetch({ url: next.link.url, class: 'crawl', state });
    } catch (error) {
      // The fetcher also checks registered restrictions, paths and redirects.
      // Respect its refusal without abandoning discovery for unrelated towns.
      if (!(error instanceof ForbiddenHostError)) throw error;
      forbiddenPlatform += 1;
      if (next.depth === 0) return { index: null, pages, forbiddenPlatform, refused: true };
      continue;
    }
    if (next.depth === 0 && result.kind !== 'ok' && result.kind !== 'not_modified') {
      return { index: null, pages, forbiddenPlatform, refused: refusalOf(result) !== null };
    }
    const html = await htmlOf(ctx, result);
    if (html === null) continue;
    const links = pageLinks(html, next.link.url);
    forbiddenPlatform += links.filter((link) =>
      isMinutesDeniedHost(new URL(link.url).hostname),
    ).length;
    const named =
      MINUTES_KEYWORDS.test(pathOf(next.link.url)) ||
      MINUTES_KEYWORDS.test(next.link.anchor) ||
      MINUTES_KEYWORDS.test(titleOf(html) ?? '');
    const dated = links.filter(
      (link) => !isMinutesDeniedHost(new URL(link.url).hostname) && linkDateOf(link) !== null,
    );
    if (named && dated.length >= 2) {
      const finalUrl = result.kind === 'ok' ? result.finalUrl : next.link.url;
      return {
        index: { url: finalUrl, host: new URL(finalUrl).hostname.toLowerCase() },
        pages,
        forbiddenPlatform,
        refused: false,
      };
    }
    if (next.depth >= 2) continue;
    for (const link of links) {
      if (seen.has(link.url)) continue;
      const linkHost = new URL(link.url).hostname;
      if (registrableDomain(linkHost) !== site || looksLikeDocument(link.url)) continue;
      seen.add(link.url);
      pending.push({ link, depth: next.depth + 1 });
    }
  }
  return { index: null, pages, forbiddenPlatform, refused: false };
}

/** Lower-case words joined by hyphens: accents removed, `&` as `and`, other punctuation dropped. */
export function minutesSlug(value: string, max = 60): string {
  const words = value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((word) => word !== '');
  let out = '';
  for (const word of words) {
    const next = out === '' ? word : `${out}-${word}`;
    if (next.length > max) break;
    out = next;
  }
  return out;
}

/** The body's key and name for a unit: `legistar:minutes-<unit>-<st>-<body slug>`. */
export function minutesBodyIdentity(
  unit: MinutesUnit,
  state: string,
  taken: ReadonlySet<string>,
): { key: string; name: string } {
  const type = MINUTES_BODY_TYPES[unit.officeTypeIds[0] ?? ''] ?? {
    name: 'Governing Body',
    slug: 'governing-body',
  };
  const prefix = 'legistar:minutes-';
  const limit = BodyKeySchema.maxLength ?? 80;
  const name = `${unit.name} ${type.name}`;
  const slug = minutesSlug(unit.name) || 'unit';
  const base = `${prefix}${slug}-${state.toLowerCase()}`;
  const plain = `${base}-${type.slug}`;
  // Preserve both existing key formats wherever they fit, including the numeric tie-breaker.
  if (plain.length <= limit && !taken.has(plain)) return { key: plain, name };
  const digits = unit.key.replace(/[^0-9]/g, '').slice(-10) || 'x';
  const numbered = `${base}-${digits}-${type.slug}`;
  if (numbered.length <= limit && !taken.has(numbered)) return { key: numbered, name };

  // Reserve the state and body suffix before shortening the readable part. Two jurisdictions
  // may share the same leading words and even the same last ten digits.
  const id = createHash('sha256').update(unit.key).digest('hex').slice(0, 12);
  for (let attempt = 0; ; attempt += 1) {
    const tag = attempt === 0 ? id : `${id}-${String(attempt)}`;
    const suffix = `-${state.toLowerCase()}-${tag}-${type.slug}`;
    const stem = minutesSlug(unit.name, limit - prefix.length - suffix.length) || 'unit';
    const key = `${prefix}${stem}${suffix}`;
    if (!taken.has(key)) return { key, name };
  }
}

export type DiscoveryResult = {
  readonly state: string;
  readonly crawled: number;
  readonly found: number;
  readonly pages: number;
  readonly forbiddenPlatform: number;
  readonly refused: number;
  readonly completed: boolean;
  readonly file: MinutesBodiesFile;
};

/**
 * `records-minutes --discover` for one state (step 2): the pass's next units, largest first, at
 * most `maxUnits`; each unit's index, when found, becomes or refreshes its body (a unit already
 * present keeps its key). The pass completes when every unit is tried. The file is written unless
 * the bucket is a dry run.
 */
export async function discoverMinutesBodies(
  ctx: RunContext,
  state: string,
  maxUnits: number,
  units: readonly MinutesUnit[],
): Promise<DiscoveryResult> {
  const previous = (await readMinutesBodies(ctx.bucket, state)) ?? emptyBodiesFile(state);
  const pass = previous.pass ?? { started_on: ctx.today, tried: [] };
  const tried = new Set(pass.tried);
  const todo = units.filter((unit) => !tried.has(unit.key)).slice(0, Math.max(0, maxUnits));
  const bodies = new Map(previous.bodies.map((body) => [body.jurisdiction_key, body]));
  const taken = new Set(previous.bodies.map((body) => body.key));
  let found = 0;
  let pages = 0;
  let forbiddenPlatform = 0;
  let refused = 0;
  for (const unit of todo) {
    const crawl = await crawlUnit(ctx, unit, state);
    tried.add(unit.key);
    pages += crawl.pages;
    forbiddenPlatform += crawl.forbiddenPlatform;
    if (crawl.refused) refused += 1;
    if (crawl.index === null) continue;
    found += 1;
    const had = bodies.get(unit.key);
    const identity = had ?? minutesBodyIdentity(unit, state, taken);
    taken.add(identity.key);
    bodies.set(
      unit.key,
      MinutesBodySchema.parse({
        key: identity.key,
        jurisdiction_key: unit.key,
        name: identity.name,
        office_type_ids: [...unit.officeTypeIds],
        minutes_url: crawl.index.url,
        official_hosts: [crawl.index.host],
        discovered_on: ctx.today,
      }),
    );
  }
  const completed = units.every((unit) => tried.has(unit.key));
  const file = MinutesBodiesFileSchema.parse({
    version: 1,
    state,
    completed_on: completed ? ctx.today : previous.completed_on,
    pass: completed ? null : { started_on: pass.started_on, tried: [...tried].sort() },
    bodies: [...bodies.values()].sort((a, b) => (a.key < b.key ? -1 : 1)),
  });
  if (!ctx.bucket.dryRun) {
    await ctx.bucket.putJson(minutesBodiesKey(state), file, MinutesBodiesFileSchema);
  }
  ctx.log.info('minutes_discover.state', {
    state,
    units: units.length,
    crawled: todo.length,
    found,
    pages,
    forbiddenPlatform,
    refused,
    completed,
  });
  return { state, crawled: todo.length, found, pages, forbiddenPlatform, refused, completed, file };
}

/** One externally indexed governing-body minutes page used to seed `minutes-bodies/<ST>.json`. */
export type MinutesBodySeed = {
  readonly jurisdictionKey: string;
  readonly unitName: string;
  readonly state: string;
  readonly officeTypeIds: readonly string[];
  readonly minutesUrl: string;
  readonly officialHosts?: readonly string[];
  readonly bodyName?: string;
};

export type SeedBodiesResult = {
  readonly file: MinutesBodiesFile;
  readonly added: number;
  readonly updated: number;
  readonly skippedDenied: number;
  readonly skippedInvalid: number;
};

function normalizeSeedUrl(raw: string): { readonly url: string; readonly host: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol === 'http:') parsed.protocol = 'https:';
  if (parsed.protocol !== 'https:') return null;
  parsed.hash = '';
  const url = parsed.href;
  if (!SafeUrlSchema.safeParse(url).success) return null;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!HOST.safeParse(host).success) return null;
  return { url, host };
}

/**
 * Merges externally indexed governing-body minutes links into a state's `MinutesBodiesFile`.
 * Preserves existing body keys for known jurisdictions, rejects denied platform hosts and unsafe
 * URLs, and returns a schema-validated file sorted by body key.
 */
export function mergeSeededMinutesBodies(
  previous: MinutesBodiesFile,
  seeds: readonly MinutesBodySeed[],
  seededOn: string,
): SeedBodiesResult {
  if (!IsoDateSchema.safeParse(seededOn).success) {
    throw new RangeError('seededOn must be an ISO YYYY-MM-DD date');
  }
  const bodies = new Map(previous.bodies.map((body) => [body.jurisdiction_key, body]));
  const taken = new Set(previous.bodies.map((body) => body.key));
  let added = 0;
  let updated = 0;
  let skippedDenied = 0;
  let skippedInvalid = 0;

  for (const seed of seeds) {
    if (seed.state.trim().toUpperCase() !== previous.state) {
      skippedInvalid += 1;
      continue;
    }
    const jurisdictionKey = seed.jurisdictionKey.trim();
    const unitName = seed.unitName.trim();
    const officeTypeIds = seed.officeTypeIds.map((id) => id.trim()).filter((id) => id !== '');
    if (jurisdictionKey === '' || unitName === '' || officeTypeIds.length === 0) {
      skippedInvalid += 1;
      continue;
    }
    const normalized = normalizeSeedUrl(seed.minutesUrl);
    if (normalized === null) {
      skippedInvalid += 1;
      continue;
    }
    if (isMinutesDeniedHost(normalized.host)) {
      skippedDenied += 1;
      continue;
    }

    const hostSet = new Set<string>([normalized.host]);
    for (const extra of seed.officialHosts ?? []) {
      const cleanedHost = extra.trim().toLowerCase().replace(/\.$/, '');
      if (HOST.safeParse(cleanedHost).success && !isMinutesDeniedHost(cleanedHost)) {
        hostSet.add(cleanedHost);
      }
      if (hostSet.size >= 5) break;
    }

    const existing = bodies.get(jurisdictionKey);
    if (existing !== undefined) {
      for (const oldHost of existing.official_hosts) {
        if (hostSet.size >= 5) break;
        if (!isMinutesDeniedHost(oldHost)) hostSet.add(oldHost);
      }
      const mergedHosts = [...hostSet].slice(0, 5);
      const changed =
        existing.minutes_url !== normalized.url ||
        mergedHosts.length !== existing.official_hosts.length ||
        mergedHosts.some((host, idx) => existing.official_hosts[idx] !== host);
      if (!changed) continue;
      bodies.set(
        jurisdictionKey,
        MinutesBodySchema.parse({
          ...existing,
          minutes_url: normalized.url,
          official_hosts: mergedHosts,
          discovered_on: seededOn,
        }),
      );
      updated += 1;
      continue;
    }

    const unit: MinutesUnit = {
      key: jurisdictionKey,
      name: unitName,
      population: null,
      website: normalized.url,
      officeTypeIds,
    };
    const identity = minutesBodyIdentity(unit, previous.state, taken);
    taken.add(identity.key);
    const bodyName = seed.bodyName?.trim();
    bodies.set(
      jurisdictionKey,
      MinutesBodySchema.parse({
        key: identity.key,
        jurisdiction_key: jurisdictionKey,
        name: bodyName !== undefined && bodyName !== '' ? bodyName.slice(0, 300) : identity.name,
        office_type_ids: officeTypeIds.slice(0, 10),
        minutes_url: normalized.url,
        official_hosts: [...hostSet].slice(0, 5),
        discovered_on: seededOn,
      }),
    );
    added += 1;
  }

  const file = MinutesBodiesFileSchema.parse({
    ...previous,
    bodies: [...bodies.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
  });
  return { file, added, updated, skippedDenied, skippedInvalid };
}

/**
 * Seeds a state's `minutes-bodies/<ST>.json` from an external governing-body minutes index.
 * Writes the merged file to the bucket unless `ctx.bucket.dryRun` is true.
 */
export async function seedMinutesBodies(
  ctx: RunContext,
  state: string,
  seeds: readonly MinutesBodySeed[],
): Promise<SeedBodiesResult> {
  const previous = (await readMinutesBodies(ctx.bucket, state)) ?? emptyBodiesFile(state);
  const result = mergeSeededMinutesBodies(previous, seeds, ctx.today);
  if (!ctx.bucket.dryRun && (result.added > 0 || result.updated > 0)) {
    await ctx.bucket.putJson(minutesBodiesKey(state), result.file, MinutesBodiesFileSchema);
  }
  ctx.log.info('minutes_seed.state', {
    state,
    seeds: seeds.length,
    added: result.added,
    updated: result.updated,
    skippedDenied: result.skippedDenied,
    skippedInvalid: result.skippedInvalid,
  });
  return result;
}

// --- January Organization-Meeting Round (NY towns, PA townships, NJ, OH) ---

/** States covered by the January organizational-meeting minutes round. */
export const JANUARY_ORG_STATES: ReadonlySet<string> = new Set(['NY', 'NJ', 'PA', 'OH']);

/** Keywords identifying January organizational/reorganizational meetings and oaths of office. */
export const JANUARY_ORG_KEYWORDS =
  /\b(?:re-?organi[sz]ation(?:al)?|organi[sz]ation(?:al)?|oath(?:\s+of\s+office)?)\b/iu;

const CIVICPLUS_MINUTES_PATH_RE = /\/AgendaCenter\/ViewFile\/Minutes\//iu;
const CIVICPLUS_AGENDA_PATH_RE = /\/AgendaCenter\/ViewFile\/Agenda\//iu;
const WP_UPLOADS_MONTH_RE = /\/wp-content\/uploads\/(20\d{2})\/(0[1-3])\//iu;
const COMPACT_US_DATE_RE = /(?<![0-9])(0?[1-9]|1[0-2])([0-2]\d|3[01])((?:19|20)\d{2})(?![0-9])/u;

export type JanuaryOrgRoundWindow = {
  readonly year: number;
  readonly firstLookOn: string;
  readonly lastLookOn: string;
  readonly meetingFrom: string;
  readonly meetingTo: string;
};

/**
 * Computes the annual January organizational-meeting look window for `year`:
 * first look on 18 January (two weeks after early-January meetings), then weekly through 31 March,
 * targeting meetings dated 1 January through 31 January of `year`.
 */
export function januaryOrgRoundWindow(year: number): JanuaryOrgRoundWindow {
  if (!Number.isInteger(year) || year < 2000 || year > 2099) {
    throw new RangeError(`Invalid year for januaryOrgRoundWindow: ${String(year)}`);
  }
  const y = String(year);
  return {
    year,
    firstLookOn: `${y}-01-18`,
    lastLookOn: `${y}-03-31`,
    meetingFrom: `${y}-01-01`,
    meetingTo: `${y}-01-31`,
  };
}

/** True when `today` (`YYYY-MM-DD`) falls inside that year's 18 January – 31 March look window. */
export function isJanuaryOrgRoundDate(today: string): boolean {
  if (!IsoDateSchema.safeParse(today).success) return false;
  const year = Number(today.slice(0, 4));
  const win = januaryOrgRoundWindow(year);
  return today >= win.firstLookOn && today <= win.lastLookOn;
}

export type JanuaryOrgEligibilityUnit = {
  readonly state: string;
  readonly name: string;
  readonly kind: string;
  readonly website: string | null;
};

/**
 * Determines whether a local government belongs in the January organizational-meeting round for
 * `year`:
 * - Requires an official website and state in `{NY, NJ, PA, OH}`.
 * - Pennsylvania boroughs and cities organize only in even-numbered years (8 Pa.C.S. § 1001), so
 *   they are excluded in odd years (such as 2027) and included in even years (2026, 2028).
 * - New York targets towns only (excluding villages and cities).
 * - New Jersey and Ohio include municipal and township governments.
 */
export function isEligibleForJanuaryOrgRound(
  unit: JanuaryOrgEligibilityUnit,
  year: number,
): boolean {
  const st = unit.state.trim().toUpperCase();
  if (!JANUARY_ORG_STATES.has(st)) return false;
  if (unit.website === null || unit.website.trim() === '') return false;

  const kind = unit.kind.trim().toLowerCase();
  const nameLower = unit.name.trim().toLowerCase();

  if (st === 'PA') {
    const isBoroughOrCity =
      kind === 'borough' || kind === 'city' || /\b(?:borough|city)$/u.test(nameLower);
    if (isBoroughOrCity && year % 2 !== 0) return false;
    return kind === 'township' || kind === 'borough' || kind === 'city';
  }

  if (st === 'NY') {
    const isVillageOrCity =
      kind === 'village' || kind === 'city' || /\b(?:village|city)$/u.test(nameLower);
    if (isVillageOrCity) return false;
    return kind === 'township' || kind === 'town' || /\btown$/u.test(nameLower);
  }

  return (
    kind === 'township' ||
    kind === 'town' ||
    kind === 'city' ||
    kind === 'village' ||
    kind === 'borough'
  );
}

export type JanuaryOrgProbeUrls = {
  readonly civicPlusSearchUrl: string;
  readonly wordPressUploadUrls: readonly string[];
};

/**
 * Builds the two standard discovery probe URLs for a town's site in `year`:
 * 1. CivicPlus AgendaCenter date-range search (`01/01/<year>` to `01/31/<year>`).
 * 2. WordPress upload directories for January through March (`/wp-content/uploads/<year>/01..03/`),
 *    covering the 2-to-8-week lag between January meetings and posted minutes.
 */
export function buildJanuaryOrgProbeUrls(
  website: string,
  year: number,
): JanuaryOrgProbeUrls | null {
  let parsed: URL;
  try {
    parsed = new URL(website.trim());
  } catch {
    return null;
  }
  if (parsed.protocol === 'http:') parsed.protocol = 'https:';
  if (parsed.protocol !== 'https:') return null;
  if (isMinutesDeniedHost(parsed.hostname)) return null;

  const origin = parsed.origin;
  const y = String(year);
  const civicPlusSearchUrl = `${origin}/AgendaCenter/Search/?term=&CIDs=all,&startDate=01/01/${y}&endDate=01/31/${y}&dateRange=&dateSelector=`;
  const wordPressUploadUrls = [
    `${origin}/wp-content/uploads/${y}/01/`,
    `${origin}/wp-content/uploads/${y}/02/`,
    `${origin}/wp-content/uploads/${y}/03/`,
  ];
  return { civicPlusSearchUrl, wordPressUploadUrls };
}

/**
 * Strictly extracts a January date in `year` (`YYYY-01-01` .. `YYYY-01-31`) from a link anchor or
 * URL path. Rejects ambiguous or non-January dates such as `11-19-2026` (which a loose `1-19-2026`
 * regex would misread as January), while recognizing CivicPlus compact `MMDDYYYY` file keys such
 * as `/AgendaCenter/ViewFile/Minutes/_01052026-409`.
 */
export function extractStrictJanuaryDate(value: string, year: number): string | null {
  const fromLink = linkDate(value);
  if (fromLink !== null) {
    const win = januaryOrgRoundWindow(year);
    return fromLink >= win.meetingFrom && fromLink <= win.meetingTo ? fromLink : null;
  }

  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    // Keep raw string when escape sequence is malformed.
  }

  const compactUs = COMPACT_US_DATE_RE.exec(decoded);
  if (compactUs !== null) {
    const parsed = isoDate(Number(compactUs[3]), Number(compactUs[1]), Number(compactUs[2]));
    if (parsed !== null) {
      const win = januaryOrgRoundWindow(year);
      return parsed >= win.meetingFrom && parsed <= win.meetingTo ? parsed : null;
    }
  }

  return null;
}

/** Days elapsed between a meeting date and the date its minutes/agenda appeared (`>= 0` or null). */
export function publicationLagDays(meetingDate: string, appearedOn: string): number | null {
  if (
    !IsoDateSchema.safeParse(meetingDate).success ||
    !IsoDateSchema.safeParse(appearedOn).success
  ) {
    return null;
  }
  const diff = Math.round(
    (Date.parse(`${appearedOn}T00:00:00Z`) - Date.parse(`${meetingDate}T00:00:00Z`)) / 86_400_000,
  );
  return diff >= 0 ? diff : null;
}

export type JanuaryOrgLinkMatch = {
  readonly url: string;
  readonly anchor: string;
  readonly meetingDate: string;
  readonly kind: 'minutes' | 'agenda';
  readonly isOrganizational: boolean;
  readonly addressRule: 'civicplus' | 'wordpress' | 'other';
  /** Number of days after `meetingDate` when this paper appeared (when `seenOn` is given). */
  readonly publicationLagDays: number | null;
};

export type JanuaryOrgClassification = {
  /** January minutes documents eligible for roll-call attendance extraction (never agendas). */
  readonly minutesDocuments: readonly JanuaryOrgLinkMatch[];
  /** January agenda links recorded as signals only (never seat people). */
  readonly agendaSignals: readonly JanuaryOrgLinkMatch[];
  readonly skippedNonJanuary: number;
  readonly skippedDeniedHost: number;
  readonly skippedOffSite: number;
};

/**
 * Classifies links discovered on a town's site or CivicPlus/WordPress probe page for the January
 * organizational-meeting round. Separates minutes (which feed attendance extraction) from agendas
 * (signal only), strictly verifies January meeting dates in `year`, tracks WordPress Jan–Mar upload
 * folders and CivicPlus `/AgendaCenter/ViewFile/Minutes/` links, and computes `publicationLagDays`.
 */
export function classifyJanuaryOrgLinks(
  links: readonly PageLink[],
  indexUrl: string,
  year: number,
  seenOn?: string,
): JanuaryOrgClassification {
  const site = registrableDomain(new URL(indexUrl).hostname);
  const minutesMap = new Map<string, JanuaryOrgLinkMatch>();
  const agendaMap = new Map<string, JanuaryOrgLinkMatch>();
  let skippedNonJanuary = 0;
  let skippedDeniedHost = 0;
  let skippedOffSite = 0;

  for (const link of links) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(link.url);
    } catch {
      continue;
    }
    const host = parsedUrl.hostname;
    if (isMinutesDeniedHost(host)) {
      skippedDeniedHost += 1;
      continue;
    }
    if (registrableDomain(host) !== site) {
      skippedOffSite += 1;
      continue;
    }

    const path = pathOf(link.url);
    const combinedText = `${link.anchor} ${path}`;
    const meetingDate =
      extractStrictJanuaryDate(link.anchor, year) ?? extractStrictJanuaryDate(path, year);
    if (meetingDate === null) {
      skippedNonJanuary += 1;
      continue;
    }

    const isCivicPlusMinutes = CIVICPLUS_MINUTES_PATH_RE.test(path);
    const isCivicPlusAgenda = CIVICPLUS_AGENDA_PATH_RE.test(path);
    const wpMatch = WP_UPLOADS_MONTH_RE.exec(path);
    const isWordPressWindow = wpMatch !== null && Number(wpMatch[1]) === year;
    const isOrganizational = JANUARY_ORG_KEYWORDS.test(combinedText);

    const isMinutes =
      isCivicPlusMinutes ||
      (!isCivicPlusAgenda && (MINUTES_KEYWORDS.test(link.anchor) || MINUTES_KEYWORDS.test(path)));
    const isAgenda =
      !isMinutes &&
      (isCivicPlusAgenda || AGENDA_KEYWORDS.test(link.anchor) || AGENDA_KEYWORDS.test(path));

    if (!isMinutes && !isAgenda) continue;

    const addressRule: JanuaryOrgLinkMatch['addressRule'] =
      isCivicPlusMinutes || isCivicPlusAgenda
        ? 'civicplus'
        : isWordPressWindow
          ? 'wordpress'
          : 'other';
    const lag = seenOn !== undefined ? publicationLagDays(meetingDate, seenOn) : null;

    const match: JanuaryOrgLinkMatch = {
      url: link.url,
      anchor: link.anchor,
      meetingDate,
      kind: isMinutes ? 'minutes' : 'agenda',
      isOrganizational,
      addressRule,
      publicationLagDays: lag,
    };

    if (isMinutes) {
      if (!minutesMap.has(link.url)) minutesMap.set(link.url, match);
    } else if (!agendaMap.has(link.url)) {
      agendaMap.set(link.url, match);
    }
  }

  const sortMatches = (items: Iterable<JanuaryOrgLinkMatch>): JanuaryOrgLinkMatch[] =>
    [...items].sort((a, b) => {
      if (a.isOrganizational !== b.isOrganizational) return a.isOrganizational ? -1 : 1;
      if (a.meetingDate !== b.meetingDate) return a.meetingDate > b.meetingDate ? -1 : 1;
      return a.url < b.url ? -1 : a.url > b.url ? 1 : 0;
    });

  return {
    minutesDocuments: sortMatches(minutesMap.values()),
    agendaSignals: sortMatches(agendaMap.values()),
    skippedNonJanuary,
    skippedDeniedHost,
    skippedOffSite,
  };
}

/**
 * Logs January organizational-meeting discovery metrics for one unit, explicitly recording how
 * many days after each meeting a paper appeared (`publicationLagDays`), without logging any
 * personal names or contact details.
 */
export function logJanuaryOrgDiscovery(
  ctx: Pick<RunContext, 'log' | 'today'>,
  input: {
    readonly state: string;
    readonly jurisdictionKey: string;
    readonly year: number;
    readonly classification: JanuaryOrgClassification;
  },
): void {
  const lags = input.classification.minutesDocuments
    .map((doc) => doc.publicationLagDays)
    .filter((days): days is number => days !== null);
  const minLagDays = lags.length > 0 ? Math.min(...lags) : null;
  const maxLagDays = lags.length > 0 ? Math.max(...lags) : null;

  ctx.log.info('minutes_january_org.discovered', {
    state: input.state,
    jurisdictionKey: input.jurisdictionKey,
    year: input.year,
    seenOn: ctx.today,
    minutesCount: input.classification.minutesDocuments.length,
    organizationalMinutesCount: input.classification.minutesDocuments.filter(
      (d) => d.isOrganizational,
    ).length,
    agendaSignalCount: input.classification.agendaSignals.length,
    publicationLagDays: lags,
    minPublicationLagDays: minLagDays,
    maxPublicationLagDays: maxLagDays,
  });
}
