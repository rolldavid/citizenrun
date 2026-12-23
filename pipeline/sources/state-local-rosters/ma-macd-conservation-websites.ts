// Official Massachusetts Conservation District websites from the Massachusetts Association of
// Conservation Districts (MACD) directory (`massacd.org/conservationdistricts/`). Under Mass. Gen.
// Laws ch. 21, § 21, Massachusetts conservation districts are regional special-purpose public bodies
// governed by boards of supervisors.
//
// Reads only each district's bold heading (`strong` / `b`) and official district website link
// inside the directory paragraphs; street addresses, P.O. boxes, phone numbers, and districts
// marked "Reactivation in progress" without an active website are excluded at parse.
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

export const SOURCE_IDS = ['ma-macd-conservation-websites'] as const;

export const MA_MACD_DISTRICTS_URL = 'https://massacd.org/conservationdistricts/';
export const MA_DISTRICT_MIN = 7;

export const MA_MACD_CONSERVATION_WEBSITES: DirectorySource = {
  key: 'ma-macd-conservation-websites',
  state: 'MA',
  name: 'Massachusetts Association of Conservation Districts Directory (Websites)',
  publisher: 'Massachusetts Association of Conservation Districts',
  url: MA_MACD_DISTRICTS_URL,
  hosts: ['massacd.org'],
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
    'Single-page statewide directory of active Massachusetts Conservation District official websites published by MACD. Reads only district names and validated official website URLs; street addresses, P.O. boxes, phone numbers, and inactive districts are excluded.',
};

const MAX_BYTES = 1_000_000;
const DISTRICT_TITLE_RE = /^([A-Za-z][A-Za-z /'-]{2,45}\s+Conservation\s+District)$/iu;
const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'massacd.org',
  'mass.gov',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'google.com',
  'forms.gle',
  'zoom.us',
  'wp.me',
  'wordpress.com',
]);

const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function officialMaDistrictUrl(raw: string | undefined): string | null {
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
 * Parses the MACD Conservation Districts page into `DirectoryRow` website entries (`unitSite`).
 * Returns null if fewer than `minExpected` active districts are found.
 */
export function parseMaMacdWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = MA_DISTRICT_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const paragraphs = $('p').toArray();
  if (paragraphs.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const p of paragraphs) {
    const el = $(p);
    const title = words(el.find('strong, b').first().text());
    const match = DISTRICT_TITLE_RE.exec(title);
    if (match === null) continue;

    const districtName = words(match[1] ?? '');
    const key = districtName.toLowerCase();
    if (seen.has(key)) continue;

    const anchors = el.find('a[href]').toArray();
    let site: string | null = null;
    for (const a of anchors) {
      const candidate = officialMaDistrictUrl($(a).attr('href'));
      if (candidate !== null) {
        site = candidate;
        break;
      }
    }
    if (site === null) {
      unread.push(`no_active_site:${districtName}`);
      continue;
    }

    seen.add(key);
    rows.push(
      directoryRow({
        directory: MA_MACD_CONSERVATION_WEBSITES.key,
        unit: {
          state: 'MA',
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

/** Reads the MACD Conservation Districts directory page through the fetcher. */
export async function readMaMacdConservationWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MA_MACD_CONSERVATION_WEBSITES.key;
  const file = await fetchBody(ctx, MA_MACD_DISTRICTS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMaMacdWebsitesHtml(html, {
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
