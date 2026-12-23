// Colorado sitting elected County Clerks and Recorders from the Colorado County Clerks
// Association (CCCA) official roster PDF (`www.clerkandrecorder.org/find-your-county-clerk`).
// Under Colo. Const. art. XIV, § 8, Colorado's 64 counties each have a County Clerk and Recorder
// (elected in 62 counties and the City and County of Denver; Broomfield appoints its Clerk and
// Recorder under home rule).
//
// Discovers the live `CountyClerkRosterWebsite*.pdf` link from the CCCA directory page and reads
// only the `COUNTY/CLERK` left column (`x < 180`); the ADDRESS and PHONE/FAX/EMAIL columns are
// never parsed or retained.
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
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['co-ccca-clerks'] as const;

export const CO_CCCA_INDEX_URL = 'https://www.clerkandrecorder.org/find-your-county-clerk';
export const CO_CCCA_DEFAULT_PDF_URL =
  'https://www.clerkandrecorder.org/s/CountyClerkRosterWebsite-xfyb.pdf';
export const CO_COUNTY_COUNT = 64;

export const CO_CCCA_CLERKS: DirectorySource = {
  key: 'co-ccca-clerks',
  state: 'CO',
  name: 'Colorado County Clerks Association Roster',
  publisher: 'Colorado County Clerks Association (CCCA)',
  url: CO_CCCA_INDEX_URL,
  hosts: ['www.clerkandrecorder.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: CO_CCCA_INDEX_URL,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Public statewide PDF roster of Colorado County Clerks and Recorders across all 64 counties. Reads only the left COUNTY/CLERK column; street addresses, phones, faxes, and emails are never parsed.',
};

const MAX_HTML_BYTES = 1_000_000;
const MAX_PDF_BYTES = 2_000_000;
const SAME_LINE = 3;
const LEFT_COL_MAX_X = 180;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|clerk|county|n\/a)\b/iu;

const SPECIAL_CO_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  'CLEAR CREEK': 'Clear Creek',
  'EL PASO': 'El Paso',
  'LA PLATA': 'La Plata',
  'LAS ANIMAS': 'Las Animas',
  'RIO BLANCO': 'Rio Blanco',
  'RIO GRANDE': 'Rio Grande',
  'SAN JUAN': 'San Juan',
  'SAN MIGUEL': 'San Miguel',
});

const HEADER_LINES: ReadonlySet<string> = new Set([
  'COUNTY/CLERK',
  'STATE OF COLORADO',
  'COUNTY CLERK & RECORDERS',
  'ELECTIONS DIVISION CONTACT INFORMATION',
]);

const IsoDateSchema = z.iso.date();

/** Normalizes a Colorado county heading from CCCA PDF into canonical `<Name> County` or consolidated form. */
export function normalizeCoCountyName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+COUNTY$/iu, '')
    .trim();
  if (cleaned === '' || !/^[A-Z][A-Z .'-]{1,35}$/u.test(cleaned)) return null;
  if (HEADER_LINES.has(cleaned)) return null;
  const special = SPECIAL_CO_COUNTIES[cleaned];
  if (special !== undefined) return `${special} County`;
  const titled = cleaned
    .toLowerCase()
    .replace(/(^|[\s-])([a-z])/gu, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
  return `${titled} County`;
}

/** Maps a Colorado CCCA Clerk and Recorder row to its canonical template office title. */
export function coCccaClerkTitle(unitName: string, role: string): string | null {
  if (role !== 'Clerk and Recorder') return null;
  if (unitName === 'Denver County' || unitName === 'Denver') return 'Denver Clerk and Recorder';
  if (!/^[A-Za-z][A-Za-z .'-]{1,35} County$/u.test(unitName)) return null;
  return `${unitName} Clerk and Recorder`;
}

/** Discovers the live CCCA roster PDF link on the Find Your County Clerk page. */
export function findCoCccaPdfUrl(html: string, pageUrl: string): string | null {
  const $ = load(html);
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    if (!/\.pdf(?:$|\?)/iu.test(href) || !/(?:clerk|roster)/iu.test(href)) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (
      resolved.protocol !== 'https:' ||
      resolved.hostname.toLowerCase() !== 'www.clerkandrecorder.org'
    ) {
      continue;
    }
    return resolved.href;
  }
  return null;
}

function groupLeftColumnLines(items: readonly PdfItem[]): string[] {
  const left = items
    .filter((i) => i.x < LEFT_COL_MAX_X && words(i.str) !== '')
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: PdfItem[][] = [];
  for (const item of left) {
    const line = lines.find((l) => Math.abs((l[0]?.y ?? 0) - item.y) <= SAME_LINE);
    if (line === undefined) lines.push([item]);
    else line.push(item);
  }
  return lines.map((line) =>
    words(
      line
        .sort((a, b) => a.x - b.x)
        .map((i) => i.str)
        .join(' '),
    ),
  );
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the CCCA County Clerk Roster PDF pages into `DirectoryRow` entries across Colorado's
 * 64 counties. Returns null if fewer than `minCounties` valid counties are parsed or duplicates
 * appear.
 */
export function parseCoCccaClerksPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
  minCounties = 55,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const page of pages) {
    const lines = groupLeftColumnLines(page);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? '';
      if (HEADER_LINES.has(line.toUpperCase())) continue;
      if (!/^[A-Z][A-Z .'-]{1,35}$/u.test(line)) continue;

      const countyName = normalizeCoCountyName(line);
      if (countyName === null) continue;
      const countyKey = countyName.toLowerCase();
      if (seen.has(countyKey)) return null;
      seen.add(countyKey);

      const nextLine = lines[i + 1] ?? '';
      if (nextLine === '' || /^[A-Z][A-Z .'-]{1,35}$/u.test(nextLine)) {
        continue;
      }
      i += 1;

      const cleanedName = words(nextLine)
        .replace(/^(?:hon\.?|clerk)\s+/iu, '')
        .replace(/\s*\([^)]*\)\s*/gu, ' ')
        .replace(/\s+,/gu, ',')
        .trim();
      if (cleanedName === '' || BLOCKED_NAME.test(cleanedName)) continue;

      const holder = holderName(cleanedName);
      if (holder === null || hasUnsafeComma(cleanedName, holder)) {
        unread.push(`${countyName} | ${cleanedName}`);
        continue;
      }

      const isBroomfield = countyKey === 'broomfield county';
      rows.push(
        directoryRow({
          directory: CO_CCCA_CLERKS.key,
          unit: { state: 'CO', name: countyName, kind: 'county', county: null },
          officeTitle: 'Clerk and Recorder',
          holder,
          selection: isBroomfield ? 'appointed' : 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(`${countyName} | Clerk and Recorder | ${cleanedName}`),
          readOn: source.readOn,
        }),
      );
    }
  }

  if (seen.size < minCounties) return null;

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread: withoutContact(unread) };
}

/** Reads the Colorado County Clerks Association Roster PDF through the fetcher. */
export async function readCoCccaClerks(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const directory = CO_CCCA_CLERKS.key;
  const index = await fetchBody(ctx, CO_CCCA_INDEX_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'CO',
  });
  let pdfUrl = CO_CCCA_DEFAULT_PDF_URL;
  if (index.kind === 'ok') {
    const html = new TextDecoder('utf-8').decode(index.bytes);
    pdfUrl = findCoCccaPdfUrl(html, index.finalUrl) ?? CO_CCCA_DEFAULT_PDF_URL;
  }

  const pdf = await fetchBody(ctx, pdfUrl, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'CO',
  });
  if (pdf.kind !== 'ok') return readFailure(directory, pdf);

  let pages: PdfItem[][];
  try {
    pages = await (deps.pdfItems ?? pdfItems)(pdf.bytes);
  } catch {
    return { kind: 'format', directory, url: pdf.finalUrl };
  }

  const parsed = parseCoCccaClerksPages(pages, {
    sourceUrl: pdf.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: pdf.finalUrl };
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
