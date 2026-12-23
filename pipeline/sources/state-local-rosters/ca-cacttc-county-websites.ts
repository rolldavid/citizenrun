// Official California county government websites from the California Association of County
// Treasurers and Tax Collectors (CACTTC) statewide county links (`www.cacttc.org/`).
//
// Reads only the 58 California county names and validates each official county website root
// origin (`unitSite`), excluding dedicated tax-portal-only subdomains and social media domains.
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
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-cacttc-county-websites'] as const;

export const CA_CACTTC_URL = 'https://www.cacttc.org/';
export const CA_CACTTC_COUNTY_MIN = 50;

/** Canonical set of California's 58 counties (base names without `County`). */
const CA_COUNTIES: ReadonlySet<string> = new Set([
  'alameda',
  'alpine',
  'amador',
  'butte',
  'calaveras',
  'colusa',
  'contra costa',
  'del norte',
  'el dorado',
  'fresno',
  'glenn',
  'humboldt',
  'imperial',
  'inyo',
  'kern',
  'kings',
  'lake',
  'lassen',
  'los angeles',
  'madera',
  'marin',
  'mariposa',
  'mendocino',
  'merced',
  'modoc',
  'mono',
  'monterey',
  'napa',
  'nevada',
  'orange',
  'placer',
  'plumas',
  'riverside',
  'sacramento',
  'san benito',
  'san bernardino',
  'san diego',
  'san francisco',
  'san joaquin',
  'san luis obispo',
  'san mateo',
  'santa barbara',
  'santa clara',
  'santa cruz',
  'shasta',
  'sierra',
  'siskiyou',
  'solano',
  'sonoma',
  'stanislaus',
  'sutter',
  'tehama',
  'trinity',
  'tulare',
  'tuolumne',
  'ventura',
  'yolo',
  'yuba',
]);

export const CA_CACTTC_COUNTY_WEBSITES: DirectorySource = {
  key: 'ca-cacttc-county-websites',
  state: 'CA',
  name: 'California Association of County Treasurers and Tax Collectors County Links (Websites)',
  publisher: 'California Association of County Treasurers and Tax Collectors',
  url: CA_CACTTC_URL,
  hosts: ['www.cacttc.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Single-page statewide list of all 58 California county links published by CACTTC. Validates official county hosts, excludes dedicated tax-office-only subdomains and third-party domains, and normalizes URLs to county root origins with zero personal data.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'cacttc.org',
  'memberclicks.net',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'google.com',
]);

const SINGLE_OFFICE_SUBDOMAIN_RE = /^(?:ttc|tax|treasurer|assessor|mytax|propertytax)\./iu;

function hostMatchesBlocked(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Validates an official California county root website URL, rejecting single-office subdomains. */
export function officialCaCountyUrl(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostMatchesBlocked(host)) return null;
  const hostNoWww = host.replace(/^www\./u, '');
  if (SINGLE_OFFICE_SUBDOMAIN_RE.test(hostNoWww)) return null;
  return `${parsed.origin}/`;
}

/** Parses the CACTTC county links HTML page into official California county website rows. */
export function parseCaCacttcCountyWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = CA_CACTTC_COUNTY_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const anchors = $('a[href]').toArray();
  if (anchors.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of anchors) {
    const label = words($(el).text()).replace(/\s+County$/iu, '');
    const lower = label.toLowerCase();
    if (!CA_COUNTIES.has(lower)) continue;

    const countyName = `${label} County`;
    if (seen.has(lower)) continue;

    const href = words($(el).attr('href') ?? '');
    if (!/^https?:\/\//iu.test(href)) continue;

    const site = officialCaCountyUrl(href);
    if (site === null) {
      seen.add(lower);
      unread.push(`office_subdomain:${countyName}`);
      continue;
    }

    seen.add(lower);
    rows.push(
      directoryRow({
        directory: CA_CACTTC_COUNTY_WEBSITES.key,
        unit: { state: 'CA', name: countyName, kind: 'county', county: null },
        unitSite: site,
        sourceUrl: source.sourceUrl,
        quote: `${countyName} — ${site}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the CACTTC California county links page through the fetcher. */
export async function readCaCacttcCountyWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_CACTTC_COUNTY_WEBSITES.key;
  const file = await fetchBody(ctx, CA_CACTTC_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCaCacttcCountyWebsitesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
