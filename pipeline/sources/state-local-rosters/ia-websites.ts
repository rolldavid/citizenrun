// Iowa official county and major city websites from the State of Iowa Local Government portal
// (`https://www.iowa.gov/local-government`). Lists Iowa's 99 counties under "County Services"
// and major incorporated cities under "City Services". Only public government unit names, kinds
// and validated official website origins are retained; zero personal contact data is read and
// every row passes strict official-host, kind-consistency and personal-data checks (`cleanRows`).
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

export const IA_LOCAL_WEBSITES_URL = 'https://www.iowa.gov/local-government';

export const IA_LOCAL_WEBSITES: DirectorySource = {
  key: 'ia-gov-local-websites',
  state: 'IA',
  name: 'Iowa Local Government Directory (county and city websites)',
  publisher: 'State of Iowa',
  url: IA_LOCAL_WEBSITES_URL,
  hosts: ['www.iowa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.iowa.gov/policies',
    sentence: 'All content posted to this site is public information and available to everyone.',
    readOn: '2026-12-21',
  },
  fields: ['unitSite'],
  notes:
    'Official State of Iowa directory of county and major city websites read in one HTTP request with strict official-host and kind-consistency validation; zero personal data.',
};

const MAX_PAGE_BYTES = 1_500_000;

export type IowaLocalKind = 'county' | 'city';

/** One validated Iowa county or city website entry. */
export type IowaLocalWebsite = {
  readonly kind: IowaLocalKind;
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
  'iowaleague.org',
  'iowacounties.org',
  'iowatreasurers.org',
  'iowaauditors.org',
  'usa.gov',
]);

const STATE_PORTAL_SUBS: ReadonlySet<string> = new Set([
  '',
  'www',
  'data',
  'directory',
  'sos',
  'dom',
  'engage',
  'homelandsecurity',
]);

const GENERIC_PLACE_WORDS: ReadonlySet<string> = new Set([
  'city',
  'county',
  'iowa',
  'north',
  'south',
  'east',
  'west',
  'fort',
  'falls',
  'rapids',
  'lake',
  'storm',
  'black',
  'hawk',
  'buena',
  'vista',
  'cerro',
  'gordo',
  'van',
  'buren',
  'des',
  'moines',
]);

function hostMatchesBlocked(host: string): boolean {
  if (host === 'iowa.gov' || host.endsWith('.iowa.gov')) {
    const sub = host === 'iowa.gov' ? '' : host.slice(0, -'.iowa.gov'.length);
    return STATE_PORTAL_SUBS.has(sub);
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
 * Validates an official Iowa county or city link from `iowa.gov/local-government`, rejecting
 * social/aggregator/portal hosts, cross-kind upstream mislinks (such as a county linking to a
 * `cityof*` site or a city linking to a `*county*` host), and unrelated commercial domains.
 * Normalizes dedicated local-government service subpages to their root origin (`https://<host>/`).
 */
export function officialIowaLocalUrl(
  raw: string | null | undefined,
  unitName: string,
  kind: IowaLocalKind,
): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostMatchesBlocked(host)) return null;

  // Guard against known upstream cross-kind mislinks (e.g. Marion County -> cityofmarion.org,
  // Clinton city -> clintoncounty-ia.gov).
  const hostNoWww = host.replace(/^www\./u, '');
  if (kind === 'county' && /^cityof/u.test(hostNoWww)) return null;
  if (kind === 'city' && /county/u.test(hostNoWww)) return null;

  const origin = `${parsed.origin}/`;
  if (/\.(?:gov|us)$/u.test(host)) return origin;

  const hostLetters = hostNoWww.replace(/[^a-z]/gu, '');
  const fullLetters = unitName.toLowerCase().replace(/[^a-z]/gu, '');
  if (fullLetters.length >= 4 && hostLetters.includes(fullLetters)) return origin;
  if (
    kind === 'county' &&
    fullLetters.length >= 3 &&
    hostLetters.includes(`${fullLetters}county`)
  ) {
    return origin;
  }
  const tokens = unitName
    .toLowerCase()
    .split(/[^a-z]+/u)
    .filter((token) => token.length >= 4 && !GENERIC_PLACE_WORDS.has(token));
  if (tokens.some((token) => hostLetters.includes(token))) return origin;

  // Allow official multi-word city acronym domains such as `dmgov.org` (Des Moines) and
  // `icgov.org` (Iowa City).
  const initials = initialsOf(unitName);
  if (initials.length >= 2 && new RegExp(`^${initials}gov\\.(?:org|com)$`, 'u').test(hostNoWww)) {
    return origin;
  }
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sectionTableLinks(
  html: string,
  headingId: string,
): { name: string; href: string }[] | null {
  const $ = load(html);
  const heading = $(`#${headingId}`);
  if (heading.length === 0) return null;
  const table = heading.nextAll('.table-expand-wrapper, table').first();
  if (table.length === 0) return null;
  const items: { name: string; href: string }[] = [];
  table.find('tbody a[href]').each((_, el) => {
    const name = words($(el).text());
    const href = words($(el).attr('href') ?? '');
    if (name !== '' && href !== '') items.push({ name, href });
  });
  return items;
}

/**
 * Parses `https://www.iowa.gov/local-government` HTML into validated county and city website rows.
 * Returns `null` when neither the County Services nor City Services table is present.
 */
export function parseIowaLocalWebsites(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly localities: readonly IowaLocalWebsite[];
  readonly rows: readonly DirectoryRow[];
  readonly skippedInvalid: number;
  readonly unread: readonly string[];
} | null {
  const countyLinks = sectionTableLinks(html, 'county-services');
  const cityLinks = sectionTableLinks(html, 'city-services');
  if (countyLinks === null && cityLinks === null) return null;

  const byKey = new Map<string, IowaLocalWebsite>();
  let skippedInvalid = 0;

  const ingest = (items: readonly { name: string; href: string }[] | null, kind: IowaLocalKind) => {
    if (items === null) return;
    for (const item of items) {
      const name = words(item.name.replace(/\s+County$/iu, ''));
      if (name === '') continue;
      const website = officialIowaLocalUrl(item.href, name, kind);
      if (website === null) {
        skippedInvalid += 1;
        continue;
      }
      const dedupKey = `${kind}:${name.toLowerCase()}`;
      if (!byKey.has(dedupKey)) {
        byKey.set(dedupKey, { kind, name, website });
      }
    }
  };

  ingest(countyLinks, 'county');
  ingest(cityLinks, 'city');

  const localities = [...byKey.values()].sort(
    (a, b) => byteOrder(a.kind, b.kind) || byteOrder(a.name, b.name),
  );
  const rows: DirectoryRow[] = localities.map((entry) =>
    directoryRow({
      directory: IA_LOCAL_WEBSITES.key,
      unit: {
        state: 'IA',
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
  return { localities, rows, skippedInvalid, unread: [] };
}

/** Reads the State of Iowa local-government website directory through the fetcher. */
export async function readIowaLocalWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const key = IA_LOCAL_WEBSITES.key;
  const page = await fetchBody(ctx, IA_LOCAL_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'IA',
  });
  if (page.kind !== 'ok') return readFailure(key, page);
  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseIowaLocalWebsites(html, {
    sourceUrl: IA_LOCAL_WEBSITES_URL,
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
