// Wisconsin CESA 4 regional school agency directory PDF reader (2026-2027 edition,
// November 23, 2026) and CMS4Schools Wisconsin school board HTML parser.
//
// CESA 4 layout:
// - One page per school district; takes district name from the page heading (NEVER from the
//   street/city address line, because e.g. Bangor's page prints a different place name in its
//   address line).
// - Locates the `School Board Members` heading and parses `Name - role` / `Name, role` / `Name`
//   lines for boards of 3 to 9 members (Wis. Stat. § 120.01).
// - Strictly excludes superintendents, district administrators, and non-member board secretaries.
// - Enforces Wisconsin's April 26, 2027 school board turnover hold (4th Monday in April,
//   Wis. Stat. § 120.06(4)) for unrefreshed pre-election 2026-2027 editions.
// - Strips all home addresses, phone numbers, and email addresses at parse time.
import { load } from 'cheerio';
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
  isTermEndBeyondReaderFloor,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type HolderName,
} from './types.ts';

export const SOURCE_IDS = ['wi-cesa4-school-directory'] as const;

export const WI_CESA4_DIRECTORY_URL =
  'https://files-backend.assets.thrillshare.com/documents/asset/uploaded_file/6151/Cesa4/1a679d03-5113-4e50-b101-613b538f65e3/CESA-4-Directory-2026-2027-Accessible.pdf';

export const WI_CESA4_EDITION_DATE = '2026-11-23';

/** Wisconsin school board members elected April 6, 2027 take office on the 4th Monday in April (2027-04-26). */
export const WI_SCHOOL_TURNOVER_HOLD_ON = '2027-04-26';

export const WI_CESA4_MIN_BOARD_SEATS = 3;
export const WI_CESA4_MAX_BOARD_SEATS = 9;

export const WI_CESA4_SCHOOL_DIRECTORY = {
  key: SOURCE_IDS[0],
  url: WI_CESA4_DIRECTORY_URL,
  editionDate: WI_CESA4_EDITION_DATE,
  turnoverHoldOn: WI_SCHOOL_TURNOVER_HOLD_ON,
} as const;

const NON_MEMBER_ROLE_RE =
  /\b(?:board\s+secretary|secretary\s+to\s+the\s+board|recording\s+secretary|executive\s+assistant|administrative\s+assistant|district\s+administrator|superintendent|business\s+manager|principal|counselor|director\s+of)\b/iu;

const VACANT_RE = /^(?:vacant|vacancy|open|tbd|to\s+be\s+determined|unfilled|none|n\/a|pending)$/iu;

const CONTACT_RE =
  /^(?:\d{1,6}\s+[A-Za-z]|p\.?o\.?\s*box|\(?\d{3}\)?[\s.-]\d{3}|\S+@\S+|https?:\/\/|www\.|phone|fax|email|website|address|street)/iu;

const SECTION_STOP_RE =
  /^(?:administration|administrators|district\s+office|district\s+staff|schools|elementary|middle\s+school|high\s+school|buildings|cesa\s+4|board\s+meetings?|contact\s+information)\b/iu;

function normalizeDistrictTitle(raw: string): string {
  let cleaned = words(
    raw
      .replace(/^school\s+district\s+of\s+(.+)$/iu, '$1 School District')
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .replace(/[,:;]+$/u, ''),
  );
  if (cleaned === '') return '';
  if (cleaned === cleaned.toUpperCase() && /[A-Z]{2}/u.test(cleaned)) {
    cleaned = normalizeCase(cleaned);
  }
  if (!/school\s+district$/iu.test(cleaned)) {
    cleaned = `${cleaned} School District`;
  }
  return cleaned;
}

function parseBoardRole(rawRole: string): {
  readonly role: string | null;
  readonly exclude: boolean;
} {
  const cleaned = words(rawRole.replace(/[,:;()]+/gu, ' '));
  if (cleaned === '') return { role: null, exclude: false };
  if (NON_MEMBER_ROLE_RE.test(cleaned)) return { role: null, exclude: true };
  if (/\bvice[\s-]*president\b/iu.test(cleaned)) return { role: 'Vice President', exclude: false };
  if (/\bpresident\b/iu.test(cleaned)) return { role: 'President', exclude: false };
  if (/\bclerk\b/iu.test(cleaned)) return { role: 'Clerk', exclude: false };
  if (/\btreasurer\b/iu.test(cleaned)) return { role: 'Treasurer', exclude: false };
  if (/\b(?:member|director|representative|at[\s-]*large)\b/iu.test(cleaned)) {
    return { role: null, exclude: false };
  }
  return { role: null, exclude: false };
}

function cleanSchoolMemberName(raw: string): HolderName | null {
  let text = words(
    raw.split(
      /\s+\d{1,6}\s+[A-Za-z]|\s+P\.?O\.?\s+Box|\s+\(?\d{3}\)?[\s.-]\d{3}|\s+\S+@\S+/iu,
    )[0] ?? '',
  )
    .replace(/^(?:Mr\.|Mrs\.|Ms\.|Dr\.|Hon\.)\s+/iu, '')
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/[,:;]+$/u, '')
    .trim();
  if (
    text === '' ||
    VACANT_RE.test(text) ||
    CONTACT_RE.test(text) ||
    /\d/u.test(text) ||
    /^wi\b|\bschool$/iu.test(text)
  ) {
    return null;
  }
  // Handle `Last, First` format used by CMS4Schools pages.
  if (text.includes(',')) {
    const parts = text
      .split(',')
      .map((p) => words(p))
      .filter((p) => p !== '');
    if (parts.length === 2 && parts[0] && parts[1]) {
      if (/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(parts[1])) {
        text = `${parts[0]} ${parts[1]}`;
      } else {
        text = `${parts[1]} ${parts[0]}`;
      }
    }
  }
  if (text === text.toUpperCase() && /[A-Z]{2}/u.test(text)) {
    text = normalizeCase(text);
  }
  if (/^wi\b|\bschool$/iu.test(text)) return null;
  const holder = cleanHolder(text) ?? holderName(text);
  if (holder === null || holder.first === null || holder.last === null) return null;
  if (VACANT_RE.test(holder.full)) return null;
  return holder;
}

export type Cesa4ParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly districtsParsed: number;
  readonly turnoverHoldActive: boolean;
  readonly unreadLines: readonly string[];
};

/**
 * Parses the CESA 4 2026-2027 regional school directory PDF pages (one page per district).
 * Supports school boards of 3 to 9 members, ignores district address lines when naming the
 * district, excludes non-member staff/secretaries, and enforces the April 26, 2027 turnover hold.
 */
export function parseWiCesa4DirectoryPages(
  pages: readonly (readonly PdfLine[])[],
  options: {
    readonly sourceUrl?: string;
    readonly readOn: string;
    readonly editionDate?: string;
  },
): Cesa4ParseResult {
  const sourceUrl = options.sourceUrl ?? WI_CESA4_DIRECTORY_URL;
  const editionDate = options.editionDate ?? WI_CESA4_EDITION_DATE;
  const readOn = options.readOn;

  // Pre-April 2027 edition stops on April 26, 2027 until a post-election edition is published.
  if (readOn >= WI_SCHOOL_TURNOVER_HOLD_ON && editionDate < WI_SCHOOL_TURNOVER_HOLD_ON) {
    return { rows: [], districtsParsed: 0, turnoverHoldActive: true, unreadLines: [] };
  }

  const allRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  let districtsParsed = 0;

  for (const page of pages) {
    const lines = page.map((l) => words(l.map((it) => it.str).join(' '))).filter((l) => l !== '');
    if (lines.length === 0) continue;

    // Identify the school district heading from the top lines of the page (never from address lines).
    let districtName: string | null = null;
    for (const line of lines.slice(0, 8)) {
      if (CONTACT_RE.test(line)) continue;
      if (/^cesa\s*4\b|directory|table\s+of\s+contents|page\s+\d/iu.test(line)) continue;
      if (/\bschool\s+district\b/iu.test(line)) {
        districtName = normalizeDistrictTitle(line);
        break;
      }
    }
    if (districtName === null) continue;

    const boardIdx = lines.findIndex((l) => /^school\s+board\s+members?\b/iu.test(l));
    if (boardIdx < 0) continue;

    const districtRows: DirectoryRow[] = [];
    const seenNames = new Set<string>();

    for (const line of lines.slice(boardIdx + 1)) {
      if (SECTION_STOP_RE.test(line)) break;
      if (CONTACT_RE.test(line)) continue;
      if (VACANT_RE.test(line)) continue;

      let rawName = line;
      let rawRole = '';
      // Require whitespace around a dash (or a known board role after the dash) so hyphenated
      // double surnames like `Smith-Jones` stay intact instead of splitting on the hyphen.
      const dashSplit = /^(.+?)\s+[-–—]\s+(.+)$/u.exec(line);
      if (dashSplit?.[1] && dashSplit[2]) {
        rawName = words(dashSplit[1]);
        rawRole = words(dashSplit[2]);
      } else {
        const commaSplit = /^([^,]{3,50}),\s*(.+)$/u.exec(line);
        if (
          commaSplit?.[1] &&
          commaSplit[2] &&
          /\b(?:president|vice|clerk|treasurer|member|director|secretary|superintendent|administrator)\b/iu.test(
            commaSplit[2],
          )
        ) {
          rawName = words(commaSplit[1]);
          rawRole = words(commaSplit[2]);
        }
      }

      if (NON_MEMBER_ROLE_RE.test(line)) continue;
      const roleParsed = parseBoardRole(rawRole);
      if (roleParsed.exclude) continue;

      const holder = cleanSchoolMemberName(rawName);
      if (holder === null) {
        unreadLines.push(`${districtName}: ${line}`);
        continue;
      }
      const key = holder.full.toLowerCase();
      if (seenNames.has(key)) continue;

      const row = directoryRow({
        directory: WI_CESA4_SCHOOL_DIRECTORY.key,
        unit: { state: 'WI', name: districtName, kind: 'school_district', county: null },
        officeTitle: 'Board Member',
        bodyName: 'School Board',
        role: roleParsed.role,
        holder,
        selection: 'elected',
        asOf: editionDate,
        sourceUrl,
        quote: words(
          `CESA 4 Directory | ${districtName} | School Board Member${roleParsed.role ? ` (${roleParsed.role})` : ''} | ${holder.full}`,
        ),
        readOn,
      });
      if (rowCarriesContact(row)) continue;
      seenNames.add(key);
      districtRows.push(row);
    }

    // Wisconsin school boards have 3 to 9 members (Wis. Stat. § 120.01); reject overfull or tiny noise.
    if (
      districtRows.length >= WI_CESA4_MIN_BOARD_SEATS &&
      districtRows.length <= WI_CESA4_MAX_BOARD_SEATS
    ) {
      districtsParsed += 1;
      allRows.push(...districtRows);
    }
  }

  return {
    rows: allRows,
    districtsParsed,
    turnoverHoldActive: false,
    unreadLines: withoutContact(unreadLines),
  };
}

/**
 * Parses a Wisconsin CMS4Schools school board page (`Last, First`, role, optional term end year)
 * such as Beaver Dam, Hustisford, North Fond du Lac, and Shiocton, skipping `TBD`/vacant seats
 * and non-member staff and enforcing the April 26, 2027 turnover hold for undated/pre-2027 seats.
 */
export function parseWiCms4SchoolsBoardHtml(
  html: string,
  options: {
    readonly directory: string;
    readonly districtName: string;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): { readonly rows: readonly DirectoryRow[]; readonly vacantCount: number } {
  const $ = load(html);
  $('nav, header, footer, aside, script, style').remove();

  const rows: DirectoryRow[] = [];
  const seenNames = new Set<string>();
  let vacantCount = 0;

  const district = normalizeDistrictTitle(options.districtName);

  const handleEntry = (rawName: string, rawRole: string, rawTerm: string) => {
    const combined = words(`${rawName} ${rawRole}`);
    if (NON_MEMBER_ROLE_RE.test(combined)) return;
    if (VACANT_RE.test(words(rawName))) {
      vacantCount += 1;
      return;
    }

    const roleParsed = parseBoardRole(rawRole);
    if (roleParsed.exclude) return;

    const termMatch = /\b(20\d{2})\b/u.exec(rawTerm) ?? /\b(20\d{2})\b/u.exec(rawRole);
    const termEnd = termMatch?.[1] ?? null;
    if (termEnd !== null && isTermEndBeyondReaderFloor(`${termEnd}-04-26`, options.readOn)) return;
    if (termEnd === null && options.readOn >= WI_SCHOOL_TURNOVER_HOLD_ON) return;

    const holder = cleanSchoolMemberName(rawName);
    if (holder === null) return;
    const key = holder.full.toLowerCase();
    if (seenNames.has(key)) return;

    const row = directoryRow({
      directory: options.directory,
      unit: { state: 'WI', name: district, kind: 'school_district', county: null },
      officeTitle: 'Board Member',
      bodyName: 'School Board',
      role: roleParsed.role,
      holder,
      selection: 'elected',
      termEnd,
      sourceUrl: options.sourceUrl,
      quote: words(
        `${district} | School Board${roleParsed.role ? ` (${roleParsed.role})` : ''} | ${holder.full}${termEnd ? ` | term ends ${termEnd}` : ''}`,
      ),
      readOn: options.readOn,
    });
    if (rowCarriesContact(row)) return;
    seenNames.add(key);
    rows.push(row);
  };

  $('table tr').each((_idx, tr) => {
    const cells = $(tr)
      .children('td,th')
      .toArray()
      .map((c) => words($(c).text()));
    if (cells.length < 2) return;
    const c0 = cells[0] ?? '';
    const c1 = cells[1] ?? '';
    const c2 = cells[2] ?? '';
    if (/^(?:name|member|board\s+member)$/iu.test(c0)) return;
    handleEntry(c0, c1, c2);
  });

  if (rows.length > WI_CESA4_MAX_BOARD_SEATS) {
    return { rows: [], vacantCount };
  }

  return { rows, vacantCount };
}

/** Networked reader for the CESA 4 regional school agency directory PDF. */
export async function readWiCesa4SchoolDirectory(ctx: RunContext): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  const directory = WI_CESA4_SCHOOL_DIRECTORY.key;

  if (readOn >= WI_SCHOOL_TURNOVER_HOLD_ON) {
    return { kind: 'deferred', directory };
  }

  const fetched = await streamTransient(ctx, WI_CESA4_DIRECTORY_URL, 'WI', 20_000_000);
  if (fetched.kind !== 'ok') return readFailure(directory, fetched);
  if (!isPdfBytes(fetched.bytes)) {
    return { kind: 'format', directory, url: fetched.finalUrl };
  }

  const pages = await pdfPageLines(fetched.bytes);
  const parsed = parseWiCesa4DirectoryPages(pages, {
    sourceUrl: fetched.finalUrl,
    readOn,
    editionDate: WI_CESA4_EDITION_DATE,
  });

  return finalizeDirectoryRead(directory, fetched.finalUrl, parsed.rows, 1, parsed.unreadLines);
}
