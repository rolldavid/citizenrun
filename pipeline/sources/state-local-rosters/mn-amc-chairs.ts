// Minnesota sitting elected County Board Chairs from the Association of Minnesota Counties (AMC)
// directory (`www.mncounties.org/aboutmnc/counties/county_board_chairs.php`). Under Minn. Stat.
// § 375.07, each of Minnesota's 87 elected Boards of County Commissioners elects a Chair from
// among its sitting county commissioners.
//
// Reads only the two-column county and board chair table; contains no contact information.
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

export const SOURCE_IDS = ['mn-amc-chairs'] as const;

export const MN_AMC_CHAIRS_URL =
  'https://www.mncounties.org/aboutmnc/counties/county_board_chairs.php';
export const MN_COUNTY_COUNT = 87;

export const MN_AMC_CHAIRS: DirectorySource = {
  key: 'mn-amc-chairs',
  state: 'MN',
  name: 'Association of Minnesota Counties Board Chairs Directory',
  publisher: 'Association of Minnesota Counties (AMC)',
  url: MN_AMC_CHAIRS_URL,
  hosts: ['www.mncounties.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: MN_AMC_CHAIRS_URL,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Public statewide table of sitting County Board Chairs across all 87 Minnesota counties published by the Association of Minnesota Counties.',
};

const MAX_BYTES = 500_000;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|chair|county|commissioner|n\/a)\b/iu;

const SPECIAL_MN_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  'LAC QUI PARLE': 'Lac qui Parle',
  'LAKE OF THE WOODS': 'Lake of the Woods',
  MCLEOD: 'McLeod',
  'ST LOUIS': 'St. Louis',
  'ST. LOUIS': 'St. Louis',
  'SAINT LOUIS': 'St. Louis',
});

const IsoDateSchema = z.iso.date();

/** Normalizes a Minnesota county cell into canonical `<Name> County` form. */
export function normalizeMnCountyName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '' || !/^[A-Za-z][A-Za-z .'-]{1,35}$/u.test(cleaned)) return null;
  const special = SPECIAL_MN_COUNTIES[cleaned.toUpperCase()];
  if (special !== undefined) return `${special} County`;
  return `${cleaned} County`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Association of Minnesota Counties County Board Chairs HTML table into `DirectoryRow`
 * entries. Returns null if fewer than `minCounties` counties are parsed or duplicates occur.
 */
export function parseMnAmcChairsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minCounties = 80,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const trs = $('tr').toArray();
  if (trs.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const tr of trs) {
    const cells = $(tr).find('td').toArray();
    if (cells.length < 2) continue;

    const rawCounty = words($(cells[0]).text());
    if (!/\bCounty$/iu.test(rawCounty)) continue;
    const countyName = normalizeMnCountyName(rawCounty);
    if (countyName === null) {
      unread.push(`invalid_county:${rawCounty}`);
      continue;
    }

    const countyKey = countyName.toLowerCase();
    if (seen.has(countyKey)) return null;
    seen.add(countyKey);

    const rawName = words($(cells[1]).text())
      .replace(/^(?:commissioner|chair|hon\.?)\s+/iu, '')
      .replace(/\s+,/gu, ',')
      .trim();
    if (rawName === '' || BLOCKED_NAME.test(rawName)) continue;

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: MN_AMC_CHAIRS.key,
        unit: { state: 'MN', name: countyName, kind: 'county', county: null },
        officeTitle: 'Board of County Commissioners',
        bodyName: 'Board of County Commissioners',
        holder,
        role: 'Chair',
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`${countyName} | Board Chair | ${rawName}`),
        readOn: source.readOn,
      }),
    );
  }

  if (seen.size < minCounties) return null;

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread: withoutContact(unread) };
}

/** Reads the Association of Minnesota Counties Board Chairs directory through the fetcher. */
export async function readMnAmcChairs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MN_AMC_CHAIRS.key;
  const file = await fetchBody(ctx, MN_AMC_CHAIRS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MN',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMnAmcChairsHtml(html, {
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
