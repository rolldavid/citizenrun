// Wyoming Conservation Districts official websites from the Wyoming Association of Conservation
// Districts directory (`https://conservewy.com/conservation-district/`).
//
// Covers Wyoming's 34 local conservation districts in a single HTTP request. Reads only each
// district's `.district-title` name and non-social official `Website` hyperlink; district
// manager names and email addresses are dropped at parse and never retained.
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

export const SOURCE_IDS = ['wy-conservation-websites'] as const;

export const WY_CONSERVATION_WEBSITES_URL = 'https://conservewy.com/conservation-district/';

export const WY_CONSERVATION_WEBSITES: DirectorySource = {
  key: 'wy-conservation-websites',
  state: 'WY',
  name: 'Wyoming Association of Conservation Districts Directory',
  publisher: 'Wyoming Association of Conservation Districts',
  url: WY_CONSERVATION_WEBSITES_URL,
  hosts: ['conservewy.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence:
      'No terms of use or privacy policy page is published on conservewy.com (/privacy-policy/ answered 404); robots.txt allows all public paths.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Single-page directory of Wyoming conservation districts and their official district websites. Excludes social-media links and drops all manager names and email addresses at parse.',
};

const MAX_BYTES = 1_000_000;
const BLOCKED_HOSTS = new Set([
  'conservewy.com',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'tiktok.com',
]);
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeDistrictName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\bCD$/u, 'Conservation District')
    .replace(/\bNRD$/u, 'Natural Resource District');
  if (cleaned === '' || !/^[A-Za-z][A-Za-z0-9 .&'-]{2,80}$/u.test(cleaned)) return null;
  if (/(?:Conservation|Resource)\s+District$/iu.test(cleaned)) return cleaned;
  return `${cleaned} Conservation District`;
}

function cleanWebsite(raw: string | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

/**
 * Parses the Wyoming Association of Conservation Districts directory HTML into `DirectoryRow`
 * entries containing official non-social district websites.
 */
export function parseWyConservationWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const titles = $('.district-title').toArray();
  if (titles.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of titles) {
    const titleEl = $(el);
    const name = normalizeDistrictName(titleEl.text());
    if (name === null) {
      unread.push(`invalid_district:${words(titleEl.text())}`);
      continue;
    }
    const key = name.toLowerCase();
    if (seen.has(key)) continue;

    const card = titleEl.parent();
    const websiteLink = card
      .find('a[href]')
      .toArray()
      .find((a) => {
        const href = words($(a).attr('href') ?? '');
        return !href.toLowerCase().startsWith('mailto:') && /website/iu.test($(a).text());
      });

    const unitSite = cleanWebsite(websiteLink ? $(websiteLink).attr('href') : undefined);
    if (unitSite === null) continue;

    seen.add(key);
    rows.push(
      directoryRow({
        directory: WY_CONSERVATION_WEBSITES.key,
        unit: { state: 'WY', name, kind: 'special_district', county: null },
        unitSite,
        sourceUrl: source.sourceUrl,
        quote: `${name} — ${unitSite}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Fetches and parses the Wyoming Association of Conservation Districts directory. */
export async function readWyConservationWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WY_CONSERVATION_WEBSITES.key;
  const file = await fetchBody(ctx, WY_CONSERVATION_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WY',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseWyConservationWebsitesHtml(html, {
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
