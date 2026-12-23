// Missouri sitting elected County Prosecuting Attorneys and the St. Louis Circuit Attorney from
// the Missouri Office of Prosecution Services / Missouri Association of Prosecuting Attorneys
// directory (`www.prosecutors.mo.gov/directory`). Under RSMo 56.010 and 56.430, each of
// Missouri's 114 counties elects a Prosecuting Attorney and the independent City of St. Louis
// elects a Circuit Attorney for a four-year term.
//
// Reads only the jurisdiction heading and the prosecutor's name line from each directory cell;
// street addresses, P.O. boxes, phone numbers, and fax numbers are never retained.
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
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mo-mapa-prosecutors'] as const;

export const MO_MAPA_DIRECTORY_URL = 'https://www.prosecutors.mo.gov/directory';
export const MO_JURISDICTION_COUNT = 115;

export const MO_MAPA_PROSECUTORS: DirectorySource = {
  key: 'mo-mapa-prosecutors',
  state: 'MO',
  name: 'Missouri Elected Prosecutors Directory',
  publisher: 'Missouri Office of Prosecution Services (MAPA)',
  url: MO_MAPA_DIRECTORY_URL,
  hosts: ['www.prosecutors.mo.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://mo.gov/privacy-policy',
    sentence:
      'The site disclaimer and Missouri privacy policy state no restriction on automated reading or reuse of public officer listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Official .mo.gov directory of elected Prosecuting Attorneys across Missouri counties and the St. Louis Circuit Attorney. Street addresses, P.O. boxes, phones and faxes are dropped at parse.',
};

const MAX_BYTES = 1_500_000;

const SPECIAL_MO_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  DEKALB: 'DeKalb',
  'DE KALB': 'DeKalb',
  MCDONALD: 'McDonald',
  'ST CHARLES': 'St. Charles',
  'ST. CHARLES': 'St. Charles',
  'ST CLAIR': 'St. Clair',
  'ST. CLAIR': 'St. Clair',
  'ST FRANCOIS': 'St. Francois',
  'ST. FRANCOIS': 'St. Francois',
  'ST LOUIS': 'St. Louis',
  'ST. LOUIS': 'St. Louis',
  'STE GENEVIEVE': 'Ste. Genevieve',
  'STE. GENEVIEVE': 'Ste. Genevieve',
  'SAINTE GENEVIEVE': 'Ste. Genevieve',
});

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|prosecut\w*|attorney|county|city|courthouse|phone|fax|box|suite|room|floor|street|ave|avenue|blvd|road|rd|drive|dr|main|north|south|east|west)\b/iu;

const ADDRESS_OR_CONTACT_LINE = /^(?:\d+\s|p\.?\s*o\.?\s*box\b|phone\b|fax\b|courthouse\b)/iu;

const IsoDateSchema = z.iso.date();

/** Normalizes a Missouri prosecutor directory heading into canonical county or St. Louis city form. */
export function normalizeMoProsecutorJurisdiction(
  rawHeading: string,
): { readonly name: string; readonly kind: 'county' | 'city'; readonly role: string } | null {
  const cleaned = words(rawHeading).toUpperCase();
  if (cleaned === '') return null;
  if (
    cleaned === 'ST. LOUIS CITY' ||
    cleaned === 'ST LOUIS CITY' ||
    cleaned === 'SAINT LOUIS CITY' ||
    cleaned === 'CITY OF ST. LOUIS'
  ) {
    return { name: 'St. Louis', kind: 'city', role: 'Circuit Attorney' };
  }
  const stripped = cleaned.replace(/\s+COUNTY$/u, '');
  if (!/^[A-Z][A-Z .'-]*$/u.test(stripped)) return null;
  const special = SPECIAL_MO_COUNTIES[stripped];
  if (special !== undefined) {
    return { name: `${special} County`, kind: 'county', role: 'Prosecuting Attorney' };
  }
  const titled = stripped
    .toLowerCase()
    .replace(/(^|[\s-])([a-z])/gu, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
  return { name: `${titled} County`, kind: 'county', role: 'Prosecuting Attorney' };
}

/** Maps a Missouri MAPA prosecutor row to its canonical template office title. */
export function moMapaProsecutorTitle(unitName: string, role: string): string | null {
  if (unitName === 'St. Louis' && role === 'Circuit Attorney') {
    return 'St. Louis Circuit Attorney';
  }
  if (role !== 'Prosecuting Attorney') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Prosecuting Attorney`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Missouri Office of Prosecution Services directory HTML into `DirectoryRow` entries.
 * Returns null if the expected `font.CountyName` cells are missing, malformed, or duplicated.
 */
export function parseMoMapaProsecutorsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minJurisdictions = 100,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const headings = $('font.CountyName').toArray();
  if (headings.length < minJurisdictions) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of headings) {
    const rawHeading = words($(el).text());
    const unit = normalizeMoProsecutorJurisdiction(rawHeading);
    if (unit === null) {
      unread.push(`invalid_jurisdiction:${rawHeading}`);
      continue;
    }
    const unitKey = `${unit.kind}|${unit.name.toLowerCase()}`;
    if (seen.has(unitKey)) return null;
    seen.add(unitKey);

    const cellHtml = $(el).closest('td').html() ?? '';
    const segments = cellHtml
      .split(/<br\s*\/?>/iu)
      .map((part) => words(load(part).text()))
      .filter((part) => part !== '');

    // Line 0 is the jurisdiction heading (`Adair County` or `Ray County`); line 1 is the sitting
    // prosecutor's name unless the office line is blank (jumping straight to the street address).
    const rawName = segments[1] ?? '';
    if (rawName === '' || ADDRESS_OR_CONTACT_LINE.test(rawName)) {
      continue;
    }
    if (BLOCKED_NAME.test(rawName)) {
      unread.push(`${unit.name} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${unit.name} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: MO_MAPA_PROSECUTORS.key,
        unit: { state: 'MO', name: unit.name, kind: unit.kind, county: null },
        officeTitle: unit.role,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${unit.name} | ${unit.role} | ${rawName}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread: withoutContact(unread) };
}

/** Reads the Missouri Elected Prosecutors Directory through the fetcher. */
export async function readMoMapaProsecutors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MO_MAPA_PROSECUTORS.key;
  const file = await fetchBody(ctx, MO_MAPA_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MO',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMoMapaProsecutorsHtml(html, {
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
