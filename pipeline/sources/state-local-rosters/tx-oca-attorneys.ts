// Texas sitting elected County Attorneys and Criminal District Attorneys from the Texas Office
// of Court Administration (OCA) Judicial Directory (`www.txcourts.gov/judicial-data/judicial-directory/`,
// "District & County Attorneys" PDF). Under Tex. Const. art. V, § 21 and Tex. Gov't Code § 44.001,
// Texas counties elect either a Criminal District Attorney (50 statutory counties) or a County
// Attorney for four-year terms.
//
// Discovers the current `district-county-attorneys.pdf` link from the OCA Judicial Directory page,
// parses only the `Attorney` and `Title, County` columns (the `Phone` column is never parsed or
// retained), and maps each single-county prosecutor to its canonical county office title.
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
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['tx-oca-county-attorneys'] as const;

export const TX_OCA_DIRECTORY_INDEX_URL =
  'https://www.txcourts.gov/judicial-data/judicial-directory/';
export const TX_OCA_ATTORNEYS_PDF_URL =
  'https://www.txcourts.gov/media/1462762/district-county-attorneys.pdf';
export const TX_OCA_HOST = 'www.txcourts.gov';

export const TX_OCA_ATTORNEYS: DirectorySource = {
  key: 'tx-oca-county-attorneys',
  state: 'TX',
  name: 'Texas Judicial Directory: District & County Attorneys',
  publisher: 'Texas Office of Court Administration',
  url: TX_OCA_DIRECTORY_INDEX_URL,
  hosts: [TX_OCA_HOST],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.txcourts.gov/site-policies/',
    sentence:
      'Texas Judicial Branch site policies state no limit on automated reading or reuse of published judicial directory listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection', 'asOf'],
  notes:
    'Official Texas Office of Court Administration PDF of sitting County Attorneys and Criminal District Attorneys across Texas counties. Parses only Attorney and Title/County columns; phone numbers are never parsed or retained.',
};

const MAX_HTML_BYTES = 500_000;
const MAX_PDF_BYTES = 2_000_000;
const MIN_EXPECTED_ATTORNEYS = 180;

/** The 50 Texas counties that elect a Criminal District Attorney under Tex. Gov't Code § 44.001. */
export const TX_CRIMINAL_DA_COUNTIES: ReadonlySet<string> = new Set([
  'Anderson',
  'Austin',
  'Bastrop',
  'Bexar',
  'Bowie',
  'Brazoria',
  'Caldwell',
  'Calhoun',
  'Cass',
  'Collin',
  'Comal',
  'Dallas',
  'Deaf Smith',
  'Denton',
  'Eastland',
  'Fannin',
  'Galveston',
  'Grayson',
  'Gregg',
  'Harrison',
  'Hays',
  'Hidalgo',
  'Jackson',
  'Jasper',
  'Jefferson',
  'Kaufman',
  'Kendall',
  'Lubbock',
  'McLennan',
  'Madison',
  'Medina',
  'Navarro',
  'Newton',
  'Panola',
  'Polk',
  'Randall',
  'Rockwall',
  'San Jacinto',
  'Smith',
  'Tarrant',
  'Taylor',
  'Tyler',
  'Upshur',
  'Van Zandt',
  'Victoria',
  'Walker',
  'Waller',
  'Wichita',
  'Wood',
  'Yoakum',
]);

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|attorney|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps a Texas OCA County/Criminal District Attorney row to its canonical TX county template title. */
export function txOcaAttorneyTitle(unitName: string, role: string): string | null {
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  if (role === 'County Attorney') return `${unitName} Attorney`;
  if (role === 'Criminal District Attorney') return `${unitName} Criminal District Attorney`;
  return null;
}

/** Discovers the live `district-county-attorneys.pdf` link on the Texas OCA Judicial Directory page. */
export function findTxOcaAttorneysPdfUrl(html: string, pageUrl: string): string | null {
  const $ = load(html);
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    if (!/district-county-attorneys\.pdf(?:$|\?)/iu.test(href)) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== TX_OCA_HOST) {
      continue;
    }
    return resolved.href;
  }
  return null;
}

/** Converts OCA's `Last[ Suffix], First [Middle]` format into first-last order. */
export function flipOcaAttorneyName(raw: string): string {
  const text = words(raw);
  const commaSuffix = /^([^,]+),\s*(Jr\.?|Sr\.?|II|III|IV|V|VI),\s*(.+)$/u.exec(text);
  if (commaSuffix !== null) {
    const last = commaSuffix[1] ?? '';
    const suffix = commaSuffix[2] ?? '';
    const given = commaSuffix[3] ?? '';
    return words(`${given} ${last}, ${suffix}`);
  }
  const spaceSuffix = /^([^,]+?)\s+(Jr\.?|Sr\.?|II|III|IV|V|VI),\s*(.+)$/u.exec(text);
  if (spaceSuffix !== null) {
    const last = spaceSuffix[1] ?? '';
    const suffix = spaceSuffix[2] ?? '';
    const given = spaceSuffix[3] ?? '';
    return words(`${given} ${last} ${suffix}`);
  }
  const comma = text.indexOf(',');
  if (comma > 0) {
    return words(`${text.slice(comma + 1)} ${text.slice(0, comma)}`);
  }
  return text;
}

function parseFooterDate(pages: readonly (readonly PdfItem[])[]): string | null {
  for (const items of pages) {
    for (const item of items) {
      if (item.y > 40) continue;
      const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(words(item.str));
      if (m === null) continue;
      const year = m[3] ?? '';
      const month = (m[1] ?? '').padStart(2, '0');
      const day = (m[2] ?? '').padStart(2, '0');
      const candidate = `${year}-${month}-${day}`;
      if (IsoDateSchema.safeParse(candidate).success) return candidate;
    }
  }
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses text items extracted from the Texas OCA District & County Attorneys PDF into sitting
 * County Attorney and Criminal District Attorney `DirectoryRow` entries.
 */
export function parseTxOcaAttorneysItems(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  if (pages.length === 0) return null;

  const hasTitleHeader = pages[0]?.some((it) => /District and County Attorneys/iu.test(it.str));
  if (!hasTitleHeader) return null;

  const asOf = parseFooterDate(pages);

  type RawEntry = { readonly name: string; readonly title: string; readonly county: string };
  const rawEntries: RawEntry[] = [];

  for (const items of pages) {
    // Two side-by-side columns: Attorney (x~54 / 342) and Title, County (x~150 / 438).
    // Phone columns (x~240 and x~528) are excluded by the x upper bounds and never read.
    for (const [colMin, colMax, nameMax] of [
      [40, 230, 145],
      [330, 520, 430],
    ] as const) {
      const col = items.filter((it) => it.x >= colMin && it.x < colMax && it.y < 735 && it.y > 35);
      const bands: { y: number; name: string[]; tc: string[] }[] = [];
      for (const it of col) {
        let band = bands.find((b) => Math.abs(b.y - it.y) <= 2);
        if (band === undefined) {
          band = { y: it.y, name: [], tc: [] };
          bands.push(band);
        }
        if (it.x < nameMax) band.name.push(it.str);
        else band.tc.push(it.str);
      }
      for (const band of bands) {
        const name = words(band.name.join(' '));
        const tc = words(band.tc.join(' '));
        const comma = tc.indexOf(',');
        if (name === '' || comma <= 0) continue;
        const title = words(tc.slice(0, comma));
        const county = words(tc.slice(comma + 1));
        if (title === '' || county === '') continue;
        rawEntries.push({ name, title, county });
      }
    }
  }

  if (rawEntries.length === 0) return null;

  // Count counties served per Dist Atty name so multi-county judicial district DAs are excluded.
  const daCountiesByName = new Map<string, Set<string>>();
  for (const entry of rawEntries) {
    if (entry.title !== 'Dist Atty') continue;
    const set = daCountiesByName.get(entry.name) ?? new Set<string>();
    set.add(entry.county);
    daCountiesByName.set(entry.name, set);
  }

  const byOffice = new Map<string, DirectoryRow | null>();
  const unread: string[] = [];

  for (const entry of rawEntries) {
    let officeTitle: 'County Attorney' | 'Criminal District Attorney' | null = null;
    if (entry.title === 'Co Atty') {
      if (TX_CRIMINAL_DA_COUNTIES.has(entry.county)) {
        // Statutory Criminal District Attorney counties hold that office in place of a separate County Attorney.
        continue;
      }
      officeTitle = 'County Attorney';
    } else if (entry.title === 'Crim Dist Atty') {
      if (!TX_CRIMINAL_DA_COUNTIES.has(entry.county)) continue;
      officeTitle = 'Criminal District Attorney';
    } else if (entry.title === 'Dist Atty') {
      if (!TX_CRIMINAL_DA_COUNTIES.has(entry.county)) continue;
      if ((daCountiesByName.get(entry.name)?.size ?? 0) !== 1) continue;
      officeTitle = 'Criminal District Attorney';
    } else {
      continue;
    }

    if (!/^[A-Za-z][A-Za-z .'-]{1,40}$/u.test(entry.county)) {
      unread.push(`invalid_county:${entry.county}`);
      continue;
    }
    const countyName = `${entry.county} County`;
    const flipped = flipOcaAttorneyName(entry.name);
    if (flipped === '' || BLOCKED_NAME.test(flipped)) {
      unread.push(`${countyName} | ${entry.title} | ${entry.name}`);
      continue;
    }
    const holder = holderName(flipped);
    if (holder === null || hasUnsafeComma(flipped, holder)) {
      unread.push(`${countyName} | ${entry.title} | ${entry.name}`);
      continue;
    }

    const key = `${countyName.toLowerCase()}|${officeTitle}`;
    if (byOffice.has(key)) {
      const existing = byOffice.get(key);
      if (existing !== null && existing !== undefined && existing.holder?.full === holder.full) {
        continue;
      }
      // Conflicting names for the same county prosecutor office fail closed by dropping that seat.
      byOffice.set(key, null);
      continue;
    }

    byOffice.set(
      key,
      directoryRow({
        directory: TX_OCA_ATTORNEYS.key,
        unit: { state: 'TX', name: countyName, kind: 'county', county: null },
        officeTitle,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${entry.name} | ${entry.title}, ${entry.county}`,
        readOn: source.readOn,
        asOf,
      }),
    );
  }

  const rows = [...byOffice.values()]
    .filter((row): row is DirectoryRow => row !== null)
    .sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));

  return { rows, unread };
}

/** Reads the Texas OCA Judicial Directory page and parses the District & County Attorneys PDF. */
export async function readTxOcaAttorneys(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_OCA_ATTORNEYS.key;
  const indexFile = await fetchBody(ctx, TX_OCA_DIRECTORY_INDEX_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'TX',
  });
  if (indexFile.kind !== 'ok') return readFailure(directory, indexFile);

  const indexHtml = new TextDecoder('utf-8').decode(indexFile.bytes);
  const pdfUrl = findTxOcaAttorneysPdfUrl(indexHtml, indexFile.finalUrl);
  if (pdfUrl === null) {
    return { kind: 'format', directory, url: indexFile.finalUrl };
  }

  const pdfFile = await fetchBody(ctx, pdfUrl, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'TX',
  });
  if (pdfFile.kind !== 'ok') return readFailure(directory, pdfFile);

  let pages: readonly (readonly PdfItem[])[];
  try {
    pages = await pdfItems(pdfFile.bytes);
  } catch {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }

  const parsed = parseTxOcaAttorneysItems(pages, {
    sourceUrl: pdfFile.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < MIN_EXPECTED_ATTORNEYS) {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 2, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
