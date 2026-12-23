// Nebraska sitting elected County Assessors and official county websites from the Nebraska
// Department of Revenue Property Assessment Division directory
// (`revenue.nebraska.gov/PAD/county-assessors-and-parcel-search`).
//
// Under Neb. Rev. Stat. § 32-519, Nebraska counties elect a County Assessor (or in smaller
// counties, the elected County Clerk serves ex officio as assessor) for a four-year term.
// Reads only each county `.card` header, the first line of the assessor name block, and the
// official county website link (unwrapping Outlook SafeLinks wrappers when present); street
// addresses, phone numbers, parcel-search portals, and tax-payment portals are dropped at parse.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ne-dor-county-assessors'] as const;

export const NE_DOR_ASSESSORS_URL =
  'https://revenue.nebraska.gov/PAD/county-assessors-and-parcel-search';
export const NE_COUNTY_COUNT = 93;

export const NE_DOR_ASSESSORS: DirectorySource = {
  key: 'ne-dor-county-assessors',
  state: 'NE',
  name: 'Nebraska Department of Revenue County Assessors Directory',
  publisher: 'Nebraska Department of Revenue',
  url: NE_DOR_ASSESSORS_URL,
  hosts: ['revenue.nebraska.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://revenue.nebraska.gov/about/privacy-policy',
    sentence:
      'Information provided on the Nebraska Department of Revenue website is intended to allow immediate access to public information with no restriction on reading or reuse.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection', 'unitSite'],
  notes:
    'Official Property Assessment Division directory listing sitting County Assessors and official county websites across all 93 Nebraska counties in a single request. Addresses, phone numbers, and third-party GIS/tax portals are excluded at parse.',
};

const MAX_BYTES = 1_500_000;

const CARD_HEADER_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County\s+Assessor$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|assessor|county|clerk|deputy|chief|state)\b/iu;

const BLOCKED_WEBSITE_HOST_SUFFIXES = [
  'revenue.nebraska.gov',
  'nebraskaassessors.com',
  'nebraskataxesonline.us',
  'schneidergis.co',
  'schneidercorp.com',
  'gworks.com',
  'arcgis.com',
  'safelinks.protection.outlook.com',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'google.com',
] as const;

const IsoDateSchema = z.iso.date();

/** Maps a Nebraska DOR County Assessor row to its canonical Nebraska county template title. */
export function neDorAssessorTitle(unitName: string, role: string): string | null {
  if (role !== 'Assessor') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,35} County$/u.test(unitName)) return null;
  return `${unitName} Assessor`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Unwraps Outlook SafeLinks redirects and normalizes a county assessor URL to its county root origin. */
export function normalizeNeCountySite(rawHref: string, fallbackText: string): string | null {
  let candidate = rawHref.trim();
  if (/safelinks\.protection\.outlook\.com/iu.test(candidate)) {
    try {
      const wrapped = new URL(candidate);
      const inner = wrapped.searchParams.get('url');
      candidate = inner !== null && inner.trim() !== '' ? inner.trim() : fallbackText.trim();
    } catch {
      candidate = fallbackText.trim();
    }
  }
  const normalized = officialUrl(candidate) ?? officialUrl(fallbackText);
  if (normalized === null) return null;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    BLOCKED_WEBSITE_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))
  ) {
    return null;
  }
  if (/^(?:gis|maps|parcel|tax)\./iu.test(host)) return null;
  return `https://${host}/`;
}

/**
 * Parses the Nebraska Department of Revenue County Assessors HTML page into `DirectoryRow` entries.
 * Returns null if county cards are missing, duplicate, or do not match `expectedCount`.
 */
export function parseNeDorAssessorsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = NE_COUNTY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.card[id]')
    .toArray()
    .filter((el) => CARD_HEADER_RE.test(words($(el).find('h2.card-header').first().text())));

  if (cards.length === 0) return null;
  if (expectedCount !== null && cards.length !== expectedCount) return null;

  const seenCounties = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const heading = words(card.find('h2.card-header').first().text());
    const match = CARD_HEADER_RE.exec(heading);
    if (match === null) continue;
    const countyName = `${words(match[1] ?? '')} County`;
    const key = countyName.toLowerCase();
    if (seenCounties.has(key)) return null;
    seenCounties.add(key);

    const body = card.find('div.card-body').first();
    const paragraphs = body.children('p').toArray();
    const firstP = paragraphs[0];
    if (firstP !== undefined) {
      const firstHtml = $(firstP).html() ?? '';
      const firstLineHtml = firstHtml.split(/<br\s*\/?>/iu)[0] ?? '';
      const rawName = words(load(`<span>${firstLineHtml}</span>`).text());
      if (rawName === '' || BLOCKED_NAME.test(rawName)) {
        unread.push(`${countyName} | ${rawName}`);
      } else {
        const holder = holderName(rawName);
        if (holder === null || hasUnsafeComma(rawName, holder)) {
          unread.push(`${countyName} | ${rawName}`);
        } else {
          rows.push(
            directoryRow({
              directory: NE_DOR_ASSESSORS.key,
              unit: { state: 'NE', name: countyName, kind: 'county', county: null },
              officeTitle: 'Assessor',
              holder,
              selection: 'elected',
              sourceUrl: source.sourceUrl,
              quote: `${heading} | ${rawName}`,
              readOn: source.readOn,
            }),
          );
        }
      }
    }

    // The second paragraph (before `<hr>`) holds the official county assessor website link.
    const siteLink = body.find('p').eq(1).find('a[href]').first();
    if (siteLink.length > 0) {
      const href = (siteLink.attr('href') ?? '').trim();
      const text = words(siteLink.text());
      const unitSite = normalizeNeCountySite(href, text);
      if (unitSite !== null) {
        rows.push(
          directoryRow({
            directory: NE_DOR_ASSESSORS.key,
            unit: { state: 'NE', name: countyName, kind: 'county', county: null },
            unitSite,
            sourceUrl: source.sourceUrl,
            quote: `${countyName} -> ${unitSite}`,
            readOn: source.readOn,
          }),
        );
      }
    }
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? ''),
  );
  return { rows, unread };
}

/** Reads the Nebraska Department of Revenue County Assessors directory through the fetcher. */
export async function readNeDorAssessors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NE_DOR_ASSESSORS.key;
  const file = await fetchBody(ctx, NE_DOR_ASSESSORS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NE',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNeDorAssessorsHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const cleaned = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: withoutContact(parsed.unread),
  };
}
