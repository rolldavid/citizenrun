// Nevada sitting elected county officials and official county websites from the Nevada Association
// of Counties (NACO) Annual County Directory PDF (`nvnaco.org/resources/county-directory.php`).
// Covers all 16 Nevada counties plus the Consolidated Municipality of Carson City across elected
// constitutional and governing-body offices (Commissioners/Supervisors, Mayor, Assessor, Clerk,
// Clerk-Recorder, Clerk-Treasurer, District Attorney, Public Administrator, Recorder, Recorder-
// Auditor, Sheriff, and Treasurer).
//
// Reads only the `Local Elected Officials` / `Elected Officials` section on each county page and
// drops the PHONE and EMAIL columns at parse; appointed administration and department heads below
// the elected section are ignored.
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
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['nv-naco-officials'] as const;

export const NV_NACO_INDEX_URL = 'https://www.nvnaco.org/resources/county-directory.php';
export const NV_NACO_DEFAULT_PDF_URL =
  'https://www.nvnaco.org/wp-content/uploads/2026-NACO-Directory-Updated-6.1.26.pdf';
export const NV_COUNTY_EQUIVALENT_COUNT = 17;

export const NV_NACO_OFFICIALS: DirectorySource = {
  key: 'nv-naco-officials',
  state: 'NV',
  name: 'Nevada Association of Counties Annual County Directory',
  publisher: 'Nevada Association of Counties (NACO)',
  url: NV_NACO_INDEX_URL,
  hosts: ['www.nvnaco.org', 'nvnaco.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: NV_NACO_INDEX_URL,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'unitSite', 'selection'],
  notes:
    'Annual statewide directory PDF covering all 16 Nevada counties and Carson City. Reads only the Local Elected Officials section and official county website on each county page; addresses, phones, emails, and appointed staff are dropped at parse.',
};

const MAX_HTML_BYTES = 500_000;
const MAX_PDF_BYTES = 12_000_000;
const SAME_LINE = 5;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|n\/a)\b/iu;

const STOP_SECTION =
  /^(?:county\s+administration|city\s+administration|department\s+heads|appointed\s+officials|administration)$/iu;

const START_SECTION = /^(?:local\s+)?elected\s+officials$/iu;

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'nvnaco.org',
  'facebook.com',
  'twitter.com',
  'x.com',
  'google.com',
]);

const IsoDateSchema = z.iso.date();

type NvOfficeSpec = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
};

/** Maps a NACO elected-official row label to its canonical Nevada office specification. */
export function mapNvOfficeLabel(rawOffice: string): NvOfficeSpec | null {
  const norm = words(rawOffice)
    .toLowerCase()
    .replace(/\s*\/\s*/gu, '/');
  if (norm === 'mayor')
    return { officeTitle: 'Mayor', bodyName: 'Board of Supervisors', role: 'Mayor' };
  if (norm === 'supervisor') {
    return { officeTitle: 'Board of Supervisors', bodyName: 'Board of Supervisors', role: null };
  }
  if (/^commission(?:er)?\s+chair(?:man|woman|person)?$/u.test(norm) || norm === 'chair') {
    return {
      officeTitle: 'Board of County Commissioners',
      bodyName: 'Board of County Commissioners',
      role: 'Chair',
    };
  }
  if (
    /^commission(?:er)?\s+vice[\s-]?chair(?:man|woman|person)?$/u.test(norm) ||
    norm === 'vice chair'
  ) {
    return {
      officeTitle: 'Board of County Commissioners',
      bodyName: 'Board of County Commissioners',
      role: 'Vice Chair',
    };
  }
  if (norm === 'commissioner' || norm === 'county commissioner') {
    return {
      officeTitle: 'Board of County Commissioners',
      bodyName: 'Board of County Commissioners',
      role: null,
    };
  }
  if (norm === 'assessor' || norm === 'county assessor') {
    return { officeTitle: 'Assessor', bodyName: null, role: null };
  }
  if (norm === 'clerk' || norm === 'county clerk') {
    return { officeTitle: 'Clerk', bodyName: null, role: null };
  }
  if (norm === 'clerk/recorder' || norm === 'clerk-recorder') {
    return { officeTitle: 'Clerk-Recorder', bodyName: null, role: null };
  }
  if (norm === 'clerk/treasurer' || norm === 'clerk-treasurer') {
    return { officeTitle: 'Clerk-Treasurer', bodyName: null, role: null };
  }
  if (norm === 'district attorney') {
    return { officeTitle: 'District Attorney', bodyName: null, role: null };
  }
  if (norm === 'public administrator') {
    return { officeTitle: 'Public Administrator', bodyName: null, role: null };
  }
  if (
    norm === 'recorder' ||
    norm === 'county recorder' ||
    norm === 'recorder/auditor' ||
    norm === 'recorder-auditor'
  ) {
    return { officeTitle: 'Recorder', bodyName: null, role: null };
  }
  if (norm === 'sheriff' || norm === 'county sheriff') {
    return { officeTitle: 'Sheriff', bodyName: null, role: null };
  }
  if (
    norm === 'treasurer' ||
    norm === 'county treasurer' ||
    norm === 'treasurer/public administrator'
  ) {
    return { officeTitle: 'Treasurer', bodyName: null, role: null };
  }
  return null;
}

/** Maps a Nevada NACO county row to its canonical template office title. */
export function nvNacoOfficialTitle(unitName: string, role: string): string | null {
  if (unitName === 'Carson City') {
    switch (role) {
      case 'Assessor':
      case 'Clerk-Recorder':
      case 'District Attorney':
      case 'Sheriff':
      case 'Treasurer':
      case 'Mayor':
        return `Carson City ${role}`;
      default:
        return null;
    }
  }
  if (!/^[A-Za-z][A-Za-z .'-]{1,35} County$/u.test(unitName)) return null;
  switch (role) {
    case 'Assessor':
    case 'Clerk':
    case 'Clerk-Recorder':
    case 'Clerk-Treasurer':
    case 'District Attorney':
    case 'Public Administrator':
    case 'Recorder':
    case 'Sheriff':
    case 'Treasurer':
      return `${unitName} ${role}`;
    default:
      return null;
  }
}

/** Discovers the newest NACO annual directory PDF link from the NACO county directory page. */
export function findNvNacoPdfUrl(html: string, pageUrl: string): string | null {
  const $ = load(html);
  const candidates: { readonly year: number; readonly url: string }[] = [];
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    if (!/\.pdf(?:$|\?)/iu.test(href) || !/directory/iu.test(href)) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      continue;
    }
    const host = resolved.hostname.toLowerCase();
    if (resolved.protocol !== 'https:' || (host !== 'www.nvnaco.org' && host !== 'nvnaco.org')) {
      continue;
    }
    const yearMatch = /\b(20\d{2})\b/u.exec(href);
    const year = yearMatch !== null ? Number(yearMatch[1]) : 0;
    candidates.push({ year, url: resolved.href });
  }
  candidates.sort((a, b) => b.year - a.year);
  return candidates[0]?.url ?? null;
}

function groupLines(items: readonly PdfItem[]): PdfItem[][] {
  const lines: PdfItem[][] = [];
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  for (const item of sorted) {
    if (words(item.str) === '') continue;
    const line = lines.find((l) => Math.abs((l[0]?.y ?? 0) - item.y) <= SAME_LINE);
    if (line === undefined) lines.push([item]);
    else line.push(item);
  }
  return lines.map((l) => l.sort((a, b) => a.x - b.x));
}

function joinPdfTokens(items: readonly PdfItem[]): string {
  return words(items.map((i) => i.str).join(' '))
    .replace(/\s*-\s*/gu, '-')
    .replace(/“\s+/gu, '"')
    .replace(/\s+”/gu, '"')
    .replace(/"\s+([^"]+)\s+"/gu, '"$1"')
    .replace(/\s+,/gu, ',');
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function validateCountySite(raw: string): string | null {
  const cleaned = raw.replace(/\s+/gu, '');
  if (cleaned.includes('@') || !/^(?:https?:\/\/|www\.)/iu.test(cleaned)) return null;
  const url = officialUrl(cleaned);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_SITE_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

/**
 * Parses the Nevada NACO Annual Directory PDF pages into `DirectoryRow` entries covering sitting
 * elected county officials and official county websites for all 17 Nevada county-equivalents.
 */
export function parseNvNacoPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
  minCounties = 15,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const seenUnits = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const page of pages) {
    const lines = groupLines(page);
    const headerLine = lines.find((line) => {
      const texts = line.map((i) => words(i.str).toUpperCase());
      return texts.includes('OFFICE') && texts.includes('OFFICIAL');
    });
    if (headerLine === undefined) continue;

    const officialHeader = headerLine.find((i) => words(i.str).toUpperCase() === 'OFFICIAL');
    const phoneHeader = headerLine.find((i) => words(i.str).toUpperCase() === 'PHONE');
    if (officialHeader === undefined) continue;
    const officialMinX = officialHeader.x - 45;
    const phoneMinX = phoneHeader !== undefined ? phoneHeader.x - 10 : 300;
    const headerY = headerLine[0]?.y ?? 640;

    // Identify the county heading (`<Name> County` or `Carson City`) above the table header.
    let unitName: string | null = null;
    let unitKind: 'county' | 'city' = 'county';
    let unitSite: string | null = null;

    for (const line of lines) {
      const y = line[0]?.y ?? 0;
      if (y <= headerY) break;
      const lineText = joinPdfTokens(line);
      if (unitName === null) {
        if (/^Carson City$/iu.test(lineText)) {
          unitName = 'Carson City';
          unitKind = 'city';
          continue;
        }
        const countyMatch = /^([A-Za-z][A-Za-z .'-]{1,35}\s+County)$/u.exec(lineText);
        if (countyMatch !== null) {
          unitName = words(countyMatch[1] ?? '');
          unitKind = 'county';
          continue;
        }
      }
      if (unitSite === null) {
        const site = validateCountySite(lineText);
        if (site !== null) unitSite = site;
      }
    }

    if (unitName === null) continue;
    const unitKey = unitName.toLowerCase();
    if (seenUnits.has(unitKey)) continue;
    seenUnits.add(unitKey);

    if (unitSite !== null) {
      rows.push(
        directoryRow({
          directory: NV_NACO_OFFICIALS.key,
          unit: { state: 'NV', name: unitName, kind: unitKind, county: null },
          unitSite,
          sourceUrl: source.sourceUrl,
          quote: words(`${unitName} | ${unitSite}`),
          readOn: source.readOn,
        }),
      );
    }

    let inElected = false;
    for (const line of lines) {
      const y = line[0]?.y ?? 0;
      if (y >= headerY) continue;

      const fullLine = joinPdfTokens(line);
      if (START_SECTION.test(fullLine)) {
        inElected = true;
        continue;
      }
      if (STOP_SECTION.test(fullLine)) {
        break;
      }
      if (!inElected) continue;

      const officeText = joinPdfTokens(line.filter((i) => i.x < officialMinX));
      const nameText = joinPdfTokens(
        line.filter(
          (i) => i.x >= officialMinX && i.x < phoneMinX && !/^\d{3}$/u.test(words(i.str)),
        ),
      );
      if (officeText === '' || nameText === '') continue;

      if (/\b(?:acting|interim|vacant|vacancy|unfilled)\b/iu.test(officeText)) continue;
      const spec = mapNvOfficeLabel(officeText);
      if (spec === null) {
        unread.push(`${unitName} | unknown_office:${officeText}`);
        continue;
      }

      const cleanedName = words(nameText)
        .replace(/\s*\([^)]*\)\s*/gu, ' ')
        .trim();
      if (cleanedName === '' || BLOCKED_NAME.test(cleanedName)) continue;

      const holder = holderName(cleanedName);
      if (holder === null || hasUnsafeComma(cleanedName, holder)) {
        unread.push(`${unitName} | ${officeText} | ${cleanedName}`);
        continue;
      }

      rows.push(
        directoryRow({
          directory: NV_NACO_OFFICIALS.key,
          unit: { state: 'NV', name: unitName, kind: unitKind, county: null },
          officeTitle: spec.officeTitle,
          bodyName: spec.bodyName,
          holder,
          role: spec.role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(`${unitName} | ${officeText} | ${cleanedName}`),
          readOn: source.readOn,
        }),
      );
    }
  }

  if (seenUnits.size < minCounties) return null;

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder((a.officeTitle ?? '').toLowerCase(), (b.officeTitle ?? '').toLowerCase()) ||
      byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
  );
  return { rows, unread: withoutContact(unread) };
}

/** Reads the Nevada NACO Annual County Directory PDF through the fetcher. */
export async function readNvNacoOfficials(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const directory = NV_NACO_OFFICIALS.key;
  const index = await fetchBody(ctx, NV_NACO_INDEX_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'NV',
  });
  let pdfUrl = NV_NACO_DEFAULT_PDF_URL;
  if (index.kind === 'ok') {
    const html = new TextDecoder('utf-8').decode(index.bytes);
    pdfUrl = findNvNacoPdfUrl(html, index.finalUrl) ?? NV_NACO_DEFAULT_PDF_URL;
  }

  const pdf = await fetchBody(ctx, pdfUrl, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'NV',
  });
  if (pdf.kind !== 'ok') return readFailure(directory, pdf);

  let pages: PdfItem[][];
  try {
    pages = await (deps.pdfItems ?? pdfItems)(pdf.bytes);
  } catch {
    return { kind: 'format', directory, url: pdf.finalUrl };
  }

  const parsed = parseNvNacoPages(pages, { sourceUrl: pdf.finalUrl, readOn: ctx.today });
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
