// Missouri sitting elected county Assessors, County Clerks, and County Collectors from the
// Missouri State Tax Commission's live Directories page (`https://stc.mo.gov/directories/`).
//
// The Commission publishes three continuously updated PDF directories covering all 114 Missouri
// counties plus the City of St. Louis: Assessors, Clerks, and Collectors (including township
// counties' combined Collector-Treasurers). Each PDF uses a two-column card layout; only the
// county name, office label, and sitting official's name are read. Street addresses, PO boxes,
// phone numbers, fax numbers, and email addresses are dropped at parse and every emitted row
// passes `cleanRows`.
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

export const SOURCE_IDS = ['mo-stc-county-officers'] as const;

export const MO_STC_DIRECTORIES_URL = 'https://stc.mo.gov/directories/';

export const MO_STC_OFFICERS: DirectorySource = {
  key: 'mo-stc-county-officers',
  state: 'MO',
  name: 'Missouri State Tax Commission County Directories (Assessors, Clerks, Collectors)',
  publisher: 'Missouri State Tax Commission',
  url: MO_STC_DIRECTORIES_URL,
  hosts: ['stc.mo.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://mo.gov/privacy-policy/',
    sentence:
      'State of Missouri governmental records published under the Missouri Sunshine Law (Chapter 610, RSMo) with no restriction on automated reading or reuse of official officer directories.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Live Missouri State Tax Commission PDF directories for County Assessors, County Clerks, and County Collectors across all 114 Missouri counties. Reads only county, office title, and incumbent name; addresses, phones, faxes, and emails are dropped at parse.',
};

const MAX_HTML_BYTES = 500_000;
const MAX_PDF_BYTES = 2_000_000;
const COLUMN_SPLIT_X = 290;
const HEADER_MAX_Y = 735;
const FOOTER_MIN_Y = 45;
const SAME_LINE_Y = 3;

const IsoDateSchema = z.iso.date();

const HONORIFIC_RE = /^(?:(?:Mr|Ms|Mrs|Miss|Dr|Hon)\.?\s+)+/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|assessor|clerk|collector|treasurer|county|courthouse|commission|deputy|chief|staff)\b/iu;
const SUFFIX_RE = /^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/u;
const CONTACT_LINE_RE =
  /^(?:Bus(?:iness)?(?:\s+Fax)?:|Fax:|Email:|E-mail:|Web:|Website:|P\.?\s*O\.?\s*Box\b|\(\d{3}\)|\d{1,5}\s+[A-Za-z])/iu;

const MO_CANONICAL_TITLES = new Set([
  'Assessor',
  'Clerk of the County Commission',
  'Collector of Revenue',
  'Collector-Treasurer',
]);

/** Maps a Missouri STC county officer row to its canonical Missouri county template title. */
export function moStcOfficerTitle(unitName: string, role: string): string | null {
  if (!MO_CANONICAL_TITLES.has(role)) return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} ${role}`;
}

export type MoStcPdfLinks = {
  readonly assessors: string | null;
  readonly clerks: string | null;
  readonly collectors: string | null;
};

/** Discovers the current Assessors, Clerks, and Collectors PDF links on `stc.mo.gov/directories/`. */
export function parseMoStcDirectoryLinks(html: string, baseUrl: string): MoStcPdfLinks {
  const $ = load(html);
  let assessors: string | null = null;
  let clerks: string | null = null;
  let collectors: string | null = null;

  for (const el of $('a[href]').toArray()) {
    const href = words($(el).attr('href') ?? '');
    if (!/\.pdf(?:$|[?#])/iu.test(href)) continue;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).href;
    } catch {
      continue;
    }
    const label = `${words($(el).text())} ${href}`.toLowerCase();
    if (assessors === null && /\bassessors?\b/u.test(label)) assessors = resolved;
    else if (clerks === null && /\bclerks?\b/u.test(label)) clerks = resolved;
    else if (collectors === null && /\bcollectors?\b/u.test(label)) collectors = resolved;
  }

  return { assessors, clerks, collectors };
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function columnLines(items: readonly PdfItem[], side: 'left' | 'right'): string[] {
  const filtered = items.filter((it) => {
    if (it.y <= FOOTER_MIN_Y || it.y >= HEADER_MAX_Y) return false;
    return side === 'left' ? it.x < COLUMN_SPLIT_X : it.x >= COLUMN_SPLIT_X;
  });
  const grouped: PdfItem[][] = [];
  for (const item of [...filtered].sort((a, b) => b.y - a.y || a.x - b.x)) {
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
    .filter((line) => line !== '' && !/^[a-z]$/u.test(line));
}

function flipLastFirst(raw: string): string {
  const cleaned = words(raw).replace(HONORIFIC_RE, '');
  if (!cleaned.includes(',')) return cleaned;
  const parts = cleaned
    .split(',')
    .map((part) => words(part))
    .filter((part) => part !== '');
  if (parts.length === 2) {
    const [last = '', first = ''] = parts;
    if (SUFFIX_RE.test(first)) return `${last}, ${first}`;
    return words(`${first} ${last}`);
  }
  if (parts.length === 3) {
    const [last = '', first = '', third = ''] = parts;
    if (SUFFIX_RE.test(third)) return words(`${first} ${last}, ${third}`);
    if (SUFFIX_RE.test(first)) return words(`${third} ${last}, ${first}`);
  }
  return cleaned;
}

function normalizeMoCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\bCounty\b.*$/iu, '')
    .trim();
  if (cleaned === '') return null;
  if (/^(?:St\.?\s*Louis\s+City|City\s+of\s+St\.?\s*Louis)$/iu.test(cleaned)) return null;
  if (/^Sainte\s+Genevieve$/iu.test(cleaned)) return 'Ste. Genevieve County';
  if (/^St\s+/iu.test(cleaned)) return `${cleaned.replace(/^St\s+/iu, 'St. ')} County`;
  if (/^Ste\s+/iu.test(cleaned)) return `${cleaned.replace(/^Ste\s+/iu, 'Ste. ')} County`;
  if (!/^[A-Za-z][A-Za-z .'-]{1,35}$/u.test(cleaned)) return null;
  return `${cleaned} County`;
}

function parsePersonName(raw: string) {
  const stripped = words(raw)
    .replace(HONORIFIC_RE, '')
    .replace(/\s*\([^)]*\)\s*$/u, '')
    .trim();
  if (stripped === '' || BLOCKED_NAME_RE.test(stripped)) return null;
  const holder = holderName(stripped);
  if (holder === null || hasUnsafeComma(stripped, holder)) return null;
  return holder;
}

/**
 * Parses an Outlook-card Missouri STC Assessors or Collectors PDF into `DirectoryRow` entries.
 * Each card carries `<County>`, `File As:`, `Full Name:`, `Job Title:`, and an office title line.
 */
export function parseMoStcCardPdf(
  pages: readonly (readonly PdfItem[])[],
  kind: 'assessor' | 'collector',
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  type Card = {
    countyRaw: string;
    fileAs: string | null;
    fullName: string | null;
    jobTitle: string | null;
    officeLine: string | null;
  };

  const cards: Card[] = [];
  let current: Card | null = null;

  for (const page of pages) {
    for (const side of ['left', 'right'] as const) {
      const lines = columnLines(page, side);
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i] ?? '';
        if (CONTACT_LINE_RE.test(line)) continue;
        const next = lines[i + 1] ?? '';

        if (/^File As:/iu.test(next) && !/^(?:File As|Full Name|Job Title):/iu.test(line)) {
          if (current !== null) cards.push(current);
          current = {
            countyRaw: line,
            fileAs: null,
            fullName: null,
            jobTitle: null,
            officeLine: null,
          };
          continue;
        }
        if (current === null) continue;
        if (/^File As:/iu.test(line)) {
          current.fileAs = words(line.replace(/^File As:\s*/iu, ''));
        } else if (/^Full Name:/iu.test(line)) {
          current.fullName = words(line.replace(/^Full Name:\s*/iu, ''));
        } else if (/^Job Title:/iu.test(line)) {
          current.jobTitle = words(line.replace(/^Job Title:\s*/iu, ''));
        } else if (
          current.officeLine === null &&
          /\b(?:County|City of St\.?\s*Louis)\b/iu.test(line) &&
          /\b(?:Assessor|Collector|Treasurer)\b/iu.test(line)
        ) {
          current.officeLine = line;
        }
      }
    }
  }
  if (current !== null) cards.push(current);

  for (const card of cards) {
    const countyName = normalizeMoCounty(card.countyRaw);
    if (countyName === null) continue;

    const candidateName =
      card.fullName !== null && card.fullName !== ''
        ? card.fullName
        : card.fileAs !== null
          ? flipLastFirst(card.fileAs)
          : '';
    const holder =
      parsePersonName(candidateName) ??
      (card.fileAs !== null ? parsePersonName(flipLastFirst(card.fileAs)) : null);
    if (holder === null) {
      unread.push(`${countyName} | ${card.jobTitle ?? kind} | ${candidateName}`);
      continue;
    }

    let officeTitle: string;
    if (kind === 'assessor') {
      officeTitle = 'Assessor';
    } else {
      const roleText = `${card.jobTitle ?? ''} ${card.officeLine ?? ''}`;
      officeTitle = /treasurer/iu.test(roleText) ? 'Collector-Treasurer' : 'Collector of Revenue';
    }

    const dedupeKey = `${countyName.toLowerCase()}|${officeTitle.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: MO_STC_OFFICERS.key,
        unit: { state: 'MO', name: countyName, kind: 'county', county: null },
        officeTitle,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | ${card.jobTitle ?? officeTitle} | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/**
 * Parses the Missouri STC County Clerks PDF into `DirectoryRow` entries.
 * Each card starts with `<Last, First>` immediately above `<County> County Clerk`.
 */
export function parseMoStcClerksPdf(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    for (const side of ['left', 'right'] as const) {
      const lines = columnLines(page, side);
      for (let i = 1; i < lines.length; i += 1) {
        const line = lines[i] ?? '';
        const clerkMatch = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County\s+Clerk$/iu.exec(line);
        if (clerkMatch === null) continue;
        const countyName = normalizeMoCounty(clerkMatch[1] ?? '');
        if (countyName === null) continue;

        const rawName = lines[i - 1] ?? '';
        const flipped = flipLastFirst(rawName);
        const holder = parsePersonName(flipped);
        if (holder === null) {
          unread.push(`${countyName} | County Clerk | ${rawName}`);
          continue;
        }

        const key = countyName.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);

        rows.push(
          directoryRow({
            directory: MO_STC_OFFICERS.key,
            unit: { state: 'MO', name: countyName, kind: 'county', county: null },
            officeTitle: 'Clerk of the County Commission',
            holder,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `${countyName} County Clerk | ${holder.full}`,
            readOn: source.readOn,
          }),
        );
      }
    }
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Missouri State Tax Commission Assessors, Clerks, and Collectors PDFs through the fetcher. */
export async function readMoStcCountyOfficers(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const directory = MO_STC_OFFICERS.key;
  const indexPage = await fetchBody(ctx, MO_STC_DIRECTORIES_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'MO',
  });
  if (indexPage.kind !== 'ok') return readFailure(directory, indexPage);

  const html = new TextDecoder('utf-8').decode(indexPage.bytes);
  const links = parseMoStcDirectoryLinks(html, indexPage.finalUrl);
  const targets: readonly (readonly ['assessor' | 'clerk' | 'collector', string | null])[] = [
    ['assessor', links.assessors],
    ['clerk', links.clerks],
    ['collector', links.collectors],
  ];
  const resolved = targets.filter(
    (entry): entry is [(typeof entry)[0], string] => entry[1] !== null,
  );
  if (resolved.length === 0) {
    return { kind: 'not_found', directory, url: indexPage.finalUrl };
  }

  const readPdf = deps.pdfItems ?? pdfItems;
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;

  for (const [kind, url] of resolved) {
    const file = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_PDF_BYTES,
      state: 'MO',
    });
    if (file.kind !== 'ok') {
      if (file.kind === 'refused') refused.push(url);
      else failed.push(url);
      continue;
    }
    documents += 1;
    let pages: PdfItem[][];
    try {
      pages = await readPdf(file.bytes);
    } catch {
      failed.push(url);
      continue;
    }
    const parsed =
      kind === 'clerk'
        ? parseMoStcClerksPdf(pages, { sourceUrl: file.finalUrl, readOn: ctx.today })
        : parseMoStcCardPdf(pages, kind, { sourceUrl: file.finalUrl, readOn: ctx.today });
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unread);
  }

  if (allRows.length === 0) {
    return { kind: 'format', directory, url: indexPage.finalUrl };
  }

  allRows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.officeTitle ?? ''}`.toLowerCase(),
      `${b.unit.name}|${b.officeTitle ?? ''}`.toLowerCase(),
    ),
  );
  const clean = cleanRows(allRows);
  const unreadLines = withoutContact(allUnread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
