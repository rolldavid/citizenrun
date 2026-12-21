// Rhode Island official city and town websites from the State of Rhode Island portal
// (`https://www.ri.gov/towns/`). Lists all 39 Rhode Island municipalities (8 cities and 31 towns;
// Rhode Island has no county governments) with explicit "City website" / "Town website" links.
// Phone numbers printed on the page are never extracted or quoted; only unit name, kind and
// validated official website URL are emitted, and every row passes `cleanRows`.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const RI_MUNICIPAL_WEBSITES_URL = 'https://www.ri.gov/towns/';

export const RI_MUNICIPAL_WEBSITES: DirectorySource = {
  key: 'ri-gov-municipal-websites',
  state: 'RI',
  name: 'Rhode Island Cities and Towns Directory',
  publisher: 'State of Rhode Island',
  url: RI_MUNICIPAL_WEBSITES_URL,
  hosts: ['www.ri.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ri.gov/policies/copyright/',
    sentence:
      'The compiled information presented on this WWW site is considered public information and may be distributed or copied.',
    readOn: '2026-12-21',
  },
  fields: ['unitSite'],
  notes:
    'Official RI.gov directory listing all 39 Rhode Island cities and towns with explicit City/Town website links in one HTTP request; phone numbers are ignored and zero personal data is read.',
};

const MAX_PAGE_BYTES = 1_000_000;

export type RiMunicipalKind = 'city' | 'town';

/** One validated Rhode Island city or town website entry. */
export type RiMunicipalWebsite = {
  readonly kind: RiMunicipalKind;
  readonly name: string;
  readonly website: string;
};

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'tiktok.com',
  'wikipedia.org',
  'wikidata.org',
  'yelp.com',
  'google.com',
  'bit.ly',
  'tinyurl.com',
  'goo.gl',
  't.co',
  'usa.gov',
]);

const STATE_RI_SUBS: ReadonlySet<string> = new Set([
  '',
  'www',
  'sos',
  'governor',
  'courts',
  'taxportal',
  'transparency',
  'dhs',
  'dbr',
  'opengov.sos',
  'hr',
]);

const GENERIC_PLACE_WORDS: ReadonlySet<string> = new Set([
  'city',
  'town',
  'north',
  'south',
  'east',
  'west',
  'new',
  'little',
  'falls',
  'ri',
]);

function hostMatchesBlocked(host: string): boolean {
  if (host === 'ri.gov' || host.endsWith('.ri.gov')) {
    const sub = host === 'ri.gov' ? '' : host.slice(0, -'.ri.gov'.length);
    return STATE_RI_SUBS.has(sub);
  }
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function initialsOf(unitName: string): string {
  return unitName
    .toLowerCase()
    .split(/[^a-z]+/u)
    .filter((t) => t.length > 0)
    .map((t) => t[0] ?? '')
    .join('');
}

/**
 * Validates an official Rhode Island city or town website from `ri.gov/towns/`, rejecting
 * state portals, social media and unrelated domains while permitting `.gov`, `.us`, locality-named
 * domains and official `<initials>townri.*` municipal domains (e.g. `wgtownri.org`).
 */
export function officialRiMunicipalUrl(
  raw: string | null | undefined,
  unitName: string,
): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostMatchesBlocked(host)) return null;
  if (/\.(?:gov|us)$/u.test(host)) return url;

  const hostNoWww = host.replace(/^www\./u, '');
  const hostLetters = hostNoWww.replace(/[^a-z]/gu, '');
  const fullLetters = unitName.toLowerCase().replace(/[^a-z]/gu, '');
  if (fullLetters.length >= 4 && hostLetters.includes(fullLetters)) return url;
  const tokens = unitName
    .toLowerCase()
    .split(/[^a-z]+/u)
    .filter((token) => token.length >= 4 && !GENERIC_PLACE_WORDS.has(token));
  if (tokens.some((token) => hostLetters.includes(token))) return url;

  const initials = initialsOf(unitName);
  if (
    initials.length >= 2 &&
    new RegExp(`^${initials}(?:town|city)ri\\.(?:org|com|net)$`, 'u').test(hostNoWww)
  ) {
    return url;
  }
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses `https://www.ri.gov/towns/` HTML into validated Rhode Island city and town website rows.
 * Ignores `<dd class="phonenumber">` elements completely so no phone numbers enter the output.
 * Returns `null` when the municipality `<dl class="snippet towns">` cards are absent.
 */
export function parseRiMunicipalWebsites(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly municipalities: readonly RiMunicipalWebsite[];
  readonly rows: readonly DirectoryRow[];
  readonly skippedInvalid: number;
  readonly unread: readonly string[];
} | null {
  const $ = load(html);
  const cards = $('#townlist dl.snippet.towns').length
    ? $('#townlist dl.snippet.towns')
    : $('dl.snippet.towns');
  if (cards.length === 0) return null;

  const byName = new Map<string, RiMunicipalWebsite>();
  let skippedInvalid = 0;

  cards.each((_, card) => {
    const name = words($(card).find('dt').first().text());
    if (name === '') return;

    let kind: RiMunicipalKind | null = null;
    let rawHref: string | null = null;
    for (const anchor of $(card).find('dd:not(.phonenumber) a[href]').toArray()) {
      const match = /^(City|Town)\s+website$/iu.exec(words($(anchor).text()));
      if (match === null) continue;
      kind = match[1]?.toLowerCase() === 'city' ? 'city' : 'town';
      rawHref = words($(anchor).attr('href') ?? '');
    }
    if (kind === null || rawHref === null) {
      skippedInvalid += 1;
      return;
    }
    const website = officialRiMunicipalUrl(rawHref, name);
    if (website === null) {
      skippedInvalid += 1;
      return;
    }
    const key = name.toLowerCase();
    if (!byName.has(key)) {
      byName.set(key, { kind, name, website });
    }
  });

  const municipalities = [...byName.values()].sort((a, b) => byteOrder(a.name, b.name));
  const rows: DirectoryRow[] = municipalities.map((entry) =>
    directoryRow({
      directory: RI_MUNICIPAL_WEBSITES.key,
      unit: {
        state: 'RI',
        name: entry.name,
        kind: entry.kind,
        county: null,
      },
      unitSite: entry.website,
      sourceUrl: source.sourceUrl,
      quote: `${entry.name} (${entry.kind}) | ${entry.website}`,
      readOn: source.readOn,
    }),
  );
  return { municipalities, rows, skippedInvalid, unread: [] };
}

/** Reads the State of Rhode Island cities and towns directory through the fetcher. */
export async function readRhodeIslandMunicipalWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const key = RI_MUNICIPAL_WEBSITES.key;
  const page = await fetchBody(ctx, RI_MUNICIPAL_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'RI',
  });
  if (page.kind !== 'ok') return readFailure(key, page);
  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseRiMunicipalWebsites(html, {
    sourceUrl: RI_MUNICIPAL_WEBSITES_URL,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: key, url: page.finalUrl };
  }
  if (parsed.rows.length === 0) {
    return { kind: 'not_found', directory: key, url: page.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
