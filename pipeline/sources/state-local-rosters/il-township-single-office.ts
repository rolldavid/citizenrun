// Reusable reader for Illinois single-office-per-township lists:
// - Pike County (24 road commissioners, PDF with dynamic edition-link discovery on county page)
// - Richland County (9 road district commissioners, multi-line PDF with street lines before/after name)
// - Greene County (13 township highway commissioners, HTML ignoring city contacts below list)
// - Saline County (13 township assessors, HTML handling multi-township shared assessors)
// - Will County (10 township highway commissioners, HTML table)
//
// All street addresses, phone numbers, and email addresses are dropped at parse time.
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
import {
  directoryRow,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type HolderName,
} from './types.ts';

export const IL_SINGLE_OFFICE_DIRECTORY_IDS = [
  'il-pike-highway-commissioners',
  'il-richland-highway-commissioners',
  'il-greene-highway-commissioners',
  'il-saline-township-assessors',
  'il-will-highway-commissioners',
] as const;

export const SOURCE_IDS = IL_SINGLE_OFFICE_DIRECTORY_IDS;

const IL_SINGLE_OFFICE_SET: ReadonlySet<string> = new Set(IL_SINGLE_OFFICE_DIRECTORY_IDS);

export function isIlSingleOfficeDirectory(directory: string): boolean {
  return IL_SINGLE_OFFICE_SET.has(directory);
}

const VACANT_RE =
  /^(?:vacant|vacancy|open|none|n\/a|tbd|unfilled|no\s+candidate|pending|county\s+assessed)$/iu;
const ADDRESS_OR_CONTACT_RE =
  /^(?:\d{1,6}\s+[A-Za-z]|p\.?o\.?\s*box|r\.?r\.?\s*#?\d+|route\s+\d+|\(?\d{3}\)?[\s.-]\d{3}|[A-Za-z .'-]+,\s*IL\b|\S+@\S+|https?:\/\/|www\.|phone|cell|home|work|fax|office|email|mail)/iu;
const CITY_CONTACTS_STOP_RE =
  /\b(?:city\s+(?:contacts?|officials?|clerks?|streets?|superintendents?)|municipalit(?:y|ies)|villages?\s+and\s+cities|city\s+of\s+)\b/iu;

function normalizeTownshipLabel(raw: string): string {
  const cleaned = words(
    raw
      .replace(/^\d+\s*[.)-]?\s*/u, '')
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .replace(/\b(?:road\s+district|township|twp\.?)\s*$/iu, '')
      .replace(/^township\s+of\s+/iu, '')
      .replace(/[,:;]+$/u, ''),
  );
  if (cleaned === '') return '';
  return cleaned === cleaned.toUpperCase() && /[A-Z]{2}/u.test(cleaned)
    ? normalizeCase(cleaned)
    : cleaned;
}

function parseCleanPerson(raw: string): HolderName | null {
  const trimmed = words(
    raw.split(
      /\s+\d{1,6}\s+[A-Za-z]|\s+P\.?O\.?\s+Box|\s+\(?\d{3}\)?[\s.-]\d{3}|\s+\S+@\S+/iu,
    )[0] ?? '',
  )
    .replace(/^(?:Mr\.|Mrs\.|Ms\.|Dr\.|Hon\.)\s+/iu, '')
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/[,:;]+$/u, '')
    .trim();
  if (trimmed === '' || VACANT_RE.test(trimmed)) return null;
  if (ADDRESS_OR_CONTACT_RE.test(trimmed) || /\d/u.test(trimmed)) return null;
  const normalized =
    trimmed === trimmed.toUpperCase() && /[A-Z]{2}/u.test(trimmed)
      ? normalizeCase(trimmed)
      : trimmed;
  const holder = cleanHolder(normalized) ?? holderName(normalized);
  if (holder === null || holder.first === null || holder.last === null) return null;
  if (VACANT_RE.test(holder.full)) return null;
  return holder;
}

/**
 * Splits a multi-township label (`A / B / C`, `A, B & C`, `A and B`) into distinct canonical
 * township names ONLY when the page explicitly lists multiple townships on the same row.
 */
export function splitExplicitMultiTownships(raw: string): readonly string[] {
  const stripped = words(
    raw
      .replace(/^multi[-\s]?township(?:\s+assessment\s+district)?\s*(?:#?\d+)?\s*[:-]?\s*/iu, '')
      .replace(/^mta\s*#?\d*\s*[:-]?\s*/iu, '')
      .replace(/^\(([^)]+)\)$/u, '$1'),
  );
  if (stripped === '') return [];
  const parts = stripped
    .split(/\s*(?:\/|&|,|\band\b)\s*/iu)
    .map((p) => normalizeTownshipLabel(p))
    .filter((p) => p !== '' && !/^(?:township|twp|district|assessor|commissioner)$/iu.test(p));
  return [...new Set(parts)];
}

/**
 * Dynamically discovers the latest Pike County Road Commissioners PDF URL on the county page,
 * because Pike renames the uploaded PDF with each updated edition date.
 */
export function discoverPikeRoadCommissionersPdfUrl(html: string, baseUrl: string): string | null {
  const base = URL.parse(baseUrl);
  if (base === null) return null;
  const $ = load(html);
  const candidates: { readonly url: string; readonly sortKey: string }[] = [];

  $('a[href]').each((_idx, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    const text = words($(el).text());
    if (href === '' || !/\.pdf(?:$|\?)/iu.test(href)) return;
    if (!/road[-_\s]*commissioners?|township.*commissioner/iu.test(`${href} ${text}`)) return;
    const resolved = URL.parse(href, base);
    if (resolved === null || resolved.protocol !== 'https:') return;
    if (resolved.hostname.toLowerCase() !== base.hostname.toLowerCase()) return;

    // Score by updated date or year embedded in filename/path so newest edition wins.
    const dateMatch = /(\d{2})[._-](\d{2})[._-](20\d{2})/u.exec(resolved.pathname);
    const isoMatch = /(20\d{2})[/_-](\d{2})/u.exec(resolved.pathname);
    const sortKey =
      dateMatch?.[1] && dateMatch[2] && dateMatch[3]
        ? `${dateMatch[3]}-${dateMatch[1]}-${dateMatch[2]}`
        : isoMatch?.[1] && isoMatch[2]
          ? `${isoMatch[1]}-${isoMatch[2]}-00`
          : '0000-00-00';
    candidates.push({ url: resolved.href, sortKey });
  });

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
  return candidates[0]?.url ?? null;
}

/**
 * Parses Pike County Road Commissioners by Township PDF lines (`township`, `name`),
 * extracting the term span (`2025-2029`) from the document title and dropping streets/phones/emails.
 */
export function parsePikeRoadCommissionersPdf(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  let termStart: string | null = null;
  let termEnd: string | null = null;
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    for (const line of page) {
      const rawLineText = line.map((it) => it.str).join(' ');
      const fullText = words(rawLineText);
      if (fullText === '') continue;

      const span = /\b(20\d{2})\s*[-–—]\s*(20\d{2})\b/u.exec(fullText);
      if (span?.[1] && span[2] && /road\s+commissioners?|township/iu.test(fullText)) {
        termStart = span[1];
        termEnd = span[2];
        continue;
      }
      if (/^(?:township|road\s+district)\s+(?:commissioner|name)/iu.test(fullText)) continue;

      // Sort items by X coordinate: column 1 is Township, column 2 is Commissioner Name.
      const items = [...line].sort((a, b) => a.x - b.x);
      let rawTwp = '';
      let rawName = '';
      if (items.length >= 2) {
        rawTwp = words(items[0]?.str ?? '');
        rawName = words(items[1]?.str ?? '');
      } else {
        const split = /^([A-Za-z][A-Za-z .'-]{1,24}?)\s{2,}([A-Za-z][A-Za-z .'-]+)$/u.exec(
          rawLineText.trim(),
        );
        if (split?.[1] && split[2]) {
          rawTwp = split[1];
          rawName = split[2];
        }
      }

      const township = normalizeTownshipLabel(rawTwp);
      const holder = parseCleanPerson(rawName);
      if (township === '' || holder === null) continue;
      const key = township.toLowerCase();
      if (seen.has(key)) continue;

      const row = directoryRow({
        directory: entry.directory,
        unit: { state: 'IL', name: township, kind: 'township', county: entry.county },
        officeTitle: 'Highway Commissioner',
        bodyName: null,
        holder,
        selection: 'elected',
        termStart,
        termEnd,
        asOf: entry.edition_date,
        sourceUrl,
        quote: words(
          `Pike County Road Commissioners | ${township} Township | Highway Commissioner | ${holder.full}${termEnd ? ` | ${termStart ?? ''}-${termEnd}` : ''}`,
        ),
        readOn,
      });
      if (rowCarriesContact(row)) continue;
      seen.add(key);
      rows.push(row);
    }
  }

  return rows;
}

/**
 * Parses Richland County Road District Commissioner List PDF where each township's cell spreads
 * across multiple lines with street addresses appearing before and/or after the commissioner name.
 * Maps "Road District Commissioner" to `Highway Commissioner`.
 */
export function parseRichlandRoadDistrictsPdf(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let currentTownship: string | null = null;

  const tryEmit = (twp: string, rawName: string): boolean => {
    const township = normalizeTownshipLabel(twp);
    const holder = parseCleanPerson(rawName);
    if (township === '' || holder === null) return false;
    const key = township.toLowerCase();
    if (seen.has(key)) return true;

    const row = directoryRow({
      directory: entry.directory,
      unit: { state: 'IL', name: township, kind: 'township', county: entry.county },
      officeTitle: 'Highway Commissioner',
      bodyName: null,
      holder,
      selection: 'elected',
      termEnd: '2029',
      asOf: entry.edition_date,
      sourceUrl,
      quote: words(
        `Richland County Road District | ${township} Township | Highway Commissioner | ${holder.full}`,
      ),
      readOn,
    });
    if (rowCarriesContact(row)) return false;
    seen.add(key);
    rows.push(row);
    return true;
  };

  for (const page of pages) {
    for (const line of page) {
      const text = words(line.map((it) => it.str).join(' '));
      if (text === '') continue;
      if (
        /^richland\s+county|road\s+district\s+commissioner\s+list|updated|page\s+\d/iu.test(text)
      ) {
        continue;
      }

      // Check for township heading on left column (e.g., `Bonpas Township` or `Denver Road District`).
      const items = [...line].sort((a, b) => a.x - b.x);
      const firstCell = words(items[0]?.str ?? '');
      if (
        /\b(?:township|road\s+district)\b/iu.test(firstCell) &&
        !/\bcommissioner\b/iu.test(firstCell)
      ) {
        currentTownship = normalizeTownshipLabel(firstCell);
        // Check if commissioner name also stands on the same row to the right.
        for (const item of items.slice(1)) {
          const cand = words(item.str);
          if (cand !== '' && !ADDRESS_OR_CONTACT_RE.test(cand) && tryEmit(currentTownship, cand)) {
            currentTownship = null;
            break;
          }
        }
        continue;
      }

      // Skip street lines standing before or after the commissioner name.
      if (currentTownship !== null) {
        for (const item of items) {
          const cand = words(item.str);
          if (cand === '' || ADDRESS_OR_CONTACT_RE.test(cand)) continue;
          if (/^(?:commissioner|road\s+district|highway\s+commissioner)$/iu.test(cand)) continue;
          if (tryEmit(currentTownship, cand)) {
            currentTownship = null;
            break;
          }
        }
      }
    }
  }

  return rows;
}

/**
 * Parses Greene County Highway Department HTML (`https://greenecountyil.org/highway-department/`),
 * emitting township highway commissioners while strictly ignoring the city contacts table printed
 * beneath the township list.
 */
export function parseGreeneHighwayCommissionersHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const $ = load(html);
  $('nav, header, footer, aside, script, style').remove();

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  const record = (rawTwp: string, rawName: string) => {
    if (CITY_CONTACTS_STOP_RE.test(rawTwp) || /\bcity\b|\bvillage\b/iu.test(rawTwp)) return;
    const township = normalizeTownshipLabel(rawTwp);
    const holder = parseCleanPerson(rawName);
    if (township === '' || holder === null) return;
    const key = township.toLowerCase();
    if (seen.has(key)) return;

    const row = directoryRow({
      directory: entry.directory,
      unit: { state: 'IL', name: township, kind: 'township', county: entry.county },
      officeTitle: 'Highway Commissioner',
      bodyName: null,
      holder,
      selection: 'elected',
      termEnd: '2029',
      asOf: entry.edition_date,
      sourceUrl,
      quote: words(
        `Greene County Highway Department | ${township} Township | Highway Commissioner | ${holder.full}`,
      ),
      readOn,
    });
    if (rowCarriesContact(row)) return;
    seen.add(key);
    rows.push(row);
  };

  let stop = false;
  $('table').each((_ti, table) => {
    if (stop) return;
    const prevHeading = words($(table).prevAll('h1,h2,h3,h4,h5,p,strong').first().text());
    const tableHeaderText = words($(table).find('tr').first().text());
    if (CITY_CONTACTS_STOP_RE.test(prevHeading) || CITY_CONTACTS_STOP_RE.test(tableHeaderText)) {
      stop = true;
      return;
    }

    const trs = $(table).find('tr').toArray();
    let twpIdx = 0;
    let nameIdx = 1;
    let startIdx = 0;
    if (trs[0] !== undefined) {
      const headers = $(trs[0])
        .children('th,td')
        .toArray()
        .map((c) => words($(c).text()).toLowerCase());
      const tIdx = headers.findIndex((h) => /\btownship|road\s+district\b/u.test(h));
      const nIdx = headers.findIndex((h) => /\bcommissioner|name\b/u.test(h));
      if (tIdx >= 0 && nIdx >= 0) {
        twpIdx = tIdx;
        nameIdx = nIdx;
        startIdx = 1;
      }
    }
    for (const tr of trs.slice(startIdx)) {
      const cells = $(tr)
        .children('td,th')
        .toArray()
        .map((c) => words($(c).text()));
      const rawTwp = cells[twpIdx] ?? '';
      const rawName = cells[nameIdx] ?? '';
      if (CITY_CONTACTS_STOP_RE.test(`${rawTwp} ${rawName}`)) {
        stop = true;
        break;
      }
      if (rawTwp === '' || rawName === '') continue;
      if (/^(?:township|road\s+district|city|municipality)$/iu.test(rawTwp)) continue;
      record(rawTwp, rawName);
    }
  });

  return rows;
}

/**
 * Parses Saline County Township Assessors HTML (`https://salinecounty.illinois.gov/assessor/township-assessors/`).
 * Handles multi-township shared assessors by writing the assessor to each township ONLY when the
 * row explicitly names those townships. Drops phone numbers at parse time.
 */
export function parseSalineTownshipAssessorsHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const $ = load(html);
  $('nav, header, footer, aside, script, style').remove();

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  const recordRow = (rawTownships: string, rawName: string) => {
    const holder = parseCleanPerson(rawName);
    if (holder === null) return;
    const townships = splitExplicitMultiTownships(rawTownships);
    const sharedLabel =
      townships.length > 1 ? `Multi-Township Assessment District (${townships.join(', ')})` : null;

    for (const township of townships) {
      const key = township.toLowerCase();
      if (seen.has(key)) continue;
      const row = directoryRow({
        directory: entry.directory,
        unit: { state: 'IL', name: township, kind: 'township', county: entry.county },
        officeTitle: 'Assessor',
        bodyName: sharedLabel,
        holder,
        selection: 'elected',
        termEnd: '2029',
        asOf: entry.edition_date,
        sourceUrl,
        quote: words(
          `Saline County Township Assessors | ${township} Township | Assessor | ${holder.full}${sharedLabel ? ` | ${sharedLabel}` : ''}`,
        ),
        readOn,
      });
      if (rowCarriesContact(row)) continue;
      seen.add(key);
      rows.push(row);
    }
  };

  $('table').each((_ti, table) => {
    const trs = $(table).find('tr').toArray();
    let twpIdx = 0;
    let nameIdx = 1;
    let startIdx = 0;
    if (trs[0] !== undefined) {
      const headers = $(trs[0])
        .children('th,td')
        .toArray()
        .map((c) => words($(c).text()).toLowerCase());
      const tIdx = headers.findIndex((h) => /\btownship|district\b/u.test(h));
      const nIdx = headers.findIndex((h) => /\bassessor|name\b/u.test(h));
      if (tIdx >= 0 && nIdx >= 0) {
        twpIdx = tIdx;
        nameIdx = nIdx;
        startIdx = 1;
      }
    }
    for (const tr of trs.slice(startIdx)) {
      const cells = $(tr)
        .children('td,th')
        .toArray()
        .map((c) => words($(c).text()));
      const rawTwp = cells[twpIdx] ?? '';
      const rawName = cells[nameIdx] ?? '';
      if (rawTwp === '' || rawName === '') continue;
      if (/^(?:township|assessment\s+district)$/iu.test(rawTwp)) continue;
      recordRow(rawTwp, rawName);
    }
  });

  return rows;
}

/**
 * Parses Will County Township Highway Commissioners HTML table, keeping only township name and
 * highway commissioner name while stripping street addresses, phones, and emails.
 */
export function parseWillHighwayCommissionersHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const $ = load(html);
  $('nav, header, footer, aside, script, style').remove();

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('table').each((_ti, table) => {
    const trs = $(table).find('tr').toArray();
    let twpIdx = 0;
    let nameIdx = 1;
    let startIdx = 0;
    if (trs[0] !== undefined) {
      const headers = $(trs[0])
        .children('th,td')
        .toArray()
        .map((c) => words($(c).text()).toLowerCase());
      const tIdx = headers.findIndex((h) => /\btownship|road\s+district\b/u.test(h));
      const nIdx = headers.findIndex((h) => /\bcommissioner|name\b/u.test(h));
      if (tIdx >= 0 && nIdx >= 0) {
        twpIdx = tIdx;
        nameIdx = nIdx;
        startIdx = 1;
      }
    }
    for (const tr of trs.slice(startIdx)) {
      const cells = $(tr)
        .children('td,th')
        .toArray()
        .map((c) => words($(c).text()));
      const rawTwp = cells[twpIdx] ?? '';
      const rawName = cells[nameIdx] ?? '';
      if (rawTwp === '' || rawName === '') continue;
      if (/^(?:township|road\s+district)$/iu.test(rawTwp)) continue;

      const township = normalizeTownshipLabel(rawTwp);
      const holder = parseCleanPerson(rawName);
      if (township === '' || holder === null) continue;
      const key = township.toLowerCase();
      if (seen.has(key)) continue;

      const row = directoryRow({
        directory: entry.directory,
        unit: { state: 'IL', name: township, kind: 'township', county: entry.county },
        officeTitle: 'Highway Commissioner',
        bodyName: null,
        holder,
        selection: 'elected',
        termEnd: '2029',
        asOf: entry.edition_date,
        sourceUrl,
        quote: words(
          `Will County Division of Transportation | ${township} Township | Highway Commissioner | ${holder.full}`,
        ),
        readOn,
      });
      if (rowCarriesContact(row)) continue;
      seen.add(key);
      rows.push(row);
    }
  });

  return rows;
}

/**
 * Networked dispatcher for Illinois single-office-per-township directories (Pike, Richland,
 * Greene, Saline, Will).
 */
export async function readIlSingleOfficeDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  if (entry.effective_from !== null && entry.effective_from > readOn) {
    return { kind: 'deferred', directory: entry.directory };
  }

  let targetUrl = entry.edition_link.direct_url;
  let documents = 0;

  // Pike County renames its Road Commissioners PDF with each edition; follow the county page link.
  if (
    entry.directory === 'il-pike-highway-commissioners' &&
    entry.edition_link.pick === 'newest_year'
  ) {
    const landing = await streamTransient(
      ctx,
      entry.landing_url,
      'IL',
      entry.max_bytes ?? undefined,
    );
    if (landing.kind === 'ok') {
      documents += 1;
      const discovered = discoverPikeRoadCommissionersPdfUrl(
        landing.bytes.toString('utf8'),
        landing.finalUrl,
      );
      if (discovered !== null) {
        targetUrl = discovered;
      }
    }
  }

  const fetched = await streamTransient(ctx, targetUrl, 'IL', entry.max_bytes ?? undefined);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);
  documents += 1;

  if (entry.format === 'pdf') {
    if (!isPdfBytes(fetched.bytes)) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    const pages = await pdfPageLines(fetched.bytes);
    const rows =
      entry.directory === 'il-pike-highway-commissioners'
        ? parsePikeRoadCommissionersPdf(pages, entry, fetched.finalUrl, readOn)
        : parseRichlandRoadDistrictsPdf(pages, entry, fetched.finalUrl, readOn);
    return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, documents, []);
  }

  const html = fetched.bytes.toString('utf8');
  let rows: readonly DirectoryRow[];
  switch (entry.directory) {
    case 'il-greene-highway-commissioners':
      rows = parseGreeneHighwayCommissionersHtml(html, entry, fetched.finalUrl, readOn);
      break;
    case 'il-saline-township-assessors':
      rows = parseSalineTownshipAssessorsHtml(html, entry, fetched.finalUrl, readOn);
      break;
    case 'il-will-highway-commissioners':
      rows = parseWillHighwayCommissionersHtml(html, entry, fetched.finalUrl, readOn);
      break;
    default:
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }

  return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, documents, []);
}
