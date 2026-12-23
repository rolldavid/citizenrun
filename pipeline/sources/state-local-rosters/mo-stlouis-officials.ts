// Sitting elected officials of the City of St. Louis, Missouri, from the City's public
// Elected Officials directory (`www.stlouis-mo.gov/government/elected-officials/index.cfm`).
// Reads only the official's name and office title (Mayor, Comptroller, President of the Board
// of Aldermen, and Ward 1–14 Aldermen/Alderwomen). Phone numbers, profile links and photos
// are never read. Interim, acting, appointed and vacant listings are excluded.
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
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mo-stlouis-elected-officials'] as const;

export const MO_STLOUIS_URL = 'https://www.stlouis-mo.gov/government/elected-officials/index.cfm';

export const MO_STLOUIS_OFFICIALS: DirectorySource = {
  key: 'mo-stlouis-elected-officials',
  state: 'MO',
  name: 'City of St. Louis Elected Officials',
  publisher: 'City of St. Louis',
  url: MO_STLOUIS_URL,
  hosts: ['www.stlouis-mo.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.stlouis-mo.gov/government/departments/information-technology/web-development/privacy.cfm',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Reads sitting Mayor, Comptroller, President of the Board of Aldermen and Ward 1–14 alderpersons from the official City of St. Louis Elected Officials directory. Drops phone numbers and profile links at parse and excludes interim, acting or vacant listings.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const BLOCKED_TEXT =
  /\b(?:vacant|vacancy|interim|acting|appointed|pending|unfilled|unknown|tbd|open|none|elect)\b/iu;

const WARD_ROLE = /^Ward\s+0?([1-9]|1[0-4])\s+Alder(?:man|woman|person)$/iu;

/** Normalizes a printed St. Louis Elected Officials role into its canonical office label. */
export function normalizeStLouisRole(rawRole: string): string | null {
  const role = words(rawRole);
  if (role === '' || BLOCKED_TEXT.test(role)) return null;
  if (/^Mayor$/iu.test(role)) return 'Mayor';
  if (/^Comptroller(?:\s+and\s+CFO)?$/iu.test(role)) return 'Comptroller';
  if (/^President\s+of\s+the\s+Board\s+of\s+Aldermen$/iu.test(role)) {
    return 'President of the Board of Aldermen';
  }
  const ward = WARD_ROLE.exec(role);
  if (ward?.[1] !== undefined) {
    return `Ward ${String(Number(ward[1]))} Alderperson`;
  }
  return null;
}

/** Maps a St. Louis directory row to its exact municipal office title. */
export function stLouisOfficialTitle(unitName: string, role: string): string | null {
  if (unitName !== 'St. Louis') return null;
  if (role === 'Mayor') return 'St. Louis Mayor';
  if (role === 'Comptroller') return 'St. Louis Comptroller';
  if (role === 'President of the Board of Aldermen') {
    return 'St. Louis President of the Board of Aldermen';
  }
  const ward = /^Ward ([1-9]|1[0-4]) Alderperson$/u.exec(role);
  if (ward?.[1] !== undefined) {
    return `St. Louis Alderperson, Ward ${ward[1]}`;
  }
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the City of St. Louis Elected Officials HTML page into sitting `DirectoryRow` entries.
 * Returns null on missing expected headings, duplicate office claims, or zero valid rows.
 */
export function parseStLouisOfficials(
  html: string,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(readOn).success) return null;
  const $ = load(html);
  const headings = $('h2, h3')
    .toArray()
    .map((el) => words($(el).text()));
  if (!headings.includes('All Elected Officials') || !headings.includes('Board of Aldermen')) {
    return null;
  }

  const cards = $('ul.list-group-flex-profiles-large > li').toArray();
  if (cards.length === 0) return null;

  const byOffice = new Map<string, DirectoryRow | null>();
  const unread: string[] = [];

  for (const card of cards) {
    const rawName = words($(card).find('h3, h4').first().text());
    const rawRole = words($(card).find('span.small').first().text());
    if (rawName === '' || rawRole === '') continue;

    const officeTitle = normalizeStLouisRole(rawRole);
    if (officeTitle === null) {
      if (BLOCKED_TEXT.test(rawRole)) {
        unread.push(`${rawRole} | ${rawName}`);
      }
      continue;
    }

    if (BLOCKED_TEXT.test(rawName)) {
      byOffice.set(officeTitle, null);
      unread.push(`${officeTitle} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      byOffice.set(officeTitle, null);
      unread.push(`${officeTitle} | ${rawName}`);
      continue;
    }

    if (byOffice.has(officeTitle)) {
      // Duplicate entries for the same seat fail closed by dropping that seat.
      byOffice.set(officeTitle, null);
      unread.push(`duplicate:${officeTitle} | ${rawName}`);
      continue;
    }

    byOffice.set(
      officeTitle,
      directoryRow({
        directory: MO_STLOUIS_OFFICIALS.key,
        unit: { state: 'MO', name: 'St. Louis', kind: 'city', county: null },
        officeTitle,
        bodyName: officeTitle.includes('Alder') ? 'Board of Aldermen' : null,
        holder,
        selection: 'elected',
        sourceUrl: MO_STLOUIS_URL,
        quote: words(`${rawName} | ${rawRole}`),
        readOn,
      }),
    );
  }

  const rows = [...byOffice.values()]
    .filter((row): row is DirectoryRow => row !== null)
    .sort((a, b) => byteOrder(a.officeTitle ?? '', b.officeTitle ?? ''));

  if (rows.length === 0) return null;
  return { rows, unread };
}

/** Reads sitting City of St. Louis elected officials through the fetcher. */
export async function readStLouisOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MO_STLOUIS_OFFICIALS.key;
  const format = { kind: 'format', directory, url: MO_STLOUIS_URL } as const;

  const body = await fetchBody(ctx, MO_STLOUIS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MO',
  });
  if (body.kind !== 'ok') return readFailure(directory, body);
  if (body.finalUrl !== MO_STLOUIS_URL) return format;

  const parsed = parseStLouisOfficials(new TextDecoder().decode(body.bytes), ctx.today);
  if (parsed === null) return format;

  const clean = cleanRows(parsed.rows);
  if (clean.rows.length === 0) return format;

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
