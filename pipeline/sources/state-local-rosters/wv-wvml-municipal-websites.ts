// Official West Virginia municipal government websites from the West Virginia Municipal League's
// Member Cities directory (`www.wvml.org/about/member-cities`).
//
// Reads only municipality names and validated official municipal website URLs from the published
// member table. Wikipedia fallback links, social media links, and any third-party hosts are
// excluded; no contact PII is present or retained (D-084).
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

export const SOURCE_IDS = ['wv-wvml-municipal-websites'] as const;

export const WV_WVML_MUNICIPAL_WEBSITES_URL = 'https://www.wvml.org/about/member-cities';

export const WV_WVML_MUNICIPAL_WEBSITES: DirectorySource = {
  key: 'wv-wvml-municipal-websites',
  state: 'WV',
  name: 'West Virginia Municipal League Member Cities Websites Directory',
  publisher: 'West Virginia Municipal League',
  url: WV_WVML_MUNICIPAL_WEBSITES_URL,
  hosts: ['www.wvml.org'],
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
    'Single-page West Virginia Municipal League member cities table; keeps only validated official municipal websites and filters out Wikipedia and social media links.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const MUNICIPALITY_NAME_RE = /^[A-Za-z][A-Za-z .'-]{1,50}$/u;
const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'wvml.org',
  'wikipedia.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'google.com',
  'city-data.com',
  'wvencyclopedia.org',
]);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Validates an official West Virginia municipal URL, excluding Wikipedia and social links. */
export function officialWvMunicipalUrl(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    for (const blocked of BLOCKED_HOSTS) {
      if (host === blocked || host.endsWith(`.${blocked}`)) return null;
    }
    // Preserve path for state-hosted municipal portals like `local.wv.gov/<city>/...`
    if (host === 'www.local.wv.gov' || host === 'local.wv.gov') {
      return `https://${host}${parsed.pathname}`;
    }
    return `https://${host}/`;
  } catch {
    return null;
  }
}

/**
 * Parses the WVML Member Cities HTML table into official municipal website rows.
 * Returns null if no member table is found or `readOn` is invalid.
 */
export function parseWvWvmlMunicipalWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const cells = $('td.tabcol a[href]').toArray();
  const anchors = cells.length > 0 ? cells : $('table td a[href]').toArray();
  if (anchors.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of anchors) {
    const rawName = words($(el).text());
    const rawHref = words($(el).attr('href') ?? '');
    if (rawName === '' || rawHref === '') continue;
    if (!MUNICIPALITY_NAME_RE.test(rawName)) {
      unread.push(`${rawName} -> ${rawHref}`);
      continue;
    }

    const unitSite = officialWvMunicipalUrl(rawHref);
    if (unitSite === null) continue;

    const key = rawName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: WV_WVML_MUNICIPAL_WEBSITES.key,
        unit: { state: 'WV', name: rawName, kind: 'municipality', county: null },
        unitSite,
        sourceUrl: source.sourceUrl,
        quote: `${rawName} -> ${unitSite}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the WVML Member Cities page through the fetcher. */
export async function readWvWvmlMunicipalWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WV_WVML_MUNICIPAL_WEBSITES.key;
  const file = await fetchBody(ctx, WV_WVML_MUNICIPAL_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WV',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseWvWvmlMunicipalWebsitesHtml(html, {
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

export {
  deduplicateSitewideFooterEvidence,
  parseWvRansonCouncilHtml,
  parseWvRansonVacancyHtml,
  parseWvWeirtonFooterRosterHtml,
  reconcileWvAuditEntity,
  WV_MUNICIPAL_PAGE_URLS,
} from './wv-municipal-pages.ts';
export type {
  WvAuditEntityReconciliation,
  WvAuditJoinDisposition,
  WvRansonSeatObservation,
  WvVacancyAnnouncement,
  WvWeirtonFooterExtraction,
  WvWeirtonFooterRow,
} from './wv-municipal-pages.ts';
