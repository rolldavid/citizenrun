// Florida sitting county commissioners and consolidated councilmembers, plus official county
// websites, meeting schedules and districting methods, from the Florida Association of Counties
// 2026 County Directory PDF (`www.fl-counties.com/wp-content/uploads/2026/02/County-Directory-Feb-24.pdf`).
//
// Each county's overview page prints the county heading, official website, meeting schedule,
// districting method, and a multi-column grid of sitting commissioners or councilmembers.
// Street addresses, phone numbers, fax numbers, social handles, and email addresses are dropped
// at parse and every output row passes `cleanRows`.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['fl-fac-commissioners'] as const;

export const FL_FAC_PDF_URL =
  'https://www.fl-counties.com/wp-content/uploads/2026/02/County-Directory-Feb-24.pdf';
export const FL_FAC_AS_OF = '2026-02-24';
// Second Tuesday following the November 3, 2026 general election (Fla. Stat. § 100.041(2)(a)).
export const FL_FAC_2026_TURNOVER = '2026-11-17';
// Volusia County Council charter handover (first Tuesday in January 2027).
export const FL_FAC_VOLUSIA_2026_TURNOVER = '2027-01-05';
// Second Tuesday following the November 7, 2028 general election (Fla. Stat. § 100.041(2)(a)).
const FL_FAC_2028_TURNOVER = '2028-11-21';
// Charter counties whose odd-numbered single-member districts were on the November 2026 ballot
// rather than following the Fla. Stat. § 100.041(2)(a) odd-district presidential-year cycle.
const FL_INVERTED_CHARTER_COUNTIES = new Set(['Orange County', 'Hillsborough County']);
export const FL_COUNTY_COUNT = 67;

// Returns true when a commissioner or county mayor seat from the 2026-02-24 directory remains
// legally current on `day`. Under Fla. Stat. § 100.041(2)(a) and Miami-Dade Home Rule Charter
// s. 3.01(A), even-numbered commission districts turned over on 2026-11-17 while odd-numbered
// districts elected in 2024 serve until 2028-11-21. At-large, unnumbered, non-Miami-Dade mayor,
// and inverted-charter seats fail closed on and after 2026-11-17. Volusia County Council turns
// over on 2027-01-05, so its prior names remain current before that date. Duval County
// (consolidated Jacksonville) elects on an odd-year municipal cycle (2023 -> July 1, 2027).
export function flFacSeatCurrent(
  countyName: string,
  officeTitle: string | null,
  seat: string | null,
  day: string,
): boolean {
  if (day < FL_FAC_2026_TURNOVER) return true;
  if (countyName === 'Volusia County' && day < FL_FAC_VOLUSIA_2026_TURNOVER) return true;
  if (countyName === 'Duval County') return day < '2027-07-01';
  if (day >= FL_FAC_2028_TURNOVER) return false;
  if (FL_INVERTED_CHARTER_COUNTIES.has(countyName)) return false;
  if (officeTitle === 'Mayor') return countyName === 'Miami-Dade County';
  if (seat === null) return false;
  const match = /^(?:District|Dist\.?)\s+(\d+)$/iu.exec(seat.trim());
  if (!match?.[1]) return false;
  const districtNumber = Number(match[1]);
  return districtNumber >= 1 && districtNumber % 2 === 1;
}

export const FL_FAC_COMMISSIONERS: DirectorySource = {
  key: 'fl-fac-commissioners',
  state: 'FL',
  name: 'Florida Association of Counties 2026 County Directory (County Commissioners & Websites)',
  publisher: 'Florida Association of Counties',
  url: FL_FAC_PDF_URL,
  hosts: ['www.fl-counties.com'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'selection',
    'electedFrom',
    'meetingSchedule',
    'unitSite',
    'asOf',
  ],
  notes:
    '2026 Florida Association of Counties Directory PDF covering all 67 Florida counties: sitting county commissioners/councilmembers with seats, county districting methods, regular meeting schedules, and official county websites. Street addresses, phone/fax numbers, social handles and emails are dropped at parse.',
};

const MAX_PDF_BYTES = 160_000_000;
const SAME_LINE_PT = 3.5;
const COLUMN_GAP_PT = 36;
const FOOTER_Y_MAX = 25;

const IsoDateSchema = z.iso.date();

const COUNTY_HEADING_RE = /^([A-Z][A-Za-z.' -]{1,35}) County$/u;
const SECTION_HEADING_RE = /^(COMMISSIONERS|COUNCILMEMBERS|COUNTY COUNCIL)$/iu;
const SEAT_OR_ROLE_RE =
  /^(?:District\s+\d+[A-Za-z]?|Dist\.?\s*\d+|At[- ]Large(?:\s+(?:Seat|Group|District)?\s*[A-Za-z0-9]+)?|Countywide(?:\s+Seat\s*\d+)?|Group\s+\d+|Seat\s+\d+|Zone\s+\d+|Mayor|County\s+Mayor|Chair(?:man|woman|person)?|Vice[- ]?Chair(?:man|woman|person)?)(?:\s*[-–/]\s*(?:Chair(?:man|woman|person)?|Vice[- ]?Chair(?:man|woman|person)?|At[- ]Large|District\s+\d+))?$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|tbd|unknown|open|unfilled|interim|acting|pending|none|n\/a|commissioner|council|county|population|website|contact|meets|districting|directory|social|florida)\b/iu;
const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'fl-counties.com',
  'flcounties.com',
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
    .filter((it) => it.y > FOOTER_Y_MAX && words(it.str) !== '')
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

function isOfficialCountySite(url: string | null): string | null {
  if (url === null) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    for (const blocked of BLOCKED_SITE_HOSTS) {
      if (host === blocked || host.endsWith(`.${blocked}`)) return null;
    }
    return `https://${host}/`;
  } catch {
    return null;
  }
}

function parseSeatAndRole(raw: string): {
  readonly seat: string | null;
  readonly role: string | null;
  readonly isMayor: boolean;
} {
  const text = words(raw);
  if (/^(?:County\s+)?Mayor$/iu.test(text)) {
    return { seat: null, role: null, isMayor: true };
  }
  const roleMatch = /\b(Vice[- ]?Chair(?:man|woman|person)?|Chair(?:man|woman|person)?)\b/iu.exec(
    text,
  );
  const role = roleMatch?.[1] ?? null;
  const seatOnly = words(
    text
      .replace(/\b(?:Vice[- ]?Chair(?:man|woman|person)?|Chair(?:man|woman|person)?)\b/iu, '')
      .replace(/^[,/\-–\s]+|[,/\-–\s]+$/gu, ''),
  );
  return { seat: seatOnly === '' ? null : seatOnly, role, isMayor: false };
}

/** Clusters items below the commissioners heading into vertical columns by x-coordinate. */
function clusterColumns(items: readonly PdfItem[]): PdfItem[][] {
  const sortedByX = [...items].sort((a, b) => a.x - b.x || b.y - a.y);
  const columns: { anchorX: number; items: PdfItem[] }[] = [];
  for (const item of sortedByX) {
    const col = columns.find((c) => Math.abs(c.anchorX - item.x) <= COLUMN_GAP_PT);
    if (col === undefined) {
      columns.push({ anchorX: item.x, items: [item] });
    } else {
      col.items.push(item);
    }
  }
  return columns.map((c) => c.items);
}

/** Extracts commissioner/councilmember cards from one vertical column of PDF text items. */
function parseColumnCards(colItems: readonly PdfItem[]): {
  readonly cards: readonly { readonly name: string; readonly seatLine: string }[];
  readonly unread: readonly string[];
} {
  const lines = groupLines(colItems);
  const cards: { name: string; seatLine: string }[] = [];
  const unread: string[] = [];
  let nameBuffer: string[] = [];

  for (const line of lines) {
    const text = line.text;
    if (
      text === '' ||
      text.includes('@') ||
      /\S+#\S+\.(?:gov|org|us|com|net)\b/iu.test(text) ||
      /^https?:\/\//iu.test(text)
    ) {
      nameBuffer = [];
      continue;
    }
    if (/^\(\d{3}\)|\d{3}[.-]\d{3}[.-]\d{4}|^PO\s+Box\b/iu.test(text)) {
      nameBuffer = [];
      continue;
    }
    if (SEAT_OR_ROLE_RE.test(text)) {
      const candidateName = words(nameBuffer.join(' '));
      nameBuffer = [];
      if (candidateName !== '' && !/^(?:vacant|vacancy|open|tbd)$/iu.test(candidateName)) {
        cards.push({ name: candidateName, seatLine: text });
      }
      continue;
    }
    if (nameBuffer.length < 3) {
      nameBuffer.push(text);
    } else {
      unread.push(nameBuffer.join(' '));
      nameBuffer = [text];
    }
  }
  return { cards, unread };
}

/**
 * Parses all pages of the Florida Association of Counties 2026 County Directory PDF into
 * sitting county commissioner/councilmember rows and county official-website/fact rows.
 * Returns null if no Florida county overview pages are found or `readOn` is invalid.
 */
export function parseFlFacDirectoryPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenCountySite = new Set<string>();
  const seenHolders = new Set<string>();
  let overviewPages = 0;

  for (const page of pages) {
    const allLines = groupLines(page);
    if (allLines.length === 0) continue;

    // County overview pages always have a county heading near top, POPULATION:, and WEBSITE:
    const hasPop = allLines.some((l) => /^POPULATION:/iu.test(l.text));
    const hasWebsite = allLines.some((l) => /^WEBSITE:/iu.test(l.text));
    if (!hasPop || !hasWebsite) continue;

    const countyLine = allLines.find((l) => l.y >= 650 && COUNTY_HEADING_RE.test(l.text));
    if (countyLine === undefined) continue;
    const countyName = countyLine.text;

    const sectionLine = allLines.find((l) => SECTION_HEADING_RE.test(l.text));
    if (sectionLine === undefined) continue;
    overviewPages++;

    const isCouncil = /COUNCIL/iu.test(sectionLine.text);
    const bodyName = isCouncil ? 'County Council' : 'Board of County Commissioners';
    const defaultOfficeTitle = isCouncil ? 'County Council' : 'County Commissioner';

    // Extract metadata strictly from header lines above the section heading
    const headerLines = allLines.filter((l) => l.y > sectionLine.y && l.y < countyLine.y);
    let unitSite: string | null = null;
    let electedFrom: string | null = null;
    let meetingSchedule: string | null = null;

    for (let i = 0; i < headerLines.length; i++) {
      const text = headerLines[i]?.text ?? '';
      const webMatch = /^WEBSITE:\s*(\S+)/iu.exec(text);
      if (webMatch?.[1] !== undefined) {
        unitSite = isOfficialCountySite(officialUrl(webMatch[1]));
      }
      const distMatch = /^COUNTY DISTRICTING:\s*(.+)$/iu.exec(text);
      if (distMatch?.[1] !== undefined) {
        const val = words(distMatch[1]);
        if (val !== '') electedFrom = val;
      }
      const meetsMatch = /^(?:COMMISSION|COUNCIL)\s+MEETS:\s*(.*)$/iu.exec(text);
      if (meetsMatch !== null) {
        const parts: string[] = [];
        if (words(meetsMatch[1] ?? '') !== '') parts.push(words(meetsMatch[1] ?? ''));
        const nextLine = headerLines[i + 1]?.text ?? '';
        if (
          nextLine !== '' &&
          !/^(?:COUNTY DISTRICTING|WEBSITE|SOCIAL|POPULATION|COMMISSION|COUNCIL)/iu.test(nextLine)
        ) {
          parts.push(nextLine);
        }
        const combined = words(parts.join(' '));
        if (combined !== '' && !/@/u.test(combined.replace(/@\s*\d/gu, 'at '))) {
          meetingSchedule = combined.replace(/\s*@\s*/gu, ' at ');
        }
      }
    }

    const countyKey = countyName.toLowerCase();
    if (unitSite !== null && !seenCountySite.has(countyKey)) {
      seenCountySite.add(countyKey);
      rows.push(
        directoryRow({
          directory: FL_FAC_COMMISSIONERS.key,
          unit: { state: 'FL', name: countyName, kind: 'county', county: null },
          bodyName,
          electedFrom,
          meetingSchedule,
          unitSite,
          sourceUrl: source.sourceUrl,
          quote: words(
            `${countyName} | ${bodyName}${electedFrom ? ` | ${electedFrom}` : ''} | ${unitSite}`,
          ),
          asOf: FL_FAC_AS_OF,
          readOn: source.readOn,
        }),
      );
    }

    // Parse sitting commissioners/councilmembers strictly below the section heading
    const gridItems = page.filter(
      (it) => it.y < sectionLine.y - 4 && it.y > FOOTER_Y_MAX && words(it.str) !== '',
    );
    const columns = clusterColumns(gridItems);
    for (const col of columns) {
      const parsedCol = parseColumnCards(col);
      for (const u of parsedCol.unread) unread.push(`${countyName}: ${u}`);
      for (const card of parsedCol.cards) {
        if (BLOCKED_NAME_RE.test(card.name)) {
          unread.push(`${countyName} | ${card.seatLine} | ${card.name}`);
          continue;
        }
        const holder = holderName(card.name);
        if (holder === null || hasUnsafeComma(card.name, holder)) {
          unread.push(`${countyName} | ${card.seatLine} | ${card.name}`);
          continue;
        }
        const { seat, role, isMayor } = parseSeatAndRole(card.seatLine);
        const officeTitle = isMayor ? 'Mayor' : defaultOfficeTitle;
        if (!flFacSeatCurrent(countyName, officeTitle, seat, source.readOn)) continue;
        const holderKey = `${countyKey}|${officeTitle}|${seat ?? ''}|${holder.full.toLowerCase()}`;
        if (seenHolders.has(holderKey)) continue;
        seenHolders.add(holderKey);

        rows.push(
          directoryRow({
            directory: FL_FAC_COMMISSIONERS.key,
            unit: { state: 'FL', name: countyName, kind: 'county', county: null },
            officeTitle,
            bodyName: isMayor ? null : bodyName,
            seat,
            holder,
            role,
            selection: 'elected',
            electedFrom: isMayor ? null : electedFrom,
            sourceUrl: source.sourceUrl,
            quote: `${countyName} | ${officeTitle}${seat ? ` | ${seat}` : ''} | ${holder.full}`,
            asOf: FL_FAC_AS_OF,
            readOn: source.readOn,
          }),
        );
      }
    }
  }

  if (overviewPages === 0 || rows.length === 0) return null;

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.officeTitle ?? ''}|${a.seat ?? ''}|${a.holder?.full.toLowerCase() ?? ''}`,
      `${b.unit.name.toLowerCase()}|${b.officeTitle ?? ''}|${b.seat ?? ''}|${b.holder?.full.toLowerCase() ?? ''}`,
    ),
  );
  return { rows, unread };
}

async function fetchFacPdf(ctx: RunContext, url: string): Promise<Uint8Array | FetchFailure> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'FL',
      transientStream: true,
      maxBytes: MAX_PDF_BYTES,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || total + chunk.length > MAX_PDF_BYTES) return 'abort';
        chunks.push(chunk);
        total += chunk.length;
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return failureOf(url, result);
  if (result.aborted || result.status !== 200) return { kind: 'fetch_error', url };
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

/** Reads the Florida Association of Counties 2026 County Directory PDF through the fetcher. */
export async function readFlFacCommissioners(
  ctx: RunContext,
  readPdf: PdfItemsReader = pdfItems,
): Promise<DirectoryRead> {
  const directory = FL_FAC_COMMISSIONERS.key;
  const file = await fetchFacPdf(ctx, FL_FAC_PDF_URL);
  if (!(file instanceof Uint8Array)) return readFailure(directory, file);

  let pages: readonly (readonly PdfItem[])[];
  try {
    pages = await readPdf(file);
  } catch {
    return { kind: 'format', directory, url: FL_FAC_PDF_URL };
  }

  const parsed = parseFlFacDirectoryPages(pages, {
    sourceUrl: FL_FAC_PDF_URL,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: FL_FAC_PDF_URL };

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
