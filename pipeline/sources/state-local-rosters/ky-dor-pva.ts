// Kentucky sitting elected Property Valuation Administrators (PVAs) from the Kentucky
// Department of Revenue's official PVA Directory PDF, linked from the Department's Contact Your
// Local Officials page (`https://revenue.ky.gov/Property/Pages/ContactYourLocalOfficials.aspx`).
//
// Under KRS 132.370, each of Kentucky's 120 counties elects a Property Valuation Administrator
// to a four-year term. Reads only each county page's county heading and `<Name>, PVA` line;
// street addresses, PO boxes, phone numbers, fax numbers, email addresses, and office hours are
// ignored at parse and every emitted row passes `cleanRows`.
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

export const SOURCE_IDS = ['ky-dor-pva'] as const;

export const KY_DOR_PVA_INDEX_URL =
  'https://revenue.ky.gov/Property/Pages/ContactYourLocalOfficials.aspx';
export const KY_COUNTY_COUNT = 120;

export const KY_DOR_PVA: DirectorySource = {
  key: 'ky-dor-pva',
  state: 'KY',
  name: 'Kentucky Department of Revenue Property Valuation Administrators Directory',
  publisher: 'Kentucky Department of Revenue',
  url: KY_DOR_PVA_INDEX_URL,
  hosts: ['revenue.ky.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://kentucky.gov/policies/Pages/disclaimer.aspx',
    sentence:
      'The Commonwealth of Kentucky disclaimer states standard no-endorsement and accuracy notices with no restriction on automated reading or reuse of published official directories.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Official Kentucky Department of Revenue directory covering all 120 elected county Property Valuation Administrators. Reads only county heading and incumbent PVA name; addresses, phones, faxes, and emails are dropped at parse.',
};

const MAX_HTML_BYTES = 500_000;
const MAX_PDF_BYTES = 50_000_000;
const SAME_LINE_Y = 3;

const IsoDateSchema = z.iso.date();

const COUNTY_HEADING_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County$/u;
const PVA_NAME_LINE_RE = /^(.+?),\s*PVA$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|deputy|chief|county|pva)\b/iu;

/** Maps a Kentucky DOR PVA directory row to its canonical Kentucky county template title. */
export function kyDorPvaTitle(unitName: string, role: string): string | null {
  if (role !== 'Property Valuation Administrator') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Property Valuation Administrator`;
}

/** Discovers the current PVA Directory PDF link on the KY Department of Revenue page. */
export function parseKyDorPvaLink(html: string, baseUrl: string): string | null {
  const $ = load(html);
  for (const el of $('a[href]').toArray()) {
    const href = words($(el).attr('href') ?? '');
    if (!/\.pdf(?:$|[?#])/iu.test(href)) continue;
    const label = `${words($(el).text())} ${href}`;
    if (!/\bpva\b/iu.test(label) || !/\bdirectory\b/iu.test(label)) continue;
    try {
      return new URL(href, baseUrl).href;
    } catch {
      continue;
    }
  }
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function pageLines(items: readonly PdfItem[]): string[] {
  const grouped: PdfItem[][] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = grouped.find((l) => Math.abs((l[0]?.y ?? 0) - item.y) <= SAME_LINE_Y);
    if (line === undefined) grouped.push([item]);
    else line.push(item);
  }
  return grouped
    .map((line) =>
      words(
        line
          .sort((a, b) => a.x - b.x)
          .map((it) => it.str)
          .join(' '),
      ),
    )
    .filter((line) => line !== '');
}

/**
 * Parses the Kentucky Department of Revenue PVA Directory PDF pages into `DirectoryRow` entries.
 * Front-matter pages (cover, table of contents, past presidents) are skipped; each county page
 * yields one row when a canonical `<County> County` heading and `<Name>, PVA` line are present.
 */
export function parseKyDorPvaPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
  minCounties: number = 100,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    const lines = pageLines(page);
    if (lines.length === 0) continue;
    const countyLine = lines.find((line) => COUNTY_HEADING_RE.test(line));
    if (countyLine === undefined) continue;
    const countyMatch = COUNTY_HEADING_RE.exec(countyLine);
    if (countyMatch === null) continue;
    const countyName = `${words(countyMatch[1] ?? '')} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) continue;

    const pvaLine = lines.find((line) => PVA_NAME_LINE_RE.test(line));
    if (pvaLine === undefined) {
      unread.push(`${countyName} | missing_pva_line`);
      continue;
    }
    const nameMatch = PVA_NAME_LINE_RE.exec(pvaLine);
    const rawName = words(nameMatch?.[1] ?? '')
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .trim();
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | ${pvaLine}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${pvaLine}`);
      continue;
    }

    seen.add(key);
    rows.push(
      directoryRow({
        directory: KY_DOR_PVA.key,
        unit: { state: 'KY', name: countyName, kind: 'county', county: null },
        officeTitle: 'Property Valuation Administrator',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | ${pvaLine}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minCounties) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Kentucky Department of Revenue PVA Directory PDF through the fetcher. */
export async function readKyDorPva(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const directory = KY_DOR_PVA.key;
  const indexPage = await fetchBody(ctx, KY_DOR_PVA_INDEX_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'KY',
  });
  if (indexPage.kind !== 'ok') return readFailure(directory, indexPage);

  const html = new TextDecoder('utf-8').decode(indexPage.bytes);
  const pdfUrl = parseKyDorPvaLink(html, indexPage.finalUrl);
  if (pdfUrl === null) return { kind: 'not_found', directory, url: indexPage.finalUrl };

  const file = await fetchBody(ctx, pdfUrl, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'KY',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  let pages: PdfItem[][];
  try {
    pages = await (deps.pdfItems ?? pdfItems)(file.bytes);
  } catch {
    return { kind: 'fetch_error', directory, url: file.finalUrl };
  }

  const parsed = parseKyDorPvaPages(pages, { sourceUrl: file.finalUrl, readOn: ctx.today });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 2, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
