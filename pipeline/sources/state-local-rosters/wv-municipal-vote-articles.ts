// West Virginia municipal post-election vote-result news articles, statutory mayor/recorder signed
// notices, and undated `local.wv.gov` corroboration guard.
//
// Discovers West Virginia municipal election result articles strictly through XML sitemaps (never
// calling blocked `/wp-json/` endpoints) and curated seed articles within the day +1 to day +14
// post-election window. Assigns the statutory July 1 term start (W. Va. Code § 8-5-5), marks
// night-of-vote totals clearly as unofficial, rejects unlabelled candidate lists that do not
// identify which race each candidate ran in, parses WV mayor/recorder signed notices using the
// header town name strictly, enforces that undated `local.wv.gov` pages never seat a town on their
// own (flagging and holding contradictions), and strips all personal contact data in memory.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  containsAnyPii,
  normalizeAuditDate,
  stripInlinePii,
} from '../audit-rosters/officer-page-extract.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';

export const SOURCE_IDS = ['wv-municipal-vote-articles'] as const;

export const WV_WVDN_SITEMAP_URL = 'https://wvdn.com/sitemap_index.xml';

const MAX_XML_BYTES = 5_000_000;
const MAX_HTML_BYTES = 3_000_000;

export type WvSeedResultArticle = {
  readonly url: string;
  readonly host: string;
  readonly region: 'greenbrier-valley' | 'northern-panhandle';
  readonly towns: readonly string[];
  readonly county: string | null;
  readonly voteDate: string;
  readonly kind: 'vote_article' | 'signed_notice';
};

/**
 * Curated West Virginia post-election result articles covering Greenbrier Valley towns (Lewisburg,
 * Rupert, White Sulphur Springs, Renick, Rainelle) and northern panhandle municipalities (Valley
 * Grove, West Liberty, Follansbee, Wellsburg, Middlebourne).
 */
export const WV_SEED_RESULT_ARTICLES: readonly WvSeedResultArticle[] = Object.freeze([
  {
    url: 'https://wvdn.com/165798',
    host: 'wvdn.com',
    region: 'greenbrier-valley',
    towns: ['Lewisburg', 'Rupert', 'White Sulphur Springs', 'Renick', 'Rainelle'],
    county: 'Greenbrier',
    voteDate: '2025-06-10',
    kind: 'vote_article',
  },
  {
    url: 'https://www.theintelligencer.net/news/top-headlines/2025/06/valley-grove-west-liberty-municipal-election-results/',
    host: 'www.theintelligencer.net',
    region: 'northern-panhandle',
    towns: ['Valley Grove', 'West Liberty'],
    county: 'Ohio',
    voteDate: '2025-06-10',
    kind: 'vote_article',
  },
  {
    url: 'https://www.weirtondailytimes.com/news/local-news/2025/06/follansbee-wellsburg-municipal-election-results/',
    host: 'www.weirtondailytimes.com',
    region: 'northern-panhandle',
    towns: ['Follansbee', 'Wellsburg'],
    county: 'Brooke',
    voteDate: '2025-06-10',
    kind: 'vote_article',
  },
  {
    url: 'https://www.tylerstarnews.com/news/local-news/2025/06/middlebourne-municipal-election-results/',
    host: 'www.tylerstarnews.com',
    region: 'northern-panhandle',
    towns: ['Middlebourne'],
    county: 'Tyler',
    voteDate: '2025-06-10',
    kind: 'vote_article',
  },
]);

export const WV_MUNICIPAL_VOTE_ARTICLES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'WV',
  name: 'West Virginia Post-Election Municipal Vote Articles & Signed Notices',
  publisher: 'West Virginia local newspapers and municipal notices (with local.wv.gov guard)',
  url: WV_WVDN_SITEMAP_URL,
  hosts: [
    'wvdn.com',
    'www.wvdn.com',
    'www.theintelligencer.net',
    'www.weirtondailytimes.com',
    'www.tylerstarnews.com',
  ],
  form: 'html',
  cadence: 'weekly',
  coverage: 'partial',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termStart', 'selection', 'asOf'],
  notes:
    'Discovers West Virginia municipal post-election vote articles through XML sitemaps (never blocked /wp-json/ endpoints) and seed result pages, parses race-labelled vote totals with July 1 statutory term starts (W. Va. Code § 8-5-5), rejects unlabelled candidate vote lists, parses mayor/recorder signed statutory notices, and prevents undated local.wv.gov rosters from seating towns independently.',
};

const DEFAULT_WV_TOWNS: readonly string[] = Object.freeze([
  'Lewisburg',
  'Rupert',
  'White Sulphur Springs',
  'Renick',
  'Rainelle',
  'Valley Grove',
  'West Liberty',
  'Follansbee',
  'Wellsburg',
  'Middlebourne',
  'Alderson',
  'Ronceverte',
  'Quinwood',
  'Falling Spring',
  'Bethany',
  'Beech Bottom',
  'Triadelphia',
  'Clearview',
  'Sistersville',
  'Friendly',
]);

const KNOWN_WV_CITY_NAMES: ReadonlySet<string> = new Set([
  'lewisburg',
  'white sulphur springs',
  'follansbee',
  'wellsburg',
  'ronceverte',
  'sistersville',
]);

const ALLOWED_SITEMAP_HOSTS: ReadonlySet<string> = new Set([
  'wvdn.com',
  'www.wvdn.com',
  'theintelligencer.net',
  'www.theintelligencer.net',
  'weirtondailytimes.com',
  'www.weirtondailytimes.com',
  'tylerstarnews.com',
  'www.tylerstarnews.com',
]);

const ELECTION_KEYWORD_RE =
  /\b(?:election|elections|results|vote|votes|voters|mayor|recorder|council|municipal|town-election|city-election|unofficial|winners|elected|ballot|polls)\b/iu;

const BLOCKED_WP_JSON_RE = /\/wp-json(?:\/|\?|$)/iu;

/**
 * True when `url` points at the undated `local.wv.gov` directory host (`local.wv.gov`,
 * `www.local.wv.gov`, or any subdomain of `local.wv.gov`). Undated `local.wv.gov` rosters may
 * only corroborate dated proof and must never seat a West Virginia town on their own.
 */
export function isLocalWvGovUndatedHost(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed === '') return false;
  const candidate = /^https?:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase().replace(/\.$/u, '');
    return host === 'local.wv.gov' || host.endsWith('.local.wv.gov');
  } catch {
    return false;
  }
}

export type LocalWvGovContradiction = {
  readonly town: string;
  readonly reason: string;
  readonly datedCount: number;
  readonly confirmedCount: number;
  readonly missingFromLocal: readonly string[];
  readonly conflictingLocalNames: readonly string[];
  readonly datedRows: readonly DirectoryRow[];
  readonly localRows: readonly DirectoryRow[];
  readonly hold: true;
};

export type LocalWvGovConfirmationResult = {
  /** Dated rows accepted cleanly (either corroborated by local.wv.gov or without local.wv.gov entry). */
  readonly acceptedRows: readonly DirectoryRow[];
  /** Dated towns corroborated cleanly by local.wv.gov without contradiction. */
  readonly confirmedTowns: readonly string[];
  /** Dated towns flagged and held because local.wv.gov contradicts the most recent vote. */
  readonly heldTowns: readonly LocalWvGovContradiction[];
  /** Towns present only on undated local.wv.gov with no dated proof (never seated). */
  readonly unseatedLocalOnlyTowns: readonly string[];
  /** Count of undated local.wv.gov rows blocked from seating a town independently. */
  readonly blockedLocalOnlyRows: number;
};

function normalizeTownKey(name: string): string {
  return words(name)
    .toLowerCase()
    .replace(/^(?:town|city|village|municipality)\s+of\s+/iu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function normalizedHolderKey(row: DirectoryRow): string | null {
  if (row.holder === null) return null;
  const key = nameKey(row.holder.first, row.holder.last) ?? row.holder.full.toLowerCase();
  return key !== '' ? key : null;
}

/**
 * Enforces the undated `local.wv.gov` corroboration guard:
 * - Undated `local.wv.gov` rows NEVER seat a town on their own (`unseatedLocalOnlyTowns`).
 * - Dated rows (from post-election vote articles or audits) are cross-checked against
 *   `local.wv.gov` rows for the same town.
 * - Any town where `local.wv.gov` contradicts the most recent dated vote (missing newly elected
 *   winners, showing a stale subset such as 2 of 7 elected, or listing unconfirmed names) is
 *   explicitly flagged and held in `heldTowns` instead of silently mixing rosters.
 */
export function confirmWithLocalWvGov(
  datedRows: readonly DirectoryRow[],
  localWvRows: readonly DirectoryRow[],
): LocalWvGovConfirmationResult {
  const datedByTown = new Map<string, { display: string; rows: DirectoryRow[] }>();
  for (const row of datedRows) {
    if (isLocalWvGovUndatedHost(row.sourceUrl)) {
      // Never accept an undated local.wv.gov row as dated proof.
      continue;
    }
    const key = normalizeTownKey(row.unit.name);
    if (key === '') continue;
    const entry = datedByTown.get(key) ?? { display: row.unit.name, rows: [] };
    entry.rows.push(row);
    datedByTown.set(key, entry);
  }

  const localByTown = new Map<string, { display: string; rows: DirectoryRow[] }>();
  for (const row of localWvRows) {
    const key = normalizeTownKey(row.unit.name);
    if (key === '') continue;
    const entry = localByTown.get(key) ?? { display: row.unit.name, rows: [] };
    entry.rows.push(row);
    localByTown.set(key, entry);
  }

  const unseatedLocalOnlyTowns: string[] = [];
  let blockedLocalOnlyRows = 0;
  for (const [townKey, localEntry] of localByTown) {
    if (!datedByTown.has(townKey)) {
      unseatedLocalOnlyTowns.push(localEntry.display);
      blockedLocalOnlyRows += localEntry.rows.length;
    }
  }

  const acceptedRows: DirectoryRow[] = [];
  const confirmedTowns: string[] = [];
  const heldTowns: LocalWvGovContradiction[] = [];

  for (const [townKey, datedEntry] of datedByTown) {
    const localEntry = localByTown.get(townKey);
    if (localEntry === undefined || localEntry.rows.length === 0) {
      acceptedRows.push(...datedEntry.rows);
      continue;
    }

    const datedNames = new Map<string, string>();
    const datedOfficeByRole = new Map<string, string>();
    for (const row of datedEntry.rows) {
      const k = normalizedHolderKey(row);
      if (k !== null && row.holder !== null) {
        datedNames.set(k, row.holder.full);
        const office = (row.officeTitle ?? '').toLowerCase();
        if (office === 'mayor' || office === 'recorder') {
          datedOfficeByRole.set(office, k);
        }
      }
    }

    const localNames = new Map<string, string>();
    const localOfficeByRole = new Map<string, string>();
    for (const row of localEntry.rows) {
      const k = normalizedHolderKey(row);
      if (k !== null && row.holder !== null) {
        localNames.set(k, row.holder.full);
        const office = (row.officeTitle ?? '').toLowerCase();
        if (office === 'mayor' || office === 'recorder') {
          localOfficeByRole.set(office, k);
        }
      }
    }

    const missingFromLocal: string[] = [];
    let confirmedCount = 0;
    for (const [k, displayName] of datedNames) {
      if (localNames.has(k)) {
        confirmedCount += 1;
      } else {
        missingFromLocal.push(displayName);
      }
    }

    const conflictingLocalNames: string[] = [];
    for (const [k, displayName] of localNames) {
      if (!datedNames.has(k)) {
        conflictingLocalNames.push(displayName);
      }
    }

    let roleConflict = false;
    for (const [role, datedKey] of datedOfficeByRole) {
      const localKey = localOfficeByRole.get(role);
      if (localKey !== undefined && localKey !== datedKey) {
        roleConflict = true;
      }
    }

    if (missingFromLocal.length > 0 || conflictingLocalNames.length > 0 || roleConflict) {
      const reasons: string[] = [];
      if (missingFromLocal.length > 0) {
        reasons.push(
          `local.wv.gov shows only ${String(confirmedCount)} of ${String(datedNames.size)} dated officials`,
        );
      }
      if (conflictingLocalNames.length > 0) {
        reasons.push(
          `local.wv.gov lists ${String(conflictingLocalNames.length)} unconfirmed/stale name(s)`,
        );
      }
      if (roleConflict) {
        reasons.push('local.wv.gov Mayor/Recorder contradicts dated vote');
      }
      heldTowns.push({
        town: datedEntry.display,
        reason: reasons.join('; '),
        datedCount: datedNames.size,
        confirmedCount,
        missingFromLocal,
        conflictingLocalNames,
        datedRows: datedEntry.rows,
        localRows: localEntry.rows,
        hold: true,
      });
      continue;
    }

    confirmedTowns.push(datedEntry.display);
    acceptedRows.push(...datedEntry.rows);
  }

  return {
    acceptedRows,
    confirmedTowns,
    heldTowns,
    unseatedLocalOnlyTowns,
    blockedLocalOnlyRows,
  };
}

export type WvdnSitemapEntry = {
  readonly url: string;
  readonly lastmod: string | null;
  readonly matchedTowns: readonly string[];
  readonly title: string | null;
};

export type ParseWvdnSitemapOptions = {
  /** Election date (`YYYY-MM-DD`) defining the post-election publication window. */
  readonly voteDate?: string | null;
  /** Earliest offset in days after `voteDate` (default `1` = day +1). */
  readonly windowMinDays?: number;
  /** Latest offset in days after `voteDate` (default `14` = day +14). */
  readonly windowMaxDays?: number;
  /** West Virginia town names to match against article URL slugs / titles. */
  readonly townNames?: readonly string[];
  /** Allowed sitemap hosts (defaults to WV local news hosts including `wvdn.com`). */
  readonly allowedHosts?: ReadonlySet<string>;
};

export type ParseWvdnSitemapResult = {
  readonly childSitemaps: readonly string[];
  readonly articles: readonly WvdnSitemapEntry[];
  readonly rejectedWpJsonCount: number;
  readonly rejectedWindowCount: number;
};

function isoDateDiffDays(fromIso: string, toIso: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(fromIso) || !/^\d{4}-\d{2}-\d{2}$/u.test(toIso)) {
    return null;
  }
  const fromMs = Date.parse(`${fromIso}T00:00:00Z`);
  const toMs = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return null;
  return Math.round((toMs - fromMs) / 86_400_000);
}

function extractIsoDate(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  const iso = /^(\d{4}-\d{2}-\d{2})/u.exec(trimmed);
  if (iso?.[1] !== undefined) return iso[1];
  return normalizeAuditDate(trimmed);
}

function isAllowedNewsUrl(rawUrl: string, allowedHosts: ReadonlySet<string>): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    if (!allowedHosts.has(parsed.hostname.toLowerCase())) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function townSlugVariants(town: string): readonly string[] {
  const lower = town.toLowerCase().trim();
  const hyphen = lower.replace(/\s+/gu, '-');
  const compact = lower.replace(/\s+/gu, '');
  return [lower, hyphen, compact];
}

/**
 * Parses standard XML sitemaps (`<sitemapindex>` and `<urlset>`) for WV municipal election result
 * articles. Explicitly rejects any `/wp-json/` REST URLs and filters articles to WV town name +
 * election-results keywords within the post-election window (default day +1 to day +14).
 */
export function parseWvdnSitemapUrls(
  xml: string,
  opts: ParseWvdnSitemapOptions = {},
): ParseWvdnSitemapResult {
  const allowedHosts = opts.allowedHosts ?? ALLOWED_SITEMAP_HOSTS;
  const towns = opts.townNames ?? DEFAULT_WV_TOWNS;
  const minDays = opts.windowMinDays ?? 1;
  const maxDays = opts.windowMaxDays ?? 14;
  const voteDate = opts.voteDate ?? null;

  const $ = load(xml, { xml: true });
  const childSitemaps: string[] = [];
  const articles: WvdnSitemapEntry[] = [];
  const seenSitemaps = new Set<string>();
  const seenArticles = new Set<string>();
  let rejectedWpJsonCount = 0;
  let rejectedWindowCount = 0;

  $('sitemap').each((_, el) => {
    const rawLoc = $(el).find('loc').first().text().trim();
    if (rawLoc === '') return;
    if (BLOCKED_WP_JSON_RE.test(rawLoc)) {
      rejectedWpJsonCount += 1;
      return;
    }
    const safe = isAllowedNewsUrl(rawLoc, allowedHosts);
    if (safe === null || seenSitemaps.has(safe)) return;
    seenSitemaps.add(safe);
    childSitemaps.push(safe);
  });

  $('url').each((_, el) => {
    const rawLoc = $(el).find('loc').first().text().trim();
    if (rawLoc === '') return;
    if (BLOCKED_WP_JSON_RE.test(rawLoc)) {
      rejectedWpJsonCount += 1;
      return;
    }
    const safe = isAllowedNewsUrl(rawLoc, allowedHosts);
    if (safe === null || seenArticles.has(safe)) return;

    const rawLastmod =
      $(el).find('lastmod').first().text().trim() ||
      $(el).find('news\\:publication_date, publication_date').first().text().trim();
    const lastmod = extractIsoDate(rawLastmod || undefined);

    if (voteDate !== null) {
      if (lastmod === null) {
        rejectedWindowCount += 1;
        return;
      }
      const diff = isoDateDiffDays(voteDate, lastmod);
      if (diff === null || diff < minDays || diff > maxDays) {
        rejectedWindowCount += 1;
        return;
      }
    }

    const rawTitle =
      $(el).find('news\\:title, title').first().text().trim() ||
      $(el).find('image\\:title').first().text().trim();
    const cleanedTitle = rawTitle !== '' ? stripInlinePii(words(rawTitle)).cleaned : null;

    const searchable = `${safe} ${cleanedTitle ?? ''}`.toLowerCase();
    if (!ELECTION_KEYWORD_RE.test(searchable)) {
      return;
    }

    const matchedTowns: string[] = [];
    for (const town of towns) {
      const variants = townSlugVariants(town);
      if (variants.some((v) => v !== '' && searchable.includes(v))) {
        matchedTowns.push(town);
      }
    }
    if (matchedTowns.length === 0) {
      return;
    }

    seenArticles.add(safe);
    articles.push({
      url: safe,
      lastmod,
      matchedTowns,
      title: cleanedTitle,
    });
  });

  return {
    childSitemaps,
    articles,
    rejectedWpJsonCount,
    rejectedWindowCount,
  };
}

export type WvVoteCandidate = {
  readonly name: string;
  readonly holder: HolderName;
  readonly votes: number;
  readonly elected: boolean;
};

export type WvParsedRace = {
  readonly town: string;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly seatsToFill: number;
  readonly candidates: readonly WvVoteCandidate[];
  readonly winners: readonly WvVoteCandidate[];
};

export type ParseWvVoteResultOptions = {
  readonly sourceUrl: string;
  readonly voteDate: string;
  readonly readOn: string;
  readonly county?: string | null;
  /** Default number of council seats to fill when a council heading omits an explicit seat count. */
  readonly defaultCouncilSeats?: number;
  /** Optional explicit town names to detect as section headers in addition to built-in WV towns. */
  readonly townNames?: readonly string[];
  /** Optional override for town-to-county mapping. */
  readonly countyByTown?: Readonly<Record<string, string>>;
};

export type ParseWvVoteResultOutput = {
  readonly rows: readonly DirectoryRow[];
  readonly races: readonly WvParsedRace[];
  readonly rejectedUnlabelledTowns: readonly string[];
  readonly statutoryTermStart: string;
  readonly unofficial: true;
  readonly piiTokensStripped: number;
  readonly droppedContact: number;
};

const STATUTORY_TERM_START_NOTE = 'W. Va. Code § 8-5-5';

function inferWvUnitKind(town: string, rawHeading: string): DirectoryUnitKind {
  if (/^\s*city\s+of\b/iu.test(rawHeading)) return 'city';
  if (/^\s*town\s+of\b/iu.test(rawHeading)) return 'town';
  if (/^\s*village\s+of\b/iu.test(rawHeading)) return 'village';
  return KNOWN_WV_CITY_NAMES.has(town.toLowerCase()) ? 'city' : 'town';
}

function cleanTownHeading(raw: string): string {
  return words(raw)
    .replace(/^(?:town|city|village|municipality)\s+of\s+/iu, '')
    .replace(/\s*(?:municipal\s+)?(?:election\s+)?results?\s*$/iu, '')
    .replace(/[:–—-]+$/u, '')
    .trim();
}

const RACE_HEADER_RE =
  /^(?:for\s+)?(mayor|recorder|city\s+recorder|town\s+recorder|city\s+council|town\s+council|common\s+council|municipal\s+council|council(?:\s+members?)?|council\s*[-–—:,]?\s*(?:ward\s+[a-z0-9]+|district\s+[a-z0-9]+|at[-\s]?large)|ward\s+[a-z0-9]+(?:\s+council)?|at[-\s]?large(?:\s+council)?)(?:\s*(?:\(([^)]*)\)|[-–—:]\s*(.*)))?:?$/iu;

const INLINE_SEAT_COUNT_RE =
  /\b(?:elect|vote\s+for|choose|top|select)\s+(\d{1,2})\b|\b(\d{1,2})\s+seats?\b/iu;

const CANDIDATE_VOTE_LINE_RE =
  /^([A-Z][\p{L}'’.-]+(?:\s+(?:[A-Z]\.?|[A-Z][\p{L}'’.-]+|(?:de|del|van|von|la|le|da|mc|mac)\b[\p{L}'’.-]*|Jr\.?|Sr\.?|II|III|IV)){1,5})(?:\s*\((?:incumbent|unopposed|write-?in|I|R|D|NP)\))?\s*(?:[-–—:,]|\s{2,}|\t|\s+)\s*(\d{1,6})(?:\s+votes?)?(?:\s*\((?:winner|elected|unopposed|incumbent)\))?\.?$/iu;

const CANDIDATE_PAREN_VOTE_RE =
  /^([A-Z][\p{L}'’.-]+(?:\s+(?:[A-Z]\.?|[A-Z][\p{L}'’.-]+|Jr\.?|Sr\.?|II|III|IV)){1,5})\s*\(\s*(\d{1,6})\s*(?:votes?)?\s*\)\.?$/iu;

function parseRaceHeading(
  line: string,
  defaultCouncilSeats: number,
): {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly seatsToFill: number;
} | null {
  const cleaned = words(line);
  const match = RACE_HEADER_RE.exec(cleaned);
  if (match?.[1] === undefined) return null;

  const core = words(match[1]);
  const qualifier = words(`${match[2] ?? ''} ${match[3] ?? ''}`);
  const combined = `${core} ${qualifier}`.trim();

  const explicitSeatsMatch = INLINE_SEAT_COUNT_RE.exec(combined);
  const explicitSeats =
    explicitSeatsMatch?.[1] !== undefined
      ? Number.parseInt(explicitSeatsMatch[1], 10)
      : explicitSeatsMatch?.[2] !== undefined
        ? Number.parseInt(explicitSeatsMatch[2], 10)
        : null;

  if (/^mayor$/iu.test(core)) {
    return { officeTitle: 'Mayor', bodyName: null, seat: null, seatsToFill: 1 };
  }
  if (/^(?:(?:city|town)\s+)?recorder$/iu.test(core)) {
    return { officeTitle: 'Recorder', bodyName: null, seat: null, seatsToFill: 1 };
  }

  const wardMatch = /\b((?:ward|district)\s+[a-z0-9]+)\b/iu.exec(combined);
  const isAtLarge = /\bat[-\s]?large\b/iu.test(combined);
  const seat = wardMatch?.[1] !== undefined ? words(wardMatch[1]) : isAtLarge ? 'At-Large' : null;
  const bodyName = /\bcity\b/iu.test(core)
    ? 'City Council'
    : /\btown\b/iu.test(core)
      ? 'Town Council'
      : 'Municipal Council';

  let seatsToFill: number;
  if (explicitSeats !== null && explicitSeats >= 1 && explicitSeats <= 12) {
    seatsToFill = explicitSeats;
  } else if (wardMatch !== null) {
    seatsToFill = 1;
  } else {
    seatsToFill = defaultCouncilSeats;
  }

  return {
    officeTitle: 'Council Member',
    bodyName,
    seat,
    seatsToFill,
  };
}

function parseCandidateVoteLine(
  line: string,
): { readonly holder: HolderName; readonly votes: number } | null {
  const trimmed = words(
    line.replace(/\(\s*(?:contact|email|e-?mail|phone|tel|fax|call|info)?\s*[,;:\s-]*\)/giu, ' '),
  ).replace(/^[•*·-]\s*/u, '');
  if (trimmed === '' || containsAnyPii(trimmed)) return null;
  if (
    /\b(?:total\s+votes|precincts?\s+reporting|voter\s+turnout|undervotes?|overvotes?|write-?ins?\s+total|ballots?\s+cast)\b/iu.test(
      trimmed,
    )
  ) {
    return null;
  }

  const match = CANDIDATE_VOTE_LINE_RE.exec(trimmed) ?? CANDIDATE_PAREN_VOTE_RE.exec(trimmed);
  if (match?.[1] === undefined || match[2] === undefined) return null;

  const votes = Number.parseInt(match[2], 10);
  if (!Number.isInteger(votes) || votes < 0) return null;

  const rawName = words(match[1]).replace(/^(?:Hon\.?|Mr\.?|Mrs\.?|Ms\.?|Dr\.?)\s+/iu, '');
  const holder = holderName(rawName);
  if (holder === null || holder.first === null || holder.last === null) return null;
  return { holder, votes };
}

function detectTownHeading(
  line: string,
  knownTowns: ReadonlyMap<string, string>,
): { readonly town: string; readonly rawHeading: string } | null {
  const trimmed = words(line);
  if (trimmed === '' || trimmed.length > 80) return null;
  // Never mistake a candidate-vote line or race heading for a town heading.
  if (/\d{1,6}\s*(?:votes?)?$/iu.test(trimmed)) return null;
  if (RACE_HEADER_RE.test(trimmed)) return null;

  const explicitPrefix =
    /^(?:(?:town|city|village|municipality)\s+of\s+)([A-Z][\p{L}'’.-]+(?:\s+[A-Z][\p{L}'’.-]+){0,3})(?:\s*(?:municipal\s+)?(?:election\s+)?results?)?:?$/u.exec(
      trimmed,
    );
  if (explicitPrefix?.[1] !== undefined) {
    const candidate = cleanTownHeading(explicitPrefix[1]);
    const canonical = knownTowns.get(candidate.toLowerCase()) ?? candidate;
    return { town: canonical, rawHeading: trimmed };
  }

  const normalized = cleanTownHeading(trimmed).toLowerCase();
  const known = knownTowns.get(normalized);
  if (known !== undefined) {
    return { town: known, rawHeading: trimmed };
  }
  return null;
}

function htmlToLines(html: string): readonly string[] {
  const $ = load(html);
  $('script, style, noscript, nav, footer, aside, form').remove();
  $('br').replaceWith('\n');
  $('p, div, li, tr, h1, h2, h3, h4, h5, h6, dt, dd').each((_, el) => {
    $(el).append('\n');
  });
  $('td, th').each((_, el) => {
    $(el).append(' — ');
  });
  const container = $('article, main, .entry-content, .post-content').first();
  const rawText = container.length > 0 ? container.text() : $.root().text();
  return rawText
    .replace(/\u00a0/gu, ' ')
    .split('\n')
    .map((line) => words(line).replace(/\s*—\s*$/u, ''))
    .filter((line) => line !== '');
}

/**
 * Parses a West Virginia post-election municipal vote-results HTML article.
 * - Extracts town, race (`Mayor`, `Recorder`, `Council` / `Ward` / `At-Large`), candidate name,
 *   and vote count.
 * - Ranks the top `N` winners per race according to seats to fill.
 * - Assigns the statutory July 1 term start (`YYYY-07-01`, W. Va. Code § 8-5-5).
 * - Marks night-of-vote counts clearly as unofficial (`quote` states night-of-vote count, not
 *   official canvass).
 * - Strictly rejects unlabelled candidate lists that do not identify which race each candidate
 *   ran in (recording the town in `rejectedUnlabelledTowns`).
 * - Strips all personal contact data immediately in memory.
 */
export function parseWvVoteResultArticleHtml(
  html: string,
  opts: ParseWvVoteResultOptions,
): ParseWvVoteResultOutput {
  const electionYear = opts.voteDate.slice(0, 4);
  const statutoryTermStart = /^\d{4}$/u.test(electionYear) ? `${electionYear}-07-01` : '';
  const defaultCouncilSeats = opts.defaultCouncilSeats ?? 5;

  const knownTowns = new Map<string, string>();
  for (const t of [...DEFAULT_WV_TOWNS, ...(opts.townNames ?? [])]) {
    knownTowns.set(t.toLowerCase(), t);
  }

  const rawLines = htmlToLines(html);
  let piiTokensStripped = 0;

  type ActiveRace = {
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly seat: string | null;
    readonly seatsToFill: number;
    readonly candidates: { readonly holder: HolderName; readonly votes: number }[];
  };

  type TownBlock = {
    readonly town: string;
    readonly rawHeading: string;
    readonly races: ActiveRace[];
    unlabelledCandidates: number;
  };

  const blocks: TownBlock[] = [];
  let currentTown: TownBlock | null = null;
  let currentRace: ActiveRace | null = null;

  for (const rawLine of rawLines) {
    const scrubbed = stripInlinePii(rawLine);
    piiTokensStripped += scrubbed.stripped;
    const line = scrubbed.cleaned;
    if (line === '') continue;

    const townHit = detectTownHeading(line, knownTowns);
    if (townHit !== null) {
      currentTown = {
        town: townHit.town,
        rawHeading: townHit.rawHeading,
        races: [],
        unlabelledCandidates: 0,
      };
      blocks.push(currentTown);
      currentRace = null;
      continue;
    }

    if (currentTown === null) continue;

    const raceHit = parseRaceHeading(line, defaultCouncilSeats);
    if (raceHit !== null) {
      currentRace = {
        ...raceHit,
        candidates: [],
      };
      currentTown.races.push(currentRace);
      continue;
    }

    const cand = parseCandidateVoteLine(line);
    if (cand !== null) {
      if (currentRace === null) {
        // Candidate votes appeared under a town without a race heading -> unlabelled list!
        currentTown.unlabelledCandidates += 1;
      } else {
        currentRace.candidates.push(cand);
      }
    }
  }

  const races: WvParsedRace[] = [];
  const rejectedUnlabelledTowns: string[] = [];
  const rawRows: DirectoryRow[] = [];

  for (const block of blocks) {
    if (block.unlabelledCandidates > 0 && block.races.length === 0) {
      rejectedUnlabelledTowns.push(block.town);
      continue;
    }

    const unitKind = inferWvUnitKind(block.town, block.rawHeading);
    const county = opts.countyByTown?.[block.town] ?? opts.county ?? null;

    for (const race of block.races) {
      if (race.candidates.length === 0) continue;

      const sorted = [...race.candidates].sort((a, b) => b.votes - a.votes);
      const seatLimit = Math.min(race.seatsToFill, sorted.length);
      const cutoffVotes = sorted[seatLimit - 1]?.votes ?? 0;
      const nextVotes = sorted[seatLimit]?.votes;

      // Guard against an unresolved tie right at the seat cutoff: do not over-seat tied candidates.
      const tieAtCutoff = nextVotes !== undefined && nextVotes === cutoffVotes;

      const ranked: WvVoteCandidate[] = sorted.map((entry, idx) => ({
        name: entry.holder.full,
        holder: entry.holder,
        votes: entry.votes,
        elected: tieAtCutoff ? entry.votes > cutoffVotes : idx < seatLimit,
      }));

      const winners = ranked.filter((c) => c.elected);
      races.push({
        town: block.town,
        officeTitle: race.officeTitle,
        bodyName: race.bodyName,
        seat: race.seat,
        seatsToFill: race.seatsToFill,
        candidates: ranked,
        winners,
      });

      for (const winner of winners) {
        const seatLabel = race.seat !== null ? ` (${race.seat})` : '';
        const quote = words(
          `Unofficial night-of-vote count (not official canvass): ${block.town} ${race.officeTitle}${seatLabel} — ${winner.name} (${String(winner.votes)} votes); statutory term start ${statutoryTermStart} (${STATUTORY_TERM_START_NOTE})`,
        );

        rawRows.push(
          directoryRow({
            directory: SOURCE_IDS[0],
            unit: {
              state: 'WV',
              name: block.town,
              kind: unitKind,
              county,
            },
            officeTitle: race.officeTitle,
            bodyName: race.bodyName,
            seat: race.seat,
            holder: winner.holder,
            termStart: statutoryTermStart !== '' ? statutoryTermStart : null,
            selection: 'elected',
            asOf: opts.voteDate,
            readOn: opts.readOn,
            sourceUrl: opts.sourceUrl,
            quote,
          }),
        );
      }
    }
  }

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    races,
    rejectedUnlabelledTowns,
    statutoryTermStart,
    unofficial: true,
    piiTokensStripped,
    droppedContact: cleaned.droppedContact,
  };
}

export type ParseWvSignedNoticeOptions = {
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly county?: string | null;
};

export type WvSignedNoticeSignatory = {
  readonly town: string;
  readonly title: 'Mayor' | 'Recorder';
  readonly holder: HolderName;
  readonly noticeDate: string | null;
};

export type ParseWvSignedNoticeResult = {
  readonly town: string | null;
  readonly noticeDate: string | null;
  readonly signatories: readonly WvSignedNoticeSignatory[];
  readonly rows: readonly DirectoryRow[];
  readonly rejectedReason: 'missing_header_town' | 'no_mayor_or_recorder_signature' | null;
  readonly piiTokensStripped: number;
  readonly droppedContact: number;
};

const HEADER_TOWN_RE =
  /\b(town|city|village|municipality)\s+of\s+([A-Z][\p{L}'’.-]+(?:\s+[A-Z][\p{L}'’.-]+){0,3})(?:,\s*(?:West\s+Virginia|WV))?\b/iu;

const NOTICE_DATE_PATTERNS: readonly RegExp[] = [
  /\bdated\s+(?:this\s+)?(\d{1,2}(?:st|nd|rd|th)?\s+day\s+of\s+[a-z]+,?\s+(?:19|20)\d{2})\b/iu,
  /\b(?:dated|date|published|posted|issued)\s*[:,-]?\s*([a-z]+\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+(?:19|20)\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|(?:19|20)\d{2}-\d{2}-\d{2})\b/iu,
];

function parseNoticeDateString(raw: string): string | null {
  const dayOfMatch =
    /^(\d{1,2})(?:st|nd|rd|th)?\s+day\s+of\s+([a-z]+),?\s+((?:19|20)\d{2})$/iu.exec(raw.trim());
  if (dayOfMatch?.[1] !== undefined && dayOfMatch[2] !== undefined && dayOfMatch[3] !== undefined) {
    return normalizeAuditDate(`${dayOfMatch[2]} ${dayOfMatch[1]}, ${dayOfMatch[3]}`);
  }
  return normalizeAuditDate(raw);
}

const SIGNED_INLINE_RE =
  /^(?:(?:\/s\/|s\/|signed\s*[:-]|attest\s*[:-]|by\s*[:-])\s*)?([A-Z][\p{L}'’.-]+(?:\s+(?:[A-Z]\.?|[A-Z][\p{L}'’.-]+|Jr\.?|Sr\.?|II|III|IV)){1,5})\s*,\s*(?:(?:town|city|municipal)\s+)?(mayor|recorder)\b/iu;

const SIGNED_TITLE_FIRST_RE =
  /^(?:(?:\/s\/|s\/|signed\s*[:-]|attest\s*[:-]|by\s*[:-])\s*)?(?:(?:town|city|municipal)\s+)?(mayor|recorder)\s*[:-]\s*([A-Z][\p{L}'’.-]+(?:\s+(?:[A-Z]\.?|[A-Z][\p{L}'’.-]+|Jr\.?|Sr\.?|II|III|IV)){1,5})\b/iu;

const STANDALONE_ROLE_LINE_RE = /^(?:(?:town|city|municipal)\s+)?(mayor|recorder)\.?$/iu;

const NON_SIGNATORY_TITLE_RE =
  /\b(?:attorney|solicitor|notary|manager|administrator|clerk|engineer|treasurer|superintendent)\b/iu;

/**
 * Parses a West Virginia statutory municipal notice signed by a Mayor or Recorder.
 * Takes the town name strictly from the notice header (never guessing from body text), records
 * signatory name, title (`Mayor` or `Recorder`), town, and notice date, and strips all contact
 * PII immediately in memory.
 */
export function parseWvSignedTownNotice(
  text: string,
  opts: ParseWvSignedNoticeOptions,
): ParseWvSignedNoticeResult {
  const rawLines = text.replace(/\r\n?/gu, '\n').split('\n');
  let piiTokensStripped = 0;
  const lines: string[] = [];

  for (const rawLine of rawLines) {
    const res = stripInlinePii(rawLine);
    piiTokensStripped += res.stripped;
    const trimmed = words(res.cleaned);
    if (trimmed !== '') lines.push(trimmed);
  }

  // Strictly extract town name from the notice header (first 6 non-empty lines).
  let headerTown: string | null = null;
  let headerKind: DirectoryUnitKind = 'town';
  for (const headerLine of lines.slice(0, 6)) {
    const match = HEADER_TOWN_RE.exec(headerLine);
    if (match?.[1] !== undefined && match[2] !== undefined) {
      const rawKind = match[1].toLowerCase();
      headerKind = rawKind === 'city' ? 'city' : rawKind === 'village' ? 'village' : 'town';
      const rawTown = words(match[2])
        .replace(/\b(?:public\s+notice|notice|west\s+virginia|wv)\b.*$/iu, '')
        .replace(/[,:–—-]+$/u, '')
        .trim();
      if (rawTown !== '') {
        headerTown =
          rawTown === rawTown.toUpperCase()
            ? rawTown.toLowerCase().replace(/\b[a-z]/gu, (ch) => ch.toUpperCase())
            : rawTown;
        break;
      }
    }
  }

  if (headerTown === null) {
    return {
      town: null,
      noticeDate: null,
      signatories: [],
      rows: [],
      rejectedReason: 'missing_header_town',
      piiTokensStripped,
      droppedContact: 0,
    };
  }

  const fullCleaned = lines.join('\n');
  let noticeDate: string | null = null;
  for (const re of NOTICE_DATE_PATTERNS) {
    const match = re.exec(fullCleaned);
    if (match?.[1] !== undefined) {
      noticeDate = parseNoticeDateString(match[1]);
      if (noticeDate !== null) break;
    }
  }

  const signatories: WvSignedNoticeSignatory[] = [];
  const seen = new Set<string>();

  const addSignatory = (rawName: string, rawTitle: string): void => {
    if (NON_SIGNATORY_TITLE_RE.test(rawTitle)) return;
    const title: 'Mayor' | 'Recorder' = /mayor/iu.test(rawTitle) ? 'Mayor' : 'Recorder';
    const cleanedName = words(rawName)
      .replace(/^(?:\/s\/|s\/|signed\s*[:-]|attest\s*[:-]|by\s*[:-])\s*/iu, '')
      .replace(/^(?:Hon\.?|Mr\.?|Mrs\.?|Ms\.?|Dr\.?)\s+/iu, '');
    const holder = holderName(cleanedName);
    if (holder === null || holder.first === null || holder.last === null) return;
    const personKey = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    const key = `${title}|${personKey}`;
    if (seen.has(key)) return;
    seen.add(key);
    signatories.push({
      town: headerTown,
      title,
      holder,
      noticeDate,
    });
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (NON_SIGNATORY_TITLE_RE.test(line)) continue;

    const inline = SIGNED_INLINE_RE.exec(line);
    if (inline?.[1] !== undefined && inline[2] !== undefined) {
      addSignatory(inline[1], inline[2]);
      continue;
    }

    const titleFirst = SIGNED_TITLE_FIRST_RE.exec(line);
    if (titleFirst?.[1] !== undefined && titleFirst[2] !== undefined) {
      addSignatory(titleFirst[2], titleFirst[1]);
      continue;
    }

    // Two-line signature block: line i = `/s/ Name` or `Name`, line i+1 = `Mayor` / `Town Recorder`
    const nextLine = lines[i + 1];
    if (nextLine !== undefined && STANDALONE_ROLE_LINE_RE.test(nextLine)) {
      const roleMatch = STANDALONE_ROLE_LINE_RE.exec(nextLine);
      if (roleMatch?.[1] !== undefined) {
        addSignatory(line, roleMatch[1]);
        i += 1;
      }
    }
  }

  if (signatories.length === 0) {
    return {
      town: headerTown,
      noticeDate,
      signatories: [],
      rows: [],
      rejectedReason: 'no_mayor_or_recorder_signature',
      piiTokensStripped,
      droppedContact: 0,
    };
  }

  const rawRows: DirectoryRow[] = signatories.map((sig) =>
    directoryRow({
      directory: SOURCE_IDS[0],
      unit: {
        state: 'WV',
        name: sig.town,
        kind: headerKind,
        county: opts.county ?? null,
      },
      officeTitle: sig.title,
      holder: sig.holder,
      selection: 'elected',
      asOf: sig.noticeDate,
      readOn: opts.readOn,
      sourceUrl: opts.sourceUrl,
      quote: words(
        `Signed municipal notice (${sig.town}${sig.noticeDate !== null ? `, dated ${sig.noticeDate}` : ''}): ${sig.holder.full}, ${sig.title}`,
      ),
    }),
  );

  const cleaned = cleanRows(rawRows);
  return {
    town: headerTown,
    noticeDate,
    signatories,
    rows: cleaned.rows,
    rejectedReason: null,
    piiTokensStripped,
    droppedContact: cleaned.droppedContact,
  };
}

export type ReadWvMunicipalVoteArticlesOptions = {
  /** Sitemap URLs to scan (defaults to `[WV_WVDN_SITEMAP_URL]`). Never requests `/wp-json/`. */
  readonly sitemapUrls?: readonly string[];
  /** Curated seed articles to fetch in addition to sitemap hits. */
  readonly seedArticles?: readonly WvSeedResultArticle[];
  /** Municipal vote date (`YYYY-MM-DD`) used for the sitemap window and July 1 term start. */
  readonly voteDate?: string;
  /** Optional statutory signed notice URLs to fetch and parse. */
  readonly signedNoticeUrls?: readonly { readonly url: string; readonly county?: string | null }[];
  /** Optional undated `local.wv.gov` rows to cross-check via `confirmWithLocalWvGov`. */
  readonly localWvGovRows?: readonly DirectoryRow[];
  /** Maximum article pages to fetch in one run. */
  readonly maxArticles?: number;
};

function isAllowedWvNewsHost(url: string): boolean {
  if (BLOCKED_WP_JSON_RE.test(url)) return false;
  if (isLocalWvGovUndatedHost(url)) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && ALLOWED_SITEMAP_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Reads West Virginia post-election municipal vote articles discovered from XML sitemaps and seed
 * result URLs, optionally parses statutory signed notices, cross-checks against undated
 * `local.wv.gov` rows when supplied, and returns contact-free `DirectoryRow` records.
 */
export async function readWvMunicipalVoteArticles(
  ctx: RunContext,
  opts: ReadWvMunicipalVoteArticlesOptions = {},
): Promise<DirectoryRead> {
  const directory = SOURCE_IDS[0];
  const voteDate = opts.voteDate ?? '2025-06-10';
  const sitemapUrls = opts.sitemapUrls ?? [WV_WVDN_SITEMAP_URL];
  const seedArticles = opts.seedArticles ?? WV_SEED_RESULT_ARTICLES;
  const maxArticles = opts.maxArticles ?? 40;

  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  const targetArticles = new Map<
    string,
    { readonly url: string; readonly voteDate: string; readonly county: string | null }
  >();

  for (const seed of seedArticles) {
    if (isAllowedWvNewsHost(seed.url)) {
      targetArticles.set(seed.url, {
        url: seed.url,
        voteDate: seed.voteDate,
        county: seed.county,
      });
    }
  }

  let documents = 0;
  let droppedContact = 0;
  const visitedSitemaps = new Set<string>();
  const sitemapQueue: string[] = [...sitemapUrls];

  while (sitemapQueue.length > 0 && visitedSitemaps.size < 20) {
    const nextUrl = sitemapQueue.shift();
    if (nextUrl === undefined || visitedSitemaps.has(nextUrl)) continue;
    if (BLOCKED_WP_JSON_RE.test(nextUrl) || !isAllowedWvNewsHost(nextUrl)) {
      refused.push(nextUrl);
      continue;
    }
    visitedSitemaps.add(nextUrl);

    const res = await ctx.fetcher.fetch({
      url: nextUrl,
      class: 'adapter',
      state: 'WV',
      maxBytes: MAX_XML_BYTES,
      followRedirect: isAllowedWvNewsHost,
    });
    if (res.kind === 'not_modified') continue;
    if (res.kind !== 'ok') {
      const failure = failureOf(nextUrl, res);
      if (sitemapUrls.includes(nextUrl) && seedArticles.length === 0) {
        return readFailure(directory, failure);
      }
      if (failure.kind === 'refused') refused.push(nextUrl);
      else failed.push(nextUrl);
      continue;
    }

    const bytes = await ctx.bucket.getBytes(res.cacheKey);
    if (bytes === null) {
      failed.push(nextUrl);
      continue;
    }
    documents += 1;

    const parsedSitemap = parseWvdnSitemapUrls(Buffer.from(bytes).toString('utf8'), {
      voteDate,
    });
    for (const child of parsedSitemap.childSitemaps) {
      if (!visitedSitemaps.has(child)) sitemapQueue.push(child);
    }
    for (const hit of parsedSitemap.articles) {
      if (!targetArticles.has(hit.url)) {
        targetArticles.set(hit.url, { url: hit.url, voteDate, county: null });
      }
    }
  }

  const allRows: DirectoryRow[] = [];
  const articlesToFetch = [...targetArticles.values()].slice(0, Math.max(0, maxArticles));

  for (const target of articlesToFetch) {
    if (BLOCKED_WP_JSON_RE.test(target.url) || isLocalWvGovUndatedHost(target.url)) {
      refused.push(target.url);
      continue;
    }
    const res = await ctx.fetcher.fetch({
      url: target.url,
      class: 'adapter',
      state: 'WV',
      maxBytes: MAX_HTML_BYTES,
      followRedirect: isAllowedWvNewsHost,
    });
    if (res.kind === 'not_modified') continue;
    if (res.kind !== 'ok') {
      const failure = failureOf(target.url, res);
      if (failure.kind === 'refused') refused.push(target.url);
      else failed.push(target.url);
      continue;
    }

    const bytes = await ctx.bucket.getBytes(res.cacheKey);
    if (bytes === null) {
      failed.push(target.url);
      continue;
    }
    documents += 1;

    const parsed = parseWvVoteResultArticleHtml(Buffer.from(bytes).toString('utf8'), {
      sourceUrl: target.url,
      voteDate: target.voteDate,
      readOn: ctx.today,
      county: target.county,
    });
    droppedContact += parsed.droppedContact;
    allRows.push(...parsed.rows);
    for (const unlabelledTown of parsed.rejectedUnlabelledTowns) {
      if (!looksPersonal(unlabelledTown)) {
        unreadLines.push(`Rejected unlabelled candidate vote list: ${unlabelledTown}`);
      }
    }
  }

  for (const notice of opts.signedNoticeUrls ?? []) {
    if (isLocalWvGovUndatedHost(notice.url)) {
      refused.push(notice.url);
      continue;
    }
    const res = await ctx.fetcher.fetch({
      url: notice.url,
      class: 'adapter',
      state: 'WV',
      maxBytes: MAX_HTML_BYTES,
    });
    if (res.kind !== 'ok') {
      const failure = failureOf(notice.url, res);
      if (failure.kind === 'refused') refused.push(notice.url);
      else failed.push(notice.url);
      continue;
    }
    const bytes = await ctx.bucket.getBytes(res.cacheKey);
    if (bytes === null) {
      failed.push(notice.url);
      continue;
    }
    documents += 1;
    const htmlOrText = Buffer.from(bytes).toString('utf8');
    const plainText = /<[a-z][\s\S]*>/iu.test(htmlOrText)
      ? htmlToLines(htmlOrText).join('\n')
      : htmlOrText;
    const parsedNotice = parseWvSignedTownNotice(plainText, {
      sourceUrl: notice.url,
      readOn: ctx.today,
      county: notice.county ?? null,
    });
    droppedContact += parsedNotice.droppedContact;
    allRows.push(...parsedNotice.rows);
  }

  let finalRows: readonly DirectoryRow[] = allRows;
  if (opts.localWvGovRows !== undefined && opts.localWvGovRows.length > 0) {
    const confirmed = confirmWithLocalWvGov(allRows, opts.localWvGovRows);
    finalRows = confirmed.acceptedRows;
    for (const held of confirmed.heldTowns) {
      unreadLines.push(
        `Held WV town due to local.wv.gov contradiction (${held.town}): ${held.reason}`,
      );
    }
  }

  const cleaned = cleanRows(finalRows);
  droppedContact += cleaned.droppedContact;

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines: withoutContact(unreadLines),
  };
}
