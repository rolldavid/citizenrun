// Sitting charter elected officials of Jackson County, Missouri, from the County's public
// Elected Officials page (`www.jacksongov.org/Government/Elected-Officials`).
// Covers all twelve charter elected offices: County Executive, the six District Legislators,
// the three At-Large District Legislators, Sheriff, and Prosecuting Attorney.
// Reads only the canonical path slug and official name; contact details are never read.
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

export const SOURCE_IDS = ['mo-jackson-elected-officials'] as const;

export const MO_JACKSON_URL = 'https://www.jacksongov.org/Government/Elected-Officials';

export const MO_JACKSON_OFFICIALS: DirectorySource = {
  key: 'mo-jackson-elected-officials',
  state: 'MO',
  name: 'Jackson County, Missouri Elected Officials',
  publisher: 'Jackson County, Missouri',
  url: MO_JACKSON_URL,
  hosts: ['www.jacksongov.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.jacksongov.org/Our-Web-Policies',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Reads all twelve Jackson County charter elected officials (County Executive, six District Legislators, three At-Large District Legislators, Sheriff, and Prosecuting Attorney) from the official County Elected Officials navigation list. Excludes vacant, interim, or acting entries.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|interim|acting|appointed|pending|unfilled|unknown|tbd|open|none|elect|office|department|county)\b/iu;

const ORDINALS: Readonly<Record<string, number>> = Object.freeze({
  '1st': 1,
  '2nd': 2,
  '3rd': 3,
  '4th': 4,
  '5th': 5,
  '6th': 6,
});

/** Maps a Jackson County Elected Officials URL pathname to its canonical office label. */
export function normalizeJacksonSlug(href: string): string | null {
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(href, MO_JACKSON_URL).pathname).replace(/\/+$/u, '');
  } catch {
    return null;
  }
  const match = /^\/Government\/Elected-Officials\/([^/]+)$/iu.exec(pathname);
  const slug = match?.[1];
  if (slug === undefined) return null;
  if (/^County-Executive$/iu.test(slug)) return 'County Executive';
  if (/^Jackson-County-Sheriff(?:-[^/]+)?$/iu.test(slug)) return 'Sheriff';
  if (/^Jackson-County-Prosecut(?:or|ing-Attorney)(?:-[^/]+)?$/iu.test(slug)) {
    return 'Prosecuting Attorney';
  }
  const atLarge = /^([1-3](?:st|nd|rd))-District-At-Large-Legislator$/iu.exec(slug);
  if (atLarge?.[1] !== undefined) {
    const n = ORDINALS[atLarge[1].toLowerCase()];
    return n === undefined ? null : `Legislator, At-Large District ${String(n)}`;
  }
  const district = /^([1-6](?:st|nd|rd|th))-District-Legislator$/iu.exec(slug);
  if (district?.[1] !== undefined) {
    const n = ORDINALS[district[1].toLowerCase()];
    return n === undefined ? null : `Legislator, District ${String(n)}`;
  }
  return null;
}

/** Maps a Jackson County directory row to its exact county template office title. */
export function jacksonOfficialTitle(unitName: string, role: string): string | null {
  if (unitName !== 'Jackson County') return null;
  if (role === 'County Executive') return 'Jackson County County Executive';
  if (role === 'Sheriff') return 'Jackson County Sheriff';
  if (role === 'Prosecuting Attorney') return 'Jackson County Prosecuting Attorney';
  if (/^Legislator, (?:At-Large District [1-3]|District [1-6])$/u.test(role)) {
    return `Jackson County ${role}`;
  }
  return null;
}

function extractOfficialName(rawLinkText: string): string {
  const cleaned = words(rawLinkText);
  // Some entries format as "Name - Jackson County Sheriff" or "Name - Jackson County Prosecutor".
  return words(cleaned.replace(/\s+[-–—]\s+Jackson County\s+.+$/iu, ''));
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses Jackson County Elected Officials links into sitting `DirectoryRow` entries.
 * Returns null if the page lacks valid elected official links or an invalid date is provided.
 */
export function parseJacksonOfficials(
  html: string,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(readOn).success) return null;
  const $ = load(html);

  const byOffice = new Map<string, { readonly name: string; readonly rawText: string } | null>();
  const unread: string[] = [];

  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href');
    if (!href) continue;
    const officeTitle = normalizeJacksonSlug(href);
    if (officeTitle === null) continue;

    const rawText = words($(el).text());
    const name = extractOfficialName(rawText);
    if (name === '') continue;

    if (BLOCKED_NAME.test(name)) {
      byOffice.set(officeTitle, null);
      unread.push(`${officeTitle} | ${rawText}`);
      continue;
    }

    const existing = byOffice.get(officeTitle);
    if (existing !== undefined) {
      // Allow identical links repeated in primary and mobile navigation; conflict fails closed.
      if (existing !== null && existing.name.toLowerCase() === name.toLowerCase()) continue;
      byOffice.set(officeTitle, null);
      unread.push(`conflict:${officeTitle} | ${rawText}`);
      continue;
    }

    byOffice.set(officeTitle, { name, rawText });
  }

  const rows: DirectoryRow[] = [];
  for (const [officeTitle, entry] of byOffice) {
    if (entry === null) continue;
    const holder = holderName(entry.name);
    if (holder === null || hasUnsafeComma(entry.name, holder)) {
      unread.push(`${officeTitle} | ${entry.rawText}`);
      continue;
    }
    rows.push(
      directoryRow({
        directory: MO_JACKSON_OFFICIALS.key,
        unit: { state: 'MO', name: 'Jackson County', kind: 'county', county: null },
        officeTitle,
        bodyName: officeTitle.startsWith('Legislator,') ? 'County Legislature' : null,
        holder,
        selection: 'elected',
        sourceUrl: MO_JACKSON_URL,
        quote: words(`${officeTitle} | ${entry.name}`),
        readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.officeTitle ?? '', b.officeTitle ?? ''));
  if (rows.length === 0) return null;
  return { rows, unread };
}

/** Reads sitting Jackson County, Missouri charter elected officials through the fetcher. */
export async function readJacksonOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MO_JACKSON_OFFICIALS.key;
  const format = { kind: 'format', directory, url: MO_JACKSON_URL } as const;

  const body = await fetchBody(ctx, MO_JACKSON_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MO',
  });
  if (body.kind !== 'ok') return readFailure(directory, body);
  if (body.finalUrl !== MO_JACKSON_URL) return format;

  const parsed = parseJacksonOfficials(new TextDecoder().decode(body.bytes), ctx.today);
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
