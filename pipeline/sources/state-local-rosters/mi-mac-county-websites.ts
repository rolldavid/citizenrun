// Official Michigan county government websites from the Michigan Association of Counties (MAC)
// Michigan Counties directory (`micounties.org/michigan-counties/`).
//
// Reads only the county name and validated external county government website root origin across
// Michigan's 83 counties. No personal contact information is present or retained (D-084).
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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mi-mac-county-websites'] as const;

export const MI_MAC_COUNTY_WEBSITES_URL = 'https://micounties.org/michigan-counties/';
export const MI_COUNTY_COUNT = 83;

export const MI_MAC_COUNTY_WEBSITES: DirectorySource = {
  key: 'mi-mac-county-websites',
  state: 'MI',
  name: 'Michigan Association of Counties County Websites Directory',
  publisher: 'Michigan Association of Counties (MAC)',
  url: MI_MAC_COUNTY_WEBSITES_URL,
  hosts: ['micounties.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['unitSite'],
  notes:
    'Single-page Michigan Association of Counties alphabetical directory of official Michigan county government websites; contains no contact PII.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const COUNTY_NAME_RE = /^([A-Z][A-Za-z.' -]{1,35}) County$/u;
const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'micounties.org',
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

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function officialMiCountyUrl(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    for (const blocked of BLOCKED_HOSTS) {
      if (host === blocked || host.endsWith(`.${blocked}`)) return null;
    }
    return `https://${host}/`;
  } catch {
    return null;
  }
}

/**
 * Parses the Michigan Association of Counties `/michigan-counties/` HTML page into official
 * county website `DirectoryRow` entries. Returns null if no counties are found or `readOn` is
 * invalid.
 */
export function parseMiMacCountyWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of $('a[href]').toArray()) {
    const text = words($(el).text());
    if (!COUNTY_NAME_RE.test(text)) continue;

    const rawHref = words($(el).attr('href') ?? '');
    const unitSite = officialMiCountyUrl(rawHref);
    if (unitSite === null) {
      if (rawHref !== '' && !rawHref.startsWith('#')) unread.push(`${text} -> ${rawHref}`);
      continue;
    }

    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: MI_MAC_COUNTY_WEBSITES.key,
        unit: { state: 'MI', name: text, kind: 'county', county: null },
        unitSite,
        sourceUrl: source.sourceUrl,
        quote: `${text} -> ${unitSite}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Michigan Association of Counties directory page through the fetcher. */
export async function readMiMacCountyWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MI_MAC_COUNTY_WEBSITES.key;
  const file = await fetchBody(ctx, MI_MAC_COUNTY_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MI',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMiMacCountyWebsitesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: file.finalUrl };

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
