// Official Nebraska municipal government websites from the League of Nebraska Municipalities
// Municipal Members directory (`www.lonm.org/about/municipal-members/members.html`).
// Covers over 300 Nebraska cities and villages with official municipal websites in a single HTML
// request. Rejects social media links and contains no personal contact data.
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

export const SOURCE_IDS = ['ne-lonm-municipal-websites'] as const;

export const NE_LONM_WEBSITES_URL = 'https://www.lonm.org/about/municipal-members/members.html';

export const NE_LONM_WEBSITES: DirectorySource = {
  key: 'ne-lonm-municipal-websites',
  state: 'NE',
  name: 'League of Nebraska Municipalities Member Websites Directory',
  publisher: 'League of Nebraska Municipalities',
  url: NE_LONM_WEBSITES_URL,
  hosts: ['www.lonm.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: NE_LONM_WEBSITES_URL,
    sentence:
      'The site terms and conditions cover only donation refunds and set no restriction on automated reading or reuse of published municipal links.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Public statewide directory of official websites for Nebraska cities and villages published by the League of Nebraska Municipalities. Social media pages are excluded.',
};

const MAX_BYTES = 1_000_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'lonm.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'google.com',
  'wikipedia.org',
  'firespring.com',
]);

const IsoDateSchema = z.iso.date();

function validatedMunicipalUrl(raw: string | undefined): string | null {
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
 * Parses the League of Nebraska Municipalities member directory HTML into `DirectoryRow` entries
 * with validated official municipal website URLs.
 */
export function parseNeLonmWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minMunicipalities = 200,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of $('li.collection-item .collection-item-label a[href]').toArray()) {
    const rawName = words($(el).text()).replace(/[’`]/gu, "'");
    const site = validatedMunicipalUrl($(el).attr('href'));
    if (site === null) continue;
    if (rawName === '' || !/^[A-Za-z][A-Za-z .'-]{1,45}$/u.test(rawName)) {
      unread.push(`invalid_municipality:${rawName}`);
      continue;
    }

    const key = rawName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: NE_LONM_WEBSITES.key,
        unit: { state: 'NE', name: rawName, kind: 'municipality', county: null },
        unitSite: site,
        sourceUrl: source.sourceUrl,
        quote: words(`${rawName} | ${site}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minMunicipalities) return null;

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread: withoutContact(unread) };
}

/** Reads the League of Nebraska Municipalities member directory through the fetcher. */
export async function readNeLonmWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NE_LONM_WEBSITES.key;
  const file = await fetchBody(ctx, NE_LONM_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NE',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNeLonmWebsitesHtml(html, {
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
