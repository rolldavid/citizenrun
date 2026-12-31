// Missouri April school-board oath-of-office posts on public local news sites (`mo-oath-news`).
// Queries April–June organizational-meeting posts across 3 consecutive years (e.g. 2024, 2025,
// 2026) via WordPress REST APIs and BLOX search HTML to assemble 7-seat Missouri school boards
// from staggered 3-year terms. Explicitly excludes blocked/refusing news hosts, detects board
// certification + oath-of-office wording, computes 3-year April term ends (`YYYY-04`), excludes
// non-member board secretaries/administrative secretaries per board (allowing the same person to
// serve as non-member secretary on one board and elected member on another), and strips all PII
// immediately in memory.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  containsAnyPii,
  isTermEndAfterToday,
  normalizeAuditDate,
  stripInlinePii,
} from '../audit-rosters/officer-page-extract.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type HolderName,
} from './types.ts';

export const SOURCE_IDS = ['mo-oath-news'] as const;

/**
 * Regional school-board election-prep calendar month (Missouri March filing/pre-April cycle vs.
 * Oklahoma and Kansas January calendar).
 */
export const MO_SCHOOL_BOARD_MONTH_CALENDAR = Object.freeze({
  MO: 3,
  OK: 1,
  KS: 1,
} as const);

/** Refusing hosts explicitly excluded from automated news collection. */
export const MO_OATH_BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'bethanyclipper.com',
  'www.bethanyclipper.com',
  'kmmo.com',
  'www.kmmo.com',
]);

export type MoOathNewsCms = 'wordpress' | 'blox';

export type MoOathNewsOutlet = {
  readonly id: string;
  readonly name: string;
  readonly host: string;
  readonly cms: MoOathNewsCms;
  readonly state: 'MO';
  readonly counties: readonly string[];
  readonly searchPath?: string;
};

export const MO_OATH_NEWS_OUTLETS: readonly MoOathNewsOutlet[] = Object.freeze([
  {
    id: 'kttn',
    name: 'KTTN Radio (Trenton)',
    host: 'kttn.com',
    cms: 'wordpress',
    state: 'MO',
    counties: ['Grundy', 'Mercer', 'Livingston', 'Daviess', 'Sullivan'],
  },
  {
    id: 'suntimesnews',
    name: 'Sun Times News',
    host: 'suntimesnews.com',
    cms: 'wordpress',
    state: 'MO',
    counties: ['Wright', 'Texas', 'Douglas', 'Webster'],
  },
  {
    id: 'republican-times',
    name: 'Trenton Republican-Times',
    host: 'www.republican-times.com',
    cms: 'wordpress',
    state: 'MO',
    counties: ['Grundy'],
  },
  {
    id: 'emissourian',
    name: 'The Missourian',
    host: 'www.emissourian.com',
    cms: 'blox',
    state: 'MO',
    counties: ['Franklin', 'Warren', 'Gasconade'],
    searchPath: '/search/',
  },
  {
    id: 'newstribune',
    name: 'Jefferson City News Tribune',
    host: 'www.newstribune.com',
    cms: 'blox',
    state: 'MO',
    counties: ['Cole', 'Callaway', 'Osage', 'Moniteau'],
    searchPath: '/search/',
  },
]);

export const MO_OATH_NEWS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MO',
  name: 'Missouri Local News School Board Oath-of-Office Posts',
  publisher: 'Public Missouri local news outlets (WordPress REST and BLOX search)',
  url: 'https://kttn.com/wp-json/wp/v2/posts',
  hosts: MO_OATH_NEWS_OUTLETS.map((o) => o.host),
  form: 'json',
  cadence: 'monthly',
  coverage: 'partial',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'role',
    'termStart',
    'termEnd',
    'selection',
    'asOf',
  ],
  notes:
    'Queries April–June local news posts across 3 consecutive years to assemble 7-seat Missouri school boards from staggered 3-year terms. Explicitly excludes blocked hosts (bethanyclipper.com, kmmo.com), verifies board certification and oath-of-office wording, excludes non-member board secretaries per board, filters expired terms, and strips all contact PII in memory.',
};

const MAX_RESPONSE_BYTES = 4_000_000;

function normalizeHost(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === '') return null;
  try {
    const candidate = /^https?:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(candidate);
    return parsed.hostname.toLowerCase().replace(/\.$/u, '');
  } catch {
    return null;
  }
}

function isBlockedHost(rawHostOrUrl: string): boolean {
  const host = normalizeHost(rawHostOrUrl);
  if (host === null) return true;
  if (MO_OATH_BLOCKED_HOSTS.has(host)) return true;
  const bare = host.replace(/^www\./u, '');
  return MO_OATH_BLOCKED_HOSTS.has(bare) || MO_OATH_BLOCKED_HOSTS.has(`www.${bare}`);
}

export type BuildWpOathSearchUrlOptions = {
  readonly year: number;
  readonly search?: string;
  readonly startMonth?: number;
  readonly endMonth?: number;
  readonly perPage?: number;
  readonly page?: number;
};

/**
 * Builds a WordPress REST API search URL for April–June school-board oath posts on `host`.
 * Returns `null` for any blocked/refusing host in `MO_OATH_BLOCKED_HOSTS` or invalid hostname.
 */
export function buildWpOathSearchUrl(
  host: string,
  opts: BuildWpOathSearchUrlOptions,
): string | null {
  const cleanHost = normalizeHost(host);
  if (cleanHost === null || isBlockedHost(cleanHost)) return null;
  if (!Number.isInteger(opts.year) || opts.year < 2000 || opts.year > 2100) return null;

  const startMonth = Math.max(1, Math.min(12, opts.startMonth ?? 4));
  const endMonth = Math.max(startMonth, Math.min(12, opts.endMonth ?? 6));
  const endDay = new Date(Date.UTC(opts.year, endMonth, 0)).getUTCDate();

  const after = `${String(opts.year)}-${String(startMonth).padStart(2, '0')}-01T00:00:00`;
  const before = `${String(opts.year)}-${String(endMonth).padStart(2, '0')}-${String(endDay).padStart(2, '0')}T23:59:59`;

  const url = new URL(`https://${cleanHost}/wp-json/wp/v2/posts`);
  url.searchParams.set('search', opts.search ?? 'oath of office');
  url.searchParams.set('after', after);
  url.searchParams.set('before', before);
  url.searchParams.set('per_page', String(Math.max(1, Math.min(100, opts.perPage ?? 50))));
  if (opts.page !== undefined && opts.page >= 1) {
    url.searchParams.set('page', String(opts.page));
  }
  url.searchParams.set('_fields', 'id,date,date_gmt,link,title,content,excerpt');
  return url.href;
}

export type MoOathPost = {
  readonly outletId: string;
  readonly host: string;
  readonly url: string;
  readonly title: string;
  readonly publishedDate: string | null;
  readonly text: string;
  readonly piiTokensStripped: number;
};

const WpPostSchema = z.object({
  id: z.union([z.number(), z.string()]).optional(),
  date: z.string().optional(),
  date_gmt: z.string().optional(),
  link: z.string(),
  title: z.object({ rendered: z.string() }).optional(),
  content: z.object({ rendered: z.string() }).optional(),
  excerpt: z.object({ rendered: z.string() }).optional(),
});

function htmlToPlainText(html: string): string {
  const $ = load(html);
  $('script, style, noscript').remove();
  $('br').replaceWith('\n');
  $('p, div, li, tr, h1, h2, h3, h4, h5, h6').each((_, el) => {
    $(el).append('\n');
  });
  return $.root()
    .text()
    .replace(/\u00a0/gu, ' ')
    .split('\n')
    .map((line) => words(line))
    .filter((line) => line !== '')
    .join('\n');
}

function isOnOutletHost(rawUrl: string, outletHost: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:') parsed.protocol = 'https:';
    if (parsed.protocol !== 'https:') return null;
    if (isBlockedHost(parsed.hostname)) return null;
    const bareTarget = parsed.hostname.toLowerCase().replace(/^www\./u, '');
    const bareOutlet = outletHost.toLowerCase().replace(/^www\./u, '');
    if (bareTarget !== bareOutlet) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function extractPublishedIsoDate(raw: string | undefined): string | null {
  if (raw === undefined || raw.trim() === '') return null;
  const iso = /^(\d{4}-\d{2}-\d{2})/u.exec(raw.trim());
  if (iso?.[1] !== undefined) return iso[1];
  return normalizeAuditDate(raw);
}

/**
 * Parses WordPress `/wp-json/wp/v2/posts` JSON from a public Missouri local news outlet.
 * Refuses blocked hosts, validates HTTPS URLs on the outlet's host, and strips all contact PII
 * immediately in memory.
 */
export function parseWpOathPostsJson(
  json: unknown,
  outlet: MoOathNewsOutlet,
): readonly MoOathPost[] {
  if (isBlockedHost(outlet.host) || !Array.isArray(json)) return [];

  const posts: MoOathPost[] = [];
  const seen = new Set<string>();

  for (const item of json) {
    const parsed = WpPostSchema.safeParse(item);
    if (!parsed.success) continue;

    const safeUrl = isOnOutletHost(parsed.data.link, outlet.host);
    if (safeUrl === null || seen.has(safeUrl)) continue;

    const rawTitle = htmlToPlainText(parsed.data.title?.rendered ?? '');
    const rawBody = htmlToPlainText(
      parsed.data.content?.rendered ?? parsed.data.excerpt?.rendered ?? '',
    );

    const titleClean = stripInlinePii(rawTitle);
    const bodyClean = stripInlinePii(rawBody);
    const publishedDate =
      extractPublishedIsoDate(parsed.data.date) ?? extractPublishedIsoDate(parsed.data.date_gmt);

    seen.add(safeUrl);
    posts.push({
      outletId: outlet.id,
      host: outlet.host,
      url: safeUrl,
      title: titleClean.cleaned,
      publishedDate,
      text: bodyClean.cleaned,
      piiTokensStripped: titleClean.stripped + bodyClean.stripped,
    });
  }

  return posts;
}

/**
 * Parses TownNews BLOX CMS search HTML from a public Missouri local news outlet.
 * Refuses blocked hosts, keeps strictly HTTPS links on the outlet host, and strips all contact PII
 * immediately in memory.
 */
export function parseBloxOathSearchHtml(
  html: string,
  outlet: MoOathNewsOutlet,
): readonly MoOathPost[] {
  if (isBlockedHost(outlet.host)) return [];

  const $ = load(html);
  $('script, style, noscript, nav, footer').remove();
  const baseUrl = `https://${outlet.host}${outlet.searchPath ?? '/search/'}`;

  const posts: MoOathPost[] = [];
  const seen = new Set<string>();

  $('article, .card-container, .tnt-asset, .search-result').each((_, el) => {
    const $el = $(el);
    const linkEl = $el
      .find(
        'h1 a[href], h2 a[href], h3 a[href], .tnt-headline a[href], .card-headline a[href], a.tnt-asset-link[href]',
      )
      .first();
    const href = linkEl.attr('href');
    if (href === undefined || href.trim() === '') return;

    let resolved: string;
    try {
      resolved = new URL(href.trim(), baseUrl).href;
    } catch {
      return;
    }
    const safeUrl = isOnOutletHost(resolved, outlet.host);
    if (safeUrl === null || seen.has(safeUrl)) return;

    const rawTitle = words(linkEl.text());
    const rawSnippet = words($el.find('.tnt-summary, .card-lead, .asset-body, p').text());
    const rawDate =
      $el.find('time[datetime]').first().attr('datetime') ??
      words($el.find('time, .tnt-date, .card-date').first().text());

    const titleClean = stripInlinePii(rawTitle);
    const bodyClean = stripInlinePii(rawSnippet);
    const publishedDate = extractPublishedIsoDate(rawDate || undefined);

    seen.add(safeUrl);
    posts.push({
      outletId: outlet.id,
      host: outlet.host,
      url: safeUrl,
      title: titleClean.cleaned,
      publishedDate,
      text: bodyClean.cleaned,
      piiTokensStripped: titleClean.stripped + bodyClean.stripped,
    });
  });

  return posts;
}

export type MoOathCertificationStatus = 'certified_oath' | 'oath_only' | 'not_an_oath_post';

export type ExtractMoSchoolOathOptions = {
  /** Reference date (`YYYY-MM-DD`) used to filter out expired terms. */
  readonly today: string;
  /** Optional explicit county fallback when not stated in the post. */
  readonly county?: string | null;
  /** Optional explicit school district fallback when not stated in the post. */
  readonly districtName?: string | null;
  /** Optional explicit election year override. */
  readonly electionYear?: number;
};

export type ExtractMoSchoolOathResult = {
  readonly districtName: string | null;
  readonly electionYear: number | null;
  readonly certified: boolean;
  readonly oathAdministered: boolean;
  readonly certificationStatus: MoOathCertificationStatus;
  readonly excludedNonMembers: readonly string[];
  readonly rows: readonly DirectoryRow[];
  readonly expiredDropped: number;
  readonly piiTokensStripped: number;
  readonly droppedContact: number;
};

const OATH_CUE_RE =
  /\b(?:oath(?:s)?\s+of\s+office|sworn\s+in(?:to\s+office)?|took\s+the\s+oath|administered\s+the\s+oath|re-?elected\s+and\s+sworn|seated\s+on\s+the\s+board)\b/iu;

const CERTIFICATION_CUE_RE =
  /\b(?:certified\s+(?:the\s+)?(?:april\s+)?(?:\d{4}\s+)?(?:school\s+board\s+)?election\s+results?|election\s+results?\s+(?:were|was)\s+certified|board\s+certified\s+the\s+(?:april\s+)?(?:election|vote|results)|canvass(?:ed)?\s+and\s+certified|certified\s+the\s+official\s+results)\b/iu;

// Matches Missouri school district names: "Trenton R-IX School District", "Pleasant View R-VI
// Board of Education", "Grundy County R-V", "Laredo R-VII", "Chillicothe R-II", "Milan C-2".
const MO_DISTRICT_PATTERNS: readonly RegExp[] = [
  /\b([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3}\s+(?:County\s+)?(?:R-[IVX]+|R-\d{1,2}|C-\d{1,2}))\s+(?:School\s+District|Board\s+of\s+Education|School\s+Board)\b/u,
  /\b([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3}\s+(?:County\s+)?(?:R-[IVX]+|R-\d{1,2}|C-\d{1,2}))\b/u,
  /\b([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3}\s+School\s+District)\b/u,
];

function extractMoDistrictName(title: string, body: string): string | null {
  for (const source of [title, body]) {
    for (const re of MO_DISTRICT_PATTERNS) {
      const match = re.exec(source);
      if (match?.[1] !== undefined) {
        const cleaned = words(match[1]).replace(/^(?:the)\s+/iu, '');
        if (cleaned !== '' && !containsAnyPii(cleaned)) {
          return /\bschool\s+district$/iu.test(cleaned) ? cleaned : `${cleaned} School District`;
        }
      }
    }
  }
  return null;
}

const NAME_CHUNK =
  "[A-Z][\\p{L}'’.-]+(?:\\s+(?:[A-Z]\\.?|[A-Z][\\p{L}'’.-]+|Jr\\.?|Sr\\.?|II|III|IV)){1,4}";

// Non-member administrative / board-secretary patterns to exclude strictly per board.
const NON_MEMBER_BEFORE_NAME_RE = new RegExp(
  `\\b(?:(?:board|administrative|district|school)\\s+secretary|secretary\\s+to\\s+the\\s+board|recording\\s+secretary|board\\s+clerk|superintendent|assistant\\s+superintendent|principal|notary\\s+public|outgoing\\s+(?:board\\s+)?members?|retiring\\s+(?:board\\s+)?members?)\\s+(${NAME_CHUNK})`,
  'gu',
);

const NON_MEMBER_AFTER_NAME_RE = new RegExp(
  `(${NAME_CHUNK})\\s*,\\s*(?:(?:board|administrative|district|school)\\s+secretary|secretary\\s+to\\s+the\\s+board|recording\\s+secretary|board\\s+clerk|superintendent|assistant\\s+superintendent|principal|notary\\s+public)\\b`,
  'gu',
);

const ADMINISTERED_BY_RE = new RegExp(
  `\\b(?:oath(?:s)?\\s+of\\s+office\\s+(?:was|were)\\s+administered\\s+by|administered\\s+by)\\s+(?:(?:board|administrative|district|school)\\s+secretary|secretary\\s+to\\s+the\\s+board|board\\s+clerk|superintendent)?\\s*(${NAME_CHUNK})`,
  'gu',
);

const OUTGOING_CLAUSE_RE =
  /\b(?:outgoing|retiring|departing)\s+(?:board\s+)?(?:members?|directors?)\s+([^.;]+)/giu;

function holderPersonKey(holder: HolderName): string {
  return nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
}

function collectExcludedNonMembers(text: string): ReadonlySet<string> {
  const excluded = new Set<string>();
  const addName = (raw: string): void => {
    const parsed = holderName(raw);
    if (parsed !== null) {
      excluded.add(holderPersonKey(parsed));
    }
  };

  for (const re of [NON_MEMBER_BEFORE_NAME_RE, NON_MEMBER_AFTER_NAME_RE, ADMINISTERED_BY_RE]) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      if (match[1] !== undefined) addName(match[1]);
    }
  }

  OUTGOING_CLAUSE_RE.lastIndex = 0;
  let outMatch: RegExpExecArray | null;
  while ((outMatch = OUTGOING_CLAUSE_RE.exec(text)) !== null) {
    if (outMatch[1] !== undefined) {
      for (const candidate of extractNamesFromListClause(outMatch[1])) {
        excluded.add(holderPersonKey(candidate));
      }
    }
  }

  return excluded;
}

const SWORN_SENTENCE_PATTERNS: readonly RegExp[] = [
  // "administered the oath of office to Alice Park, Brian Cole, and Dana Ross"
  /\badministered\s+the\s+oath(?:s)?\s+of\s+office\s+to\s+(?:(?:newly\s+elected|re-?elected|incumbent|returning|incoming|board)\s+)*(?:(?:members?|directors?|trustees?)\s+)?([^.;]+)/giu,
  // "Alice Park, Brian Cole and Dana Ross took the oath of office"
  /([A-Z][^.;]{4,200}?)\s+(?:took\s+the\s+oath(?:s)?\s+of\s+office|(?:was|were)\s+sworn\s+in(?:to\s+office)?|(?:was|were)\s+administered\s+the\s+oath(?:s)?\s+of\s+office)/gu,
  // "sworn in were Alice Park and Brian Cole" / "taking the oath of office were Alice Park, Brian Cole"
  /\b(?:sworn\s+in(?:to\s+office)?|taking\s+the\s+oath(?:s)?\s+of\s+office)\s+(?:were|was|are|included)\s+([^.;]+)/giu,
  // "swearing in of Alice Park and Brian Cole"
  /\bswearing[- ]in\s+of\s+(?:(?:newly\s+elected|re-?elected|board)\s+)*(?:(?:members?|directors?)\s+)?([^.;]+)/giu,
];

function extractNamesFromListClause(clause: string): readonly HolderName[] {
  // Trim trailing context like "to three-year terms", "during Tuesday's meeting", "by Board Secretary ..."
  const trimmed = clause
    .replace(
      /\b(?:for\s+(?:a\s+)?(?:one|two|three|1|2|3)[-\s]+year\b|to\s+(?:a\s+)?(?:one|two|three|1|2|3)[-\s]+year\b|as\s+(?:board\s+)?(?:members?|directors?)|during\b|at\s+the\b|on\s+(?:monday|tuesday|wednesday|thursday|friday|april|may|june)\b|following\b|after\b|by\s+(?:board|administrative|district)?\s*secretary\b).*$/iu,
      '',
    )
    .replace(
      /^(?:newly\s+elected|re-?elected|incumbent|incoming|returning|elected|new|board|school\s+board)\s+(?:(?:board\s+)?(?:members?|directors?|trustees?)\s+)?/iu,
      '',
    )
    .replace(/,\s*(?=(?:Jr\.?|Sr\.?|II|III|IV)\b)/giu, ' ');

  const parts = trimmed
    .split(/,|;|\band\b|&/iu)
    .map((p) =>
      words(p)
        .replace(
          /^(?:newly\s+elected|re-?elected|incumbent|incoming|returning|board\s+members?|directors?|trustees?|members?|and)\s+/iu,
          '',
        )
        .replace(/^(?:Hon\.?|Mr\.?|Mrs\.?|Ms\.?|Dr\.?)\s+/iu, '')
        .trim(),
    )
    .filter((p) => p !== '');

  const out: HolderName[] = [];
  for (const part of parts) {
    // Skip fragments that explicitly carry a non-member staff title.
    if (/\b(?:secretary|superintendent|principal|clerk|notary|outgoing|retiring)\b/iu.test(part)) {
      continue;
    }
    const parsed = holderName(part);
    if (parsed !== null && parsed.first !== null && parsed.last !== null) {
      out.push(parsed);
    }
  }
  return out;
}

function detectTermLengthYears(sentence: string): number {
  if (/\b(?:one|1)[-\s]+year\s+(?:unexpired\s+)?term\b/iu.test(sentence)) return 1;
  if (/\b(?:two|2)[-\s]+year\s+(?:unexpired\s+)?term\b/iu.test(sentence)) return 2;
  return 3;
}

function extractBoardOfficerRoles(text: string): ReadonlyMap<string, string> {
  const roles = new Map<string, string>();
  const patterns: readonly {
    readonly re: RegExp;
    readonly roleGroup: number;
    readonly nameGroup: number;
  }[] = [
    {
      re: new RegExp(
        `(${NAME_CHUNK})\\s+(?:was\\s+)?(?:re-?)?(?:elected|named|chosen|selected)\\s+(?:as\\s+)?(?:board\\s+)?(president|vice\\s+president|treasurer)\\b`,
        'gu',
      ),
      nameGroup: 1,
      roleGroup: 2,
    },
    {
      re: new RegExp(
        `\\b(?:re-?)?(?:elected|named|chosen|selected)\\s+(${NAME_CHUNK})\\s+(?:as\\s+)?(?:board\\s+)?(president|vice\\s+president|treasurer)\\b`,
        'gu',
      ),
      nameGroup: 1,
      roleGroup: 2,
    },
  ];

  for (const { re, nameGroup, roleGroup } of patterns) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const rawName = match[nameGroup];
      const rawRole = match[roleGroup];
      if (rawName === undefined || rawRole === undefined) continue;
      const parsed = holderName(rawName);
      if (parsed === null) continue;
      const canonicalRole = /vice/iu.test(rawRole)
        ? 'Vice President'
        : /president/iu.test(rawRole)
          ? 'President'
          : 'Treasurer';
      roles.set(holderPersonKey(parsed), canonicalRole);
    }
  }
  return roles;
}

function isMoTermEndExpired(termEnd: string, referenceDate: string): boolean {
  return !isTermEndAfterToday(termEnd, referenceDate);
}

/**
 * Extracts newly sworn Missouri school board members from a single April–June local news post.
 * - Detects board certification + oath-of-office wording (`certified_oath` vs `oath_only`).
 * - Computes 3-year staggered `termEnd` (`YYYY-04`, or 1/2-year unexpired term when stated).
 * - Strictly excludes non-member board secretaries / administrative secretaries per board.
 * - Filters out expired terms and strips all personal contact data in memory.
 */
export function extractMoSchoolOathMembers(
  post: MoOathPost,
  opts: ExtractMoSchoolOathOptions,
): ExtractMoSchoolOathResult {
  const titleClean = stripInlinePii(post.title);
  const textClean = stripInlinePii(post.text);
  const piiTokensStripped = post.piiTokensStripped + titleClean.stripped + textClean.stripped;
  const combined = `${titleClean.cleaned}\n${textClean.cleaned}`;

  const oathAdministered = OATH_CUE_RE.test(combined);
  const certified = CERTIFICATION_CUE_RE.test(combined);

  if (!oathAdministered) {
    return {
      districtName:
        opts.districtName ?? extractMoDistrictName(titleClean.cleaned, textClean.cleaned),
      electionYear: opts.electionYear ?? null,
      certified,
      oathAdministered: false,
      certificationStatus: 'not_an_oath_post',
      excludedNonMembers: [],
      rows: [],
      expiredDropped: 0,
      piiTokensStripped,
      droppedContact: 0,
    };
  }

  const publishedMonth =
    post.publishedDate !== null && /^\d{4}-\d{2}-\d{2}$/u.test(post.publishedDate)
      ? Number.parseInt(post.publishedDate.slice(5, 7), 10)
      : null;

  const electionYear =
    opts.electionYear ??
    (post.publishedDate !== null && /^\d{4}/u.test(post.publishedDate)
      ? Number.parseInt(post.publishedDate.slice(0, 4), 10)
      : null);

  // April–June post-election reorganization window guard
  if (
    electionYear === null ||
    (publishedMonth !== null && (publishedMonth < 4 || publishedMonth > 6))
  ) {
    return {
      districtName:
        opts.districtName ?? extractMoDistrictName(titleClean.cleaned, textClean.cleaned),
      electionYear,
      certified,
      oathAdministered,
      certificationStatus: 'not_an_oath_post',
      excludedNonMembers: [],
      rows: [],
      expiredDropped: 0,
      piiTokensStripped,
      droppedContact: 0,
    };
  }

  const districtName =
    opts.districtName ?? extractMoDistrictName(titleClean.cleaned, textClean.cleaned);
  if (districtName === null) {
    return {
      districtName: null,
      electionYear,
      certified,
      oathAdministered,
      certificationStatus: certified ? 'certified_oath' : 'oath_only',
      excludedNonMembers: [],
      rows: [],
      expiredDropped: 0,
      piiTokensStripped,
      droppedContact: 0,
    };
  }

  const excludedNonMemberKeys = collectExcludedNonMembers(combined);
  const officerRoles = extractBoardOfficerRoles(combined);
  const certificationStatus: MoOathCertificationStatus = certified ? 'certified_oath' : 'oath_only';

  const foundMembers = new Map<string, { holder: HolderName; termYears: number }>();
  const excludedNames: string[] = [];

  for (const baseRe of SWORN_SENTENCE_PATTERNS) {
    const re = new RegExp(baseRe.source, baseRe.flags);
    let match: RegExpExecArray | null;
    while ((match = re.exec(combined)) !== null) {
      const clause = match[1];
      if (clause === undefined) continue;
      const fullSentence = match[0];
      const termYears = detectTermLengthYears(fullSentence);

      for (const holder of extractNamesFromListClause(clause)) {
        const key = holderPersonKey(holder);
        if (excludedNonMemberKeys.has(key)) {
          if (!excludedNames.includes(holder.full)) excludedNames.push(holder.full);
          continue;
        }
        if (!foundMembers.has(key)) {
          foundMembers.set(key, { holder, termYears });
        }
      }
    }
  }

  // Also record any explicitly identified non-member board secretary names in excludedNonMembers.
  for (const excludedKey of excludedNonMemberKeys) {
    if (
      !excludedNames.some((n) => {
        const p = holderName(n);
        return p !== null ? holderPersonKey(p) === excludedKey : n === excludedKey;
      })
    ) {
      excludedNames.push(excludedKey);
    }
  }

  const rawRows: DirectoryRow[] = [];
  let expiredDropped = 0;

  for (const [key, { holder, termYears }] of foundMembers) {
    const termStart = `${String(electionYear)}-04`;
    const termEnd = `${String(electionYear + termYears)}-04`;
    if (isMoTermEndExpired(termEnd, opts.today)) {
      expiredDropped += 1;
      continue;
    }

    const role = officerRoles.get(key) ?? null;
    const certNote = certified
      ? 'Board certified election results and administered oath of office'
      : 'Administered oath of office';
    const quote = words(
      `${certNote} (${districtName}, ${post.publishedDate ?? termStart}): ${holder.full}${role !== null ? ` (${role})` : ''}, term ends ${termEnd}`,
    );

    rawRows.push(
      directoryRow({
        directory: SOURCE_IDS[0],
        unit: {
          state: 'MO',
          name: districtName,
          kind: 'school_district',
          county: opts.county ?? null,
        },
        officeTitle: 'Board Member',
        bodyName: 'Board of Education',
        holder,
        role,
        termStart,
        termEnd,
        termYears,
        staggered: true,
        selection: 'elected',
        electionMonth: 4,
        asOf: post.publishedDate ?? termStart,
        readOn: opts.today,
        sourceUrl: post.url,
        quote,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return {
    districtName,
    electionYear,
    certified,
    oathAdministered,
    certificationStatus,
    excludedNonMembers: excludedNames,
    rows: cleaned.rows,
    expiredDropped,
    piiTokensStripped,
    droppedContact: cleaned.droppedContact,
  };
}

export type AssembledMoSchoolBoard = {
  readonly districtName: string;
  readonly county: string | null;
  readonly memberCount: number;
  readonly expectedSeats: 7;
  readonly complete: boolean;
  readonly yearsCovered: readonly number[];
  readonly rows: readonly DirectoryRow[];
};

export type AssembleThreeYearSchoolBoardResult = {
  readonly districts: readonly AssembledMoSchoolBoard[];
  readonly rows: readonly DirectoryRow[];
  readonly expiredDropped: number;
};

function normalizeDistrictKey(name: string): string {
  return words(name)
    .toLowerCase()
    .replace(/\s+school\s+district$/iu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

/**
 * Assembles 7-seat Missouri school boards from 3 consecutive years of staggered April oath rows.
 * Filters out expired terms (`termEnd <= today`), deduplicates re-elected members within each
 * district (keeping the newest term), and reports per-district seat coverage.
 */
export function assembleThreeYearSchoolBoard(
  oathRows: readonly DirectoryRow[],
  today: string,
): AssembleThreeYearSchoolBoardResult {
  const byDistrict = new Map<
    string,
    {
      display: string;
      county: string | null;
      byMember: Map<string, DirectoryRow>;
      years: Set<number>;
    }
  >();

  let expiredDropped = 0;

  for (const row of oathRows) {
    if (row.holder === null) continue;
    if (row.termEnd !== null && isMoTermEndExpired(row.termEnd, today)) {
      expiredDropped += 1;
      continue;
    }

    const dKey = normalizeDistrictKey(row.unit.name);
    if (dKey === '') continue;

    const bucket = byDistrict.get(dKey) ?? {
      display: row.unit.name,
      county: row.unit.county,
      byMember: new Map<string, DirectoryRow>(),
      years: new Set<number>(),
    };
    if (bucket.county === null && row.unit.county !== null) {
      bucket.county = row.unit.county;
    }

    const startYear =
      row.termStart !== null && /^\d{4}/u.test(row.termStart)
        ? Number.parseInt(row.termStart.slice(0, 4), 10)
        : row.asOf !== null && /^\d{4}/u.test(row.asOf)
          ? Number.parseInt(row.asOf.slice(0, 4), 10)
          : null;
    if (startYear !== null) bucket.years.add(startYear);

    const mKey = holderPersonKey(row.holder);
    const existing = bucket.byMember.get(mKey);
    if (existing === undefined) {
      bucket.byMember.set(mKey, row);
    } else {
      const existingEnd = existing.termEnd ?? '';
      const candidateEnd = row.termEnd ?? '';
      if (
        candidateEnd > existingEnd ||
        (candidateEnd === existingEnd && (row.asOf ?? '') > (existing.asOf ?? ''))
      ) {
        bucket.byMember.set(mKey, {
          ...row,
          role: row.role ?? existing.role,
        });
      }
    }

    byDistrict.set(dKey, bucket);
  }

  const districts: AssembledMoSchoolBoard[] = [];
  const assembledRows: DirectoryRow[] = [];

  for (const bucket of byDistrict.values()) {
    const memberRows = [...bucket.byMember.values()];
    const yearsCovered = [...bucket.years].sort((a, b) => a - b);
    districts.push({
      districtName: bucket.display,
      county: bucket.county,
      memberCount: memberRows.length,
      expectedSeats: 7,
      complete: memberRows.length === 7,
      yearsCovered,
      rows: memberRows,
    });
    assembledRows.push(...memberRows);
  }

  return {
    districts,
    rows: assembledRows,
    expiredDropped,
  };
}

export type ReadMoOathNewsOptions = {
  /** Outlets to query (defaults to `MO_OATH_NEWS_OUTLETS`). Blocked hosts are always skipped. */
  readonly outlets?: readonly MoOathNewsOutlet[];
  /** Explicit 3-year window to query (defaults to `[year - 2, year - 1, year]` from `ctx.today`). */
  readonly years?: readonly number[];
  /** Optional search query string (defaults to `'oath of office'`). */
  readonly searchQuery?: string;
};

function buildBloxSearchUrl(outlet: MoOathNewsOutlet, year: number, query: string): string | null {
  if (isBlockedHost(outlet.host)) return null;
  const url = new URL(`https://${outlet.host}${outlet.searchPath ?? '/search/'}`);
  url.searchParams.set('q', query);
  url.searchParams.set('d1', `${String(year)}-04-01`);
  url.searchParams.set('d2', `${String(year)}-06-30`);
  return url.href;
}

/**
 * Queries public Missouri local news outlets (WordPress REST and BLOX search) across 3 consecutive
 * April–June windows to assemble staggered 7-seat Missouri school boards, strictly skipping
 * blocked hosts (`bethanyclipper.com`, `kmmo.com`) and stripping all PII in memory.
 */
export async function readMoOathNews(
  ctx: RunContext,
  opts: ReadMoOathNewsOptions = {},
): Promise<DirectoryRead> {
  const directory = SOURCE_IDS[0];
  const outlets = opts.outlets ?? MO_OATH_NEWS_OUTLETS;
  const currentYear = Number.parseInt(ctx.today.slice(0, 4), 10);
  const years = opts.years ?? [currentYear - 2, currentYear - 1, currentYear];
  const query = opts.searchQuery ?? 'oath of office';

  const refused: string[] = [];
  const failed: string[] = [];
  const collectedRows: DirectoryRow[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const outlet of outlets) {
    if (isBlockedHost(outlet.host)) {
      refused.push(`https://${outlet.host}/`);
      continue;
    }

    for (const year of years) {
      const requestUrl =
        outlet.cms === 'wordpress'
          ? buildWpOathSearchUrl(outlet.host, { year, search: query })
          : buildBloxSearchUrl(outlet, year, query);
      if (requestUrl === null) {
        refused.push(`https://${outlet.host}/`);
        continue;
      }

      const res = await ctx.fetcher.fetch({
        url: requestUrl,
        class: 'adapter',
        state: 'MO',
        maxBytes: MAX_RESPONSE_BYTES,
        followRedirect: (nextUrl) => !isBlockedHost(nextUrl),
      });

      if (res.kind === 'not_modified') continue;
      if (res.kind !== 'ok') {
        const failure = failureOf(requestUrl, res);
        if (failure.kind === 'refused') refused.push(requestUrl);
        else failed.push(requestUrl);
        continue;
      }

      const bytes = await ctx.bucket.getBytes(res.cacheKey);
      if (bytes === null) {
        failed.push(requestUrl);
        continue;
      }
      documents += 1;

      const bodyStr = Buffer.from(bytes).toString('utf8');
      let posts: readonly MoOathPost[];
      if (outlet.cms === 'wordpress') {
        try {
          posts = parseWpOathPostsJson(JSON.parse(bodyStr) as unknown, outlet);
        } catch {
          failed.push(requestUrl);
          continue;
        }
      } else {
        posts = parseBloxOathSearchHtml(bodyStr, outlet);
      }

      for (const post of posts) {
        const extracted = extractMoSchoolOathMembers(post, {
          today: ctx.today,
          county: outlet.counties.length === 1 ? (outlet.counties[0] ?? null) : null,
          electionYear: year,
        });
        droppedContact += extracted.droppedContact;
        collectedRows.push(...extracted.rows);
      }
    }
  }

  const assembled = assembleThreeYearSchoolBoard(collectedRows, ctx.today);
  const cleaned = cleanRows(assembled.rows);
  droppedContact += cleaned.droppedContact;

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}
