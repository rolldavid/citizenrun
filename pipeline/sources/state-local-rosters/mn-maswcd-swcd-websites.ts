// Official Minnesota Soil and Water Conservation District (SWCD) websites from the Minnesota
// Association of Soil and Water Conservation Districts (MASWCD) directory
// (`www.maswcd.org/find-your-swcd`). Under Minn. Stat. ch. 103C, Minnesota's 88 SWCDs are
// elected special-purpose local units of government governed by five-member boards of supervisors.
//
// Reads only the SWCD district name and validated official website URL from the directory links;
// zero personal contact data exists on the page.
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

export const SOURCE_IDS = ['mn-maswcd-swcd-websites'] as const;

export const MN_MASWCD_URL = 'https://www.maswcd.org/find-your-swcd';
export const MN_SWCD_MIN = 80;

export const MN_MASWCD_SWCD_WEBSITES: DirectorySource = {
  key: 'mn-maswcd-swcd-websites',
  state: 'MN',
  name: 'Minnesota Association of SWCDs Directory (Websites)',
  publisher: 'Minnesota Association of Soil and Water Conservation Districts',
  url: MN_MASWCD_URL,
  hosts: ['www.maswcd.org'],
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
    'Single-page statewide directory of Minnesota Soil and Water Conservation District official websites published by MASWCD across ~88 SWCDs. Validates official district URLs, deduplicates map/list links, and excludes association, social media, and third-party navigation links.',
};

const MAX_BYTES = 2_000_000;
const DISTRICT_NAME_RE = /^[A-Za-z][A-Za-z .'-]{2,35}$/u;
const NON_DISTRICT_TEXT_RE =
  /^(?:home|contact|about|click\s+here|annual\s+convention|events?|calendar|meetings?|resources?|links?|more|search|find\s+your\s+swcd|bylaws|resolutions|partner\s+links|youth\s+education)$/iu;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'maswcd.org',
  'maswcd.info',
  'nacdnet.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'wix.com',
  'wixstatic.com',
  'parastorage.com',
  'google.com',
]);

const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function officialMnSwcdUrl(raw: string | undefined): string | null {
  if (raw === undefined || raw.trim() === '') return null;
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return parsed.pathname === '/' || parsed.pathname === '' ? `${parsed.origin}/` : url;
}

/**
 * Parses the MASWCD Find Your SWCD HTML page into `DirectoryRow` website entries (`unitSite`).
 * Returns null if fewer than `minExpected` SWCDs are found.
 */
export function parseMnMaswcdWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = MN_SWCD_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const anchors = $('a[href]').toArray();
  if (anchors.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of anchors) {
    const a = $(el);
    const label = words(a.text());
    if (label === '' || !DISTRICT_NAME_RE.test(label) || NON_DISTRICT_TEXT_RE.test(label)) {
      continue;
    }

    const site = officialMnSwcdUrl(a.attr('href'));
    if (site === null) continue;

    const cleanLabel = label
      .replace(/\s+SWCD$/iu, '')
      .replace(/^Filmore$/iu, 'Fillmore')
      .replace(/^LeSueur$/iu, 'Le Sueur')
      .trim();
    const districtName = `${cleanLabel} Soil and Water Conservation District`;
    const key = districtName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: MN_MASWCD_SWCD_WEBSITES.key,
        unit: {
          state: 'MN',
          name: districtName,
          kind: 'special_district',
          county: null,
        },
        unitSite: site,
        sourceUrl: source.sourceUrl,
        quote: `${districtName} — ${site}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the MASWCD Find Your SWCD directory page through the fetcher. */
export async function readMnMaswcdSwcdWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MN_MASWCD_SWCD_WEBSITES.key;
  const file = await fetchBody(ctx, MN_MASWCD_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MN',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMnMaswcdWebsitesHtml(html, {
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
