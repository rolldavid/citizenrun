// Official Virginia Soil and Water Conservation District websites from the Virginia Association
// of Soil and Water Conservation Districts (VASWCD) Districts by County/City directory
// (`vaswcd.org/districts-by-countycity/`).
//
// Reads the single-page county/city-to-SWCD lookup table and extracts each unique Virginia SWCD's
// validated official website root URL, excluding social media pages (`facebook.com`) and third-
// party domains. Contains zero personal contact data (D-084).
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

export const SOURCE_IDS = ['va-vaswcd-websites'] as const;

export const VA_VASWCD_WEBSITES_URL = 'https://vaswcd.org/districts-by-countycity/';

export const VA_VASWCD_WEBSITES: DirectorySource = {
  key: 'va-vaswcd-websites',
  state: 'VA',
  name: 'Virginia VASWCD Soil and Water Conservation District Websites Directory',
  publisher: 'Virginia Association of Soil and Water Conservation Districts',
  url: VA_VASWCD_WEBSITES_URL,
  hosts: ['vaswcd.org'],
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
    'Single-page HTML lookup table mapping Virginia counties and independent cities to their Soil and Water Conservation Districts and official websites; social media links (such as Facebook pages) are excluded.',
};

const MAX_BYTES = 1_000_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'vaswcd.org',
  'virginia.gov',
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

const IsoDateSchema = z.iso.date();

function isBlockedHost(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

/** Validates an official Virginia SWCD website URL, rejecting social media and aggregator hosts. */
export function officialVaSwcdUrl(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  if (isBlockedHost(host)) return null;
  return url;
}

function expandSwcdName(raw: string): string {
  const cleaned = words(raw);
  if (/\bSWCD$/u.test(cleaned)) {
    return cleaned.replace(/\bSWCD$/u, 'Soil and Water Conservation District');
  }
  if (/\bSoil\s+and\s+Water\s+Conservation\s+District$/iu.test(cleaned)) return cleaned;
  return `${cleaned} Soil and Water Conservation District`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the VASWCD `Districts by County/City` HTML tables into deduplicated Virginia SWCD
 * `unitSite` `DirectoryRow` entries.
 */
export function parseVaVaswcdWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const byDistrict = new Map<
    string,
    { readonly rawName: string; readonly site: string; readonly counties: string[] }
  >();
  const unread: string[] = [];
  let matchedRows = 0;

  for (const table of $('table').toArray()) {
    for (const tr of $(table).find('tr').toArray()) {
      const cells = $(tr).children('td,th');
      if (cells.length < 2) continue;

      const locality = words(cells.eq(0).text());
      const distCell = cells.eq(1);
      const rawDist = words(distCell.text());
      if (
        rawDist === '' ||
        !/\b(?:SWCD|Soil\s+and\s+Water\s+Conservation\s+District)\b/iu.test(rawDist)
      ) {
        continue;
      }
      if (/^Corresponding\s+SWCD$/iu.test(rawDist)) continue;
      matchedRows += 1;

      const href = words(distCell.find('a[href]').first().attr('href') ?? '');
      if (href === '') continue;

      const site = officialVaSwcdUrl(href);
      if (site === null) {
        unread.push(`${rawDist} | ${href}`);
        continue;
      }

      const fullName = expandSwcdName(rawDist);
      const key = fullName.toLowerCase();
      const existing = byDistrict.get(key);
      if (existing === undefined) {
        byDistrict.set(key, {
          rawName: rawDist,
          site,
          counties: locality === '' ? [] : [locality],
        });
      } else if (locality !== '' && !existing.counties.includes(locality)) {
        existing.counties.push(locality);
      }
    }
  }

  if (matchedRows === 0) return null;

  const rows: DirectoryRow[] = [];
  for (const [, entry] of byDistrict) {
    const fullName = expandSwcdName(entry.rawName);
    const singleCounty =
      entry.counties.length === 1 && /\bCo\.$/u.test(entry.counties[0] ?? '')
        ? (entry.counties[0] ?? '').replace(/\bCo\.$/u, 'County')
        : null;
    rows.push(
      directoryRow({
        directory: VA_VASWCD_WEBSITES.key,
        unit: {
          state: 'VA',
          name: fullName,
          kind: 'special_district',
          county: singleCounty,
        },
        unitSite: entry.site,
        sourceUrl: source.sourceUrl,
        quote: words(`${entry.rawName} | ${entry.site}`),
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads Virginia SWCD official websites from the VASWCD lookup table. */
export async function readVaVaswcdWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = VA_VASWCD_WEBSITES.key;
  const file = await fetchBody(ctx, VA_VASWCD_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'VA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseVaVaswcdWebsitesHtml(html, {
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
