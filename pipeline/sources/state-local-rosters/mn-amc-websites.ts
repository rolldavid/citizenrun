// Official Minnesota county websites from the Association of Minnesota Counties (AMC)
// County Websites Directory (`www.mncounties.org/aboutmnc/counties/county_websites.php`).
// Covers all 87 Minnesota counties in a single HTML request. Contains no personal contact data;
// every emitted row passes `cleanRows`.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { normalizeMnCountyName } from './mn-amc-chairs.ts';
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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mn-amc-county-websites'] as const;

export const MN_AMC_WEBSITES_URL =
  'https://www.mncounties.org/aboutmnc/counties/county_websites.php';

export const MN_AMC_WEBSITES: DirectorySource = {
  key: 'mn-amc-county-websites',
  state: 'MN',
  name: 'Association of Minnesota Counties County Websites Directory',
  publisher: 'Association of Minnesota Counties (AMC)',
  url: MN_AMC_WEBSITES_URL,
  hosts: ['www.mncounties.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: MN_AMC_WEBSITES_URL,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Public statewide directory of official county government websites across all 87 Minnesota counties published by the Association of Minnesota Counties.',
};

const MAX_BYTES = 500_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'mncounties.org',
  'facebook.com',
  'twitter.com',
  'x.com',
  'linkedin.com',
  'youtube.com',
  'instagram.com',
  'google.com',
]);

const IsoDateSchema = z.iso.date();

function validatedCountyUrl(raw: string | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the AMC County Websites HTML page into `DirectoryRow` entries with validated official
 * county URLs. Returns null if fewer than `minCounties` valid county links are found.
 */
export function parseMnAmcWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minCounties = 80,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of $('td li a[href]').toArray()) {
    const rawLabel = words($(el).text());
    const href = $(el).attr('href');
    const site = validatedCountyUrl(href);
    if (site === null) continue;

    // Require county-like short name (avoid nav or footer links).
    if (rawLabel === '' || rawLabel.length > 35 || /\d/u.test(rawLabel)) continue;
    const countyName = normalizeMnCountyName(rawLabel);
    if (countyName === null) {
      unread.push(`invalid_county:${rawLabel}`);
      continue;
    }

    const key = countyName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: MN_AMC_WEBSITES.key,
        unit: { state: 'MN', name: countyName, kind: 'county', county: null },
        unitSite: site,
        sourceUrl: source.sourceUrl,
        quote: words(`${countyName} | ${site}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minCounties) return null;

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread: withoutContact(unread) };
}

/** Reads the Association of Minnesota Counties County Websites directory through the fetcher. */
export async function readMnAmcWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MN_AMC_WEBSITES.key;
  const file = await fetchBody(ctx, MN_AMC_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MN',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMnAmcWebsitesHtml(html, {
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
