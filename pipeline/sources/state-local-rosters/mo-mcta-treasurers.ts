// Missouri sitting elected County Treasurers from the Missouri County Treasurers Association
// (MCTA) online directory (`https://www.motreasurers.org/directory/`).
//
// Under RSMo § 54.010, non-charter Missouri counties elect a County Treasurer for a four-year term
// (township-organization counties elect a combined Collector-Treasurer; charter counties such as
// St. Louis and Jackson do not elect a standalone County Treasurer). Reads only the county heading
// and official name from each `.target` card; no contact fields are parsed or retained.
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

export const SOURCE_IDS = ['mo-mcta-treasurers'] as const;

export const MO_MCTA_DIRECTORY_URL = 'https://www.motreasurers.org/directory/';
export const MO_MCTA_MIN_COUNTIES = 75;

export const MO_MCTA_TREASURERS: DirectorySource = {
  key: 'mo-mcta-treasurers',
  state: 'MO',
  name: 'Missouri County Treasurers Association (MCTA) Directory',
  publisher: 'Missouri County Treasurers Association',
  url: MO_MCTA_DIRECTORY_URL,
  hosts: ['www.motreasurers.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Single-page directory of sitting elected Missouri County Treasurers. Reads only county name and treasurer name from each directory card; contains no personal contact fields.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const COUNTY_NAME_RE = /^([A-Za-z][A-Za-z .'-]{1,40})\s+County$/u;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|treasurer|county)\b/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:CPA|CFE|CGFM|MBA|MPA|JD|Esq\.?))+$/iu;

/** Township-organization counties electing a combined Collector-Treasurer under RSMo § 54.010.3. */
const MO_TOWNSHIP_COUNTIES: ReadonlySet<string> = new Set([
  'Barton County',
  'Bates County',
  'Caldwell County',
  'Carroll County',
  'Chariton County',
  'Daviess County',
  'DeKalb County',
  'Dunklin County',
  'Gentry County',
  'Grundy County',
  'Harrison County',
  'Henry County',
  'Linn County',
  'Livingston County',
  'Mercer County',
  'Nodaway County',
  'Putnam County',
  'Stoddard County',
  'Sullivan County',
  'Texas County',
  'Vernon County',
]);

/** Maps a Missouri MCTA county treasurer row to its canonical Missouri template title. */
export function moMctaTreasurerTitle(unitName: string, role: string): string | null {
  if (role !== 'Treasurer') return null;
  if (!COUNTY_NAME_RE.test(unitName)) return null;
  return MO_TOWNSHIP_COUNTIES.has(unitName)
    ? `${unitName} Collector-Treasurer`
    : `${unitName} Treasurer`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Missouri County Treasurers Association directory HTML into `DirectoryRow` entries.
 * Returns null if no `.target` cards are found or fewer than `minCounties` counties parse cleanly.
 */
export function parseMoMctaTreasurersHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minCounties: number | null = MO_MCTA_MIN_COUNTIES,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.target').toArray();
  if (cards.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const card of cards) {
    const paragraphs = $(card)
      .find('p')
      .toArray()
      .map((p) => words($(p).text()))
      .filter((t) => t !== '');
    if (paragraphs.length < 2) continue;

    let county: string | null = null;
    let rawName: string | null = null;
    for (const text of paragraphs) {
      if (COUNTY_NAME_RE.test(text)) {
        county = text;
      } else if (rawName === null) {
        rawName = text;
      }
    }
    if (county === null || rawName === null) continue;

    const cleanedName = rawName.replace(CREDENTIAL_RE, '').trim();
    if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) {
      unread.push(`${county} | ${rawName}`);
      continue;
    }

    const holder = holderName(cleanedName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanedName, holder)
    ) {
      unread.push(`${county} | ${cleanedName}`);
      continue;
    }

    const dedupKey = county.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rawRows.push(
      directoryRow({
        directory: MO_MCTA_TREASURERS.key,
        unit: { state: 'MO', name: county, kind: 'county', county: null },
        officeTitle: 'Treasurer',
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${county} | County Treasurer | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  if (rawRows.length === 0) return null;
  if (minCounties !== null && rawRows.length < minCounties) return null;

  rawRows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses the Missouri County Treasurers Association directory. */
export async function readMoMctaTreasurers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MO_MCTA_TREASURERS.key;
  const page = await fetchBody(ctx, MO_MCTA_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MO',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseMoMctaTreasurersHtml(html, {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: page.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
