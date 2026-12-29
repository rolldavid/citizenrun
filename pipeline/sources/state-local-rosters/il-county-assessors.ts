// Reader for Illinois county assessment office township assessor tables across 13 counties:
// Jefferson, Fayette, Fulton, Iroquois, De Witt, Jackson, Edgar, Moultrie, McDonough, Kankakee,
// Brown, Crawford, and Franklin.
//
// Preserves printed officeholder status (`elected`, `contracted`, or `vacant`):
// - `contracted` assessors are hired rather than elected and are NEVER marked `selection: 'elected'`.
// - `vacant` / `No Candidate` / `Assessed by County` rows are returned as structured vacancies and
//   NEVER emitted as person holders.
// - Multi-township lines are joined into canonical shared multi-township assessment districts.
// - Sangamon's stale 2025-ending list is explicitly refused.
// - McDonough strictly fetches the exact PDF file URL ONLY and NEVER requests a directory listing.
// - All street addresses, phone numbers, and email addresses are dropped at parse time.
import { load } from 'cheerio';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import { splitExplicitMultiTownships } from './il-township-single-office.ts';
import {
  directoryRow,
  holderName,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type HolderName,
} from './types.ts';

export const IL_COUNTY_ASSESSOR_DIRECTORY_IDS = [
  'il-jefferson-township-assessors',
  'il-fayette-township-assessors',
  'il-fulton-township-assessors',
  'il-iroquois-township-assessors',
  'il-dewitt-township-assessors',
  'il-jackson-township-assessors',
  'il-edgar-township-assessors',
  'il-moultrie-township-assessors',
  'il-mcdonough-township-assessors',
  'il-kankakee-township-assessors',
  'il-brown-township-assessors',
  'il-crawford-township-assessors',
  'il-franklin-township-assessors',
] as const;

export const SOURCE_IDS = IL_COUNTY_ASSESSOR_DIRECTORY_IDS;

const IL_COUNTY_ASSESSOR_SET: ReadonlySet<string> = new Set(IL_COUNTY_ASSESSOR_DIRECTORY_IDS);

export const MCDONOUGH_EXACT_PDF_PATH = '/documents/Assessors/assessors.pdf';

export function isIlCountyAssessorDirectory(directory: string): boolean {
  return IL_COUNTY_ASSESSOR_SET.has(directory);
}

export type IlAssessorStatus = 'elected' | 'contracted' | 'vacant' | 'unknown';

export type IlAssessorParsedRecord = {
  readonly county: string;
  readonly townships: readonly string[];
  readonly sharedDistrictName: string | null;
  readonly holder: HolderName | null;
  readonly status: IlAssessorStatus;
  readonly quote: string;
  readonly sourceUrl: string;
};

export type IlAssessorParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly records: readonly IlAssessorParsedRecord[];
  readonly vacantTownships: readonly string[];
  readonly contractedCount: number;
  readonly electedCount: number;
  readonly staleRefused: boolean;
};

const VACANT_ASSESSOR_RE =
  /\b(?:vacant|vacancy|no\s+candidate|assessed\s+by\s+(?:the\s+)?county|county\s+(?:assessment\s+office|assessor|supervisor\s+of\s+assessments)|unfilled|none|open\s+seat|no\s+assessor|n\/a)\b/iu;

const CONTRACTED_ASSESSOR_RE =
  /\b(?:contracted|contract\s+assessor|hired|independent\s+contractor|appointed\s+by\s+contract)\b/iu;

const ELECTED_ASSESSOR_RE = /\b(?:elected)\b/iu;

const CONTACT_LINE_RE =
  /^(?:\d{1,6}\s+[A-Za-z]|p\.?o\.?\s*box|r\.?r\.?\s*#?\d+|\(?\d{3}\)?[\s.-]\d{3}|[A-Za-z .'-]+,\s*IL\b|\S+@\S+|https?:\/\/|www\.|phone|fax|email|hours|office\s+hours)/iu;

/**
 * Joins multiple townships standing in one line into a canonical sorted shared multi-township
 * assessment district label (e.g. `Multi-Township Assessment District (Brushy, Long Branch, Rector)`).
 */
export function joinMultiTownshipDistrictName(townships: readonly string[]): string | null {
  if (townships.length <= 1) return null;
  const sorted = [...new Set(townships)].sort((a, b) => a.localeCompare(b));
  return `Multi-Township Assessment District (${sorted.join(', ')})`;
}

/**
 * Refuses stale pre-2026 assessor editions (such as Sangamon's list printing terms ending 2025).
 */
export function isStaleIlAssessorEdition(text: string, county: string): boolean {
  if (/^sangamon$/iu.test(county.trim())) return true;
  const years = [...text.matchAll(/\bterm(?:s)?\s+(?:end(?:s|ing)?|to|through)\s+(20\d{2})\b/giu)]
    .map((m) => Number(m[1]))
    .filter((y) => Number.isFinite(y));
  if (years.length > 0 && Math.max(...years) <= 2025) {
    return true;
  }
  return false;
}

/**
 * Validates that McDonough fetches strictly target the exact PDF file URL and NEVER request a
 * parent directory listing (which the host refuses).
 */
export function isAllowedMcDonoughUrl(rawUrl: string): boolean {
  const parsed = URL.parse(rawUrl);
  if (parsed === null) return false;
  if (parsed.pathname.endsWith('/')) return false;
  return parsed.pathname.toLowerCase() === MCDONOUGH_EXACT_PDF_PATH.toLowerCase();
}

function classifyAssessorStatus(rawStatus: string, rawName: string): IlAssessorStatus {
  const combined = words(`${rawStatus} ${rawName}`);
  if (rawName.trim() === '' || VACANT_ASSESSOR_RE.test(combined)) {
    return 'vacant';
  }
  if (CONTRACTED_ASSESSOR_RE.test(combined)) {
    return 'contracted';
  }
  if (ELECTED_ASSESSOR_RE.test(combined)) {
    return 'elected';
  }
  return 'unknown';
}

function cleanAssessorName(raw: string): HolderName | null {
  const stripped = words(
    raw
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .replace(/\s*[-–—]\s*(?:elected|contracted|contract\s+assessor|hired|cia[o]?)\s*$/giu, ' ')
      .replace(/,\s*(?:elected|contracted|contract\s+assessor|hired|cia[o]?)\s*$/giu, ' ')
      .split(/\s+\d{1,6}\s+[A-Za-z]|\s+P\.?O\.?\s+Box|\s+\(?\d{3}\)?[\s.-]\d{3}|\s+\S+@\S+/iu)[0] ??
      '',
  )
    .replace(/^(?:Mr\.|Mrs\.|Ms\.|Dr\.|Hon\.)\s+/iu, '')
    .replace(/[,:;/-]+$/u, '')
    .trim();
  if (stripped === '' || VACANT_ASSESSOR_RE.test(stripped)) return null;
  if (CONTACT_LINE_RE.test(stripped) || /\d/u.test(stripped)) return null;
  const normalized =
    stripped === stripped.toUpperCase() && /[A-Z]{2}/u.test(stripped)
      ? normalizeCase(stripped)
      : stripped;
  const holder = cleanHolder(normalized) ?? holderName(normalized);
  if (holder === null || holder.first === null || holder.last === null) return null;
  return holder;
}

function emitAssessorRecords(input: {
  readonly entry: CountyLocalDirectoryEntry;
  readonly rawEntries: readonly {
    readonly rawTownship: string;
    readonly rawName: string;
    readonly rawStatus: string;
  }[];
  readonly sourceUrl: string;
  readonly readOn: string;
}): IlAssessorParseResult {
  const { entry, rawEntries, sourceUrl, readOn } = input;
  const rows: DirectoryRow[] = [];
  const records: IlAssessorParsedRecord[] = [];
  const vacantTownships: string[] = [];
  const seenTownships = new Set<string>();
  let contractedCount = 0;
  let electedCount = 0;

  for (const item of rawEntries) {
    const townships = splitExplicitMultiTownships(item.rawTownship);
    if (townships.length === 0) continue;

    const status = classifyAssessorStatus(item.rawStatus, item.rawName);
    const sharedDistrictName = joinMultiTownshipDistrictName(townships);

    if (status === 'vacant') {
      const quote = words(
        `${entry.county} County Assessment Office | ${townships.join(', ')} | Assessor | Vacant`,
      );
      records.push({
        county: entry.county,
        townships,
        sharedDistrictName,
        holder: null,
        status: 'vacant',
        quote,
        sourceUrl,
      });
      for (const twp of townships) {
        const key = twp.toLowerCase();
        if (!seenTownships.has(key)) {
          seenTownships.add(key);
          vacantTownships.push(twp);
        }
      }
      continue;
    }

    const holder = cleanAssessorName(item.rawName);
    if (holder === null) continue;

    const statusLabel = status === 'unknown' ? 'Assessor' : `Assessor (${status})`;
    const quote = words(
      `${entry.county} County Assessment Office | ${townships.join(', ')} | ${statusLabel} | ${holder.full}${sharedDistrictName ? ` | ${sharedDistrictName}` : ''}`,
    );

    records.push({
      county: entry.county,
      townships,
      sharedDistrictName,
      holder,
      status,
      quote,
      sourceUrl,
    });

    for (const twp of townships) {
      const key = twp.toLowerCase();
      if (seenTownships.has(key)) continue;

      // CRITICAL: contracted assessors are hired, NEVER marked `selection: 'elected'`.
      // Unmarked assessors keep `selection: null` and `termEnd: null` when no term is printed.
      const selection: 'elected' | 'appointed' | null =
        status === 'contracted' ? 'appointed' : status === 'elected' ? 'elected' : null;
      const row = directoryRow({
        directory: entry.directory,
        unit: { state: 'IL', name: twp, kind: 'township', county: entry.county },
        officeTitle: 'Assessor',
        bodyName: sharedDistrictName,
        holder,
        selection,
        termEnd: null,
        asOf: entry.edition_date,
        sourceUrl,
        quote,
        readOn,
      });
      if (rowCarriesContact(row)) continue;
      seenTownships.add(key);
      rows.push(row);
      if (status === 'contracted') contractedCount += 1;
      else if (status === 'elected') electedCount += 1;
    }
  }

  return {
    rows,
    records,
    vacantTownships,
    contractedCount,
    electedCount,
    staleRefused: false,
  };
}

/**
 * Parses HTML tables/lists from Illinois county assessment offices (Jefferson, Fayette, Fulton,
 * De Witt, Jackson, Edgar, Moultrie, Brown, Crawford, Franklin).
 */
export function parseIlCountyAssessorsHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): IlAssessorParseResult {
  const $ = load(html);
  $('nav, header, footer, aside, script, style').remove();

  const fullText = words($.root().text());
  if (isStaleIlAssessorEdition(fullText, entry.county)) {
    return {
      rows: [],
      records: [],
      vacantTownships: [],
      contractedCount: 0,
      electedCount: 0,
      staleRefused: true,
    };
  }

  const rawEntries: { rawTownship: string; rawName: string; rawStatus: string }[] = [];

  $('table').each((_ti, table) => {
    const trs = $(table).find('tr').toArray();
    let twpIdx = 0;
    let nameIdx = 1;
    let statusIdx = -1;
    let startIdx = 0;

    if (trs[0] !== undefined) {
      const headers = $(trs[0])
        .children('th,td')
        .toArray()
        .map((c) => words($(c).text()).toLowerCase());
      const tIdx = headers.findIndex((h) => /\btownship|assessment\s+district|mta\b/u.test(h));
      const nIdx = headers.findIndex((h) => /\bassessor|name\b/u.test(h));
      const sIdx = headers.findIndex((h) => /\bstatus|type|elected|contracted\b/u.test(h));
      if (tIdx >= 0 && nIdx >= 0) {
        twpIdx = tIdx;
        nameIdx = nIdx;
        statusIdx = sIdx;
        startIdx = 1;
      }
    }

    for (const tr of trs.slice(startIdx)) {
      const cells = $(tr)
        .children('td,th')
        .toArray()
        .map((c) => words($(c).text()));
      const rawTownship = cells[twpIdx] ?? '';
      const rawName = cells[nameIdx] ?? '';
      const rawStatus = statusIdx >= 0 ? (cells[statusIdx] ?? '') : '';
      if (rawTownship === '' || /^(?:township|assessment\s+district|mta)$/iu.test(rawTownship)) {
        continue;
      }
      rawEntries.push({ rawTownship, rawName, rawStatus });
    }
  });

  // Fallback for non-table paragraph/list layout (`Township: Name (Contracted)` or `Township - No Candidate`).
  if (rawEntries.length === 0) {
    const lines = $.root()
      .text()
      .split('\n')
      .map((l) => words(l))
      .filter((l) => l !== '' && !CONTACT_LINE_RE.test(l));
    for (const line of lines) {
      const m =
        /^([A-Za-z][A-Za-z .,'/&()-]{1,65}?)\s*(?:Township|Twp\.?)?\s*[:\-–—]\s*(.+)$/iu.exec(line);
      if (m?.[1] && m[2]) {
        rawEntries.push({ rawTownship: m[1], rawName: m[2], rawStatus: m[2] });
      }
    }
  }

  return emitAssessorRecords({ entry, rawEntries, sourceUrl, readOn });
}

/**
 * Parses PDF township assessor lists from Illinois county assessment offices (Iroquois,
 * McDonough, Kankakee), extracting township(s), assessor name, and printed status while
 * stripping street addresses, phones, and emails.
 */
export function parseIlCountyAssessorsPdf(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): IlAssessorParseResult {
  const allText = pages
    .map((p) => p.map((l) => l.map((it) => it.str).join(' ')).join(' '))
    .join(' ');
  if (isStaleIlAssessorEdition(allText, entry.county)) {
    return {
      rows: [],
      records: [],
      vacantTownships: [],
      contractedCount: 0,
      electedCount: 0,
      staleRefused: true,
    };
  }

  const rawEntries: { rawTownship: string; rawName: string; rawStatus: string }[] = [];

  for (const page of pages) {
    for (const line of page) {
      const full = words(line.map((it) => it.str).join(' '));
      if (full === '' || CONTACT_LINE_RE.test(full)) continue;
      if (/^(?:township|mta|assessment\s+district)\s+(?:assessor|name|status)/iu.test(full)) {
        continue;
      }
      if (
        /county\s+assessor|current\s+assessor\s+list|supervisor\s+of\s+assessments/iu.test(full)
      ) {
        continue;
      }

      const items = [...line].sort((a, b) => a.x - b.x);
      // Iroquois and similar county PDFs sometimes print `(Contracted)` / `(Elected)` on the line
      // directly beneath the assessor's name; attach that status continuation to the previous row.
      if (
        /^\(?\s*(?:contracted|appointed|elected|vacant|hired)\s*\)?$/iu.test(full) &&
        rawEntries.length > 0
      ) {
        const prev = rawEntries[rawEntries.length - 1];
        if (prev !== undefined) {
          prev.rawStatus = words(`${prev.rawStatus} ${full}`);
        }
        continue;
      }
      if (items.length >= 2) {
        const rawTownship = words(items[0]?.str ?? '');
        const rawName = words(items[1]?.str ?? '');
        const rawStatus = items
          .slice(2)
          .map((it) => words(it.str))
          .filter((s) => !CONTACT_LINE_RE.test(s))
          .join(' ');
        if (rawTownship !== '' && !CONTACT_LINE_RE.test(rawTownship)) {
          rawEntries.push({ rawTownship, rawName, rawStatus });
        }
      }
    }
  }

  return emitAssessorRecords({ entry, rawEntries, sourceUrl, readOn });
}

/**
 * Networked reader for the 13 Illinois county assessment office directories.
 */
export async function readIlCountyAssessorDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  if (entry.effective_from !== null && entry.effective_from > readOn) {
    return { kind: 'deferred', directory: entry.directory };
  }

  const targetUrl = entry.edition_link.direct_url;
  if (entry.directory === 'il-mcdonough-township-assessors' && !isAllowedMcDonoughUrl(targetUrl)) {
    return { kind: 'format', directory: entry.directory, url: targetUrl };
  }

  const fetched = await streamTransient(ctx, targetUrl, 'IL', entry.max_bytes ?? undefined);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);

  let parsed: IlAssessorParseResult;
  if (entry.format === 'pdf') {
    if (!isPdfBytes(fetched.bytes)) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    const pages = await pdfPageLines(fetched.bytes);
    parsed = parseIlCountyAssessorsPdf(pages, entry, fetched.finalUrl, readOn);
  } else {
    parsed = parseIlCountyAssessorsHtml(
      fetched.bytes.toString('utf8'),
      entry,
      fetched.finalUrl,
      readOn,
    );
  }

  if (parsed.staleRefused) {
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }

  return finalizeDirectoryRead(
    entry.directory,
    fetched.finalUrl,
    parsed.rows,
    1,
    withoutContact(parsed.vacantTownships.map((t) => `Vacant assessor: ${t}`)),
  );
}
