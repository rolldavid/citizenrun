// New York State Association of Town Superintendents of Highways (NYSAOTSOH) individual member
// directory reader (`https://www.nystownhwys.org/membership-directory/individual`).
//
// Walks the public A-Z letter index pages and individual member profile pages, keeps only
// entries affiliated with a New York town (`Town of <Name>`), drops vendors, commercial firms,
// counties, cities, and villages, strips all email, phone, and mailing address details strictly
// in memory, and tags every row as listed by the association (never official) so certified
// November 2025 and 2026 election results always take precedence.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './state-local-rosters/types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['ny-town-highways'] as const;

export const NY_TOWN_HWYS_INDEX_URL = 'https://www.nystownhwys.org/membership-directory/individual';

export const NY_TOWN_HIGHWAYS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NY',
  name: 'New York State Association of Town Superintendents of Highways Individual Directory',
  publisher: 'New York State Association of Town Superintendents of Highways',
  url: NY_TOWN_HWYS_INDEX_URL,
  hosts: ['www.nystownhwys.org'],
  form: 'html',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: 'https://www.nystownhwys.org/membership-directory/individual',
    sentence:
      'Public individual membership directory accessible without sign-in; only town-affiliated names are retained as association listings with all contact details discarded on read.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Reads the A-Z individual directory pages and member detail pages, keeping Town of X entries as association listings while dropping vendors, counties, cities, and villages and preserving official 2025/2026 election result precedence.',
};

const MAX_PAGE_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

const EXCLUDED_ORG_RE =
  /\b(?:county(?:\s+of)?|city\s+of|village\s+of|state\s+of|dot|department\s+of\s+transportation|inc\.?|llc|ltd\.?|corp\.?|corporation|company|co\.|supply|supplies|equipment|paving|asphalt|truck(?:s|ing)?|salt|aggregate|concrete|machinery|sales|service(?:s)?|engineering|consultants?|associates|contractor|dealer|rental|vendor|products|industries|solutions|retired|life\s+member|honorary)\b/iu;

const TOWN_OF_RE =
  /\bTown\s+of\s+([A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){0,3})(?=$|[,;|(\n]|\s+(?:Highway|Dept|Department|NY\b|New\s+York\b))/iu;

const TRAILING_TOWN_RE =
  /^([A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){0,3})\s+Town(?:\s+Highway(?:\s+Department)?)?$/iu;

const COUNTY_LINE_RE = /\b([A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){0,2})\s+County\b/iu;

const EMAIL_OR_PHONE_OR_STREET_RE =
  /(?:[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}|\b\d{1,6}\s+[A-Za-z0-9.'-]+\s+(?:St|Street|Rd|Road|Ave|Avenue|Dr|Drive|Ln|Lane|Blvd|Way|Hwy|Highway|Route|Rt\.?|P\.?O\.?\s*Box)\b)/iu;

const BLOCKED_PERSON_RE =
  /\b(?:vacant|vacancy|tbd|unknown|open|deputy\s+only|highway\s+department|town\s+of)\b/iu;

/** New York town names that exist in more than one county and require county disambiguation. */
export const DUPLICATE_NY_TOWN_NAMES: ReadonlySet<string> = new Set([
  'albion',
  'ashland',
  'brighton',
  'chester',
  'clinton',
  'dickinson',
  'franklin',
  'fremont',
  'greenville',
  'lewis',
  'morris',
]);

export type NyTownHwysMemberLink = {
  readonly url: string;
  readonly memberNumber: number | null;
  readonly displayName: string | null;
};

export type NyTownHwysIndexParse = {
  readonly letterUrls: readonly string[];
  readonly memberLinks: readonly NyTownHwysMemberLink[];
};

export type NyTownHwysMemberParseOptions = {
  readonly memberUrl: string;
  readonly readOn: string;
  readonly memberNumber?: number | null;
  /** Optional county lookup keyed by member number bracket or exact member number for duplicate town names. */
  readonly countyByMemberNumber?: ReadonlyMap<number, string>;
};

export type NyTownHwysMemberParseOutcome =
  | { readonly kind: 'ok'; readonly row: DirectoryRow }
  | {
      readonly kind: 'skip';
      readonly reason: 'non_town' | 'vendor' | 'ambiguous_town' | 'unparsed';
    };

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sameAllowedHost(target: URL, base: URL): boolean {
  const host = target.hostname.toLowerCase().replace(/^www\./u, '');
  const baseHost = base.hostname.toLowerCase().replace(/^www\./u, '');
  return target.protocol === 'https:' && host === baseHost;
}

function extractMemberNumber(url: URL): number | null {
  const fromQuery = url.searchParams.get('id') ?? url.searchParams.get('member');
  if (fromQuery !== null && /^\d+$/u.test(fromQuery)) return Number(fromQuery);
  const fromPath = /\/(?:member|profile|individual)\/(\d+)(?:\/|$)/iu.exec(url.pathname)?.[1];
  if (fromPath !== undefined) return Number(fromPath);
  const tailNum = /-(\d+)(?:\/|\.html?)?$/u.exec(url.pathname)?.[1];
  return tailNum !== undefined ? Number(tailNum) : null;
}

/**
 * Parses a NYSAOTSOH individual directory index or letter page, extracting same-host A-Z letter
 * pagination URLs and individual member profile URLs.
 */
export function parseNyTownHwysIndexHtml(
  html: string,
  pageUrl: string = NY_TOWN_HWYS_INDEX_URL,
): NyTownHwysIndexParse {
  const base = new URL(pageUrl);
  const $ = load(html);

  const letterUrls = new Set<string>();
  const memberByUrl = new Map<string, NyTownHwysMemberLink>();

  $('a[href]').each((_, el) => {
    const rawHref = ($(el).attr('href') ?? '').trim();
    if (
      rawHref === '' ||
      rawHref.startsWith('#') ||
      /^(?:mailto:|tel:|javascript:)/iu.test(rawHref)
    ) {
      return;
    }
    let resolved: URL;
    try {
      resolved = new URL(rawHref, base);
    } catch {
      return;
    }
    resolved.hash = '';
    if (!sameAllowedHost(resolved, base)) return;

    const anchorText = words($(el).text());
    const pathname = resolved.pathname.toLowerCase();

    // Letter pagination link (e.g. `?letter=A`, `?alpha=B`, `/membership-directory/individual/a`,
    // `/membership-directory/individual/letter/A`)
    if (
      /^[A-Z]$/u.test(anchorText) &&
      (resolved.searchParams.has('letter') ||
        resolved.searchParams.has('alpha') ||
        resolved.searchParams.has('char') ||
        /\/membership-directory\/individual\/(?:letter\/)?[a-z]\/?$/u.test(pathname))
    ) {
      letterUrls.add(resolved.href);
      return;
    }

    // Individual member profile link
    const isProfilePath =
      /\/membership-directory\/individual\/(?:member|profile|detail|view|\d+)/iu.test(pathname) ||
      (/\/membership-directory\/individual\b/iu.test(pathname) &&
        (resolved.searchParams.has('id') || resolved.searchParams.has('member'))) ||
      /\/(?:member-profile|directory-member)\//iu.test(pathname);

    if (!isProfilePath) return;
    if (memberByUrl.has(resolved.href)) return;

    memberByUrl.set(resolved.href, {
      url: resolved.href,
      memberNumber: extractMemberNumber(resolved),
      displayName:
        anchorText !== '' && !EMAIL_OR_PHONE_OR_STREET_RE.test(anchorText) ? anchorText : null,
    });
  });

  return {
    letterUrls: [...letterUrls].sort(byteOrder),
    memberLinks: [...memberByUrl.values()].sort(
      (a, b) =>
        (a.memberNumber ?? Number.MAX_SAFE_INTEGER) - (b.memberNumber ?? Number.MAX_SAFE_INTEGER) ||
        byteOrder(a.url, b.url),
    ),
  };
}

function cleanTownName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\b(?:Highway|Department|Dept\.?|NY|New\s+York)\b.*$/iu, '')
    .replace(/^Town\s+of\s+/iu, '')
    .replace(/\s+Town$/iu, '')
    .replace(/[.,;:|]+$/gu, '')
    .trim();
  if (cleaned.length < 2 || /\d/u.test(cleaned)) return null;
  if (EXCLUDED_ORG_RE.test(cleaned)) return null;
  return cleaned;
}

/**
 * Parses a single NYSAOTSOH member profile page into a clean `DirectoryRow`, keeping only
 * `Town of <Name>` affiliations, dropping vendors/counties/cities/villages, stripping all
 * contact PII in memory, and marking the row as an association directory listing.
 */
export function parseNyTownHwysMemberHtml(
  html: string,
  opts: NyTownHwysMemberParseOptions,
): NyTownHwysMemberParseOutcome {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { kind: 'skip', reason: 'unparsed' };
  }

  const $ = load(html);
  $('script, style, noscript, nav, header, footer').remove();

  // Extract candidate person name from primary heading or member-name field.
  const nameCandidates: string[] = [];
  for (const selector of [
    '.member-name',
    '.directory-member-name',
    '[data-field="name"]',
    'h1',
    'h2',
  ]) {
    const text = words($(selector).first().text());
    if (text !== '' && !/membership\s+directory|individual\s+directory/iu.test(text)) {
      nameCandidates.push(text);
    }
  }

  let parsedHolder: ReturnType<typeof holderName> = null;
  for (const candidate of nameCandidates) {
    if (BLOCKED_PERSON_RE.test(candidate) || EMAIL_OR_PHONE_OR_STREET_RE.test(candidate)) continue;
    const h = holderName(candidate);
    if (h !== null && h.first !== null && h.last !== null && !hasUnsafeComma(candidate, h)) {
      parsedHolder = h;
      break;
    }
  }
  if (parsedHolder === null) {
    return { kind: 'skip', reason: 'unparsed' };
  }

  // Collect sanitized non-PII lines from the profile body, plus labeled metadata pairs
  // (e.g. `<dt>County</dt><dd>Albany</dd>` or `<th>County</th><td>Albany</td>`).
  let countyName: string | null = null;
  const cleanCountyLabel = (raw: string): string | null => {
    const cleaned = words(raw)
      .replace(/^county\s*[:–—-]\s*/iu, '')
      .replace(/(?:,\s*|\s+)(?:NY|New\s+York)(?:\s+\d{5}(?:-\d{4})?)?$/iu, '')
      .replace(/\s+county$/iu, '')
      .replace(/[.,;:|]+$/gu, '')
      .trim();
    if (
      cleaned.length < 2 ||
      cleaned.length > 40 ||
      /\d/u.test(cleaned) ||
      EMAIL_OR_PHONE_OR_STREET_RE.test(cleaned) ||
      /^(?:none|n\/a|unknown|select|county|state|new\s+york)$/iu.test(cleaned)
    ) {
      return null;
    }
    return cleaned;
  };

  $('dt, th, label, strong, b').each((_, el) => {
    if (countyName !== null) return;
    const label = words($(el).text()).replace(/:$/u, '').trim();
    if (!/^county$/iu.test(label)) return;
    const sibling = $(el).next('dd, td, span, div, p');
    if (sibling.length > 0) {
      countyName = cleanCountyLabel(sibling.first().text());
      return;
    }
    const parentText = words($(el).parent().text());
    const afterLabel = parentText.replace(/^county\s*[:–—-]?\s*/iu, '');
    if (afterLabel !== parentText) {
      countyName = cleanCountyLabel(afterLabel);
    }
  });

  const lines: string[] = [];
  $('p, li, div, td, dd, span').each((_, el) => {
    if ($(el).children('p, li, div, table').length > 0) return;
    const line = words($(el).text());
    if (line === '' || line.length > 180) return;
    if (EMAIL_OR_PHONE_OR_STREET_RE.test(line)) return;
    lines.push(line);
  });

  // Check for explicit vendor/commercial/county/village/city affiliation first.
  let townName: string | null = null;
  let sawExcludedOrg = false;

  for (const line of lines) {
    if (line.toLowerCase() === parsedHolder.full.toLowerCase()) continue;

    if (/^county\s*[:–—-]\s*.+$/iu.test(line)) {
      const candidate = cleanCountyLabel(line);
      if (candidate !== null) countyName = candidate;
      continue;
    }

    const townOfMatch = TOWN_OF_RE.exec(line);
    if (townOfMatch?.[1] !== undefined) {
      const cleaned = cleanTownName(townOfMatch[1]);
      if (cleaned !== null) {
        townName = cleaned;
        const inlineCounty = COUNTY_LINE_RE.exec(
          line.slice(townOfMatch.index + townOfMatch[0].length),
        );
        if (countyName === null && inlineCounty?.[1] !== undefined) {
          countyName = cleanCountyLabel(inlineCounty[1]);
        }
        continue;
      }
    }

    const trailingTown = TRAILING_TOWN_RE.exec(line);
    if (trailingTown?.[1] !== undefined) {
      const cleaned = cleanTownName(trailingTown[1]);
      if (cleaned !== null) {
        townName = cleaned;
        continue;
      }
    }

    const countyMatch = COUNTY_LINE_RE.exec(line);
    if (countyMatch?.[1] !== undefined && !/\bTown\s+of\b/iu.test(line)) {
      if (
        /^(?:organization|employer|affiliation|municipality)\s*:/iu.test(line) ||
        /\bcounty\s+(?:highway|dpw|department|dept|of\s+|government|road|public\s+works)\b/iu.test(
          line,
        )
      ) {
        sawExcludedOrg = true;
        continue;
      }
      // Standalone county metadata line (e.g. "Albany County" or "Tompkins County, NY").
      const standaloneCounty =
        /^([A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){0,2})\s+County(?:,?\s*(?:NY|New\s+York))?$/iu.exec(
          line,
        );
      if (standaloneCounty?.[1] !== undefined) {
        if (countyName === null) {
          countyName = cleanCountyLabel(standaloneCounty[1]);
        }
        continue;
      }
    }

    if (EXCLUDED_ORG_RE.test(line)) {
      sawExcludedOrg = true;
    }
  }

  if (townName === null) {
    return { kind: 'skip', reason: sawExcludedOrg ? 'vendor' : 'non_town' };
  }

  if (countyName === null && opts.memberNumber !== null && opts.memberNumber !== undefined) {
    countyName = opts.countyByMemberNumber?.get(opts.memberNumber) ?? null;
  }

  if (DUPLICATE_NY_TOWN_NAMES.has(townName.toLowerCase()) && countyName === null) {
    return { kind: 'skip', reason: 'ambiguous_town' };
  }

  const quote = words(
    [
      parsedHolder.full,
      `Town of ${townName}`,
      ...(countyName !== null ? [`${countyName} County`] : []),
      `Listed by the association on ${opts.readOn}`,
    ].join(' | '),
  );

  const row = directoryRow({
    directory: NY_TOWN_HIGHWAYS.key,
    unit: {
      state: 'NY',
      name: townName,
      kind: 'town',
      county: countyName,
    },
    officeTitle: 'Superintendent of Highways',
    holder: parsedHolder,
    selection: 'elected',
    sourceUrl: opts.memberUrl,
    quote,
    readOn: opts.readOn,
  });

  const cleaned = cleanRows([row]);
  if (cleaned.rows.length !== 1 || cleaned.rows[0] === undefined) {
    return { kind: 'skip', reason: 'unparsed' };
  }
  return { kind: 'ok', row: cleaned.rows[0] };
}

/**
 * Enforces official-result precedence: removes any association directory row for a New York town
 * whose Superintendent of Highways seat is already named by an official November 2025 or November
 * 2026 election result.
 */
export function filterNyTownHwysByOfficialResults(
  associationRows: readonly DirectoryRow[],
  officialTownKeys: ReadonlySet<string>,
): readonly DirectoryRow[] {
  return associationRows.filter((row) => {
    const bareKey = row.unit.name.toLowerCase().trim();
    const countyKey =
      row.unit.county !== null ? `${row.unit.county.toLowerCase().trim()}|${bareKey}` : null;
    if (countyKey !== null && officialTownKeys.has(countyKey)) return false;
    return !officialTownKeys.has(bareKey);
  });
}

export type ReadNyTownHwysOptions = {
  readonly indexUrl?: string;
  readonly maxMembers?: number;
  readonly countyByMemberNumber?: ReadonlyMap<number, string>;
};

/**
 * Reads the NYSAOTSOH individual membership directory: walks the A-Z letter pages and individual
 * member pages, keeping Town of X entries as association listings and dropping all contact PII.
 */
export async function readNyTownHighways(
  ctx: RunContext,
  options: ReadNyTownHwysOptions = {},
): Promise<DirectoryRead> {
  const indexUrl = options.indexUrl ?? NY_TOWN_HWYS_INDEX_URL;
  const first = await fetchBody(ctx, indexUrl, {
    class: 'crawl',
    maxBytes: MAX_PAGE_BYTES,
    state: 'NY',
  });
  if (first.kind !== 'ok') return readFailure(NY_TOWN_HIGHWAYS.key, first);

  const firstHtml = new TextDecoder('utf-8').decode(first.bytes);
  const firstParsed = parseNyTownHwysIndexHtml(firstHtml, first.finalUrl);

  const memberLinks = new Map<string, NyTownHwysMemberLink>();
  for (const link of firstParsed.memberLinks) {
    memberLinks.set(link.url, link);
  }

  let documents = 1;
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];

  for (const letterUrl of firstParsed.letterUrls) {
    if (letterUrl === first.finalUrl) continue;
    const res = await fetchBody(ctx, letterUrl, {
      class: 'crawl',
      maxBytes: MAX_PAGE_BYTES,
      state: 'NY',
    });
    if (res.kind === 'deferred') {
      return { kind: 'deferred', directory: NY_TOWN_HIGHWAYS.key };
    }
    if (res.kind === 'refused') {
      refused.push(letterUrl);
      break;
    }
    if (res.kind !== 'ok') {
      failed.push(letterUrl);
      continue;
    }
    documents += 1;
    const html = new TextDecoder('utf-8').decode(res.bytes);
    for (const link of parseNyTownHwysIndexHtml(html, res.finalUrl).memberLinks) {
      if (!memberLinks.has(link.url)) memberLinks.set(link.url, link);
    }
  }

  const orderedMembers = [...memberLinks.values()].sort(
    (a, b) =>
      (a.memberNumber ?? Number.MAX_SAFE_INTEGER) - (b.memberNumber ?? Number.MAX_SAFE_INTEGER) ||
      byteOrder(a.url, b.url),
  );
  const limit = options.maxMembers ?? orderedMembers.length;

  const rawRows: DirectoryRow[] = [];

  for (const member of orderedMembers.slice(0, limit)) {
    const res = await fetchBody(ctx, member.url, {
      class: 'crawl',
      maxBytes: MAX_PAGE_BYTES,
      state: 'NY',
    });
    if (res.kind === 'deferred') {
      if (rawRows.length === 0) return { kind: 'deferred', directory: NY_TOWN_HIGHWAYS.key };
      break;
    }
    if (res.kind === 'refused') {
      refused.push(member.url);
      break;
    }
    if (res.kind !== 'ok') {
      failed.push(member.url);
      continue;
    }
    documents += 1;
    const html = new TextDecoder('utf-8').decode(res.bytes);
    const parsed = parseNyTownHwysMemberHtml(html, {
      memberUrl: res.finalUrl,
      readOn: ctx.today,
      memberNumber: member.memberNumber,
      ...(options.countyByMemberNumber !== undefined
        ? { countyByMemberNumber: options.countyByMemberNumber }
        : {}),
    });
    if (parsed.kind === 'ok') {
      rawRows.push(parsed.row);
    } else if (parsed.reason === 'ambiguous_town') {
      unreadLines.push(`NY town highways: ambiguous duplicate town name at ${res.finalUrl}`);
    } else if (parsed.reason === 'unparsed') {
      unreadLines.push(`NY town highways: unparsed member page at ${res.finalUrl}`);
    }
  }

  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return refused.length > 0
      ? {
          kind: 'refused',
          directory: NY_TOWN_HIGHWAYS.key,
          url: refused[0] ?? indexUrl,
          status: 403,
        }
      : { kind: 'format', directory: NY_TOWN_HIGHWAYS.key, url: indexUrl };
  }

  const sorted = [...cleaned.rows].sort(
    (a, b) =>
      byteOrder(a.unit.county ?? '', b.unit.county ?? '') ||
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );

  return {
    kind: 'ok',
    directory: NY_TOWN_HIGHWAYS.key,
    rows: sorted,
    counts: countsOf(sorted, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
