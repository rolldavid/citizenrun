// Virginia sitting Soil & Water Conservation District (SWCD) directors and official district
// websites from the Virginia Department of Conservation and Recreation's published 2025 SWCD
// Membership Directory PDF
// (`dcr.virginia.gov/soil-and-water/document/2025-membership-directory-virginia-swcd.pdf`).
//
// Under Va. Code § 10.1-515, each of Virginia's 47 Soil & Water Conservation Districts is governed
// by a Board of Directors comprising elected directors and appointed directors. Each district page
// uses a three-column layout: only `OFFICERS/ DIRECTORS` and `DIRECTORS` entries with an explicit
// `(elected)` or `(appointed)` / `(apptd.)` status are kept; `ASSOCIATE DIRECTORS`, `STAFF`, and
// all street addresses, phone numbers, and email addresses are dropped at parse (D-084).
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
import type { DirectoryRead, DirectoryRow, DirectorySource, SelectionMethod } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['va-dcr-swcd-directors'] as const;

export const VA_DCR_SWCD_PDF_URL =
  'https://www.dcr.virginia.gov/soil-and-water/document/2025-membership-directory-virginia-swcd.pdf';

export const VA_DCR_SWCD_DIRECTORS: DirectorySource = {
  key: 'va-dcr-swcd-directors',
  state: 'VA',
  name: 'Virginia Soil & Water Conservation Districts Membership Directory (Directors & Websites)',
  publisher: 'Virginia Department of Conservation and Recreation',
  url: VA_DCR_SWCD_PDF_URL,
  hosts: ['www.dcr.virginia.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: 'https://www.dcr.virginia.gov/privacy',
    sentence:
      'The Virginia DCR privacy policy states only standard system-security notices and places no restriction on reading or reusing published public district directories.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'unitSite'],
  notes:
    'Official Virginia Department of Conservation and Recreation 2025 SWCD Membership Directory PDF covering all 47 Soil & Water Conservation Districts: sitting elected and appointed directors plus official district websites. Associate directors, staff, addresses, phones, and emails are dropped at parse.',
};

const MAX_PDF_BYTES = 20_000_000;
const SAME_LINE_PT = 3.5;
const HEADER_SEARCH_Y_MIN = 685;
const FOOTER_Y_MAX = 58;
const DEFAULT_COL2_X = 192;
const DEFAULT_COL3_X = 345;

const IsoDateSchema = z.iso.date();

const START_SECTION_RE = /^(?:OFFICERS?\/\s*DIRECTORS?|DIRECTORS?)$/iu;
const STOP_SECTION_RE =
  /^(?:ASSOCIATE\s+DIRECTORS?|HONORARY\s+DIRECTORS?|STAFF|DISTRICT\s+STAFF|PARTNERS?|BOARD\s+MEETINGS?)$/iu;
const STATUS_LINE_RE =
  /\(([^)]*(?:elected|appointed|apptd\.?|appt\.?|ext\.?\s*agent|at[- ]large)[^)]*)\)/iu;
const ROLE_IN_NAME_RE =
  /\((Chm\.?|Chair(?:man|woman|person)?|V\.?\s*Chm\.?|Vice[- ]?Chair(?:man|woman|person)?|Sec\.?\/?Tr\.?|Sec\.?\/?Tres\.?|Sec\.?|Secretary|Tr\.?|Tres\.?|Treas\.?|Treasurer)\)?/iu;
const STAFF_TITLE_RE =
  /\((?:District\s+Manager|Admin|Conservation|Education|FOIA|Technician|Specialist|Coordinator|Bookkeeper|Clerk|Planner|Engineer|Office)/iu;
const CONTACT_OR_NOISE_RE =
  /^(?:PO\s+Box|P\.?O\.?\s*Box|UPS\s+address|Fax|Tel|Phone|[HBC](?:\/[HBC])?:\s*\d|\(?\d{3}\)?[-.\s]\d{3}|\d{1,6}\s+[A-Za-z]|\*\s*See\s+STAFF|\d{1,2}\/\d{1,2}\/\d{2,4}$|\d{1,2}\/\d{4}$)/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|open|unfilled|tbd|pending|unknown|none|n\/a|district|county|virginia|conservation|staff|director|office|manager|specialist|authority|water|department|association)\b/iu;
const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'dcr.virginia.gov',
  'vaswcd.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
]);

type TextLine = {
  readonly x: number;
  readonly y: number;
  readonly text: string;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function groupLines(items: readonly PdfItem[]): TextLine[] {
  const sorted = [...items]
    .filter((it) => words(it.str) !== '')
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const groups: PdfItem[][] = [];
  for (const item of sorted) {
    const line = groups.find((g) => Math.abs((g[0]?.y ?? 0) - item.y) <= SAME_LINE_PT);
    if (line === undefined) groups.push([item]);
    else line.push(item);
  }
  return groups.map((g) => {
    g.sort((a, b) => a.x - b.x);
    return {
      x: g[0]?.x ?? 0,
      y: g[0]?.y ?? 0,
      text: words(g.map((it) => it.str).join(' ')),
    };
  });
}

function titleCaseDistrict(raw: string): string {
  const clean = words(raw)
    .replace(/\bDISTRIC$/iu, 'DISTRICT')
    .replace(/\s*&\s*/gu, ' & ');
  return clean
    .split(' ')
    .map((word) => {
      if (word === '&') return '&';
      if (/^[A-Z]\.$/u.test(word)) return word;
      const lower = word.toLowerCase();
      if (lower === 'of' || lower === 'and') return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

function normalizeRole(raw: string): string {
  const lower = raw.toLowerCase().replace(/\./gu, '').replace(/\s+/gu, ' ').trim();
  if (lower === 'chm' || lower.startsWith('chair')) return 'Chair';
  if (lower === 'v chm' || lower.startsWith('vice')) return 'Vice Chair';
  if (lower === 'sec/tr' || lower === 'sec/tres') return 'Secretary/Treasurer';
  if (lower === 'sec' || lower === 'secretary') return 'Secretary';
  if (lower === 'tr' || lower === 'tres' || lower === 'treas' || lower === 'treasurer')
    return 'Treasurer';
  return words(raw);
}

function parseSelection(statusParen: string): SelectionMethod | null {
  const lower = statusParen.toLowerCase();
  if (lower.includes('elected')) return 'elected';
  if (lower.includes('appt') || lower.includes('appointed') || lower.includes('ext'))
    return 'appointed';
  return null;
}

function officialSwcdSite(raw: string): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  try {
    const host = new URL(url).hostname.toLowerCase();
    for (const blocked of BLOCKED_SITE_HOSTS) {
      if (host === blocked || host.endsWith(`.${blocked}`)) return null;
    }
    return `https://${host}/`;
  } catch {
    return null;
  }
}

function parseDistrictHeader(page: readonly PdfItem[]): {
  readonly districtName: string;
  readonly unitSite: string | null;
  readonly bodyMaxY: number;
} | null {
  const topItems = page.filter((it) => it.y >= HEADER_SEARCH_Y_MIN && words(it.str) !== '');
  // Keep only left-column title items (x < 280) so right-side street addresses/phones never merge
  // into the district heading on the same baseline.
  const leftLines = groupLines(topItems.filter((it) => it.x < 280));
  const swcdIdx = leftLines.findIndex((l) =>
    /SOIL\s*&\s*WATER\s+CONSERVATION\s+DISTRIC/iu.test(l.text),
  );
  if (swcdIdx < 0) return null;

  const swcdLine = leftLines[swcdIdx];
  if (swcdLine === undefined) return null;

  const nameParts: string[] = [];
  for (let i = 0; i <= swcdIdx; i++) {
    const line = leftLines[i];
    if (line === undefined) continue;
    if (!/^(?:PO\s+Box|P\.?O\.?\s*Box|UPS|Fax|Tel|Phone|\d{1,6}\s)/iu.test(line.text)) {
      nameParts.push(line.text);
    }
  }
  const rawName = words(nameParts.join(' '));
  if (!/SOIL\s*&\s*WATER\s+CONSERVATION\s+DISTRIC/iu.test(rawName)) return null;

  // Find the first section heading y to separate the page header block from the 3-column body
  const sectionHeadings = page.filter(
    (it) => it.y < swcdLine.y - 6 && START_SECTION_RE.test(words(it.str)),
  );
  const firstSectionY =
    sectionHeadings.length > 0 ? Math.max(...sectionHeadings.map((it) => it.y)) : swcdLine.y - 45;
  const bodyMaxY = firstSectionY + 4;

  // Extract official district website from header block items above the body
  const headerBlockItems = page.filter((it) => it.y > bodyMaxY && words(it.str) !== '');
  let unitSite: string | null = null;
  for (const line of groupLines(headerBlockItems)) {
    const urlMatch = /(?:https?:\/\/|www\.)[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s,]*)?/iu.exec(line.text);
    if (urlMatch !== null) {
      const candidate = officialSwcdSite(urlMatch[0]);
      if (candidate !== null) {
        unitSite = candidate;
        break;
      }
    }
  }

  return { districtName: titleCaseDistrict(rawName), unitSite, bodyMaxY };
}

function detectColumnBounds(bodyItems: readonly PdfItem[]): {
  readonly col2X: number;
  readonly col3X: number;
} {
  const stopHeadings = bodyItems
    .filter((it) => STOP_SECTION_RE.test(words(it.str)) || START_SECTION_RE.test(words(it.str)))
    .map((it) => it.x);
  const midCandidates = stopHeadings.filter((x) => x >= 185 && x <= 290);
  const rightCandidates = stopHeadings.filter((x) => x >= 305 && x <= 440);
  const col2X = midCandidates.length > 0 ? Math.min(...midCandidates) - 4 : DEFAULT_COL2_X;
  const col3X = rightCandidates.length > 0 ? Math.min(...rightCandidates) - 4 : DEFAULT_COL3_X;
  return { col2X, col3X };
}

/**
 * Parses all pages of the Virginia DCR 2025 SWCD Membership Directory PDF into `DirectoryRow`
 * entries (sitting voting directors + official SWCD websites). Returns null if no districts are
 * found or `readOn` is invalid.
 */
export function parseVaDcrSwcdPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenSites = new Set<string>();
  const seenHolders = new Set<string>();
  let districtsSeen = 0;

  for (const page of pages) {
    const header = parseDistrictHeader(page);
    if (header === null) continue;
    districtsSeen++;

    const { districtName, unitSite, bodyMaxY } = header;
    const distKey = districtName.toLowerCase();

    if (unitSite !== null && !seenSites.has(distKey)) {
      seenSites.add(distKey);
      rows.push(
        directoryRow({
          directory: VA_DCR_SWCD_DIRECTORS.key,
          unit: { state: 'VA', name: districtName, kind: 'special_district', county: null },
          bodyName: 'Board of Directors',
          unitSite,
          sourceUrl: source.sourceUrl,
          quote: `${districtName} | ${unitSite}`,
          readOn: source.readOn,
        }),
      );
    }

    // Read body items column-by-column (left -> middle -> right)
    const bodyItems = page.filter((it) => it.y <= bodyMaxY && it.y > FOOTER_Y_MAX);
    const { col2X, col3X } = detectColumnBounds(bodyItems);
    const col1 = groupLines(bodyItems.filter((it) => it.x < col2X));
    const col2 = groupLines(bodyItems.filter((it) => it.x >= col2X && it.x < col3X));
    const col3 = groupLines(bodyItems.filter((it) => it.x >= col3X));
    const orderedLines = [...col1, ...col2, ...col3];

    let inDirectors = false;
    let pendingName: string | null = null;
    let pendingRole: string | null = null;
    let pendingSkipStaff = false;

    for (const line of orderedLines) {
      const text = line.text;
      if (text === '') continue;

      if (START_SECTION_RE.test(text)) {
        inDirectors = true;
        pendingName = null;
        pendingRole = null;
        pendingSkipStaff = false;
        continue;
      }
      if (STOP_SECTION_RE.test(text)) {
        inDirectors = false;
        pendingName = null;
        pendingRole = null;
        pendingSkipStaff = false;
        continue;
      }
      if (!inDirectors) continue;

      // Ignore contact lines, emails, dates, and staff cross-references
      if (text.includes('@') || CONTACT_OR_NOISE_RE.test(text)) {
        if (/^\*\s*See\s+STAFF/iu.test(text)) {
          pendingName = null;
          pendingRole = null;
          pendingSkipStaff = true;
        }
        continue;
      }
      if (STAFF_TITLE_RE.test(text)) {
        pendingName = null;
        pendingRole = null;
        pendingSkipStaff = true;
        continue;
      }

      const statusMatch = STATUS_LINE_RE.exec(text);
      if (statusMatch !== null) {
        const selection = parseSelection(statusMatch[1] ?? '');
        if (pendingName !== null && !pendingSkipStaff && selection !== null) {
          const cleanName = pendingName;
          const holder = BLOCKED_NAME_RE.test(cleanName) ? null : holderName(cleanName);
          if (holder !== null && !hasUnsafeComma(cleanName, holder)) {
            const hKey = `${distKey}|${holder.full.toLowerCase()}`;
            if (!seenHolders.has(hKey)) {
              seenHolders.add(hKey);
              rows.push(
                directoryRow({
                  directory: VA_DCR_SWCD_DIRECTORS.key,
                  unit: { state: 'VA', name: districtName, kind: 'special_district', county: null },
                  officeTitle: 'Director',
                  bodyName: 'Board of Directors',
                  holder,
                  role: pendingRole,
                  selection,
                  sourceUrl: source.sourceUrl,
                  quote: words(
                    `${districtName} | Director | ${holder.full}${pendingRole ? ` (${pendingRole})` : ''} | ${selection}`,
                  ),
                  readOn: source.readOn,
                }),
              );
            }
          } else {
            unread.push(`${districtName} | ${cleanName}`);
          }
        }
        pendingName = null;
        pendingRole = null;
        pendingSkipStaff = false;
        continue;
      }

      // Check if this line looks like a director's name (optionally with role in parentheses)
      const roleMatch = ROLE_IN_NAME_RE.exec(text);
      const role = roleMatch?.[1] !== undefined ? normalizeRole(roleMatch[1]) : null;
      const stripped = words(
        text
          .replace(ROLE_IN_NAME_RE, '')
          .replace(/\(\s*\)/gu, '')
          .replace(/\)\s*$/gu, '')
          .replace(/^([A-Z])\.([A-Z])/u, '$1. $2'),
      );
      if (stripped !== '' && !/\d/u.test(stripped) && !/^City of\b/iu.test(stripped)) {
        const candidate = holderName(stripped);
        if (candidate !== null && !BLOCKED_NAME_RE.test(stripped)) {
          pendingName = candidate.full;
          pendingRole = role;
          pendingSkipStaff = false;
        }
      }
    }
  }

  if (districtsSeen === 0 || rows.length === 0) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.holder?.full.toLowerCase() ?? ''}`,
      `${b.unit.name.toLowerCase()}|${b.holder?.full.toLowerCase() ?? ''}`,
    ),
  );
  return { rows, unread };
}

/** Reads the Virginia DCR 2025 SWCD Membership Directory PDF through the fetcher. */
export async function readVaDcrSwcdDirectors(
  ctx: RunContext,
  readPdf: PdfItemsReader = pdfItems,
): Promise<DirectoryRead> {
  const directory = VA_DCR_SWCD_DIRECTORS.key;
  const file = await fetchBody(ctx, VA_DCR_SWCD_PDF_URL, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'VA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  let pages: readonly (readonly PdfItem[])[];
  try {
    pages = await readPdf(file.bytes);
  } catch {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const parsed = parseVaDcrSwcdPages(pages, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: file.finalUrl };

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
