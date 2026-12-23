// Colorado sitting elected County Treasurers and official county websites from the Colorado
// County Treasurers and Public Trustees Association (CCTPTA) member roster
// (`cctpta.org/member-roster/`). Under Colo. Const. art. XIV, § 8, each of Colorado's 62
// non-consolidated counties elects a County Treasurer for a four-year term; the consolidated
// City and County of Denver and City and County of Broomfield appoint their treasury officers
// under municipal home-rule charters and are excluded here.
//
// Reads only the `<h5>` county treasurer heading, `<strong>` treasurer name, and validated
// county website link inside each `.member-roster-card-column`; street addresses, phones,
// faxes, and emails are never parsed or retained.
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

export const SOURCE_IDS = ['co-cctpta-treasurers'] as const;

export const CO_CCTPTA_ROSTER_URL = 'https://cctpta.org/member-roster/';

export const CO_CCTPTA_TREASURERS: DirectorySource = {
  key: 'co-cctpta-treasurers',
  state: 'CO',
  name: 'Colorado County Treasurers and Public Trustees Association Roster',
  publisher: 'Colorado County Treasurers and Public Trustees Association',
  url: CO_CCTPTA_ROSTER_URL,
  hosts: ['cctpta.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence: 'No restrictive terms of use or privacy policy are published on cctpta.org.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection', 'unitSite'],
  notes:
    'Single-page statewide roster covering Colorado elected County Treasurers (excluding appointed city-and-county charter treasurers in Denver and Broomfield). Drops street addresses, phones, faxes, and emails at parse.',
};

const MAX_BYTES = 1_500_000;
const MIN_COUNTIES = 50;

const APPOINTED_CITY_COUNTIES: ReadonlySet<string> = new Set([
  'broomfield county',
  'denver county',
]);

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'cctpta.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
]);

const COUNTY_TREASURER_HEADING_RE = /^([A-Za-z][A-Za-z .'-]{1,40})\s+County\s+Treasurer\b/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|treasurer|trustee|contact|county|deputy)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps a Colorado CCTPTA Treasurer row to its canonical CO county template title. */
export function coCctptaTreasurerTitle(unitName: string, role: string): string | null {
  if (role !== 'Treasurer') return null;
  if (APPOINTED_CITY_COUNTIES.has(unitName.toLowerCase())) return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Treasurer`;
}

function validatedCountyUrl(raw: string | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_SITE_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the CCTPTA Member Roster HTML into sitting elected `DirectoryRow` entries.
 * Returns null on invalid date, missing roster cards, or duplicate counties.
 */
export function parseCoCctptaTreasurersHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minCounties = MIN_COUNTIES,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('li.member-roster-card-column').toArray();
  if (cards.length < minCounties) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const heading = words(card.find('h5').first().text());
    if (/city\s+and\s+county/iu.test(heading)) continue;
    const match = COUNTY_TREASURER_HEADING_RE.exec(heading);
    if (match === null) continue;

    const countyName = `${words(match[1] ?? '')} County`;
    const key = countyName.toLowerCase();
    if (APPOINTED_CITY_COUNTIES.has(key)) continue;
    if (seen.has(key)) return null;
    seen.add(key);

    let rawName = words(card.find('strong, b').first().text());
    if (rawName === '') {
      const firstParaHtml = card.find('p').first().html() ?? '';
      const firstLine = firstParaHtml.split(/<br\s*\/?>/iu)[0] ?? '';
      rawName = words(load(firstLine).text());
    }
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    let unitSite: string | null = null;
    for (const anchor of card.find('a[href]').toArray()) {
      const href = ($(anchor).attr('href') ?? '').trim();
      if (href.startsWith('mailto:') || href.startsWith('tel:')) continue;
      const checked = validatedCountyUrl(href);
      if (checked !== null) {
        unitSite = checked;
        break;
      }
    }

    rows.push(
      directoryRow({
        directory: CO_CCTPTA_TREASURERS.key,
        unit: { state: 'CO', name: countyName, kind: 'county', county: null },
        officeTitle: 'Treasurer',
        holder,
        selection: 'elected',
        unitSite,
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | Treasurer | ${rawName}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minCounties) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread: withoutContact(unread) };
}

/** Reads the Colorado CCTPTA County Treasurers roster through the fetcher. */
export async function readCoCctptaTreasurers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CO_CCTPTA_TREASURERS.key;
  const file = await fetchBody(ctx, CO_CCTPTA_ROSTER_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CO',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCoCctptaTreasurersHtml(html, {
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
