// Official New Mexico municipal government websites from the New Mexico Secretary of State's
// Municipal Clerk Information directory
// (`www.sos.nm.gov/voting-and-elections/voter-information-portal-nmvote-org/municipal-clerk-information/`).
//
// Reads only municipal name, county, and validated official municipal website root origin.
// Appointed municipal clerk names, street addresses, phone numbers, fax numbers, and email
// addresses are never parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['nm-sos-municipal-websites'] as const;

export const NM_MUNICIPAL_WEBSITES_URL =
  'https://www.sos.nm.gov/voting-and-elections/voter-information-portal-nmvote-org/municipal-clerk-information/';

export const NM_MUNICIPAL_WEBSITES: DirectorySource = {
  key: 'nm-sos-municipal-websites',
  state: 'NM',
  name: 'New Mexico Secretary of State Municipal Websites Directory',
  publisher: 'New Mexico Secretary of State',
  url: NM_MUNICIPAL_WEBSITES_URL,
  hosts: ['www.sos.nm.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sos.nm.gov/disclaimer/',
    sentence:
      'The Secretary of State Disclaimer places no restriction on automated access, copying, or reuse.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Single-page New Mexico Secretary of State municipal directory; extracts only validated official municipal websites with county disambiguation and drops appointed clerk names, addresses, phones, faxes, and emails at parse.',
};

const MAX_BYTES = 1_500_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'sos.nm.gov',
  'sos.state.nm.us',
  'nm.gov',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'wikipedia.org',
  'google.com',
]);

const COUNTY_SPELLING_FIXES: Readonly<Record<string, string>> = Object.freeze({
  currry: 'Curry',
  roosevlet: 'Roosevelt',
});

const MUNICIPAL_HEADING = /^(City|Town|Village)\s+of\s+([A-Za-z][A-Za-z .'-]+)$/u;

const IsoDateSchema = z.iso.date();

function isBlockedHost(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

/**
 * Validates and normalizes a New Mexico municipal website URL to its official root origin,
 * rejecting county domains, state portals, social media, and mismatched third-party hosts.
 */
export function officialNmMunicipalUrl(
  raw: string | null | undefined,
  municipality: string,
): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  if (isBlockedHost(host)) return null;
  if (/county/iu.test(host)) return null;

  const hostLetters = host.replace(/[^a-z]/gu, '');
  const tokens = municipality
    .toLowerCase()
    .split(/[^a-z]+/u)
    .filter((t) => t.length >= 3);
  const joined = tokens.join('');
  const initials = tokens.map((t) => t[0] ?? '').join('');

  if (/\.(?:gov|us)$/u.test(host)) {
    if (
      (joined.length >= 4 && hostLetters.includes(joined)) ||
      tokens.some((t) => t.length >= 4 && hostLetters.includes(t)) ||
      (initials.length >= 2 && hostLetters.startsWith(`${initials}nm`))
    ) {
      return `https://${host}/`;
    }
    return null;
  }
  if (
    (joined.length >= 4 && hostLetters.includes(joined)) ||
    tokens.some((t) => t.length >= 4 && hostLetters.includes(t))
  ) {
    return `https://${host}/`;
  }
  return null;
}

function normalizeCounty(raw: string): string | null {
  const cleaned = words(raw).replace(/\s+County$/iu, '');
  if (cleaned === '' || !/^[A-Za-z][A-Za-z .'-]*$/u.test(cleaned)) return null;
  return COUNTY_SPELLING_FIXES[cleaned.toLowerCase()] ?? cleaned;
}

function unitKindOf(prefix: string): DirectoryUnitKind {
  const lower = prefix.toLowerCase();
  if (lower === 'town') return 'town';
  if (lower === 'village') return 'village';
  return 'city';
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the New Mexico SOS Municipal Clerk Information page HTML into unit-level municipal
 * website `DirectoryRow` entries.
 */
export function parseNmMunicipalWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  let matchedHeadings = 0;

  for (const h3El of $('h3').toArray()) {
    const heading = words($(h3El).text());
    const match = MUNICIPAL_HEADING.exec(heading);
    if (match === null) continue;
    matchedHeadings += 1;

    const kind = unitKindOf(match[1] ?? 'City');
    const name = words(match[2] ?? '');

    const nextH4 = $(h3El).nextAll('h4').first();
    const county = nextH4.length > 0 ? normalizeCounty(nextH4.text()) : null;

    // Inspect the paragraph immediately following the county heading (before the next `<h3>`).
    const nextP = nextH4.length > 0 ? nextH4.next('p') : $(h3El).next('p');
    if (nextP.length === 0) continue;

    let rawSite: string | null = null;
    for (const anchor of nextP.find('a[href]').toArray()) {
      const href = words($(anchor).attr('href') ?? '');
      if (
        href === '' ||
        href.startsWith('mailto:') ||
        href.startsWith('tel:') ||
        /candidateportal\.servis\.sos\.state\.nm\.us/iu.test(href)
      ) {
        continue;
      }
      rawSite = href;
      break;
    }
    if (rawSite === null) continue;

    const site = officialNmMunicipalUrl(rawSite, name);
    if (site === null) {
      unread.push(`${heading} | ${rawSite}`);
      continue;
    }

    const key = `${kind}|${name.toLowerCase()}|${(county ?? '').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: NM_MUNICIPAL_WEBSITES.key,
        unit: { state: 'NM', name, kind, county },
        unitSite: site,
        sourceUrl: source.sourceUrl,
        quote: words(`${heading}${county === null ? '' : ` | ${county} County`} | ${site}`),
        readOn: source.readOn,
      }),
    );
  }

  if (matchedHeadings === 0) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads New Mexico official municipal websites from the Secretary of State page. */
export async function readNmMunicipalWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NM_MUNICIPAL_WEBSITES.key;
  const file = await fetchBody(ctx, NM_MUNICIPAL_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NM',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNmMunicipalWebsitesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
