// Clarity ENR and Enhanced Voting archive discovery (PIPE-results-state, D-1016 ruling 2): reads
// each election office of data/crawl-registries/election-authorities.yaml (its site and its
// watched pages, then its in-bounds results and archive links to depth 2) through the fetcher, and
// keeps every link to a Clarity or Enhanced Voting election site with the date and kind the page
// gives it. An entry names the official page it was found on. A link whose page gives a year or no
// date is dated only from the site's own data (a Clarity site's detail export, an Enhanced Voting
// site's election answer), never by guess; one still undated is listed. The hosts' own indexes are
// never read (D-331 rule 2).
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { load } from 'cheerio';
import { IsoDateSchema, SafeUrlSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { inBounds, isSignInUrl, siteBounds, withHost } from '../crawl/bounds.ts';
import type { SiteBounds } from '../crawl/bounds.ts';
import {
  CrawlRegistryFileSchema,
  REGISTRY_FILES,
  crawlRegistriesDir,
} from '../crawl/registry-schema.ts';
import type { CrawlRegistryEntry } from '../crawl/registry-schema.ts';
import { fetchPage, looksLikePdf, refusalOf, refusalReason } from '../crawlers/discover.ts';
import { FetchRequestError } from '../lib/fetch/errors.ts';
import { RECORD_HOST_CLASSES } from '../lib/fetch/hosts.ts';
import { dataDir } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES, stateByFips } from '../lib/states.ts';
import { parseYamlWith, readYamlFile } from '../lib/yaml.ts';
import { LISTING_EDITION, readParsedListing } from './census-gus.ts';
import { DatasetFileMissingError } from './dataset.ts';
import {
  ENHANCED_VOTING_HOST,
  enhancedVotingSite,
  readEnhancedVotingElection,
} from './enhanced-voting.ts';
import {
  CLARITY_CUSTOM_HOSTS,
  CLARITY_ELECTIONS_FILE,
  CLARITY_HOST,
  DETAIL_XML,
  currentVersionUrl,
  detailXmlUrl,
  parseCurrentVersion,
} from './state-results/clarity.ts';
import { decodeText, withZip } from './state-results/read.ts';
import { ResultsFetchError, ResultsFormatError } from './state-results/types.ts';

/** The first year discovery keeps (D-1016 ruling 2). */
export const DISCOVERY_FROM_YEAR = 2018;
/** Requests per election office in one run, as the crawl's site discovery (PIPE-page-selection). */
export const MAX_REQUESTS_PER_AUTHORITY = 30;
/** Depth of the walk from an office's site and watched pages. */
export const MAX_WALK_DEPTH = 2;
/** Offices walked at once; each walk is serial, and the fetcher paces every host. */
export const DISCOVERY_CONCURRENCY = 8;
const KIND_MAX = 160;
const CONTEXT_MAX = 400;

// --- the file -------------------------------------------------------------------------------------

export type ArchiveHost = 'clarity' | 'enhanced_voting';

const CLARITY_PATH_ALIAS_STATE: Readonly<Record<string, string>> = {
  'WRC/Winnebago': 'IL',
};
/** `/<ST>/<election id>/` for a statewide Clarity site, `/<ST>/<County>/<election id>/` (or `/WRC/Winnebago/<id>/`) for a county's. */
const CLARITY_SITE_PATH = /^\/([A-Z]{2,3})\/(?:([A-Za-z][A-Za-z0-9_.'%-]{0,60})\/)?(\d{1,9})\/$/u;
/** A Clarity link's path: an empty first segment is tolerated (`//GA/...`); anything may follow the id. */
const CLARITY_LINK_PATH =
  /^\/+([A-Za-z]{2,3})\/(?:([A-Za-z][A-Za-z0-9_.'%-]{0,60})\/)?(\d{1,9})(?:\/|$)/u;

/** One archived election site, as data/clarity-elections.yaml lists it. */
export const ArchiveElectionSchema = z.strictObject({
  state: StateCodeSchema,
  county_fips: z
    .string()
    .regex(/^\d{5}$/)
    .nullable(), // null: a statewide site
  election_date: IsoDateSchema,
  /** The election's name as the page names it (`General Election`, `Special Runoff`); null when it names none. */
  kind: z.string().min(1).max(KIND_MAX).nullable().optional(),
  prefer_summary: z.boolean().optional(),
  site_url: SafeUrlSchema,
  found_on: SafeUrlSchema,
  found_on_read: IsoDateSchema,
});
export type ArchiveElection = z.infer<typeof ArchiveElectionSchema>;

/** The host an entry's site is on, or null when it is neither archive host. */
export function archiveHostOf(siteUrl: string): ArchiveHost | null {
  let host: string;
  try {
    host = new URL(siteUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host === CLARITY_HOST || CLARITY_CUSTOM_HOSTS.has(host)) return 'clarity';
  return enhancedVotingSite(siteUrl) === null ? null : 'enhanced_voting';
}

/** One election site whichever URL names it: an Enhanced Voting election is one on every host that serves it. */
export function archiveSiteKey(siteUrl: string): string {
  const site = enhancedVotingSite(siteUrl);
  return site === null ? siteUrl : `enhanced_voting:${site.key}`;
}

export const ArchiveElectionsSchema = z
  .array(ArchiveElectionSchema)
  .max(20_000)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    list.forEach((entry, index) => {
      const host = archiveHostOf(entry.site_url);
      if (host === 'clarity') {
        const url = new URL(entry.site_url);
        const path =
          url.search === '' && url.hash === '' ? CLARITY_SITE_PATH.exec(url.pathname) : null;
        const pathState =
          path === null
            ? null
            : path[1]?.length === 2
              ? path[1]
              : (CLARITY_PATH_ALIAS_STATE[`${path[1] ?? ''}/${path[2] ?? ''}`] ?? null);
        if (path === null || pathState !== entry.state) {
          ctx.addIssue({
            code: 'custom',
            path: [index, 'site_url'],
            message: 'not a Clarity election site of the state',
          });
        } else if ((path[2] === undefined) !== (entry.county_fips === null)) {
          ctx.addIssue({
            code: 'custom',
            path: [index, 'county_fips'],
            message: 'a county site has a county code and a statewide site none',
          });
        }
      } else if (host === 'enhanced_voting') {
        const site = enhancedVotingSite(entry.site_url);
        if (site === null || site.siteUrl !== entry.site_url || site.state !== entry.state) {
          ctx.addIssue({
            code: 'custom',
            path: [index, 'site_url'],
            message: 'not an Enhanced Voting election site of the state',
          });
        } else if ((site.place === null) !== (entry.county_fips === null)) {
          ctx.addIssue({
            code: 'custom',
            path: [index, 'county_fips'],
            message: 'a county site has a county code and a statewide site none',
          });
        }
      } else {
        ctx.addIssue({ code: 'custom', path: [index, 'site_url'], message: 'not an archive host' });
      }
      if (
        entry.county_fips !== null &&
        stateByFips(entry.county_fips.slice(0, 2))?.code !== entry.state
      ) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'county_fips'],
          message: 'the county code is not of the state',
        });
      }
      const key = archiveSiteKey(entry.site_url);
      if (seen.has(key)) {
        ctx.addIssue({ code: 'custom', path: [index, 'site_url'], message: 'listed twice' });
      }
      seen.add(key);
    });
  });

const FILE_HEADER = [
  '# Clarity ENR and Enhanced Voting election sites read by co-sos-results, clarity-enr and',
  '# enhanced-voting (PIPE-results-state), each found on the official page in found_on and read on',
  '# found_on_read. county_fips null: a statewide site. kind: the election as that page names it',
  '# (absent on entries listed before it was recorded; null when the page names none).',
];

/** data/clarity-elections.yaml, validated in the archive shape. */
export async function loadArchiveElections(
  dir: string = dataDir(),
): Promise<readonly ArchiveElection[]> {
  return parseYamlWith(
    await readFile(join(dir, CLARITY_ELECTIONS_FILE), 'utf8'),
    `data/${CLARITY_ELECTIONS_FILE}`,
    ArchiveElectionsSchema,
  );
}

function quoted(text: string): string {
  return `'${text.replace(/'/gu, "''")}'`;
}

/** By state, statewide sites first, then county, date and site. */
export function compareArchiveElections(a: ArchiveElection, b: ArchiveElection): number {
  return (
    a.state.localeCompare(b.state) ||
    (a.county_fips ?? '').localeCompare(b.county_fips ?? '') ||
    a.election_date.localeCompare(b.election_date) ||
    a.site_url.localeCompare(b.site_url)
  );
}

/** The file's text: the header, then each entry in file order. */
export function renderArchiveElections(entries: readonly ArchiveElection[]): string {
  const lines = [...FILE_HEADER];
  for (const entry of [...entries].sort(compareArchiveElections)) {
    lines.push(`- state: ${entry.state}`);
    lines.push(`  county_fips: ${entry.county_fips === null ? 'null' : quoted(entry.county_fips)}`);
    lines.push(`  election_date: ${entry.election_date}`);
    if (entry.kind !== undefined) {
      lines.push(`  kind: ${entry.kind === null ? 'null' : quoted(entry.kind)}`);
    }
    if (entry.prefer_summary === true) {
      lines.push('  prefer_summary: true');
    }
    lines.push(`  site_url: ${entry.site_url}`);
    lines.push(`  found_on: ${entry.found_on}`);
    lines.push(`  found_on_read: ${entry.found_on_read}`);
  }
  if (entries.length === 0) lines.push('[]');
  return `${lines.join('\n')}\n`;
}

// --- dates and kinds as a page writes them ----------------------------------------------------------

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};
const MONTH_NAME =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const DATE_PATTERNS: readonly {
  readonly pattern: RegExp;
  readonly read: (m: RegExpExecArray) => [number, number, number];
}[] = [
  {
    // November 8, 2022 · Nov. 8 2022 · November 8th, 2022
    pattern: new RegExp(
      `\\b(${MONTH_NAME})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`,
      'giu',
    ),
    read: (m) => [Number(m[3]), MONTHS[(m[1] ?? '').toLowerCase()] ?? 0, Number(m[2])],
  },
  {
    // 8 November 2022
    pattern: new RegExp(`\\b(\\d{1,2})\\s+(${MONTH_NAME})\\.?,?\\s+(\\d{4})\\b`, 'giu'),
    read: (m) => [Number(m[3]), MONTHS[(m[2] ?? '').toLowerCase()] ?? 0, Number(m[1])],
  },
  {
    // 2022-11-08
    pattern: /\b(\d{4})-(\d{2})-(\d{2})\b/gu,
    read: (m) => [Number(m[1]), Number(m[2]), Number(m[3])],
  },
  {
    // 11/8/2022 · 11-08-2022 · 11.08.2022 · 11/8/22
    pattern: /(?<![\d/.-])(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?![\d/.-])/gu,
    read: (m) => {
      const year = (m[4] ?? '').length === 2 ? 2000 + Number(m[4]) : Number(m[4]);
      return [year, Number(m[1]), Number(m[3])];
    },
  },
];

function isoDate(year: number, month: number, day: number): string | null {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1) return null;
  return date.toISOString().slice(0, 10);
}

/** Every date the text writes, with where it stands, in text order. */
function datesIn(
  text: string,
): { readonly date: string; readonly start: number; readonly end: number }[] {
  const found: { date: string; start: number; end: number }[] = [];
  for (const { pattern, read } of DATE_PATTERNS) {
    pattern.lastIndex = 0;
    for (let m = pattern.exec(text); m !== null; m = pattern.exec(text)) {
      const [year, month, day] = read(m);
      const date = isoDate(year, month, day);
      const start = m.index;
      const end = m.index + m[0].length;
      if (date !== null && !found.some((f) => start < f.end && end > f.start)) {
        found.push({ date, start, end });
      }
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/** The one date a text writes (several mentions of one date count once); null for none or several. */
export function singleDate(text: string): string | null {
  const dates = new Set(datesIn(text).map((found) => found.date));
  return dates.size === 1 ? ([...dates][0] ?? null) : null;
}

/** The one year from 1990 to 2100 a text writes (several mentions of one year count once); null for none or several. */
export function singleYear(text: string): number | null {
  const years = new Set(
    [...text.matchAll(/(?<!\d)(19[89]\d|20\d\d|2100)(?!\d)/gu)].map((m) => Number(m[1])),
  );
  return years.size === 1 ? ([...years][0] ?? null) : null;
}

/** Words that name a kind of election. */
const KIND_WORD =
  /\b(general|primary|primaries|run-?off|special|municipal|consolidated|spring|joint|recall|bond|presidential preference|non-?partisan|uniform|constitutional amendment|caucus|referendum|school|city|local option)\b/iu;
const SEGMENT_SPLIT = /\s+[-–—|:]\s+|[|•\n]+|\s*[()[\]]\s*/u;
const TRAILING_NOISE =
  /[\s,;:.-]*\b(?:(?:official|unofficial|final|certified|canvass(?:ed)?|summary|cumulative)\s+)*(?:election\s+night\s+)?results?\b.*$/iu;
const LEADING_NOISE = /^(?:(?:official|unofficial|final|certified|view|see)\s+)+/iu;

/**
 * The election's kind as the text names it: the text without its dates, split at separators, the
 * first piece that holds a word naming a kind of election, without a trailing `Results`; null when
 * no piece does or the piece is longer than an election's name.
 */
export function kindIn(text: string): string | null {
  let rest = text;
  for (const found of datesIn(text).reverse()) {
    rest = `${rest.slice(0, found.start)} ${rest.slice(found.end)}`;
  }
  for (const piece of rest.split(SEGMENT_SPLIT)) {
    if (!KIND_WORD.test(piece)) continue;
    const kind = piece
      .replace(TRAILING_NOISE, '')
      .replace(LEADING_NOISE, '')
      .replace(/\s+/gu, ' ')
      .replace(/^[\s,;:.-]+|[\s,;:.-]+$/gu, '');
    if (KIND_WORD.test(kind) && kind.length <= KIND_MAX) return kind;
  }
  return null;
}

const STATE_CODES: ReadonlySet<string> = new Set(PIPELINE_STATES.map((state) => state.code));

// --- the links of one page --------------------------------------------------------------------------

/** One link of a page to an archive site, with the date and kind the page gives it. */
export type PageArchiveLink = {
  readonly host: ArchiveHost;
  readonly siteUrl: string;
  /** The state the site's path names (Clarity's state segment, Enhanced Voting's client suffix). */
  readonly pathState: string | null;
  /** The county the path names (Clarity's county segment, Enhanced Voting's client without its state); null statewide. */
  readonly place: string | null;
  readonly electionDate: string | null;
  readonly kind: string | null;
  /** The one year the link's anchor or row writes (`2022 Special Election`); null for none or several. */
  readonly statedYear: number | null;
};

/** The archive site a link points at, or null when it points at no election site. */
export function archiveSiteOf(
  href: string,
): Pick<PageArchiveLink, 'host' | 'siteUrl' | 'pathState' | 'place'> | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (host === CLARITY_HOST) {
    const path = CLARITY_LINK_PATH.exec(url.pathname);
    if (path === null) return null;
    const state = (path[1] ?? '').toUpperCase();
    if (!STATE_CODES.has(state)) return null;
    const county = path[2] ?? null;
    return {
      host: 'clarity',
      siteUrl: `https://${CLARITY_HOST}/${state}/${county === null ? '' : `${county}/`}${path[3] ?? ''}/`,
      pathState: state,
      place: county,
    };
  }
  const site = enhancedVotingSite(url.href);
  return site === null
    ? null
    : { host: 'enhanced_voting', siteUrl: site.siteUrl, pathState: site.state, place: site.place };
}

/** Zero-width characters some pages put in their text. */
const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/gu;

function oneLine(text: string): string {
  return text.replace(ZERO_WIDTH, '').replace(/\s+/gu, ' ').trim();
}

type DomNode = {
  readonly type: string;
  readonly data?: string;
  readonly children?: readonly DomNode[];
};

/** An element's text with a space between its pieces, so `<td>May 2, 2022</td><td>Results</td>` keeps its words apart. */
function spacedText(node: DomNode | undefined): string {
  if (node === undefined) return '';
  if (node.type === 'text') return (node.data ?? '').replace(ZERO_WIDTH, '');
  if (node.type !== 'tag' && node.type !== 'root') return '';
  return (node.children ?? []).map(spacedText).join(' ');
}

const ROW_ELEMENTS = 'tr, li, p, dt, dd, h1, h2, h3, h4, h5, h6';
const HEADINGS = new Set([
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'caption',
  'summary',
  'button',
  'strong',
  'b',
]);

/**
 * Every link of the page to a Clarity or Enhanced Voting election site, once per site, with the
 * date and kind its context gives: the anchor, then the row or item that holds it, then the last
 * heading before it, then (on a page that links one site only) the page's title. The first context
 * that writes exactly one date dates the link; the kind is the first context's that names one.
 */
export function archiveLinksOnPage(html: string, pageUrl: string): readonly PageArchiveLink[] {
  const $ = load(html);
  const title = oneLine($('title').first().text() || spacedText($('h1').get(0)));
  const raw: { site: NonNullable<ReturnType<typeof archiveSiteOf>>; contexts: string[] }[] = [];
  let heading = '';
  $(`a[href], ${[...HEADINGS].join(', ')}`).each((_, element) => {
    const tag = element.tagName.toLowerCase();
    if (tag !== 'a') {
      const text = oneLine(spacedText(element));
      if (text !== '' && text.length <= CONTEXT_MAX) heading = text;
      return;
    }
    const href = $(element).attr('href');
    if (href === undefined) return;
    let absolute: string;
    try {
      absolute = new URL(href.trim(), pageUrl).href;
    } catch {
      return;
    }
    const site = archiveSiteOf(absolute);
    if (site === null) return;
    const anchor = oneLine(spacedText(element));
    const row = oneLine(spacedText($(element).closest(ROW_ELEMENTS).get(0)));
    const contexts = [anchor, row.length <= CONTEXT_MAX ? row : '', heading].filter(
      (t) => t !== '',
    );
    raw.push({ site, contexts });
  });
  const distinct = new Set(raw.map((link) => link.site.siteUrl));
  const bySite = new Map<string, PageArchiveLink>();
  for (const { site, contexts } of raw) {
    const all = distinct.size === 1 && title !== '' ? [...contexts, title] : contexts;
    let electionDate: string | null = null;
    for (const context of all) {
      electionDate = singleDate(context);
      if (electionDate !== null) break;
    }
    let kind: string | null = null;
    for (const context of all) {
      kind = kindIn(context);
      if (kind !== null) break;
    }
    let statedYear: number | null = null;
    for (const context of contexts.slice(0, 2)) {
      statedYear = singleYear(context);
      if (statedYear !== null) break;
    }
    const link: PageArchiveLink = { ...site, electionDate, kind, statedYear };
    const earlier = bySite.get(site.siteUrl);
    // A site linked twice on a page keeps its first dated link, and a kind from any of them.
    if (earlier === undefined || (earlier.electionDate === null && electionDate !== null)) {
      bySite.set(site.siteUrl, { ...link, kind: link.kind ?? earlier?.kind ?? null });
    } else if (earlier.kind === null && kind !== null && earlier.electionDate === electionDate) {
      bySite.set(site.siteUrl, { ...earlier, kind });
    }
  }
  return [...bySite.values()];
}

/** Words of a link that leads toward past results. */
const RESULTS_WORDS =
  /result|past[-_ ]?election|previous[-_ ]?election|prior[-_ ]?election|election[-_ ]?archive|archive|election[-_ ]?history|historical|canvass/iu;
const SKIPPED_FILE = /\.(?:pdf|docx?|xlsx?|csv|zip|jpe?g|png|gif|mp4|mp3)$/iu;

/** The in-bounds links of a page whose anchor or address leads toward past results, in page order. */
export function resultsLinksOnPage(
  html: string,
  pageUrl: string,
  bounds: SiteBounds,
): readonly { readonly url: string; readonly anchor: string }[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: { url: string; anchor: string }[] = [];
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
    const target = url.href;
    const anchor = oneLine($(element).text()).slice(0, 300);
    if (
      seen.has(target) ||
      !SafeUrlSchema.safeParse(target).success ||
      !inBounds(target, bounds) ||
      (RECORD_HOST_CLASSES[url.hostname.toLowerCase()] ?? 'crawl') !== 'crawl' ||
      isSignInUrl(target) ||
      SKIPPED_FILE.test(url.pathname) ||
      !(RESULTS_WORDS.test(anchor) || RESULTS_WORDS.test(decodeURIComponent(url.pathname)))
    ) {
      return;
    }
    seen.add(target);
    out.push({ url: target, anchor });
  });
  return out;
}

// --- counties -----------------------------------------------------------------------------------------

const PLACE_SUFFIX =
  /\b(?:county|parish|borough|city and borough|census area|municipality|co)\b\.?/giu;

/** A county's name for matching: lower case, `saint` as `st`, without its suffix and every non-letter. */
export function countyKey(name: string): string {
  let text = name;
  try {
    text = decodeURIComponent(name);
  } catch {
    // a name that is not percent-encoded stays as written
  }
  return text
    .toLowerCase()
    .replace(/[_.]+/gu, ' ')
    .replace(/\bsaint\b/gu, 'st')
    .replace(/\bsainte\b/gu, 'ste')
    .replace(PLACE_SUFFIX, ' ')
    .replace(/[^a-z0-9]+/gu, '');
}

export type CountyIndex = {
  /** The county's five-digit code from its name in the state; null when none or several match. */
  resolve(state: string, name: string): string | null;
};

/** An index of county names; a name two counties of one state share resolves to none. */
export function countyIndex(
  rows: Iterable<{ readonly state: string; readonly fips: string; readonly name: string }>,
): CountyIndex {
  const byKey = new Map<string, string | null>();
  for (const row of rows) {
    const key = `${row.state}:${countyKey(row.name)}`;
    const earlier = byKey.get(key);
    byKey.set(key, earlier === undefined || earlier === row.fips ? row.fips : null);
  }
  return {
    resolve(state, name) {
      return byKey.get(`${state}:${countyKey(name)}`) ?? null;
    },
  };
}

/** The county names of the Census listing (census-gus, parsed by the base load). */
export async function countyIndexFromListing(ctx: RunContext): Promise<CountyIndex> {
  const rows: { state: string; fips: string; name: string }[] = [];
  for await (const row of readParsedListing(ctx, LISTING_EDITION)) {
    if (row.fips_county === null || row.county_area_name === null) continue;
    const state = stateByFips(row.fips_state);
    if (state === null) continue;
    rows.push({
      state: state.code,
      fips: `${row.fips_state}${row.fips_county}`,
      name: row.county_area_name,
    });
  }
  return countyIndex(rows);
}

// --- a Clarity site's own date ------------------------------------------------------------------------

/** The largest Clarity detail archive read to date an election. */
export const EXPORT_MAX_BYTES = 200_000_000;
const EXPORT_HEAD_BYTES = 20_000;

/** The date a Clarity `detail.xml` gives its election (`<ElectionDate>`), as an ISO date; null when none. */
export function clarityExportDate(detailXmlHead: string): string | null {
  const match = /<ElectionDate>([^<]{1,40})<\/ElectionDate>/u.exec(detailXmlHead);
  return match === null ? null : singleDate(match[1] ?? '');
}

/** A site's own date, or why none was read: `challenge`, `disallowed:<reason>` or `error:<reason>`. */
export type SiteDate = { readonly date: string | null; readonly refused: string | null };

async function cachedBytes(
  ctx: RunContext,
  url: string,
  state: string,
): Promise<{ readonly bytes: Uint8Array | null; readonly refused: string | null }> {
  const result = await ctx.fetcher.fetch({
    url,
    class: 'adapter',
    state,
    maxBytes: EXPORT_MAX_BYTES,
  });
  switch (result.kind) {
    case 'ok':
      return { bytes: await ctx.bucket.getBytes(result.cacheKey), refused: null };
    case 'challenge':
      return { bytes: null, refused: 'challenge' };
    case 'disallowed':
      return { bytes: null, refused: `disallowed:${result.reason}` };
    case 'error':
      return { bytes: null, refused: result.status === 404 ? null : `error:${result.reason}` };
    case 'not_modified':
      return { bytes: null, refused: null };
  }
}

/**
 * The election date of a Clarity site whose page gives only a year or no date: the site's
 * published version (`current_ver.txt`), then the `ElectionDate` of its detail export, the two
 * files the Clarity reader reads. Null when either is missing or unreadable.
 */
export async function clarityDateFromExport(
  ctx: RunContext,
  siteUrl: string,
  state: string,
): Promise<SiteDate> {
  const version = await cachedBytes(ctx, currentVersionUrl(siteUrl), state);
  if (version.bytes === null) return { date: null, refused: version.refused };
  try {
    const published = parseCurrentVersion('clarity-enr', decodeText(version.bytes));
    const archive = await cachedBytes(ctx, detailXmlUrl(siteUrl, published), state);
    if (archive.bytes === null) return { date: null, refused: archive.refused };
    const bytes = archive.bytes;
    const date = await withZip('clarity-enr', bytes, async (zip) =>
      zip.names.includes(DETAIL_XML)
        ? clarityExportDate(decodeText((await zip.read(DETAIL_XML)).subarray(0, EXPORT_HEAD_BYTES)))
        : null,
    );
    return { date, refused: null };
  } catch (error) {
    if (error instanceof ResultsFormatError) return { date: null, refused: null };
    throw error;
  }
}

/** The date an Enhanced Voting site's election answer gives (`electionDate`). */
export async function enhancedVotingDate(ctx: RunContext, siteUrl: string): Promise<SiteDate> {
  const site = enhancedVotingSite(siteUrl);
  if (site === null) return { date: null, refused: null };
  try {
    return {
      date: (await readEnhancedVotingElection(ctx, site))?.electionDate ?? null,
      refused: null,
    };
  } catch (error) {
    if (error instanceof ResultsFetchError) {
      const refused = error.reason === 'challenge' ? 'challenge' : `disallowed:${error.reason}`;
      return { date: null, refused };
    }
    if (error instanceof ResultsFormatError) return { date: null, refused: null };
    throw error;
  }
}

/** A site's own date: a Clarity site's detail export, an Enhanced Voting site's election answer. */
export function siteDate(ctx: RunContext, link: FoundArchive): Promise<SiteDate> {
  return link.host === 'clarity'
    ? clarityDateFromExport(ctx, link.siteUrl, link.pathState ?? link.authorityState)
    : enhancedVotingDate(ctx, link.siteUrl);
}

/**
 * Dates the links whose pages give no full date from each site's own data (`siteDate`), once a
 * site; a site whose page states a year before `fromYear` is not asked. A date whose year is not
 * the year the page states is left undated. A site whose host refused the request is listed.
 */
export async function dateFromExports(
  ctx: RunContext,
  found: readonly FoundArchive[],
  fromYear: number,
  dateOf: (link: FoundArchive) => Promise<SiteDate> = (link) => siteDate(ctx, link),
): Promise<{
  readonly found: readonly FoundArchive[];
  readonly requested: number;
  readonly refused: readonly { readonly site_url: string; readonly reason: string }[];
}> {
  const dates = new Map<string, string | null>();
  const refused: { site_url: string; reason: string }[] = [];
  let requested = 0;
  const out: FoundArchive[] = [];
  for (const link of found) {
    if (link.electionDate !== null || (link.statedYear !== null && link.statedYear < fromYear)) {
      out.push(link);
      continue;
    }
    if (!dates.has(link.siteUrl)) {
      requested += 1;
      const answer = await dateOf(link);
      dates.set(link.siteUrl, answer.date);
      if (answer.refused !== null) refused.push({ site_url: link.siteUrl, reason: answer.refused });
    }
    const date = dates.get(link.siteUrl) ?? null;
    const agrees =
      date !== null && (link.statedYear === null || Number(date.slice(0, 4)) === link.statedYear);
    out.push(agrees ? { ...link, electionDate: date, dateFromExport: true } : link);
  }
  return { found: out, requested, refused };
}

// --- the walk ---------------------------------------------------------------------------------------

export type FoundArchive = PageArchiveLink & {
  /** True when the date is the site's own export's, the page giving a year or none. */
  readonly dateFromExport?: true;
  readonly foundOn: string;
  readonly authorityKey: string;
  readonly authorityState: string;
};

export type AuthorityWalk = {
  readonly found: readonly FoundArchive[];
  readonly requests: number;
  /** A challenge or a host blocked from this runner ended the walk: the page asked for (OI-local-fetches). */
  readonly challenged: string | null;
  /** Why the walk ended early: `challenge`, `disallowed:<reason>` or `error:<reason>`; null when it did not. */
  readonly stopped: string | null;
};

function pageScore(link: { readonly url: string; readonly anchor: string }): number {
  const text = `${link.anchor} ${link.url}`;
  return /result/iu.test(text) ? 2 : 1;
}

/**
 * Walks one election office: its site and watched pages (depth 0), then links toward past
 * results within its bounds to depth 2, at most MAX_REQUESTS_PER_AUTHORITY requests, keeping the
 * archive links of every page read. A challenge or a blocked host ends the walk (D-331).
 */
export async function walkAuthority(
  ctx: RunContext,
  authority: CrawlRegistryEntry,
): Promise<AuthorityWalk> {
  const siteHost = new URL(authority.site).hostname.toLowerCase();
  let bounds = siteBounds({ host: siteHost, pages: authority.pages });
  const seeds = [
    { url: authority.site, anchor: '' },
    ...authority.pages
      .filter((page) => page.page_kind !== 'finance' && page.page_kind !== 'candidate_list_page')
      .map((page) => ({ url: page.url, anchor: '' })),
    ...authority.pages
      .filter((page) => RESULTS_WORDS.test(page.url))
      .map((page) => ({ url: page.url, anchor: '' })),
  ];
  const queue: { url: string; anchor: string; depth: 0 | 1 | 2; score: number }[] = [];
  const queued = new Set<string>();
  for (const seed of seeds) {
    if (queued.has(seed.url) || looksLikePdf(seed.url)) continue;
    queued.add(seed.url);
    queue.push({ ...seed, depth: 0, score: 3 });
  }
  const found: FoundArchive[] = [];
  let requests = 0;
  while (queue.length > 0 && requests < MAX_REQUESTS_PER_AUTHORITY) {
    queue.sort((a, b) => a.depth - b.depth || b.score - a.score);
    const next = queue.shift();
    if (next === undefined) break;
    let fetched: Awaited<ReturnType<typeof fetchPage>>;
    try {
      fetched = await fetchPage(
        ctx,
        { url: next.url, state: authority.state, depth: next.depth, anchor: next.anchor },
        undefined,
      );
    } catch (error) {
      // A request the fetcher refuses to make (a redirect to a records host): the page is skipped.
      if (!(error instanceof FetchRequestError)) throw error;
      requests += 1;
      continue;
    }
    const { page, html } = fetched;
    requests += 1;
    if (page !== null) {
      const refusal = refusalOf(page.result);
      if (refusal === 'blocked' || refusal === 'deferred') {
        const challenged =
          page.result.kind === 'challenge' ||
          (page.result.kind === 'disallowed' && page.result.reason === 'blocked_host');
        return {
          found,
          requests,
          challenged: challenged ? next.url : null,
          stopped: refusalReason(page.result),
        };
      }
    }
    if (html === null || page === null) continue;
    const pageUrl = page.result.kind === 'ok' ? page.result.finalUrl : next.url;
    if (page.result.kind === 'ok') bounds = withHost(bounds, new URL(pageUrl).hostname);
    for (const link of archiveLinksOnPage(html, pageUrl)) {
      found.push({
        ...link,
        foundOn: pageUrl,
        authorityKey: authority.key,
        authorityState: authority.state,
      });
    }
    if (next.depth >= MAX_WALK_DEPTH) continue;
    for (const link of resultsLinksOnPage(html, pageUrl, bounds)) {
      if (queued.has(link.url)) continue;
      queued.add(link.url);
      queue.push({ ...link, depth: (next.depth + 1) as 1 | 2, score: pageScore(link) });
    }
  }
  return { found, requests, challenged: null, stopped: null };
}

// --- the run ------------------------------------------------------------------------------------------

export type ClarityDiscoverOptions = {
  /** `all` or state codes (`--state`). */
  readonly states: readonly string[] | 'all';
  readonly fromYear?: number;
  /** Nothing is written when true. */
  readonly dryRun?: boolean;
  readonly dir?: string;
  /** Tests: the offices to walk, in place of data/crawl-registries/election-authorities.yaml. */
  readonly authorities?: readonly CrawlRegistryEntry[];
  /** Tests: the county names, in place of the Census listing. */
  readonly counties?: CountyIndex;
  readonly concurrency?: number;
};

export type DiscoveryProblem = {
  readonly state: string;
  readonly site_url: string;
  readonly found_on: string;
  readonly reason: 'undated' | 'county_unknown' | 'dates_disagree' | 'state_differs';
};

export type ClarityDiscoverResult = {
  readonly authorities: number;
  readonly requests: number;
  /** Archive sites asked for their own date (the page giving a year or none). */
  readonly askedExports: number;
  readonly added: number;
  readonly kept: number;
  readonly total: number;
  /** Entries of the file per state and year of election, after the run. */
  readonly byStateYear: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** Pages whose host challenged or blocked the fetcher (OI-local-fetches). */
  readonly challenged: readonly {
    readonly state: string;
    readonly key: string;
    readonly url: string;
  }[];
  /** Archive sites whose host refused the request for their own date (OI-local-fetches when `challenge`). */
  readonly refusedSites: readonly { readonly site_url: string; readonly reason: string }[];
  readonly stopped: Readonly<Record<string, number>>;
  readonly problems: readonly DiscoveryProblem[];
};

async function loadAuthorities(): Promise<readonly CrawlRegistryEntry[]> {
  return readYamlFile(
    join(crawlRegistriesDir(), REGISTRY_FILES.election_authority),
    CrawlRegistryFileSchema,
  );
}

async function inPool<T, R>(
  items: readonly T[],
  size: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.max(1, Math.min(size, items.length)) }, async () => {
    for (let index = next++; index < items.length; index = next++) {
      out[index] = await work(items[index] as T);
    }
  });
  await Promise.all(runners);
  return out;
}

/**
 * The entries found links make: a link whose page gives no date, whose county is not known, whose
 * pages give two dates, or whose state is not a pipeline state is
 * a problem, not an entry. Only elections from `fromYear` to `today` are kept.
 */
export function entriesFromLinks(
  found: readonly FoundArchive[],
  opts: { readonly counties: CountyIndex; readonly fromYear: number; readonly today: string },
): {
  readonly entries: readonly ArchiveElection[];
  readonly problems: readonly DiscoveryProblem[];
} {
  const problems: DiscoveryProblem[] = [];
  const bySite = new Map<string, ArchiveElection>();
  const disagree = new Set<string>();
  const from = `${String(opts.fromYear)}-01-01`;
  for (const link of found) {
    const state = link.pathState ?? link.authorityState;
    const problem = (reason: DiscoveryProblem['reason']): void => {
      problems.push({ state, site_url: link.siteUrl, found_on: link.foundOn, reason });
    };
    if (!STATE_CODES.has(state)) {
      problem('state_differs');
      continue;
    }
    if (link.electionDate === null) {
      // A page that states a year outside the window lists an election no entry would hold.
      const year = link.statedYear;
      if (year === null || (year >= opts.fromYear && year <= Number(opts.today.slice(0, 4)))) {
        problem('undated');
      }
      continue;
    }
    if (link.electionDate < from || link.electionDate > opts.today) continue;
    let countyFips: string | null = null;
    if (link.place !== null) {
      const name = link.place;
      countyFips = opts.counties.resolve(state, name);
      if (countyFips === null) {
        problem('county_unknown');
        continue;
      }
    }
    const entry: ArchiveElection = {
      state,
      county_fips: countyFips,
      election_date: link.electionDate,
      kind: link.kind,
      site_url: link.siteUrl,
      found_on: link.foundOn,
      found_on_read: opts.today,
    };
    const key = archiveSiteKey(link.siteUrl);
    const earlier = bySite.get(key);
    if (earlier === undefined) {
      bySite.set(key, entry);
    } else if (earlier.election_date !== entry.election_date) {
      disagree.add(key);
      problem('dates_disagree');
    } else {
      // An election an agency's own results host serves is listed there, not on Enhanced Voting's.
      const agencyHost =
        new URL(earlier.site_url).hostname === ENHANCED_VOTING_HOST &&
        new URL(entry.site_url).hostname !== ENHANCED_VOTING_HOST;
      const chosen = agencyHost ? entry : earlier;
      bySite.set(key, { ...chosen, kind: chosen.kind ?? earlier.kind ?? entry.kind });
    }
  }
  for (const key of disagree) bySite.delete(key);
  // One problem a site and reason; none for a site another page placed.
  const listed = new Map<string, DiscoveryProblem>();
  for (const problem of problems) {
    const key = `${problem.site_url}|${problem.reason}`;
    if (
      !listed.has(key) &&
      (problem.reason === 'dates_disagree' || !bySite.has(archiveSiteKey(problem.site_url)))
    ) {
      listed.set(key, problem);
    }
  }
  return {
    entries: [...bySite.values()].sort(compareArchiveElections),
    problems: [...listed.values()],
  };
}

/** The listed entries with the new ones whose site is not listed yet; listed entries are kept as they are. */
export function mergeArchiveElections(
  listed: readonly ArchiveElection[],
  found: readonly ArchiveElection[],
): { readonly entries: readonly ArchiveElection[]; readonly added: number } {
  const sites = new Set(listed.map((entry) => archiveSiteKey(entry.site_url)));
  const added = found.filter((entry) => !sites.has(archiveSiteKey(entry.site_url)));
  return { entries: [...listed, ...added].sort(compareArchiveElections), added: added.length };
}

/** Entries per state and year of election. */
export function countByStateYear(
  entries: readonly ArchiveElection[],
): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  for (const entry of entries) {
    const year = entry.election_date.slice(0, 4);
    const state = (out[entry.state] ??= {});
    state[year] = (state[year] ?? 0) + 1;
  }
  return out;
}

/**
 * `clarity-discover --state <ST,...|all>`: walks each election office of the states asked and adds
 * the archive sites found to data/clarity-elections.yaml, keeping every listed entry.
 */
export async function runClarityDiscover(
  ctx: RunContext,
  opts: ClarityDiscoverOptions,
): Promise<ClarityDiscoverResult> {
  const dir = opts.dir ?? dataDir();
  const fromYear = opts.fromYear ?? DISCOVERY_FROM_YEAR;
  const wanted = opts.states === 'all' ? null : new Set(opts.states);
  const authorities = (opts.authorities ?? (await loadAuthorities())).filter(
    (entry) => entry.state !== 'US' && (wanted === null || wanted.has(entry.state)),
  );
  let counties = opts.counties;
  if (counties === undefined) {
    try {
      counties = await countyIndexFromListing(ctx);
    } catch (error) {
      if (!(error instanceof DatasetFileMissingError)) throw error;
      ctx.log.warn('clarity_discover.no_county_listing', { dataset: 'census-gus' });
      counties = countyIndex([]);
    }
  }
  const walks = await inPool(
    authorities,
    opts.concurrency ?? DISCOVERY_CONCURRENCY,
    async (authority) => {
      const walk = await walkAuthority(ctx, authority);
      ctx.log.info('clarity_discover.authority', {
        state: authority.state,
        key: authority.key,
        requests: walk.requests,
        links: walk.found.length,
        stopped: walk.stopped ?? 'none',
      });
      return { authority, walk };
    },
  );
  const dated = await dateFromExports(
    ctx,
    walks.flatMap(({ walk }) => walk.found),
    fromYear,
  );
  const { entries: found, problems } = entriesFromLinks(dated.found, {
    counties,
    fromYear,
    today: ctx.today,
  });
  const listed = await loadArchiveElections(dir);
  const merged = mergeArchiveElections(listed, found);
  // The file must still validate before it is written.
  ArchiveElectionsSchema.parse(merged.entries);
  const path = join(dir, CLARITY_ELECTIONS_FILE);
  const text = renderArchiveElections(merged.entries);
  if (opts.dryRun !== true && text !== (await readFile(path, 'utf8'))) {
    await writeFile(path, text);
  }
  const stopped: Record<string, number> = {};
  for (const { walk } of walks) {
    if (walk.stopped !== null) stopped[walk.stopped] = (stopped[walk.stopped] ?? 0) + 1;
  }
  return {
    authorities: authorities.length,
    requests: walks.reduce((sum, { walk }) => sum + walk.requests, 0),
    askedExports: dated.requested,
    added: merged.added,
    kept: listed.length,
    total: merged.entries.length,
    byStateYear: countByStateYear(merged.entries),
    challenged: walks.flatMap(({ authority, walk }) =>
      walk.challenged === null
        ? []
        : [{ state: authority.state, key: authority.key, url: walk.challenged }],
    ),
    refusedSites: dated.refused,
    stopped,
    problems,
  };
}
