// Official Nebraska municipal government websites from the League of Nebraska Municipalities
// Municipal Members directory (`www.lonm.org/about/municipal-members/members.html`).
// Covers over 300 Nebraska cities and villages with official municipal websites in a single HTML
// request. Rejects social media links and contains no personal contact data.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { countsOf, directoryRow, officialUrl, withoutContact, words } from './types.ts';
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
    decision: 'refuse',
    url: null,
    sentence: 'Paused pending terms review: site materials are noted as for personal use only.',
    readOn: '2026-12-29',
  },
  fields: ['unitSite'],
  notes:
    'Paused on 2026-12-29 pending terms review of personal-use restriction. Returns an empty read without making any network request.',
};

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
        unit: { state: 'NE', name: rawName, kind: 'city', county: null },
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

/**
 * Paused reader for the League of Nebraska Municipalities member directory.
 * Held pending terms review of personal-use wording; returns an empty result without making any
 * network request.
 */
export function readNeLonmWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NE_LONM_WEBSITES.key;
  return Promise.resolve({
    kind: 'ok',
    directory,
    rows: [],
    counts: countsOf([], 0, 0, 1),
    refused: [],
    failed: [],
    unreadLines: [`paused on ${ctx.today}: terms review required (personal use only)`],
  });
}
