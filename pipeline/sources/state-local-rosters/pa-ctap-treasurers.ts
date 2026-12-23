// Pennsylvania sitting elected County Treasurers, term expirations, and official county websites
// from the County Treasurers' Association of Pennsylvania (CTAP) statewide County Officials
// directory (`pacountytreasurers.org/county-officials`). Under Pa. Const. art. IX, § 4,
// statutory Pennsylvania counties elect a County Treasurer for a four-year term, while home-rule
// charter counties (such as Philadelphia, Lehigh, Northampton, Erie, Luzerne, Delaware) appoint
// finance/revenue directors.
//
// Strictly retains ONLY entries explicitly labeled `Elected County Treasurer` or
// `Elected Treasurer` (including combined `Elected County Treasurer, Tax Claim Director`),
// skipping Acting officials, Administrators, Office Managers, and appointed charter directors.
// Street addresses, phone numbers, fax numbers, and email addresses are never parsed or retained.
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

export const SOURCE_IDS = ['pa-ctap-treasurers'] as const;

export const PA_CTAP_OFFICIALS_URL = 'https://pacountytreasurers.org/county-officials';

export const PA_CTAP_TREASURERS: DirectorySource = {
  key: 'pa-ctap-treasurers',
  state: 'PA',
  name: "County Treasurers' Association of Pennsylvania County Officials Directory",
  publisher: "County Treasurers' Association of Pennsylvania",
  url: PA_CTAP_OFFICIALS_URL,
  hosts: ['pacountytreasurers.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'No restrictive terms of use or privacy policy are published on pacountytreasurers.org.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'termEnd', 'selection', 'unitSite'],
  notes:
    'Single-page Pennsylvania County Treasurers directory. Retains strictly entries explicitly titled Elected County Treasurer or Elected Treasurer (excluding Acting and appointed home-rule directors), along with term-expiration year and validated official county website. Addresses, phones, faxes, and emails are dropped at parse.',
};

const MAX_BYTES = 1_500_000;
const MIN_COUNTIES = 45;

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'pacountytreasurers.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
]);

const COUNTY_RE = /^([A-Za-z][A-Za-z .'-]{1,40})\s+County$/iu;
const ELECTED_TREASURER_ROLE_RE = /^Elected\s+(?:County\s+)?Treasurer\b/iu;
const TERM_EXPIRES_RE = /^Current\s+Term\s+Expires:\s*(\d{4})$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|treasurer|director|administrator|manager|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps a Pennsylvania CTAP Treasurer row to its canonical PA county template title. */
export function paCtapTreasurerTitle(unitName: string, role: string): string | null {
  if (role !== 'Treasurer') return null;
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
 * Parses the CTAP County Officials HTML into sitting elected `DirectoryRow` entries.
 * Returns null on invalid date, missing county structure, or duplicate counties.
 */
export function parsePaCtapTreasurersHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minCounties = MIN_COUNTIES,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const headings = $('h2')
    .toArray()
    .filter((el) => COUNTY_RE.test(words($(el).text())));
  if (headings.length < minCounties) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of headings) {
    const countyName = words($(el).text());
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const card = $(el).next('div.county');
    if (card.length === 0) continue;

    const lines = card
      .find('.top-row-txt > div')
      .toArray()
      .map((div) => words($(div).text()))
      .filter((line) => line !== '');

    const rawName = lines[0] ?? '';
    const roleLine = lines[1] ?? '';
    if (!ELECTED_TREASURER_ROLE_RE.test(roleLine)) {
      // Appointed charter finance director, Acting treasurer, Administrator, or empty slot.
      continue;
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

    let termEnd: string | null = null;
    for (const line of lines.slice(2)) {
      const m = TERM_EXPIRES_RE.exec(line);
      if (m !== null) {
        const yr = Number.parseInt(m[1] ?? '', 10);
        if (yr >= 2024 && yr <= 2035) termEnd = String(yr);
      }
    }

    let unitSite: string | null = null;
    for (const tr of card.find('table tr').toArray()) {
      const th = words($(tr).find('th').first().text()).toLowerCase();
      if (th.startsWith('website')) {
        const href = $(tr).find('td a[href]').first().attr('href');
        unitSite = validatedCountyUrl(href);
        break;
      }
    }

    rows.push(
      directoryRow({
        directory: PA_CTAP_TREASURERS.key,
        unit: { state: 'PA', name: countyName, kind: 'county', county: null },
        officeTitle: 'Treasurer',
        holder,
        termEnd,
        selection: 'elected',
        unitSite,
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | ${roleLine} | ${rawName}${termEnd === null ? '' : ` | Term ends ${termEnd}`}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread: withoutContact(unread) };
}

/** Reads the Pennsylvania CTAP County Treasurers directory through the fetcher. */
export async function readPaCtapTreasurers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = PA_CTAP_TREASURERS.key;
  const file = await fetchBody(ctx, PA_CTAP_OFFICIALS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'PA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parsePaCtapTreasurersHtml(html, {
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
