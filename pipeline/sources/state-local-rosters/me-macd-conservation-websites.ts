// Maine Soil and Water Conservation District official websites from the Maine Association of
// Conservation Districts (`https://www.maineconservationdistricts.org/locations`). Lists all 16
// statutory Maine Soil and Water Conservation Districts (12 M.R.S. ch. 1) with their official
// district websites.
//
// Reads only each district heading (`<h4>`) and validated website link (`<a>`); street addresses
// and phone numbers printed in the location cards are never parsed or retained.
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

export const SOURCE_IDS = ['me-macd-conservation-websites'] as const;

export const ME_MACD_LOCATIONS_URL = 'https://www.maineconservationdistricts.org/locations';
export const ME_MACD_MIN_DISTRICTS = 14;

export const ME_MACD_CONSERVATION_WEBSITES: DirectorySource = {
  key: 'me-macd-conservation-websites',
  state: 'ME',
  name: 'Maine Association of Conservation Districts: District Locations',
  publisher: 'Maine Association of Conservation Districts',
  url: ME_MACD_LOCATIONS_URL,
  hosts: ['www.maineconservationdistricts.org'],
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
    'Official Maine Association of Conservation Districts locations page listing all 16 Maine Soil and Water Conservation Districts and their official district websites. Street addresses and phone numbers are ignored.',
};

const MAX_BYTES = 1_500_000;
const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'maineconservationdistricts.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'google.com',
  'maps.google.com',
]);
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isAllowedDistrictUrl(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

function normalizeDistrictName(raw: string): string {
  const clean = words(raw);
  if (/Conservation\s+District$/iu.test(clean)) return clean;
  return `${clean} Soil and Water Conservation District`;
}

/**
 * Parses the MACD locations page into validated Maine Soil and Water Conservation District
 * website rows.
 */
export function parseMeMacdConservationHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = ME_MACD_MIN_DISTRICTS,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const blocks = $('.sqs-html-content').toArray();
  if (blocks.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const block of blocks) {
    const heading = words($(block).find('h4').first().text());
    if (heading === '' || !/^[A-Za-z][A-Za-z .'-]{2,45}$/u.test(heading)) continue;

    let site: string | null = null;
    for (const a of $(block).find('a[href]').toArray()) {
      const candidate = isAllowedDistrictUrl($(a).attr('href'));
      if (candidate !== null) {
        site = candidate;
        break;
      }
    }
    if (site === null) {
      unread.push(`${heading} | missing_website`);
      continue;
    }

    const districtName = normalizeDistrictName(heading);
    const key = districtName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: ME_MACD_CONSERVATION_WEBSITES.key,
        unit: { state: 'ME', name: districtName, kind: 'special_district', county: null },
        unitSite: site,
        sourceUrl: source.sourceUrl,
        quote: `${districtName} | ${site}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Fetches and parses the Maine Association of Conservation Districts locations page. */
export async function readMeMacdConservationWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = ME_MACD_CONSERVATION_WEBSITES.key;
  const file = await fetchBody(ctx, ME_MACD_LOCATIONS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'ME',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMeMacdConservationHtml(html, {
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
