// Iowa sitting elected County Attorneys from the Iowa County Attorneys Association (ICAA)
// official statewide roster PDF (`iowa-icaa.com/Roster/@RosterOfCA&ACAs.pdf`). Under Iowa Code
// § 39.17, each of Iowa's 99 counties elects a County Attorney for a four-year term.
//
// Parses only the uppercase county heading in the left column and the elected County Attorney
// name in the center `COUNTY ATTORNEY` column; street addresses, phone numbers, fax numbers,
// email addresses, and assistant prosecutor names are never parsed or retained.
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

export const SOURCE_IDS = ['ia-icaa-attorneys'] as const;

export const IA_ICAA_ROSTER_URL = 'https://iowa-icaa.com/Roster/@RosterOfCA&ACAs.pdf';
export const IA_COUNTY_COUNT = 99;

export const IA_ICAA_ATTORNEYS: DirectorySource = {
  key: 'ia-icaa-attorneys',
  state: 'IA',
  name: 'Iowa County Attorneys Association Roster',
  publisher: 'Iowa County Attorneys Association',
  url: IA_ICAA_ROSTER_URL,
  hosts: ['iowa-icaa.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection', 'asOf'],
  notes:
    'Official statewide PDF roster of Iowa county attorneys across all 99 counties. Reads only county headings and the County Attorney column; street addresses, phone/fax numbers, email addresses, and assistant prosecutor columns are never parsed or retained.',
};

const MAX_PDF_BYTES = 3_000_000;
const COUNTY_HEADING_RE = /^([A-Z][A-Z .'-]{1,35})\s+COUNTY$/u;
const ROLE_TAG_RE = /\s*(?:\((?:DP|MC|LCP|J|PT|FT)\)|\*)+$/giu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|attorney|county)\b/iu;

const MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

const SMALL_PARTICLES: ReadonlySet<string> = new Set([
  'de',
  'del',
  'della',
  'der',
  'di',
  'du',
  'da',
  'la',
  'le',
  'van',
  'von',
]);

const ROMAN_SUFFIXES: ReadonlySet<string> = new Set(['II', 'III', 'IV', 'V', 'VI']);

const IsoDateSchema = z.iso.date();

/** Maps an Iowa ICAA county attorney row to its canonical Iowa county template title. */
export function iaIcaaAttorneyTitle(unitName: string, role: string): string | null {
  if (role !== 'County Attorney') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Attorney`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function titleCaseToken(token: string, isFirst: boolean): string {
  const trailingComma = token.endsWith(',') ? ',' : '';
  const core = trailingComma ? token.slice(0, -1) : token;
  if (core === '') return token;

  const upper = core.toUpperCase();
  if (ROMAN_SUFFIXES.has(upper)) return `${upper}${trailingComma}`;
  if (/^(?:JR|SR)\.?$/u.test(upper)) {
    const base = upper.startsWith('JR') ? 'Jr.' : 'Sr.';
    return `${base}${trailingComma}`;
  }
  if (/^[A-Z]\.$/u.test(upper)) return `${upper}${trailingComma}`;

  const lower = core.toLowerCase();
  if (!isFirst && SMALL_PARTICLES.has(lower)) return `${lower}${trailingComma}`;

  // Handle hyphenated and apostrophe names like O'Brien, D'Amico, Van-Dyke, McDonald.
  const formatted = lower
    .split('-')
    .map((part) => {
      if (/^(?:o|d)['’][a-z]/u.test(part)) {
        return `${part[0]?.toUpperCase() ?? ''}'${part[2]?.toUpperCase() ?? ''}${part.slice(3)}`;
      }
      if (/^mc[a-z]{2,}/u.test(part)) {
        return `Mc${part[2]?.toUpperCase() ?? ''}${part.slice(3)}`;
      }
      return `${part[0]?.toUpperCase() ?? ''}${part.slice(1)}`;
    })
    .join('-');
  return `${formatted}${trailingComma}`;
}

/** Converts an ALL-CAPS PDF county or person name into clean title case. */
export function titleCasePdfName(raw: string): string {
  const tokens = words(raw).split(' ').filter(Boolean);
  return tokens.map((tok, idx) => titleCaseToken(tok, idx === 0)).join(' ');
}

function parseCoverDate(pages: readonly (readonly PdfItem[])[]): string | null {
  const firstPage = pages[0];
  if (firstPage === undefined) return null;
  for (const item of firstPage) {
    const m = /^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/u.exec(words(item.str));
    if (m === null) continue;
    const month = MONTHS[(m[1] ?? '').toLowerCase()];
    if (month === undefined) continue;
    const day = (m[2] ?? '').padStart(2, '0');
    const year = m[3] ?? '';
    const iso = `${year}-${month}-${day}`;
    if (IsoDateSchema.safeParse(iso).success) return iso;
  }
  return null;
}

/**
 * Parses text items extracted from the Iowa County Attorneys Association Roster PDF into sitting
 * County Attorney `DirectoryRow` entries across all 99 Iowa counties.
 */
export function parseIaIcaaAttorneysItems(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = IA_COUNTY_COUNT - 5,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  if (pages.length === 0) return null;

  const hasHeader = pages.some((items) =>
    items.some((it) => /^COUNTY ATTORNEY$/u.test(words(it.str))),
  );
  if (!hasHeader) return null;

  const asOf = parseCoverDate(pages);
  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const items of pages) {
    const header = items.find((it) => /^COUNTY ATTORNEY$/u.test(words(it.str)));
    if (header === undefined) continue;
    const headerY = header.y;

    // Collect county headings in the left column below the table header and above the footer.
    const countyHeadings = items
      .filter((it) => it.x < 120 && it.y < headerY - 4 && it.y > 50)
      .map((it) => ({ y: it.y, text: words(it.str) }))
      .filter((it) => COUNTY_HEADING_RE.test(it.text))
      .sort((a, b) => b.y - a.y);

    // Collect text items strictly in the center COUNTY ATTORNEY column (never left address/email
    // column and never right ASSISTANTS column).
    const midCol = items
      .filter((it) => it.x >= 245 && it.x < 375 && it.y < headerY - 4 && it.y > 50)
      .sort((a, b) => (Math.abs(b.y - a.y) > 2 ? b.y - a.y : a.x - b.x));

    for (let i = 0; i < countyHeadings.length; i += 1) {
      const current = countyHeadings[i];
      if (current === undefined) continue;
      const next = countyHeadings[i + 1];
      const lowerBound = next !== undefined ? next.y + 4 : 50;

      const countyMatch = COUNTY_HEADING_RE.exec(current.text);
      if (countyMatch === null) continue;
      const baseCounty = titleCasePdfName(countyMatch[1] ?? '');
      const countyName = `${baseCounty} County`;
      const key = countyName.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      // Gather center-column tokens aligned to this county heading (same line + optional wrapped
      // second line within 22pt below, never crossing into the next county).
      const nameItems = midCol.filter(
        (it) => it.y <= current.y + 4 && it.y >= Math.max(lowerBound, current.y - 22),
      );
      const rawJoined = words(nameItems.map((it) => it.str).join(' '));
      const stripped = words(rawJoined.replace(ROLE_TAG_RE, '').replace(/\s+/gu, ' '));
      const formatted = titleCasePdfName(stripped);

      if (formatted === '' || BLOCKED_NAME_RE.test(formatted)) {
        unread.push(`${countyName} | ${rawJoined}`);
        continue;
      }
      const holder = holderName(formatted);
      if (holder === null || hasUnsafeComma(formatted, holder)) {
        unread.push(`${countyName} | ${rawJoined}`);
        continue;
      }

      rows.push(
        directoryRow({
          directory: IA_ICAA_ATTORNEYS.key,
          unit: { state: 'IA', name: countyName, kind: 'county', county: null },
          officeTitle: 'County Attorney',
          holder,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${countyName} | ${formatted}`,
          readOn: source.readOn,
          asOf,
        }),
      );
    }
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Iowa County Attorneys Association Roster PDF through the fetcher. */
export async function readIaIcaaAttorneys(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IA_ICAA_ATTORNEYS.key;
  const file = await fetchBody(ctx, IA_ICAA_ROSTER_URL, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'IA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  let pages: PdfItem[][];
  try {
    pages = await pdfItems(file.bytes);
  } catch {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const parsed = parseIaIcaaAttorneysItems(pages, {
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
    counts: countsOf(clean.rows, pages.length, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
