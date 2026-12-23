// Ohio sitting elected County Treasurers and official office websites from the County Treasurers
// Association of Ohio (CTAO) Membership Directory PDF
// (`https://www.ohiocountytreasurers.org/aws/CTAO/directory/user_run?group=15549&size=0&submit=Search`).
//
// Under Ohio Revised Code § 321.01, each of Ohio's 86 non-charter-appointed counties elects a
// County Treasurer for a four-year term; Cuyahoga County and Summit County appoint their Fiscal
// Officer / Treasurer under county charters and are excluded from elected rows.
//
// Extracts only the county heading, sitting Treasurer's name, and validated official treasurer
// website (`Website: ...`) from each county block. Street addresses, phone/fax numbers, email
// addresses, and Chief Deputy contact blocks are never parsed or retained.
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
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['oh-ctao-treasurers'] as const;

export const OH_CTAO_HOST = 'www.ohiocountytreasurers.org';
export const OH_CTAO_INDEX_URL =
  'https://www.ohiocountytreasurers.org/aws/CTAO/directory/user_run?group=15549&size=0&submit=Search';
export const OH_CTAO_FALLBACK_PDF_URL =
  'https://www.ohiocountytreasurers.org/aws/CTAO/asset_manager/get_file/952428?ver=1';
export const OH_CTAO_MIN_COUNTIES = 78;

export const OH_CTAO_TREASURERS: DirectorySource = {
  key: 'oh-ctao-treasurers',
  state: 'OH',
  name: 'County Treasurers Association of Ohio Membership Directory',
  publisher: 'County Treasurers Association of Ohio',
  url: OH_CTAO_INDEX_URL,
  hosts: [OH_CTAO_HOST],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection', 'officePage', 'asOf'],
  notes:
    'Public Membership Directory PDF of Ohio County Treasurers published by CTAO (excluding charter-appointed Cuyahoga and Summit counties). Reads only county heading, Treasurer name, and validated official treasurer website; addresses, phones, faxes, emails, and chief deputies are discarded at parse.',
};

const MAX_HTML_BYTES = 500_000;
const MAX_PDF_BYTES = 5_000_000;
const IsoDateSchema = z.iso.date();

/** Charter counties whose Treasurer / Fiscal Officer is appointed rather than elected. */
const CHARTER_APPOINTED_COUNTIES: ReadonlySet<string> = new Set([
  'cuyahoga county',
  'summit county',
]);

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'ohiocountytreasurers.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
]);

const COUNTY_HEADING_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County$/u;
const WEBSITE_LINE_RE = /^Website:\s*(.+)$/iu;
const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|deputy|chief|office|none|n\/a|unknown)\b/iu;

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

function normalizeGenerationalSuffix(name: string): string {
  return name.replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.').replace(/\s+,/gu, ',');
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function validatedOfficeUrl(raw: string | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_SITE_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

/** Canonical Ohio County Treasurer template title (`<County> County Treasurer`). */
export function ohCtaoTreasurerTitle(unitName: string, role: string): string | null {
  if (role !== 'County Treasurer') return null;
  if (CHARTER_APPOINTED_COUNTIES.has(unitName.toLowerCase())) return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Treasurer`;
}

/** Discovers the PDF directory link from the CTAO directory HTML page. */
export function parseOhCtaoPdfUrl(html: string, indexUrl = OH_CTAO_INDEX_URL): string | null {
  const $ = load(html);
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    const label = words($(el).text());
    if (!/get_file/iu.test(href) && !/\.pdf(?:$|\?)/iu.test(href)) continue;
    if (!/pdf|directory|treasurer/iu.test(`${href} ${label}`)) continue;
    try {
      const resolved = new URL(href, indexUrl);
      if (resolved.protocol === 'https:' && resolved.hostname.toLowerCase() === OH_CTAO_HOST) {
        return resolved.href;
      }
    } catch {
      continue;
    }
  }
  return null;
}

function parseAsOfDate(pages: readonly (readonly PdfItem[])[]): string | null {
  for (const page of pages) {
    for (const item of page) {
      const m =
        /\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d\d)\b/iu.exec(
          item.str,
        );
      if (m?.[1] && m[2] && m[3]) {
        const month = MONTHS[m[2].toLowerCase()];
        if (month) {
          const iso = `${m[3]}-${month}-${m[1].padStart(2, '0')}`;
          if (IsoDateSchema.safeParse(iso).success) return iso;
        }
      }
    }
  }
  return null;
}

function groupLines(
  pages: readonly (readonly PdfItem[])[],
): { page: number; y: number; text: string }[] {
  // CTAO's Membership Directory PDF emits each line as its own text item in document reading order
  // (rotated landscape coordinates where x increases top-to-bottom within each page).
  const result: { page: number; y: number; text: string }[] = [];
  for (let pageIdx = 0; pageIdx < pages.length; pageIdx += 1) {
    const page = pages[pageIdx] ?? [];
    for (const item of page) {
      const text = words(item.str);
      if (text === '') continue;
      result.push({ page: pageIdx, y: item.y, text });
    }
  }
  return result;
}

/** Parses PDF text pages from the CTAO Membership Directory PDF into `DirectoryRow` entries. */
export function parseOhCtaoPdfPages(
  pages: readonly (readonly PdfItem[])[],
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly asOf: string | null;
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  if (pages.length === 0) return null;

  const asOf = parseAsOfDate(pages);
  const lines = groupLines(pages);

  // Split the flat reading-order lines into per-county sections starting at `<Name> County`.
  const sections: { county: string; lines: string[] }[] = [];
  for (const line of lines) {
    const m = COUNTY_HEADING_RE.exec(line.text);
    if (m?.[1] && !/^(?:County|Ohio|Number|Membership|House|Senate)$/iu.test(m[1])) {
      sections.push({ county: `${words(m[1])} County`, lines: [] });
      continue;
    }
    const current = sections[sections.length - 1];
    if (current) current.lines.push(line.text);
  }

  if (sections.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const sec of sections) {
    const key = sec.county.toLowerCase();
    if (CHARTER_APPOINTED_COUNTIES.has(key)) continue;
    if (seen.has(key)) continue;

    // The sitting Treasurer's name is the first line immediately after `<Name> County`.
    const nameRaw = sec.lines[0] ?? '';
    const stripped = normalizeGenerationalSuffix(
      words(nameRaw.replace(/^(?:Hon\.?|Dr\.?)\s+/iu, '')),
    );
    if (stripped === '' || NON_INCUMBENT.test(stripped)) {
      unread.push(`${sec.county} | non_sitting`);
      continue;
    }

    const holder = holderName(stripped);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(stripped, holder)
    ) {
      unread.push(`${sec.county} | invalid_name:${stripped}`);
      continue;
    }

    // Look for an optional `Website: ...` line before any `Chief Deputy:` block.
    let officePage: string | null = null;
    for (const line of sec.lines.slice(1)) {
      if (/^Chief\s+Deputy:/iu.test(line)) break;
      const wm = WEBSITE_LINE_RE.exec(line);
      if (wm?.[1]) {
        officePage = validatedOfficeUrl(wm[1]);
        break;
      }
    }

    seen.add(key);
    rows.push(
      directoryRow({
        directory: OH_CTAO_TREASURERS.key,
        unit: { state: 'OH', name: sec.county, kind: 'county', county: null },
        officeTitle: 'County Treasurer',
        holder,
        selection: 'elected',
        officePage,
        sourceUrl: opts.sourceUrl,
        quote: `${sec.county} | County Treasurer | ${holder.full}`,
        readOn: opts.readOn,
        asOf,
      }),
    );
  }

  return rows.length === 0 ? null : { rows, unread, asOf };
}

/** Fetches and parses all sitting elected Ohio County Treasurers from CTAO. */
export async function readOhCtaoTreasurers(
  ctx: RunContext,
  readPdf: PdfItemsReader = pdfItems,
): Promise<DirectoryRead> {
  const directory = OH_CTAO_TREASURERS.key;

  let pdfUrl = OH_CTAO_FALLBACK_PDF_URL;
  const indexFile = await fetchBody(ctx, OH_CTAO_INDEX_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'OH',
  });
  if (indexFile.kind === 'ok') {
    const discovered = parseOhCtaoPdfUrl(
      new TextDecoder('utf-8').decode(indexFile.bytes),
      indexFile.finalUrl,
    );
    if (discovered !== null) pdfUrl = discovered;
  }

  const pdfFile = await fetchBody(ctx, pdfUrl, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'OH',
  });
  if (pdfFile.kind !== 'ok') return readFailure(directory, pdfFile);

  let pages: readonly (readonly PdfItem[])[];
  try {
    pages = await readPdf(pdfFile.bytes);
  } catch {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }

  const parsed = parseOhCtaoPdfPages(pages, {
    sourceUrl: pdfFile.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: pdfFile.finalUrl };

  const sorted = [...parsed.rows].sort((a, b) =>
    byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()),
  );
  const cleaned = cleanRows(sorted);
  if (cleaned.rows.length < OH_CTAO_MIN_COUNTIES) {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 2, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
