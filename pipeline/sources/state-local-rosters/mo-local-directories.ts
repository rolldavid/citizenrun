// Reusable Missouri county and regional local elected-officials directory reader driven by
// `data/county-local-directories.yaml` (`shape: 'mo_local_book'`).
//
// Covers:
// 1. Missouri township county directories (RSMo 65.110: 1 Trustee and Treasurer, 1 Clerk, and
//    2 Board Members per township): Bates, Texas, Vernon, Daviess (+ Special Road Districts),
//    and Barton (in-memory DOCX XML reader).
// 2. Regional municipal directories (Boonslick, Meramec, Southeast Missouri, South Central Ozark):
//    emits ONLY printed elected offices (Mayor, Chairman, Alderman, Council Member, Trustee) and
//    strictly excludes appointed staff (Clerks, City Administrators/Managers, Attorneys, Chiefs).
// 3. County school board, special district, and municipal directories: Jackson County school boards,
//    Polk County special road districts, Pettis County active multi-year district seats, Audrain,
//    Andrew, Ralls, and Carroll counties.
//
// Enforces zero-PII streaming (`rowCarriesContact` + `withoutContact`), RSMo 65.110 township seat
// caps, per-row term-end filtering, and the statutory April 6, 2027 municipal turnover guard.
import { inflateRawSync } from 'node:zlib';
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  pdfPageLines,
  rangeX,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  directoryRow,
  holderName,
  officialUrl,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
  isTermEndBeyondReaderFloor,
} from './types.ts';

/** Next Missouri general municipal election date (1st Tuesday after 1st Monday in April, RSMo 115.121). */
export const MO_APRIL_2027_ELECTION = '2027-04-06';

/** Statutory RSMo 65.110 seat limits per Missouri organized township. */
export const MO_TOWNSHIP_MAX_TRUSTEES = 1;
export const MO_TOWNSHIP_MAX_CLERKS = 1;
export const MO_TOWNSHIP_MAX_BOARD_MEMBERS = 2;

const MO_APRIL_ELECTION_BY_YEAR: Readonly<Record<string, string>> = {
  '2025': '2025-04-08',
  '2026': '2026-04-07',
  '2027': '2027-04-06',
  '2028': '2028-04-04',
  '2029': '2029-04-03',
  '2030': '2030-04-02',
  '2031': '2031-04-08',
  '2032': '2032-04-06',
};

const MO_VACANT_RE =
  /^(?:vacant|vacancy|open(?:\s+position.*)?|none|n\/a|tbd|unfilled|pending|\?+|no\s+one|mailings?)$/iu;

const MO_STAFF_TITLE_RE =
  /\b(?:clerk|city\s+administrator|administrator|city\s+manager|manager|attorney|prosecutor|police\s+chief|fire\s+chief|chief|marshal|superintendent|public\s+works|floodplain|planning|community\s+development|economic\s+developer|water\s+district\s+clerk|treasurer\/finance|finance\s+director|director\s+of\s+operations|collector|staff|contact|deputy)\b/iu;

function moAprilIso(year: string): string {
  return MO_APRIL_ELECTION_BY_YEAR[year] ?? `${year}-04-06`;
}

function parseUsDate(raw: string): string | null {
  const m = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(raw);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

function cleanMoPerson(raw: string): HolderName | null {
  let text = words(
    raw
      .replace(/\[email\s*protected\]/giu, ' ')
      .replace(/[“”"]/gu, ' ')
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .replace(/^(?:Mr\.|Mrs\.|Ms\.|Dr\.|Hon\.|Honorable)\s+/iu, '')
      .replace(
        /\s*[-–—]\s*(?:PRES(?:IDENT)?|VICE\s*PRES(?:IDENT)?|VP|SEC(?:RETARY)?|TREAS(?:URER)?)\s*$/iu,
        '',
      )
      .replace(/,\s*(?:President|Vice\s*President|Chair(?:man|person)?|Mayor|Pro-?Tem)\s*$/iu, '')
      .replace(/[,:;]+$/u, ''),
  );
  if (text === '' || MO_VACANT_RE.test(text)) return null;
  if (/\d|@|https?:\/\/|www\./iu.test(text)) return null;
  // Normalize ALL CAPS names while keeping mixed-case names intact
  if (text === text.toUpperCase() && /[A-Z]{2}/u.test(text)) {
    text = normalizeCase(text);
  }
  const holder = cleanHolder(text) ?? holderName(text);
  if (holder === null || holder.first === null || holder.last === null) return null;
  return holder;
}

function makeMoRow(opts: {
  readonly directory: string;
  readonly county: string | null;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName?: string | null;
  readonly seat?: string | null;
  readonly role?: string | null;
  readonly holder: HolderName;
  readonly termStart?: string | null;
  readonly termEnd?: string | null;
  readonly asOf?: string | null;
  readonly readOn: string;
  readonly sourceUrl: string;
}): DirectoryRow | null {
  if (isTermEndBeyondReaderFloor(opts.termEnd ?? null, opts.readOn)) {
    return null;
  }
  const unitLabel =
    opts.unitKind === 'township'
      ? `${opts.unitName} Township`
      : opts.unitKind === 'village'
        ? `Village of ${opts.unitName}`
        : opts.unitKind === 'city'
          ? `City of ${opts.unitName}`
          : opts.unitName;
  const quoteParts = [unitLabel, opts.officeTitle, opts.holder.full];
  if (opts.seat) quoteParts.push(opts.seat);
  if (opts.termEnd) quoteParts.push(`Term ends ${opts.termEnd}`);
  const row = directoryRow({
    directory: opts.directory,
    unit: { state: 'MO', kind: opts.unitKind, county: opts.county, name: opts.unitName },
    officeTitle: opts.officeTitle,
    bodyName: opts.bodyName ?? null,
    seat: opts.seat ?? null,
    role: opts.role ?? null,
    holder: opts.holder,
    termStart: opts.termStart ?? null,
    termEnd: opts.termEnd ?? null,
    asOf: opts.asOf ?? null,
    readOn: opts.readOn,
    sourceUrl: opts.sourceUrl,
    quote: words(quoteParts.join(' | ')),
  });
  if (rowCarriesContact(row) || withoutContact([row.quote]).length !== 1) return null;
  return row;
}

/**
 * Deduplicates Missouri rows, removes any row carrying contact PII, and enforces RSMo 65.110
 * township seat caps (max 1 Trustee and Treasurer, 1 Clerk, 2 Board Members per township).
 */
export function finalizeMoRows(rows: readonly DirectoryRow[]): DirectoryRow[] {
  const deduped: DirectoryRow[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (rowCarriesContact(row) || withoutContact([row.quote]).length !== 1) continue;
    const key = [
      row.unit.county?.toLowerCase() ?? '',
      row.unit.kind ?? '',
      row.unit.name.toLowerCase(),
      row.officeTitle?.toLowerCase() ?? '',
      row.seat?.toLowerCase() ?? '',
      row.holder?.full.toLowerCase() ?? '',
    ].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(row);
  }

  // Enforce RSMo 65.110 per-township seat caps
  const counts = new Map<string, number>();
  for (const row of deduped) {
    if (row.unit.kind !== 'township') continue;
    const bucket = `${row.unit.county ?? ''}|${row.unit.name}|${row.officeTitle ?? ''}`;
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
  }

  return deduped.filter((row) => {
    if (row.unit.kind !== 'township') return true;
    const bucket = `${row.unit.county ?? ''}|${row.unit.name}|${row.officeTitle ?? ''}`;
    const n = counts.get(bucket) ?? 0;
    if (row.officeTitle === 'Trustee and Treasurer') return n <= MO_TOWNSHIP_MAX_TRUSTEES;
    if (row.officeTitle === 'Clerk') return n <= MO_TOWNSHIP_MAX_CLERKS;
    if (row.officeTitle === 'Board Member') return n <= MO_TOWNSHIP_MAX_BOARD_MEMBERS;
    return true;
  });
}

function isHeldByMoTurnover(readOn: string, editionDate: string | null): boolean {
  return (
    readOn >= MO_APRIL_2027_ELECTION &&
    (editionDate === null || editionDate < MO_APRIL_2027_ELECTION)
  );
}

// ============================================================================
// Pure-Node in-memory DOCX reader (ZIP central directory + inflateRawSync)
// ============================================================================

/** Extracts paragraph text lines from a `.docx` buffer completely in memory (zero disk writes). */
export function extractDocxParagraphs(bytes: Buffer): string[] {
  // Locate End of Central Directory record (signature 0x06054b50)
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i -= 1) {
    if (bytes.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return [];
  const cdCount = bytes.readUInt16LE(eocd + 10);
  const cdOffset = bytes.readUInt32LE(eocd + 16);

  let pos = cdOffset;
  let xmlContent: string | null = null;
  for (let i = 0; i < cdCount && pos + 46 <= bytes.length; i += 1) {
    if (bytes.readUInt32LE(pos) !== 0x02014b50) break;
    const method = bytes.readUInt16LE(pos + 10);
    const compSize = bytes.readUInt32LE(pos + 20);
    const nameLen = bytes.readUInt16LE(pos + 28);
    const extraLen = bytes.readUInt16LE(pos + 30);
    const commentLen = bytes.readUInt16LE(pos + 32);
    const localHeaderOffset = bytes.readUInt32LE(pos + 42);
    const name = bytes.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (name !== 'word/document.xml') continue;
    if (localHeaderOffset + 30 > bytes.length) break;
    const localNameLen = bytes.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = bytes.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const rawSlice = bytes.subarray(dataStart, dataStart + compSize);
    const inflated = method === 0 ? rawSlice : method === 8 ? inflateRawSync(rawSlice) : null;
    if (inflated !== null) {
      xmlContent = inflated.toString('utf8');
    }
    break;
  }

  if (xmlContent === null) return [];
  const $ = load(xmlContent, { xmlMode: true });
  const paragraphs: string[] = [];
  $('w\\:p').each((_, p) => {
    const parts: string[] = [];
    $(p)
      .find('w\\:t, w\\:tab')
      .each((__, node) => {
        if (node.tagName === 'w:tab') {
          parts.push('\t');
        } else {
          parts.push($(node).text());
        }
      });
    const text = parts.join('').replace(/\r/gu, '').trim();
    if (text !== '') paragraphs.push(text);
  });
  return paragraphs;
}

// ============================================================================
// 1. BATES COUNTY — Township Officials PDF
// ============================================================================

const BATES_TOWNSHIP_SKIP = new Set(['BATES COUNTY', 'ENTITY', '2025-2027', 'CLS', 'SHS']);

/**
 * Parses Bates County `TOWNSHIP-OFFICIALS-1.pdf` (24 townships, 2025-2027 term).
 * Reads only Entity, Title, and Name columns (`x < 255`); skips Bates County commissioners,
 * consolidated road units (`CLS`, `SHS`), `Open Position` placeholders, and all PII columns.
 */
export function parseMoBatesTownshipsPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'mo-bates-townships-directory',
  asOf: string | null = '2026-06-03',
): DirectoryRow[] {
  if (isHeldByMoTurnover(readOn, asOf)) return [];
  const rows: DirectoryRow[] = [];

  for (const page of pages) {
    for (const line of page) {
      const entityCol = rangeX(line, 5, 72).toUpperCase();
      const titleCol = rangeX(line, 90, 164).toUpperCase();
      const nameCol = rangeX(line, 164, 255);

      if (entityCol === '' || BATES_TOWNSHIP_SKIP.has(entityCol)) continue;
      if (titleCol === '' || /MAILING|CORRESPONDENCE|TITLE/iu.test(titleCol)) continue;
      if (nameCol === '' || MO_VACANT_RE.test(nameCol)) continue;

      let officeTitle = '';
      let bodyName: string | null = null;
      let role: string | null = null;
      if (/^TRUSTEE|^TREASURER$/iu.test(titleCol)) {
        officeTitle = 'Trustee and Treasurer';
      } else if (/^CLERK$/iu.test(titleCol)) {
        officeTitle = 'Clerk';
      } else if (/^BOARD\s+MEMBER/iu.test(titleCol)) {
        officeTitle = 'Board Member';
        bodyName = 'Township Board';
        if (/PRESIDENT/iu.test(titleCol)) role = 'President';
      } else {
        continue;
      }

      const holder = cleanMoPerson(nameCol);
      if (holder === null) continue;

      const twpName = entityCol === 'MT PLEASANT' ? 'Mount Pleasant' : normalizeCase(entityCol);
      const row = makeMoRow({
        directory,
        county: 'Bates',
        unitName: twpName,
        unitKind: 'township',
        officeTitle,
        bodyName,
        role,
        holder,
        termEnd: MO_APRIL_2027_ELECTION,
        asOf,
        readOn,
        sourceUrl,
      });
      if (row !== null) rows.push(row);
    }
  }

  return finalizeMoRows(rows);
}

// ============================================================================
// 2. TEXAS COUNTY — Township Officials PDF
// ============================================================================

/**
 * Parses Texas County `2026-T.C.-TOWNSHIP-OFFICIALS-Publish-Copy.pdf` (17 townships).
 * Maps printed `TREASURER` -> `Trustee and Treasurer` (RSMo 65.110), `CLERK` -> `Clerk`, and
 * `BOARD PRESIDENT` / `BOARD MEMBER` -> `Board Member`. Reads only `x < 250` (zero PII).
 */
export function parseMoTexasTownshipsPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'mo-texas-townships-directory',
  asOf: string | null = '2026',
): DirectoryRow[] {
  if (isHeldByMoTurnover(readOn, asOf)) return [];
  const rows: DirectoryRow[] = [];
  let currentTownship = '';

  for (const page of pages) {
    for (const line of page) {
      const full = words(line.map((it) => it.str).join(' '));
      const twpMatch = /^([A-Z][A-Z .'-]+?)\s+TOWNSHIP$/u.exec(full);
      if (twpMatch?.[1] && !/TEXAS\s+COUNTY/u.test(full)) {
        currentTownship = normalizeCase(twpMatch[1]);
        continue;
      }
      if (currentTownship === '') continue;

      const roleCol = rangeX(line, 10, 115).toUpperCase();
      const nameCol = rangeX(line, 115, 250);
      if (roleCol === '' || nameCol === '') continue;
      if (/BOARD\s+MEETING|BOARD\s+MAILING/u.test(roleCol)) continue;

      let officeTitle = '';
      let bodyName: string | null = null;
      let role: string | null = null;
      if (/^(?:TREASURER|TRUSTEE)$/u.test(roleCol)) {
        officeTitle = 'Trustee and Treasurer';
      } else if (/^CLERK$/u.test(roleCol)) {
        officeTitle = 'Clerk';
      } else if (/^BOARD\s+PRESIDENT$/u.test(roleCol)) {
        officeTitle = 'Board Member';
        bodyName = 'Township Board';
        role = 'President';
      } else if (/^BOARD\s+MEMBER$/u.test(roleCol)) {
        officeTitle = 'Board Member';
        bodyName = 'Township Board';
      } else {
        continue;
      }

      const holder = cleanMoPerson(nameCol);
      if (holder === null) continue;

      const row = makeMoRow({
        directory,
        county: 'Texas',
        unitName: currentTownship,
        unitKind: 'township',
        officeTitle,
        bodyName,
        role,
        holder,
        termEnd: MO_APRIL_2027_ELECTION,
        asOf,
        readOn,
        sourceUrl,
      });
      if (row !== null) rows.push(row);
    }
  }

  return finalizeMoRows(rows);
}

// ============================================================================
// 3. VERNON COUNTY — Township Officers Grid PDF
// ============================================================================

function extractVernonCellName(cell: string): HolderName | null {
  const trimmed = words(cell);
  if (trimmed === '' || MO_VACANT_RE.test(trimmed)) return null;
  if (/@/u.test(trimmed)) return null;
  // Skip continuation lines (street/road/city/phone lines)
  if (/^\d/u.test(trimmed)) return null;
  if (
    /^(?:Rd\.?|Hwy\.?|Overland|Stockade|Harwood|Nevada|Schell|Walker|Deerfield|Moundville|Milo|Sheldon|Bronaugh|Bronuagh|Hume|Richards|Rich\s+Hill|El\s+Dorado|Eldorado|Halley|Quail|Whitworth|Dalton|Line|Road|C\/|H\/)/iu.test(
      trimmed,
    )
  ) {
    return null;
  }
  // Cut before address hyphen or street number (e.g. "Jane Doe-123 Main St",
  // "John Smith 100 Oak Hwy.", "Alex Reed - 555-555-0101 -", "Pat (Sam) Morgan-")
  const beforeNum = trimmed
    .replace(/\s*[-–—]\s*\d.*$/u, '')
    .replace(/\s+\d{2,}.*$/u, '')
    .replace(/\s*[-–—]\s*$/u, '')
    .trim();
  if (beforeNum === '' || MO_VACANT_RE.test(beforeNum)) return null;
  return cleanMoPerson(beforeNum);
}

/**
 * Parses Vernon County `Vernon-County-and-Township-Officers-Contacts-04222025.pdf` (20 townships).
 * In this grid table, each township label sits bottom-aligned in col 0 (`x < 85`) at the end of
 * its 4-column row block (`Trustee`, `Board Member`, `Board Member`, `Clerk`). All addresses,
 * cities, phone numbers, and email addresses are discarded at parse time.
 */
export function parseMoVernonTownshipsPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'mo-vernon-townships-directory',
  asOf: string | null = '2025-04-22',
): DirectoryRow[] {
  if (isHeldByMoTurnover(readOn, asOf)) return [];
  const rows: DirectoryRow[] = [];

  for (const page of pages) {
    let inGrid = false;
    let trustee: HolderName | null = null;
    let board1: HolderName | null = null;
    let board2: HolderName | null = null;
    let clerk: HolderName | null = null;

    const resetBlock = (): void => {
      trustee = null;
      board1 = null;
      board2 = null;
      clerk = null;
    };

    for (const line of page) {
      const col0 = rangeX(line, 20, 85);
      if (/^Township$/iu.test(col0)) {
        inGrid = true;
        resetBlock();
        continue;
      }
      if (!inGrid) continue;
      if (/^as\s+of\b/iu.test(col0)) break;

      const cTrustee = rangeX(line, 85, 176);
      const cBoard1 = rangeX(line, 176, 266);
      const cBoard2 = rangeX(line, 266, 360);
      const cClerk = rangeX(line, 360, 560);

      if (trustee === null && cTrustee !== '') trustee = extractVernonCellName(cTrustee);
      if (board1 === null && cBoard1 !== '') board1 = extractVernonCellName(cBoard1);
      if (board2 === null && cBoard2 !== '') board2 = extractVernonCellName(cBoard2);
      if (clerk === null && cClerk !== '') clerk = extractVernonCellName(cClerk);

      // Township name in col0 closes the current block
      if (col0 !== '' && /^[A-Z][A-Za-z ]+$/u.test(col0)) {
        const twpName = words(col0);
        const specs: readonly (readonly [string, string | null, HolderName | null])[] = [
          ['Trustee and Treasurer', null, trustee],
          ['Board Member', 'Township Board', board1],
          ['Board Member', 'Township Board', board2],
          ['Clerk', null, clerk],
        ];
        for (const [officeTitle, bodyName, holder] of specs) {
          if (holder === null) continue;
          const row = makeMoRow({
            directory,
            county: 'Vernon',
            unitName: twpName,
            unitKind: 'township',
            officeTitle,
            bodyName,
            holder,
            termEnd: MO_APRIL_2027_ELECTION,
            asOf,
            readOn,
            sourceUrl,
          });
          if (row !== null) rows.push(row);
        }
        resetBlock();
      }
    }
  }

  return finalizeMoRows(rows);
}

// ============================================================================
// 4. DAVIESS COUNTY — Townships & Special Road Districts HTML
// ============================================================================

/**
 * Parses Daviess County `daviesscountymo.gov/officials/` strictly from `Township Contact Info`
 * downward (15 townships + 3 Special Road Districts), skipping all County officers above and
 * stripping every cell/home/work phone and email address.
 */
export function parseMoDaviessHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'mo-daviess-local-directory',
  asOf: string | null = null,
): DirectoryRow[] {
  if (isHeldByMoTurnover(readOn, asOf)) return [];
  const prepared = html
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/(<\/(?:p|div|li|tr|h[1-6]|td|th)>)/giu, '\n$1');
  const $ = load(prepared);
  $('script, style, nav, footer, header, noscript').remove();
  const lines = $('main, article, .entry-content, body')
    .first()
    .text()
    .replace(/\u00a0/gu, ' ')
    .replace(/\r/gu, '')
    .split('\n')
    .map((l) => words(l))
    .filter((l) => l !== '');

  const rows: DirectoryRow[] = [];
  let section: 'skip' | 'township' | 'road' = 'skip';
  let currentUnit = '';

  for (const line of lines) {
    if (/^Township\s+Contact\s+Info$/iu.test(line)) {
      section = 'township';
      currentUnit = '';
      continue;
    }
    if (/^Special\s+Road\s+District\s+Contact\s+Info$/iu.test(line)) {
      section = 'road';
      currentUnit = '';
      continue;
    }
    if (/^(?:Recent\s+Announcements|Archives|Contact\s+Us|Skip\s+to\s+content)$/iu.test(line)) {
      if (section !== 'skip') break;
      continue;
    }
    if (section === 'skip') continue;

    if (section === 'township') {
      const twp = /^([A-Za-z][A-Za-z .'-]+?)\s+Township$/iu.exec(line);
      if (twp?.[1]) {
        currentUnit = words(twp[1]);
        continue;
      }
      if (currentUnit === '') continue;

      const roleMatch = /^(Trustee|Director|Clerk)\s*[-–—]\s*(.+)$/iu.exec(line);
      if (!roleMatch?.[1] || !roleMatch[2]) continue;

      // Strip contact info after first comma or dash before phone digits
      let rawName = (roleMatch[2].split(',')[0] ?? '').replace(/\s*[-–—]\s*\d.*$/u, '').trim();
      // Repair fused name typo "JohnBohannon" -> "John Bohannon"
      rawName = rawName.replace(/([a-z])([A-Z])/gu, '$1 $2');
      const holder = cleanMoPerson(rawName);
      if (holder === null) continue;

      const roleWord = roleMatch[1].toLowerCase();
      const officeTitle =
        roleWord === 'trustee'
          ? 'Trustee and Treasurer'
          : roleWord === 'clerk'
            ? 'Clerk'
            : 'Board Member';
      const bodyName = roleWord === 'director' ? 'Township Board' : null;
      const row = makeMoRow({
        directory,
        county: 'Daviess',
        unitName: currentUnit,
        unitKind: 'township',
        officeTitle,
        bodyName,
        holder,
        termEnd: MO_APRIL_2027_ELECTION,
        asOf,
        readOn,
        sourceUrl,
      });
      if (row !== null) rows.push(row);
      continue;
    }

    if (/Special\s+Road\s+District/iu.test(line) && !/^Commissioner\b/iu.test(line)) {
      currentUnit = words(line);
      continue;
    }
    if (currentUnit === '') continue;
    const commMatch = /^Commissioner\s*[-–—]\s*(.+)$/iu.exec(line);
    if (!commMatch?.[1]) continue;
    const rawName = (commMatch[1].split(',')[0] ?? '').replace(/\s*[-–—]\s*\d.*$/u, '').trim();
    const holder = cleanMoPerson(rawName);
    if (holder === null) continue;
    const row = makeMoRow({
      directory,
      county: 'Daviess',
      unitName: currentUnit,
      unitKind: 'special_district',
      officeTitle: 'Commissioner',
      bodyName: 'Board of Commissioners',
      holder,
      asOf,
      readOn,
      sourceUrl,
    });
    if (row !== null) rows.push(row);
  }

  return finalizeMoRows(rows);
}

// ============================================================================
// 5. BARTON COUNTY — Township Officers DOCX
// ============================================================================

/**
 * Parses Barton County `TOWNSHIP OFFICERS 2025.docx` paragraphs into sitting Township Trustee and
 * Treasurer, Board Member, and Clerk rows across all Barton County organized townships.
 */
export function parseMoBartonTownshipsParagraphs(
  paragraphs: readonly string[],
  sourceUrl: string,
  readOn: string,
  directory = 'mo-barton-townships-directory',
  asOf: string | null = '2025-05',
): DirectoryRow[] {
  if (isHeldByMoTurnover(readOn, asOf)) return [];
  const rows: DirectoryRow[] = [];
  let currentTownship = '';

  for (const para of paragraphs) {
    const cleaned = para.replace(/\t+/gu, '\t').trim();
    if (cleaned === '') continue;
    if (/^(?:BARTON\s+COUNTY|TOWNSHIP\s+OFFICERS|MAY\s+2025|PAGE\s+\d)/iu.test(cleaned)) {
      continue;
    }

    // Officer lines start with TRUSTEE & TREAS., MEMBER OF BOARD, or CLERK
    const officerMatch = /^(TRUSTEE\s*&\s*TREAS\.?|MEMBER\s+OF\s+BOARD|CLERK)\t*(.+)$/iu.exec(
      cleaned,
    );
    if (officerMatch?.[1] && officerMatch[2]) {
      if (currentTownship === '') continue;
      const roleKey = words(officerMatch[1]).toUpperCase();
      // Tab-separated cell 1 is the officer name; also strip any street number or PO Box if untabbed
      const afterRole = officerMatch[2].split('\t')[0] ?? '';
      const namePart = afterRole
        .replace(/\s+(?:\d{1,5}\s+[A-Z0-9]|P\.?\s*O\.?\s*BOX\b).*$/iu, '')
        .trim();
      const holder = cleanMoPerson(namePart);
      if (holder === null) continue;

      const isTrustee = roleKey.startsWith('TRUSTEE');
      const isBoard = roleKey.startsWith('MEMBER');
      const row = makeMoRow({
        directory,
        county: 'Barton',
        unitName: currentTownship,
        unitKind: 'township',
        officeTitle: isTrustee ? 'Trustee and Treasurer' : isBoard ? 'Board Member' : 'Clerk',
        bodyName: isBoard ? 'Township Board' : null,
        holder,
        termEnd: MO_APRIL_2027_ELECTION,
        asOf,
        readOn,
        sourceUrl,
      });
      if (row !== null) rows.push(row);
      continue;
    }

    // Standalone ALL-CAPS township heading (e.g. BARTON CITY, CENTRAL, CITY, DOYLESPORT, GOLDEN CITY...)
    const heading = words(cleaned);
    if (/^[A-Z][A-Z ]{2,25}$/u.test(heading)) {
      currentTownship = normalizeCase(heading);
    }
  }

  return finalizeMoRows(rows);
}

// ============================================================================
// 6. BOONSLICK REGIONAL PLANNING COMMISSION — Index + 27 Town Pages
// ============================================================================

/** Discovers `/cities/<slug>/` municipal links from the Boonslick index page. */
export function extractBoonslickCityLinks(html: string, baseUrl: string): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const links: string[] = [];
  $('a[href]').each((_, a) => {
    const href = $(a).attr('href')?.trim();
    if (!href) return;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(resolved);
    if (safe === null || seen.has(safe)) return;
    if (!/^https:\/\/(?:www\.)?boonslick\.org\/cities\/[a-z0-9-]+\/?$/iu.test(safe)) return;
    seen.add(safe);
    links.push(safe);
  });
  return links.sort();
}

/**
 * Parses one Boonslick town page (e.g. `boonslick.org/cities/bellflower/`).
 * Emits ONLY printed elected offices (`Mayor`, `Chairperson`, `Council Members`, `Aldermen`,
 * `Trustees`) and stops immediately at `Meeting Dates:` or `Staff:` so zero staff names leak.
 */
export function parseBoonslickCityPage(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'mo-boonslick-region-municipal-directory',
  asOf: string | null = null,
): DirectoryRow[] {
  if (isHeldByMoTurnover(readOn, asOf)) return [];
  const prepared = html
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/(<\/(?:p|div|li|tr|h[1-6]|td|th)>)/giu, '\n$1');
  const $ = load(prepared);
  $('script, style, nav, footer, header, noscript').remove();
  const titleText = words($('h1, h2.entry-title, .entry-title').first().text());
  const lines = $('body')
    .text()
    .replace(/\u00a0/gu, ' ')
    .replace(/\r/gu, '')
    .split('\n')
    .map((l) => words(l))
    .filter((l) => l !== '');

  let cityName = titleText;
  if (cityName === '') {
    const slug = /\/cities\/([a-z0-9-]+)\/?$/iu.exec(sourceUrl)?.[1] ?? '';
    cityName = normalizeCase(slug.replace(/-/gu, ' '));
  }
  cityName = words(cityName.replace(/^(?:City|Village|Town)\s+of\s+/iu, ''));
  if (cityName === '') return [];

  let county: string | null = null;
  let unitKind: DirectoryUnitKind = 'city';
  let mode: 'none' | 'county' | 'class' | 'mayor' | 'chair' | 'council' | 'aldermen' | 'trustees' =
    'none';
  const rows: DirectoryRow[] = [];

  for (const line of lines) {
    if (/^(?:Meeting\s+Dates?:?|Staff:?|Comments\s+are\s+closed|Home\s*\|)$/iu.test(line)) {
      mode = 'none';
      if (/^(?:Staff:?|Comments\s+are\s+closed)$/iu.test(line)) break;
      continue;
    }

    if (/^County:?$/iu.test(line)) {
      mode = 'county';
      continue;
    }
    const inlineCounty = /^County:\s*(.+)$/iu.exec(line);
    if (inlineCounty?.[1]) {
      county = words(inlineCounty[1].replace(/\s+County$/iu, ''));
      mode = 'none';
      continue;
    }
    if (mode === 'county') {
      county = words(line.replace(/\s+County$/iu, ''));
      mode = 'none';
      continue;
    }

    if (/^Classification:?$/iu.test(line)) {
      mode = 'class';
      continue;
    }
    const inlineClass = /^Classification:\s*(.+)$/iu.exec(line);
    if (inlineClass?.[1]) {
      unitKind = /village/iu.test(inlineClass[1]) ? 'village' : 'city';
      mode = 'none';
      continue;
    }
    if (mode === 'class') {
      unitKind = /village/iu.test(line) ? 'village' : 'city';
      mode = 'none';
      continue;
    }

    if (/^Mayor:?$/iu.test(line)) {
      mode = 'mayor';
      continue;
    }
    if (/^(?:Chair(?:person|man)|Board\s+Chair(?:person|man)):?$/iu.test(line)) {
      mode = 'chair';
      continue;
    }
    if (/^(?:Council\s+Members?|City\s+Council|Council):?$/iu.test(line)) {
      mode = 'council';
      continue;
    }
    if (/^(?:Alderm[ae]n|Alderpersons?|Board\s+of\s+Alderm[ae]n):?$/iu.test(line)) {
      mode = 'aldermen';
      continue;
    }
    if (/^(?:Trustees?|Board\s+of\s+Trustees):?$/iu.test(line)) {
      mode = 'trustees';
      continue;
    }

    // Inline "Mayor: Jane Doe" or "Chairperson: Jane Doe"
    const inlineRole = /^(Mayor|Chair(?:person|man)):\s*(.+)$/iu.exec(line);
    if (inlineRole?.[1] && inlineRole[2]) {
      const isChair = /chair/iu.test(inlineRole[1]);
      const holder = cleanMoPerson(inlineRole[2]);
      if (holder !== null) {
        const row = makeMoRow({
          directory,
          county,
          unitName: cityName,
          unitKind: isChair ? 'village' : unitKind,
          officeTitle: isChair ? 'Chairman' : 'Mayor',
          bodyName: isChair ? 'Board of Trustees' : null,
          holder,
          termEnd: MO_APRIL_2027_ELECTION,
          asOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) rows.push(row);
      }
      mode = 'none';
      continue;
    }

    if (mode === 'none') continue;
    if (/^(?:Address|Telephone|Fax|Website|Census|20\d{2}\s+Population)/iu.test(line)) {
      mode = 'none';
      continue;
    }
    if (MO_STAFF_TITLE_RE.test(line)) continue;

    const holder = cleanMoPerson(line);
    if (holder === null) continue;
    const roleSuffix =
      /,\s*(President|Mayor\s+Pro[- ]?Tem|Vice\s*President)$/iu.exec(line)?.[1] ?? null;

    const officeTitle =
      mode === 'mayor'
        ? 'Mayor'
        : mode === 'chair'
          ? 'Chairman'
          : mode === 'aldermen'
            ? 'Alderman'
            : mode === 'trustees'
              ? 'Trustee'
              : 'Council Member';
    const bodyName =
      mode === 'mayor'
        ? null
        : mode === 'chair' || mode === 'trustees'
          ? 'Board of Trustees'
          : mode === 'aldermen'
            ? 'Board of Aldermen'
            : 'City Council';

    const row = makeMoRow({
      directory,
      county,
      unitName: cityName,
      unitKind: mode === 'chair' || mode === 'trustees' ? 'village' : unitKind,
      officeTitle,
      bodyName,
      role: roleSuffix,
      holder,
      termEnd: MO_APRIL_2027_ELECTION,
      asOf,
      readOn,
      sourceUrl,
    });
    if (row !== null) rows.push(row);

    if (mode === 'mayor' || mode === 'chair') {
      mode = 'none';
    }
  }

  return finalizeMoRows(rows);
}

// ============================================================================
// 7. MERAMEC REGIONAL PLANNING COMMISSION — Index + 34 Town Pages
// ============================================================================

/** Discovers `/about-the-meramec-region/counties-cities/<slug>/` municipal links. */
export function extractMeramecCityLinks(html: string, baseUrl: string): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const links: string[] = [];
  $('a[href]').each((_, a) => {
    const href = $(a).attr('href')?.trim();
    if (!href) return;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(resolved);
    if (safe === null || seen.has(safe)) return;
    if (
      !/^https:\/\/(?:www\.)?meramecregion\.org\/about-the-meramec-region\/counties-cities\/[a-z0-9-]+\/?$/iu.test(
        safe,
      )
    ) {
      return;
    }
    seen.add(safe);
    links.push(safe);
  });
  return links.sort();
}

function splitMeramecNameList(raw: string): string[] {
  const cleaned = words(raw.replace(/\[email\s*protected\]/giu, ' '));
  if (cleaned === '') return [];
  // Split on commas or semicolons except before generational suffixes (Jr., Sr., II, III, IV, V)
  return cleaned
    .split(/;\s*|,\s+(?!(?:Jr\.?|Sr\.?|II|III|IV|V)\b)/iu)
    .map((part) => words(part))
    .filter((part) => part !== '');
}

/**
 * Parses one Meramec Regional Planning Commission city/village profile page.
 * Emits ONLY printed elected offices (`Mayor`, `Chairman`/`Chairperson`, `Aldermen`, `Council`,
 * `Councilmen`, `Trustees`) and strictly skips all appointed staff headings (`Clerk`, `City Clerk`,
 * `City Attorney`, `City Administrator`, `Police Chief`, `Fire Chief`, `Public Works Director`, etc.).
 */
export function parseMeramecCityPage(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'mo-meramec-region-municipal-directory',
  asOf: string | null = null,
): DirectoryRow[] {
  if (isHeldByMoTurnover(readOn, asOf)) return [];
  const prepared = html
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/(<\/(?:p|div|li|tr|h[1-6]|td|th|dt|dd)>)/giu, '\n$1');
  const $ = load(prepared);
  $('script, style, nav, footer, header, noscript').remove();
  const h1 = words($('h1').first().text());
  const lines = $('main, .entry-content, article, body')
    .first()
    .text()
    .replace(/\u00a0/gu, ' ')
    .replace(/\r/gu, '')
    .split('\n')
    .map((l) => words(l))
    .filter((l) => l !== '');

  let cityName = h1;
  if (cityName === '' || /^Eight\s+counties/iu.test(cityName)) {
    cityName = lines[0] ?? '';
  }
  cityName = words(cityName.replace(/^(?:City|Village|Town)\s+of\s+/iu, ''));
  if (cityName === '') return [];

  let county: string | null = null;
  let unitKind: DirectoryUnitKind = 'city';
  type FieldMode =
    'none' | 'county' | 'class' | 'mayor' | 'chair' | 'aldermen' | 'council' | 'trustees';
  let mode: FieldMode = 'none';
  const rows: DirectoryRow[] = [];

  for (const line of lines) {
    if (/^(?:County|City)\s+located\s+in:?$/iu.test(line)) {
      mode = 'county';
      continue;
    }
    if (mode === 'county') {
      // Take primary county (e.g., "Osage/Maries counties" -> "Osage", "Pulaski County" -> "Pulaski")
      const primary = line.split(/[/,&]/u)[0] ?? line;
      county = words(primary.replace(/\s+Count(?:y|ies)$/iu, ''));
      mode = 'none';
      continue;
    }

    if (/^Class\s+of\s+(?:city|municipality):?$/iu.test(line)) {
      mode = 'class';
      continue;
    }
    if (mode === 'class') {
      unitKind = /village/iu.test(line) ? 'village' : 'city';
      mode = 'none';
      continue;
    }

    // Printed elected office headings ONLY
    if (/^Mayor:?$/iu.test(line)) {
      mode = 'mayor';
      continue;
    }
    const inlineMayor = /^Mayor\s+([A-Z][A-Za-z .'-]+?)(?:,\s*(?:\d|\[email)|\s*$)/u.exec(line);
    if (inlineMayor?.[1] && !/\b(?:and|&|\d)\b/iu.test(inlineMayor[1])) {
      const holder = cleanMoPerson(inlineMayor[1]);
      if (holder !== null) {
        const row = makeMoRow({
          directory,
          county,
          unitName: cityName,
          unitKind,
          officeTitle: 'Mayor',
          holder,
          termEnd: MO_APRIL_2027_ELECTION,
          asOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) rows.push(row);
      }
      mode = 'none';
      continue;
    }
    if (
      /^(?:Chair(?:person|man)|Board\s+Chair(?:person|man)|Village\s+Chair(?:person|man)):?$/iu.test(
        line,
      )
    ) {
      mode = 'chair';
      continue;
    }
    if (/^(?:Alderm[ae]n|Alderpersons?|Board\s+of\s+Alderm[ae]n):?$/iu.test(line)) {
      mode = 'aldermen';
      continue;
    }
    if (/^(?:Council|Councilm[ae]n|Council\s+Members?|City\s+Council):?$/iu.test(line)) {
      mode = 'council';
      continue;
    }
    if (/^(?:Trustees?|Board\s+of\s+Trustees):?$/iu.test(line)) {
      mode = 'trustees';
      continue;
    }

    // Any non-elected heading immediately closes the active elected mode
    if (
      MO_STAFF_TITLE_RE.test(line) ||
      /^(?:Founded|Namesake|Population|Top\s+Employers|Form\s+of\s+Government|Schools|Medical|Industrial|Colleges|Attractions|Transportation|City\s+Hall|Contacts?|Contact\s+Information|Phone|Fax|Office\s+Hours|Council\s+[Mm]eets|Board\s+[Mm]eets|Police|Fire|Street|Water|Sewer|Parks|Utility|Treasurer|Collector|Marshal|Building|Zoning)/iu.test(
        line,
      )
    ) {
      mode = 'none';
      continue;
    }

    if (mode === 'none') continue;

    const candidates =
      mode === 'mayor' || mode === 'chair'
        ? [words(line.replace(/,\s*\[email\s*protected\].*$/iu, ''))]
        : splitMeramecNameList(line);

    const officeTitle =
      mode === 'mayor'
        ? 'Mayor'
        : mode === 'chair'
          ? 'Chairman'
          : mode === 'aldermen'
            ? 'Alderman'
            : mode === 'trustees'
              ? 'Trustee'
              : 'Council Member';
    const bodyName =
      mode === 'mayor'
        ? null
        : mode === 'chair' || mode === 'trustees'
          ? 'Board of Trustees'
          : mode === 'aldermen'
            ? 'Board of Aldermen'
            : 'City Council';

    for (const cand of candidates) {
      const holder = cleanMoPerson(cand);
      if (holder === null) continue;
      const row = makeMoRow({
        directory,
        county,
        unitName: cityName,
        unitKind: mode === 'chair' || mode === 'trustees' ? 'village' : unitKind,
        officeTitle,
        bodyName,
        holder,
        termEnd: MO_APRIL_2027_ELECTION,
        asOf,
        readOn,
        sourceUrl,
      });
      if (row !== null) rows.push(row);
    }

    if (mode === 'mayor' || mode === 'chair') {
      mode = 'none';
    }
  }

  return finalizeMoRows(rows);
}

// ============================================================================
// 8. SOUTHEAST MISSOURI RPC (SEMORPC) — Index + 7 County Pages
// ============================================================================

/** Discovers `/officials/<county>-county-and-municipalities-officials/` links from SEMORPC. */
export function extractSemorpcCountyLinks(html: string, baseUrl: string): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const links: string[] = [];
  $('a[href]').each((_, a) => {
    const href = $(a).attr('href')?.trim();
    if (!href) return;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(resolved);
    if (safe === null || seen.has(safe)) return;
    if (
      !/^https:\/\/(?:www\.)?semorpc\.org\/officials\/[a-z0-9-]+-county-and-municipalities-officials\/?$/iu.test(
        safe,
      )
    ) {
      return;
    }
    seen.add(safe);
    links.push(safe);
  });
  return links.sort();
}

/**
 * Parses one SEMORPC county officials table page, emitting ONLY City/Village Mayor or Board
 * Chairman rows from the `Executive` column while skipping county rows, Clerks, and Administrators.
 */
export function parseSemorpcCountyPage(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'mo-semorpc-municipal-directory',
  asOf: string | null = null,
): DirectoryRow[] {
  if (isHeldByMoTurnover(readOn, asOf)) return [];
  const $ = load(html);
  const h1Text = words($('h1, h2').first().text());
  const countyFromHeading = /^([A-Za-z. ]+?)\s+County\b/iu.exec(h1Text)?.[1] ?? null;
  const countyFromSlug = /\/officials\/([a-z-]+)-county-and-municipalities/iu.exec(sourceUrl)?.[1];
  const county =
    countyFromHeading !== null
      ? words(countyFromHeading)
      : countyFromSlug !== undefined
        ? normalizeCase(
            countyFromSlug
              .replace(/^ste-/iu, 'STE. ')
              .replace(/^st-/iu, 'ST. ')
              .replace(/-/gu, ' ')
              .toUpperCase(),
          )
        : null;

  const rows: DirectoryRow[] = [];
  $('table').each((_, tbl) => {
    let execIdx = -1;
    let jurisIdx = 0;
    $(tbl)
      .find('tr')
      .each((ri, tr) => {
        const cells = $(tr)
          .find('th, td')
          .map((__, c) => {
            const raw =
              $(c)
                .html()
                ?.replace(/<br\s*\/?>/giu, '\n')
                .replace(/<\/p>/giu, '\n') ?? $(c).text();
            return load(raw)
              .text()
              .replace(/\u00a0/gu, ' ')
              .trim();
          })
          .get();

        if (ri === 0 || cells.some((c) => /^Jurisdiction$/iu.test(words(c)))) {
          cells.forEach((c, idx) => {
            const w = words(c);
            if (/^Jurisdiction$/iu.test(w)) jurisIdx = idx;
            if (/^Executive$/iu.test(w)) execIdx = idx;
          });
          return;
        }
        if (execIdx < 0) return;

        const jurisCell = words(cells[jurisIdx] ?? '');
        const placeMatch = /^(City|Village|Town)\s+of\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(jurisCell);
        if (!placeMatch?.[1] || !placeMatch[2]) return;

        const execLines = (cells[execIdx] ?? '')
          .split('\n')
          .map((l) => words(l))
          .filter((l) => l !== '');
        if (execLines.length < 2) return;

        const roleLine = execLines.at(-1) ?? '';
        const isMayor = /^Mayor$/iu.test(roleLine);
        const isChair = /Chair(?:man|person)/iu.test(roleLine);
        if (!isMayor && !isChair) return;

        const nameLine = execLines.slice(0, -1).join(' ');
        const holder = cleanMoPerson(nameLine);
        if (holder === null) return;

        const unitKind: DirectoryUnitKind =
          placeMatch[1].toLowerCase() === 'village' || isChair ? 'village' : 'city';
        const row = makeMoRow({
          directory,
          county,
          unitName: words(placeMatch[2]),
          unitKind,
          officeTitle: isMayor ? 'Mayor' : 'Chairman',
          bodyName: isChair ? 'Board of Trustees' : null,
          holder,
          termEnd: MO_APRIL_2027_ELECTION,
          asOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) rows.push(row);
      });
  });

  return finalizeMoRows(rows);
}

// ============================================================================
// 9. SOUTH CENTRAL OZARK COG (SCOCOG) — EDD Board Roster PDF
// ============================================================================

const SCOCOG_PLACE_COUNTY: Readonly<Record<string, string>> = {
  ava: 'Douglas',
  brandsville: 'Howell',
  'mountain view': 'Howell',
  'west plains': 'Howell',
  'willow springs': 'Howell',
  alton: 'Oregon',
  koshkonong: 'Oregon',
  thayer: 'Oregon',
  bakersfield: 'Ozark',
  gainesville: 'Ozark',
  theodosia: 'Ozark',
  'birch tree': 'Shannon',
  eminence: 'Shannon',
  winona: 'Shannon',
  cabool: 'Texas',
  houston: 'Texas',
  licking: 'Texas',
  plato: 'Texas',
  raymondville: 'Texas',
  summersville: 'Texas',
  hartville: 'Wright',
  mansfield: 'Wright',
  'mountain grove': 'Wright',
  norwood: 'Wright',
};

/**
 * Parses SCOCOG `scocog_edd_board_membership_roster_october_2026.pdf` Section 1 (`GOVERNMENT
 * REPRESENTATIVES`), emitting ONLY `City of ...` and `Village of ...` rows with printed elected
 * positions (`Mayor`, `Mayor Pro-Tem`, `Chairman of the Board`). Stops at Section 2.
 */
export function parseScocogRosterPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'mo-scocog-municipal-directory',
  asOf: string | null = '2026-10',
): DirectoryRow[] {
  if (isHeldByMoTurnover(readOn, asOf)) return [];
  const rows: DirectoryRow[] = [];

  for (const page of pages) {
    for (const line of page) {
      const full = words(line.map((it) => it.str).join(' '));
      if (/^2\.\s+NON-GOVERNMENT\s+REPRESENTATIVES/iu.test(full)) {
        return finalizeMoRows(rows);
      }

      const nameCol = rangeX(line, 115, 232);
      const govCol = rangeX(line, 232, 362);
      const posCol = rangeX(line, 362, 492);
      if (nameCol === '' || govCol === '' || posCol === '') continue;

      const placeMatch = /^(City|Village|Town)\s+of\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(govCol);
      if (!placeMatch?.[1] || !placeMatch[2]) continue;

      let officeTitle = '';
      let bodyName: string | null = null;
      let role: string | null = null;
      if (/^Mayor$/iu.test(posCol)) {
        officeTitle = 'Mayor';
      } else if (/^Mayor\s+Pro[- ]?Tem$/iu.test(posCol)) {
        officeTitle = 'Alderman';
        bodyName = 'Board of Aldermen';
        role = 'Mayor Pro-Tem';
      } else if (/^Chair(?:man|person)(?:\s+of\s+the\s+Board)?$/iu.test(posCol)) {
        officeTitle = 'Chairman';
        bodyName = 'Board of Trustees';
      } else {
        continue;
      }

      const holder = cleanMoPerson(nameCol);
      if (holder === null) continue;
      const placeName = words(placeMatch[2]);
      const county = SCOCOG_PLACE_COUNTY[placeName.toLowerCase()] ?? null;
      const unitKind: DirectoryUnitKind =
        placeMatch[1].toLowerCase() === 'village' ? 'village' : 'city';

      const row = makeMoRow({
        directory,
        county,
        unitName: placeName,
        unitKind,
        officeTitle,
        bodyName,
        role,
        holder,
        termEnd: MO_APRIL_2027_ELECTION,
        asOf,
        readOn,
        sourceUrl,
      });
      if (row !== null) rows.push(row);
    }
  }

  return finalizeMoRows(rows);
}

// ============================================================================
// 10. JACKSON COUNTY — Schools & Cities PDFs (2026 editions; even pages only; Term Ends >= 2027)
// ============================================================================

export const MO_JACKSON_MEDIA_INDEX_URL =
  'https://jcebmo.org/wp-json/wp/v2/media?search=All&per_page=100';

export type MoJacksonMediaCategory = 'cities' | 'schools' | 'water' | 'fire';

export type MoJacksonMediaFile = {
  readonly category: MoJacksonMediaCategory;
  readonly url: string;
  readonly publishedDate: string;
};

const MoJacksonMediaItemSchema = z.object({
  date: z.string().optional(),
  source_url: z.string().optional(),
});

const MoJacksonMediaFeedSchema = z.array(MoJacksonMediaItemSchema);

function classifyMoJacksonMediaUrl(url: string): MoJacksonMediaCategory | null {
  if (!/^https:\/\/jcebmo\.org\/.+\.pdf(?:\?.*)?$/iu.test(url)) return null;
  const filename = decodeURIComponent(url.split('/').at(-1) ?? '');
  if (/All[-_ ]?Cit/iu.test(filename)) return 'cities';
  if (/All[-_ ]?School/iu.test(filename)) return 'schools';
  if (/All[-_ ]?Water/iu.test(filename)) return 'water';
  if (/All[-_ ]?Fire/iu.test(filename)) return 'fire';
  return null;
}

function subtractMonthsIso(isoDate: string, months: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(isoDate);
  if (!m?.[1] || !m[2] || !m[3]) return isoDate;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 - months, Number(m[3])));
  return dt.toISOString().slice(0, 10);
}

/**
 * Selects the newest Jackson County Election Board PDFs (`All-Cit`, `All-School`, `All-Water`,
 * `All-Fire`) from the WordPress media feed and flags `staleWarning: true` when no matched `All-*`
 * file is younger than 13 months relative to `readOn`.
 */
export function selectNewestMoJacksonMediaFiles(
  items: readonly {
    readonly date?: string | undefined;
    readonly source_url?: string | undefined;
  }[],
  readOn: string,
): {
  readonly byCategory: Partial<Record<MoJacksonMediaCategory, MoJacksonMediaFile>>;
  readonly newestDate: string | null;
  readonly staleWarning: boolean;
} {
  const byCategory: Partial<Record<MoJacksonMediaCategory, MoJacksonMediaFile>> = {};
  let newestDate: string | null = null;

  for (const item of items) {
    const url = item.source_url?.trim() ?? '';
    const category = classifyMoJacksonMediaUrl(url);
    if (category === null) continue;
    const publishedDate = /^\d{4}-\d{2}-\d{2}/u.exec(item.date?.trim() ?? '')?.[0];
    if (publishedDate === undefined) continue;

    if (newestDate === null || publishedDate > newestDate) {
      newestDate = publishedDate;
    }

    const prev = byCategory[category];
    if (
      prev === undefined ||
      publishedDate > prev.publishedDate ||
      (publishedDate === prev.publishedDate && url.localeCompare(prev.url) > 0)
    ) {
      byCategory[category] = { category, url, publishedDate };
    }
  }

  const cutoff = subtractMonthsIso(readOn, 13);
  const staleWarning = newestDate === null || newestDate < cutoff;
  return { byCategory, newestDate, staleWarning };
}

/**
 * Extracts text lines from EVEN 1-indexed PDF pages ONLY (2, 4, 6, ...), leaving odd 1-indexed
 * pages as empty arrays WITHOUT ever calling `getPage()` on odd pages. Used for Jackson County
 * Election Board PDFs where odd pages contain personal contact information.
 */
export async function extractEvenPdfPagesOnly(
  bytes: Uint8Array,
  yTolerance = 2,
): Promise<readonly (readonly PdfLine[])[]> {
  const doc = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  const result: PdfLine[][] = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    // Odd pages hold contacts — NEVER read them.
    if (p % 2 === 1) {
      result.push([]);
      continue;
    }
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const seen = new Set<string>();
    const items: { x: number; y: number; width: number; str: string }[] = [];
    for (const raw of content.items) {
      if (!('str' in raw)) continue;
      const x: unknown = raw.transform[4];
      const y: unknown = raw.transform[5];
      if (typeof x !== 'number' || typeof y !== 'number') continue;
      const str = words(raw.str);
      if (str === '') continue;
      const key = `${String(Math.round(x))}:${String(Math.round(y))}:${str}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ x, y, width: typeof raw.width === 'number' ? raw.width : 0, str });
    }
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const rows: { x: number; y: number; width: number; str: string }[][] = [];
    for (const item of items) {
      const last = rows.at(-1);
      if (last?.[0] !== undefined && Math.abs(last[0].y - item.y) <= yTolerance) {
        last.push(item);
      } else {
        rows.push([item]);
      }
    }
    for (const row of rows) row.sort((a, b) => a.x - b.x);
    result.push(rows);
  }
  return result;
}

const JACKSON_SCHOOL_ALIASES: readonly (readonly [RegExp, string])[] = [
  [
    /JUNIOR\s+COLLEGE\s+DISTRICT.*METROPOLITAN\s+KANSAS\s+CITY/iu,
    'Metropolitan Community College District',
  ],
  [/METROPOLITAN\s+COMMUNITY\s+COLLEGE/iu, 'Metropolitan Community College District'],
  [/SCHOOL\s+DISTRICT\s+OF\s+THE\s+CITY\s+OF\s+INDEPENDENCE/iu, 'Independence 30 School District'],
  [/INDEPENDENCE\s+(?:30|SCHOOL\s+DISTRICT)/iu, 'Independence 30 School District'],
  [/HICKMAN\s+MILLS/iu, 'Hickman Mills C-1 School District'],
  [/RAYTOWN/iu, 'Raytown C-2 School District'],
  [/GRANDVIEW/iu, 'Grandview C-4 School District'],
  [/LONE\s+JACK/iu, 'Lone Jack C-6 School District'],
  [/FORT\s+OSAGE/iu, 'Fort Osage R-I School District'],
  [/BLUE\s+SPRINGS/iu, 'Blue Springs R-IV School District'],
  [/GRAIN\s+VALLEY/iu, 'Grain Valley R-V School District'],
  [/OAK\s+GROVE/iu, 'Oak Grove R-VI School District'],
  [/LEE'?S\s+SUMMIT/iu, "Lee's Summit R-VII School District"],
];

const JACKSON_CITY_ALIASES: readonly (readonly [RegExp, string, DirectoryUnitKind])[] = [
  [/\bBLUE\s+SPRINGS\b/iu, 'Blue Springs', 'city'],
  [/\bBUCKNER\b/iu, 'Buckner', 'city'],
  [/\bGRAIN\s+VALLEY\b/iu, 'Grain Valley', 'city'],
  [/\bGRANDVIEW\b/iu, 'Grandview', 'city'],
  [/\bGREENWOOD\b/iu, 'Greenwood', 'city'],
  [/\bINDEPENDENCE\b/iu, 'Independence', 'city'],
  [/\bKANSAS\s+CITY\b/iu, 'Kansas City', 'city'],
  [/\bLAKE\s+LOTAWANA\b/iu, 'Lake Lotawana', 'city'],
  [/\bLAKE\s+TAPAWINGO\b/iu, 'Lake Tapawingo', 'city'],
  [/\bLEE'?S\s+SUMMIT\b/iu, "Lee's Summit", 'city'],
  [/\bLEVASY\b/iu, 'Levasy', 'city'],
  [/\bLONE\s+JACK\b/iu, 'Lone Jack', 'city'],
  [/\bOAK\s+GROVE\b/iu, 'Oak Grove', 'city'],
  [/\bRAYTOWN\b/iu, 'Raytown', 'city'],
  [/\bRIVER\s+BEND\b/iu, 'River Bend', 'village'],
  [/\bSIBLEY\b/iu, 'Sibley', 'village'],
  [/\bSUGAR\s+CREEK\b/iu, 'Sugar Creek', 'city'],
  [/\bUNITY\s+VILLAGE\b/iu, 'Unity Village', 'village'],
];

function extractMoJacksonYear(raw: string): number | null {
  const clean = words(raw)
    .replace(/\bUNEXPIRED(?:\s+TERM)?\b/giu, ' ')
    .trim();
  const four = /\b(20\d{2})\b/u.exec(clean)?.[1];
  if (four !== undefined) return Number(four);
  const two = /\b(\d{2})\b/u.exec(clean)?.[1];
  if (two !== undefined) return 2000 + Number(two);
  return null;
}

function moJacksonMinEndYear(readOn: string): number {
  const yr = Number(readOn.slice(0, 4));
  return Number.isFinite(yr) ? Math.max(2027, yr) : 2027;
}

function parseMoJacksonNameAndRole(rawName: string): {
  readonly holder: HolderName | null;
  readonly role: string | null;
} {
  let text = words(rawName)
    .replace(/\(\s*UNEXPIRED(?:\s+TERM)?\s*\)/giu, ' ')
    .replace(/\bUNEXPIRED(?:\s+TERM)?\b/giu, ' ')
    .trim();
  if (text === '' || MO_VACANT_RE.test(text)) return { holder: null, role: null };

  let role: string | null = null;
  const namedRole = /[-–—]\s*(PRES(?:IDENT)?|VICE\s*PRES(?:IDENT)?|VP|SEC(?:RETARY)?)\s*$/iu.exec(
    text,
  );
  if (namedRole?.[1] !== undefined) {
    role = /^PRES/iu.test(namedRole[1])
      ? 'President'
      : /^(?:VICE\s*PRES|VP)/iu.test(namedRole[1])
        ? 'Vice President'
        : 'Secretary';
    text = text.slice(0, namedRole.index).trim();
  } else if (/(?:\s+[-–—,]?\s*|\s*\()P\)?$/u.test(text)) {
    // Jackson County PDFs print a trailing `P` behind the board president's name.
    role = 'President';
    text = text.replace(/(?:\s+[-–—,]?\s*|\s*\()P\)?$/u, '').trim();
  }

  return { holder: cleanMoPerson(text), role };
}

function normalizeMoJacksonCityOffice(
  rawOffice: string,
  unitKind: DirectoryUnitKind,
): {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly role: string | null;
} | null {
  const clean = words(
    rawOffice
      .replace(/\(\s*UNEXPIRED(?:\s+TERM)?\s*\)/giu, ' ')
      .replace(/\bUNEXPIRED(?:\s+TERM)?\b/giu, ' ')
      .replace(/\b\d+\s*YR\.?\s*TERM\b/giu, ' '),
  );
  if (clean === '' || MO_STAFF_TITLE_RE.test(clean)) return null;

  const wardMatch =
    /\b(?:WARD|WD\.?)\s*#?\s*(\d+[A-Za-z]?)\b|\b(\d+)(?:st|nd|rd|th)?\s+WARD\b/iu.exec(clean);
  const distMatch = /\b(?:DIST(?:RICT)?|SUBDIST(?:RICT)?)\s*#?\s*(\d+[A-Za-z]?)\b/iu.exec(clean);
  const seat =
    wardMatch?.[1] !== undefined || wardMatch?.[2] !== undefined
      ? `Ward ${wardMatch[1] ?? wardMatch[2] ?? ''}`
      : distMatch?.[1] !== undefined
        ? `District ${distMatch[1]}`
        : /\bAT[- ]LARGE\b/iu.test(clean)
          ? 'At-Large'
          : null;

  if (/\bMAYOR\b/iu.test(clean)) {
    return {
      officeTitle: 'Mayor',
      bodyName: null,
      seat: null,
      role: /\bPRO[- ]?TEM\b/iu.test(clean) ? 'Mayor Pro Tem' : null,
    };
  }
  if (/\bALDER(?:MAN|WOMAN|PERSON|MEN)\b/iu.test(clean)) {
    return { officeTitle: 'Alderman', bodyName: 'Board of Aldermen', seat, role: null };
  }
  if (/\bCOUNCIL/iu.test(clean)) {
    return { officeTitle: 'Councilmember', bodyName: 'City Council', seat, role: null };
  }
  if (/\bTRUSTEE/iu.test(clean) || (unitKind === 'village' && /\bCHAIR/iu.test(clean))) {
    return {
      officeTitle: 'Trustee',
      bodyName: 'Board of Trustees',
      seat,
      role: /\bCHAIR/iu.test(clean) ? 'Chair' : null,
    };
  }
  if (/\bMUNICIPAL\s+JUDGE\b/iu.test(clean)) {
    return { officeTitle: 'Municipal Judge', bodyName: null, seat: null, role: null };
  }
  if (/\bTREASURER\b/iu.test(clean)) {
    return { officeTitle: 'Treasurer', bodyName: null, seat: null, role: null };
  }
  return null;
}

/**
 * Parses Jackson County Election Board `2026-All-School.pdf` (and compatible editions).
 * Reads EVEN 1-indexed pages ONLY (skipping odd contact pages whenever multi-page input is passed)
 * and keeps only rows whose term end year is `>= max(2027, readYear)`.
 */
export function parseMoJacksonSchoolsPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'mo-jackson-school-boards',
  asOf: string | null = '2026-04-29',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const minEndYear = moJacksonMinEndYear(readOn);

  for (let pageIdx = 0; pageIdx < pages.length; pageIdx += 1) {
    // Multi-page Jackson County PDFs place contacts on odd 1-indexed pages (idx 0, 2, 4...): NEVER read them.
    if (pages.length > 1 && pageIdx % 2 === 0) continue;
    const page = pages[pageIdx];
    if (page === undefined || page.length === 0) continue;

    const headText = page
      .slice(0, 6)
      .map((l) => words(l.map((it) => it.str).join(' ')))
      .join(' ');
    if (!/ELECTED\s+OFFICIALS/iu.test(headText) || !/SCHOOLS/iu.test(headText)) continue;

    // Detect page-level entity name from col 0 (x < 370)
    const entityLines = page
      .map((l) => rangeX(l, 50, 370))
      .filter((s) => s !== '' && !/^(?:ENTITY|All\s+|ELECTED|\*\*)/iu.test(s));
    const rawEntity = words(entityLines.join(' '));
    const districtName = JACKSON_SCHOOL_ALIASES.find(([re]) => re.test(rawEntity))?.[1];
    if (districtName === undefined) continue;

    const isCollege = /Community\s+College/iu.test(districtName);
    const pageDateMatch = /\b(\d{1,2}\/\d{1,2}\/20\d{2})\b/u.exec(headText);
    const pageAsOf = pageDateMatch?.[1] ? (parseUsDate(pageDateMatch[1]) ?? asOf) : asOf;

    for (const line of page) {
      const officeCol = rangeX(line, 370, 445);
      const nameCol = rangeX(line, 440, 635);
      const electedCol = rangeX(line, 635, 690);
      const endCol = rangeX(line, 690, 770);

      const endYearNum = extractMoJacksonYear(endCol);
      if (endYearNum === null || endYearNum < minEndYear || nameCol === '') continue;
      const termEnd = moAprilIso(String(endYearNum));
      if (isTermEndBeyondReaderFloor(termEnd, readOn)) continue;

      const electedYearNum = extractMoJacksonYear(electedCol);
      const termStart = electedYearNum !== null ? `${String(electedYearNum)}-04` : null;
      const { holder, role } = parseMoJacksonNameAndRole(nameCol);
      if (holder === null) continue;

      const subMatch = /^Subdistrict\s+(\d+)$/iu.exec(officeCol);
      const seat = subMatch?.[1] ? `Subdistrict ${subMatch[1]}` : null;

      const row = makeMoRow({
        directory,
        county: 'Jackson',
        unitName: districtName,
        unitKind: 'school_district',
        officeTitle: isCollege ? 'Trustee' : 'Board Member',
        bodyName: isCollege ? 'Board of Trustees' : 'Board of Education',
        seat,
        role,
        holder,
        termStart,
        termEnd,
        asOf: pageAsOf,
        readOn,
        sourceUrl,
      });
      if (row !== null) rows.push(row);
    }
  }

  return finalizeMoRows(rows);
}

/**
 * Parses Jackson County Election Board `2026-All-Cities2.pdf` (and compatible editions).
 * Strictly reads EVEN 1-indexed pages only (odd contact pages are never read), keeps only rows
 * with term end year >= max(2027, readYear), honors per-page dates such as Buckner's 5/13/2025,
 * ignores `N/A` vacancies (e.g., Levasy), strips `UNEXPIRED` markers, and maps trailing `P` to
 * `role: 'President'`.
 */
export function parseMoJacksonCitiesPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'mo-jackson-cities',
  asOf: string | null = '2026-04-29',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const minEndYear = moJacksonMinEndYear(readOn);

  for (let pageIdx = 0; pageIdx < pages.length; pageIdx += 1) {
    // Odd 1-indexed pages hold contacts — NEVER read them.
    if (pages.length > 1 && pageIdx % 2 === 0) continue;
    const page = pages[pageIdx];
    if (page === undefined || page.length === 0) continue;

    const headText = page
      .slice(0, 6)
      .map((l) => words(l.map((it) => it.str).join(' ')))
      .join(' ');
    if (
      !/ELECTED\s+OFFICIALS/iu.test(headText) ||
      !/(?:CITIES|MUNICIPAL|VILLAGE)/iu.test(headText)
    ) {
      continue;
    }

    const pageDateMatch = /\b(\d{1,2}\/\d{1,2}\/20\d{2})\b/u.exec(headText);
    const pageAsOf = pageDateMatch?.[1] ? (parseUsDate(pageDateMatch[1]) ?? asOf) : asOf;

    const entityLines = page
      .map((l) => rangeX(l, 40, 370))
      .filter((s) => s !== '' && !/^(?:ENTITY|All\s+|ELECTED|\*\*)/iu.test(s));
    const pageEntityText = words(entityLines.join(' '));
    const pageCityMatch = JACKSON_CITY_ALIASES.find(([re]) => re.test(pageEntityText));

    let currentCity: { readonly name: string; readonly kind: DirectoryUnitKind } | null =
      pageCityMatch !== undefined ? { name: pageCityMatch[1], kind: pageCityMatch[2] } : null;
    let lastOfficeCol = '';

    for (const line of page) {
      const entityCol = rangeX(line, 40, 370);
      if (entityCol !== '' && !/^(?:ENTITY|All\s+|ELECTED|\*\*)/iu.test(entityCol)) {
        const inlineCity = JACKSON_CITY_ALIASES.find(([re]) => re.test(entityCol));
        if (
          inlineCity !== undefined &&
          (currentCity === null || inlineCity[1] !== currentCity.name)
        ) {
          currentCity = { name: inlineCity[1], kind: inlineCity[2] };
          lastOfficeCol = '';
        }
      }
      if (currentCity === null) continue;

      const officeCol = rangeX(line, 370, 445);
      const nameCol = rangeX(line, 440, 635);
      const electedCol = rangeX(line, 635, 690);
      const endCol = rangeX(line, 690, 770);

      if (officeCol !== '' && !/^OFFICE$/iu.test(officeCol)) {
        lastOfficeCol = officeCol;
      }

      const endYearNum = extractMoJacksonYear(endCol);
      if (endYearNum === null || endYearNum < minEndYear || nameCol === '') continue;
      const termEnd = moAprilIso(String(endYearNum));
      if (isTermEndBeyondReaderFloor(termEnd, readOn)) continue;

      const effectiveOffice = officeCol !== '' ? officeCol : lastOfficeCol;
      const office = normalizeMoJacksonCityOffice(effectiveOffice, currentCity.kind);
      if (office === null) continue;

      const { holder, role: nameRole } = parseMoJacksonNameAndRole(nameCol);
      if (holder === null) continue;

      const electedYearNum = extractMoJacksonYear(electedCol);
      const termStart = electedYearNum !== null ? `${String(electedYearNum)}-04` : null;

      const row = makeMoRow({
        directory,
        county: 'Jackson',
        unitName: currentCity.name,
        unitKind: currentCity.kind,
        officeTitle: office.officeTitle,
        bodyName: office.bodyName,
        seat: office.seat,
        role: nameRole ?? office.role,
        holder,
        termStart,
        termEnd,
        asOf: pageAsOf,
        readOn,
        sourceUrl,
      });
      if (row !== null) rows.push(row);
    }
  }

  return finalizeMoRows(rows);
}

// ============================================================================
// 11. POLK COUNTY — Special Road Districts PDF
// ============================================================================

/**
 * Parses Polk County `Special-Road-District-Website.pdf` (April 2025).
 * Strictly filters by `TERM ENDS > readOn` (dropping expired April 2026 terms and undated
 * clerk/mailing lines) and reads only Name (`x < 140`) and Term Ends (`245..320`), zero PII.
 */
export function parseMoPolkSpecialRoadPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'mo-polk-special-districts',
  asOf: string | null = '2025-04',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let currentDistrict = '';

  for (const page of pages) {
    for (const line of page) {
      const nameCol = rangeX(line, 20, 142);
      const termCol = rangeX(line, 245, 320);
      const yearElectedCol = rangeX(line, 320, 375);

      if (nameCol === '' || /^(?:DISTRICT|MAILINGS|SPECIAL\s+ROAD|TERM:)/iu.test(nameCol)) {
        continue;
      }

      // District heading: ALL CAPS name with no term column (BLUE MOUND, BOLIVAR, FLEMINGTON, HUMANSVILLE, etc.)
      if (termCol === '' && /^[A-Z][A-Z .'-]+$/u.test(nameCol)) {
        currentDistrict = `${normalizeCase(nameCol)} Special Road District`;
        continue;
      }
      if (currentDistrict === '' || termCol === '') continue;

      const endYear = /April\s+(20\d{2})/iu.exec(termCol)?.[1];
      if (!endYear) continue;
      const termEnd = moAprilIso(endYear);
      if (isTermEndBeyondReaderFloor(termEnd, readOn)) continue;

      const holder = cleanMoPerson(nameCol);
      if (holder === null) continue;
      const termStart = /^20\d{2}$/u.test(yearElectedCol) ? `${yearElectedCol}-04` : null;

      const row = makeMoRow({
        directory,
        county: 'Polk',
        unitName: currentDistrict,
        unitKind: 'special_district',
        officeTitle: 'Commissioner',
        bodyName: 'Board of Commissioners',
        holder,
        termStart,
        termEnd,
        asOf,
        readOn,
        sourceUrl,
      });
      if (row !== null) rows.push(row);
    }
  }

  return finalizeMoRows(rows);
}

// ============================================================================
// 12. PETTIS COUNTY — 2022 Elected Officials PDF (strictly active Next Election > readOn)
// ============================================================================

const PETTIS_LOCAL_UNITS: readonly (readonly [
  RegExp,
  string,
  DirectoryUnitKind,
  string,
  string,
])[] = [
  [
    /State\s+Fair\s+Community\s+College/iu,
    'State Fair Community College District',
    'school_district',
    'Trustee',
    'Board of Trustees',
  ],
  [
    /Lincoln\s+County\s+Fire\s+Protection\s+District/iu,
    'Lincoln County Fire Protection District',
    'special_district',
    'Director',
    'Board of Directors',
  ],
  [
    /Pettis\s+County\s+Fire\s+Protection\s+District\s*1/iu,
    'Pettis County Fire Protection District 1',
    'special_district',
    'Director',
    'Board of Directors',
  ],
  [
    /West\s+Central\s+Fire\s+District/iu,
    'West Central Fire Protection District',
    'special_district',
    'Director',
    'Board of Directors',
  ],
];

/**
 * Parses Pettis County `Elected-Officials-Contacts-12-01-22.pdf`.
 * Because this is a December 2022 edition, emits ONLY local community college and special district
 * rows whose printed `Next Election` date is strictly after `readOn` (6-year terms running to
 * April 2027 or April 2028) and skips all Federal/State/Judicial/expired rows and all PII columns.
 */
export function parseMoPettisLocalPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'mo-pettis-local-directory',
  asOf: string | null = '2022-12-01',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];

  for (const page of pages) {
    let unitSpec: (typeof PETTIS_LOCAL_UNITS)[number] | null = null;

    for (let i = 0; i < page.length; i += 1) {
      const line = page[i];
      if (line === undefined) continue;
      const full = words(line.map((it) => it.str).join(' '));
      const matchedUnit = PETTIS_LOCAL_UNITS.find(([re]) => re.test(full));
      if (matchedUnit !== undefined) {
        unitSpec = matchedUnit;
        continue;
      }
      if (/^(?:Nursing\s+Home|Ambulance\s+Districts|FEDERAL|STATE|COUNTY)/iu.test(full)) {
        unitSpec = null;
        continue;
      }
      if (unitSpec === null) continue;

      const dateCol = rangeX(line, 505, 580);
      const nextElection = parseUsDate(dateCol);
      if (nextElection === null || nextElection <= readOn) continue;

      const officeCol = rangeX(line, 30, 115);
      // Name can sit on the same line or split across line i-1 (first name) and line i+1 (last name)
      const nameSame = rangeX(line, 115, 194);
      let rawName = nameSame;
      if (rawName === '' || !rawName.includes(' ')) {
        const prevLine = page[i - 1];
        const nextLine = page[i + 1];
        const prevName = prevLine ? rangeX(prevLine, 115, 194) : '';
        const nextName = nextLine ? rangeX(nextLine, 115, 194) : '';
        const prevDate = prevLine ? parseUsDate(rangeX(prevLine, 505, 580)) : null;
        const nextDate = nextLine ? parseUsDate(rangeX(nextLine, 505, 580)) : null;
        const parts: string[] = [];
        if (prevName !== '' && prevDate === null && !/^Name$/iu.test(prevName))
          parts.push(prevName);
        if (nameSame !== '') parts.push(nameSame);
        if (nextName !== '' && nextDate === null && !/^Name$/iu.test(nextName))
          parts.push(nextName);
        rawName = words(parts.join(' '));
      }

      const holder = cleanMoPerson(rawName);
      if (holder === null) continue;

      const [, unitName, unitKind, officeTitle, bodyName] = unitSpec;
      const role = /^(?:President|Vice\s+President|Secretary|Treasurer)$/iu.test(officeCol)
        ? words(officeCol)
        : null;

      const row = makeMoRow({
        directory,
        county: 'Pettis',
        unitName,
        unitKind,
        officeTitle,
        bodyName,
        role,
        holder,
        termEnd: nextElection,
        asOf,
        readOn,
        sourceUrl,
      });
      if (row !== null) rows.push(row);
    }
  }

  return finalizeMoRows(rows);
}

// ============================================================================
// 13. AUDRAIN COUNTY — Communities HTML (Mayors & Village Board Chairs)
// ============================================================================

/**
 * Parses Audrain County `audraincounty.org/communities` HTML.
 * Emits ONLY printed `Mayor` and `Board of Trustees Chairman` names across 8 municipalities;
 * skips City Managers, City Administrators, City Clerks, addresses, and phone numbers.
 */
export function parseMoAudrainMunicipalHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'mo-audrain-municipal-directory',
  asOf: string | null = null,
): DirectoryRow[] {
  if (isHeldByMoTurnover(readOn, asOf)) return [];
  const prepared = html
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/(<\/(?:p|div|li|tr|h[1-6]|td|th)>)/giu, '\n$1');
  const $ = load(prepared);
  $('script, style, nav, footer, header, noscript').remove();
  const lines = $('body')
    .text()
    .replace(/\u00a0/gu, ' ')
    .replace(/\r/gu, '')
    .split('\n')
    .map((l) => words(l))
    .filter((l) => l !== '');

  const rows: DirectoryRow[] = [];
  let currentPlace = '';

  for (const line of lines) {
    // Handles both split-line format ("Mexico (Audrain County Seat)" then "Mayor: Vicki Briggs")
    // and merged block lines ("VandaliaFounded: 1871Population: 2,683Mayor: Ralph KudaCity Administrator:...")
    const placeInline = /^([A-Z][A-Za-z .'-]+?)(?:\s*\([^)]*\))?\s*Founded:/u.exec(line);
    if (placeInline?.[1]) {
      currentPlace = words(placeInline[1].replace(/\s+Village$/iu, ''));
    } else if (
      /^([A-Z][A-Za-z .'-]+?)(?:\s*\(Audrain\s+County\s+Seat\))?$/u.test(line) &&
      !/^(?:Top|DIRECTORY|Founded|Population|Mayor|Board|City|Phone|P\.?O\.?)/iu.test(line)
    ) {
      currentPlace = words(line.replace(/\s*\([^)]*\)/gu, '').replace(/\s+Village$/iu, ''));
    }

    const electedMatch =
      /(Mayor|Board\s+of\s+Trustees\s+Chairman):\s*([A-Z][A-Za-z .'-]+?)(?=(?:City\s+(?:Manager|Administrator|Clerk)|P\.?\s*O\.?\s*Box|\d{1,5}\s+[A-Z]|Phone:|$))/u.exec(
        line,
      );
    if (!electedMatch?.[1] || !electedMatch[2] || currentPlace === '') continue;

    const isChair = /Chairman/iu.test(electedMatch[1]);
    const holder = cleanMoPerson(electedMatch[2]);
    if (holder === null) continue;

    const row = makeMoRow({
      directory,
      county: 'Audrain',
      unitName: currentPlace,
      unitKind: isChair ? 'village' : 'city',
      officeTitle: isChair ? 'Chairman' : 'Mayor',
      bodyName: isChair ? 'Board of Trustees' : null,
      holder,
      termEnd: MO_APRIL_2027_ELECTION,
      asOf,
      readOn,
      sourceUrl,
    });
    if (row !== null) rows.push(row);
  }

  return finalizeMoRows(rows);
}

// ============================================================================
// 14. ANDREW COUNTY — Cities and Villages HTML Table (Mayors only)
// ============================================================================

/**
 * Parses Andrew County `andrewcounty.org/about-us/cities-and-villages/` table.
 * Reads ONLY the `Mayor` column (col 1); rows with an empty Mayor cell (Cosby, Country Club,
 * Rea) emit nothing so Clerks in col 2 are NEVER misread as elected officers.
 */
export function parseMoAndrewMunicipalHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'mo-andrew-municipal-directory',
  asOf: string | null = null,
): DirectoryRow[] {
  if (isHeldByMoTurnover(readOn, asOf)) return [];
  const $ = load(html);
  const rows: DirectoryRow[] = [];

  $('table').each((_, tbl) => {
    let mayorIdx = -1;
    let placeIdx = 0;
    $(tbl)
      .find('tr')
      .each((ri, tr) => {
        const cells = $(tr)
          .find('th, td')
          .map((__, c) => words($(c).text()))
          .get();
        if (ri === 0 || cells.some((c) => /^Mayor$/iu.test(c))) {
          cells.forEach((c, idx) => {
            if (/^Cities$/iu.test(c)) placeIdx = idx;
            if (/^Mayor$/iu.test(c)) mayorIdx = idx;
          });
          return;
        }
        if (mayorIdx < 0) return;

        const place = cells[placeIdx] ?? '';
        const mayorCell = cells[mayorIdx] ?? '';
        if (place === '' || /^Cities$/iu.test(place) || mayorCell === '') return;

        const holder = cleanMoPerson(mayorCell);
        if (holder === null) return;

        const row = makeMoRow({
          directory,
          county: 'Andrew',
          unitName: place,
          unitKind: 'city',
          officeTitle: 'Mayor',
          holder,
          termEnd: MO_APRIL_2027_ELECTION,
          asOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) rows.push(row);
      });
  });

  return finalizeMoRows(rows);
}

// ============================================================================
// 15. RALLS COUNTY — Communities HTML (Mayors only)
// ============================================================================

/**
 * Parses Ralls County `rallscountymo.gov/communities/` HTML.
 * Emits ONLY printed `Mayor` names (Center, New London, Perry, Hannibal, Monroe City);
 * skips Rensselaer (`Contact:` only, not an elected office), City Managers, Clerks, and phones.
 */
export function parseMoRallsMunicipalHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'mo-ralls-municipal-directory',
  asOf: string | null = null,
): DirectoryRow[] {
  if (isHeldByMoTurnover(readOn, asOf)) return [];
  const prepared = html
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/(<\/(?:p|div|li|tr|h[1-6]|td|th|section|article)>)/giu, '\n$1');
  const $ = load(prepared);
  $('script, style, nav, footer, header, noscript').remove();
  const lines = $('main, article, .entry-content, body')
    .first()
    .text()
    .replace(/\u00a0/gu, ' ')
    .replace(/\r/gu, '')
    .split('\n')
    .map((l) => words(l))
    .filter((l) => l !== '');

  const rows: DirectoryRow[] = [];
  let currentCity = '';

  for (const rawLine of lines) {
    const line = words(rawLine.replace(/^Skip\s+to\s+content/iu, ''));
    if (line === '') continue;
    // City names appear as ALL CAPS headings (CENTER, NEW LONDON, PERRY, HANNIBAL, MONROE CITY, RENSSELAER)
    const upperHeading = /^([A-Z][A-Z ]{2,25})$/u.exec(line);
    if (upperHeading?.[1] && !/^(?:SKIP|POPULATION|MAYOR|CLERK|CONTACT)/u.test(upperHeading[1])) {
      currentCity = normalizeCase(upperHeading[1]);
      continue;
    }

    // Fallback when blocks are concatenated inline: "CENTERPopulation: 538Mayor: Dennis McMillenClerk:..."
    const mergedMatches = [
      ...line.matchAll(
        /([A-Z][A-Z ]{2,20})Population:\s*[\d,]+\s*Mayor:\s*([A-Z][A-Za-z .'-]+?)(?=(?:City\s+Manager|Clerk|Contact|P\.?\s*O\.?\s*Box|\d{2,}|$))/gu,
      ),
    ];
    if (mergedMatches.length > 0) {
      for (const m of mergedMatches) {
        const city = normalizeCase(words(m[1] ?? ''));
        const holder = cleanMoPerson(m[2] ?? '');
        if (city === '' || holder === null) continue;
        const row = makeMoRow({
          directory,
          county: 'Ralls',
          unitName: city,
          unitKind: 'city',
          officeTitle: 'Mayor',
          holder,
          termEnd: MO_APRIL_2027_ELECTION,
          asOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) rows.push(row);
      }
      continue;
    }

    if (currentCity === '') continue;
    const mayorMatch = /^Mayor:\s*(.+)$/iu.exec(line);
    if (!mayorMatch?.[1]) continue;
    const holder = cleanMoPerson(mayorMatch[1]);
    if (holder === null) continue;

    const row = makeMoRow({
      directory,
      county: 'Ralls',
      unitName: currentCity,
      unitKind: 'city',
      officeTitle: 'Mayor',
      holder,
      termEnd: MO_APRIL_2027_ELECTION,
      asOf,
      readOn,
      sourceUrl,
    });
    if (row !== null) rows.push(row);
  }

  return finalizeMoRows(rows);
}

// ============================================================================
// 16. CARROLL COUNTY — City Officials 3-Column PDF (Mayors only)
// ============================================================================

/**
 * Parses Carroll County `https://www.carrollcountymo.gov/resources/` HTML page covering 18 of 19
 * organized township boards (trustee, two board members, clerk; Sugartree is omitted by the page).
 * Drops home addresses, phone numbers, and emails at parse time, skips `"Open Position"` rows
 * (Fairfield), enforces RSMo 65.110 township seat caps, and holds on 2027-04-06.
 */
export function parseMoCarrollTownshipsHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'mo-carroll-townships-directory',
  asOf: string | null = null,
): DirectoryRow[] {
  if (isHeldByMoTurnover(readOn, asOf)) return [];
  const prepared = html
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/(<\/(?:p|div|li|tr|h[1-6]|section|article|td|th)>)/giu, '\n$1');
  const $ = load(prepared);
  $('script, style, nav, footer, header, noscript, iframe').remove();
  const lines = $('body')
    .text()
    .replace(/\u00a0/gu, ' ')
    .replace(/\r/gu, '')
    .split('\n')
    .map((line) => words(line))
    .filter((line) => line !== '');

  const rows: DirectoryRow[] = [];
  let currentTwp = '';
  let pendingName: string | null = null;

  const CARROLL_TOWNSHIP_NAMES = new Set([
    'carrollton',
    'cherry valley',
    'combs',
    'dewitt',
    'de witt',
    'egypt',
    'eugene',
    'fairfield',
    'hill',
    'hurricane',
    'leslie',
    'miami',
    'moss creek',
    'prairie',
    'ridge',
    'rockford',
    'stokes mound',
    'sugartree',
    'trotter',
    'van horn',
    'wakenda',
    'washington',
  ]);

  const isCarrollTwpHeading = (line: string): string | null => {
    const withWord = /^([A-Z][A-Z .'-]{1,28}?)\s+TOWNSHIP(?:\s+BOARD|\s+OFFICIALS)?$/u.exec(line);
    if (withWord?.[1]) {
      const cleaned = normalizeCase(withWord[1]);
      if (!/^(?:Carroll|County|Missouri|Township)$/iu.test(cleaned)) return cleaned;
    }
    const titleCase = /^([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})\s+Township$/u.exec(line);
    if (titleCase?.[1] && !/^(?:Carroll|County|Missouri)$/iu.test(titleCase[1])) {
      return titleCase[1];
    }
    const bare = words(line).replace(/[:–—-]+$/u, '');
    const bareLower = bare.toLowerCase();
    if (
      CARROLL_TOWNSHIP_NAMES.has(bareLower) &&
      (bare === bare.toUpperCase() || !bare.includes(' '))
    ) {
      return normalizeCase(bare);
    }
    return null;
  };

  const classifyCarrollRole = (
    raw: string,
  ): { readonly officeTitle: string; readonly bodyName: string | null } | null => {
    const t = words(raw).replace(/[:–—-]+$/u, '');
    if (/^Trustee(?:\s*[/&]\s*Treasurer)?$/iu.test(t) || /^Township\s+Trustee$/iu.test(t)) {
      return { officeTitle: 'Trustee', bodyName: 'Township Board' };
    }
    if (/^(?:Township\s+)?Clerk$/iu.test(t)) {
      return { officeTitle: 'Clerk', bodyName: null };
    }
    if (/^(?:Township\s+)?Board\s+Member(?:\s*#?\d+)?$/iu.test(t) || /^Member$/iu.test(t)) {
      return { officeTitle: 'Board Member', bodyName: 'Township Board' };
    }
    return null;
  };

  const isContactOrNoise = (line: string): boolean =>
    /\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/u.test(line) ||
    /@/u.test(line) ||
    /^(?:P\.?\s*O\.?\s*Box|\d+\s+[A-Za-z]|RR\s*\d|Rt\.?\s*\d|Hwy\b|County\s+Road|CR\s*\d)/iu.test(
      line,
    ) ||
    /,\s*MO\s+\d{5}\b/iu.test(line) ||
    /^(?:Carroll\s+County|Resources|Township\s+Officials|City\s+Officials|Updated)/iu.test(line);

  for (const line of lines) {
    const twp = isCarrollTwpHeading(line);
    if (twp !== null) {
      currentTwp = twp;
      pendingName = null;
      continue;
    }
    if (currentTwp === '') continue;

    // Inline "Title: Name" or "Name - Title" on one line
    const inlineColon =
      /^(Trustee(?:\s*[/&]\s*Treasurer)?|(?:Township\s+)?Clerk|(?:Township\s+)?Board\s+Member(?:\s*#?\d+)?)\s*[:–—-]\s*(.+)$/iu.exec(
        line,
      );
    if (inlineColon?.[1] && inlineColon[2]) {
      pendingName = null;
      const role = classifyCarrollRole(inlineColon[1]);
      if (role === null || MO_VACANT_RE.test(words(inlineColon[2]))) continue;
      const stripped = words(
        inlineColon[2]
          .replace(/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}.*$/u, '')
          .replace(/\b\d+\s+[A-Za-z].*$/u, ''),
      );
      const holder = cleanMoPerson(stripped);
      if (holder === null) continue;
      const row = makeMoRow({
        directory,
        county: 'Carroll',
        unitName: currentTwp,
        unitKind: 'township',
        officeTitle: role.officeTitle,
        bodyName: role.bodyName,
        holder,
        termEnd: MO_APRIL_2027_ELECTION,
        asOf,
        readOn,
        sourceUrl,
      });
      if (row !== null) rows.push(row);
      continue;
    }

    // Standalone role line following a person name line
    const roleOnly = classifyCarrollRole(line);
    if (roleOnly !== null) {
      if (pendingName !== null && !MO_VACANT_RE.test(pendingName)) {
        const holder = cleanMoPerson(pendingName);
        if (holder !== null) {
          const row = makeMoRow({
            directory,
            county: 'Carroll',
            unitName: currentTwp,
            unitKind: 'township',
            officeTitle: roleOnly.officeTitle,
            bodyName: roleOnly.bodyName,
            holder,
            termEnd: MO_APRIL_2027_ELECTION,
            asOf,
            readOn,
            sourceUrl,
          });
          if (row !== null) rows.push(row);
        }
      }
      pendingName = null;
      continue;
    }

    if (MO_VACANT_RE.test(line)) {
      pendingName = null;
      continue;
    }

    if (isContactOrNoise(line)) {
      continue;
    }

    // Inline "Name, Title" or "Name - Title"
    const nameThenRole =
      /^([^,\d]+?)\s*(?:,|[-–—])\s*(Trustee(?:\s*[/&]\s*Treasurer)?|(?:Township\s+)?Clerk|(?:Township\s+)?Board\s+Member(?:\s*#?\d+)?)$/iu.exec(
        line,
      );
    if (nameThenRole?.[1] && nameThenRole[2]) {
      pendingName = null;
      const role = classifyCarrollRole(nameThenRole[2]);
      if (role === null || MO_VACANT_RE.test(words(nameThenRole[1]))) continue;
      const holder = cleanMoPerson(nameThenRole[1]);
      if (holder === null) continue;
      const row = makeMoRow({
        directory,
        county: 'Carroll',
        unitName: currentTwp,
        unitKind: 'township',
        officeTitle: role.officeTitle,
        bodyName: role.bodyName,
        holder,
        termEnd: MO_APRIL_2027_ELECTION,
        asOf,
        readOn,
        sourceUrl,
      });
      if (row !== null) rows.push(row);
      continue;
    }

    // Otherwise, treat a clean person-name line as pending for the title on the next line.
    if (!/\d/u.test(line) && cleanMoPerson(line) !== null) {
      pendingName = line;
    }
  }

  return finalizeMoRows(rows);
}

/**
 * Parses Carroll County `2025-Carroll-County-City-Officials.pdf` (3-column layout, 7 cities:
 * Bogard, DeWitt, Norborne, Bosworth, Hale, Tina, Carrollton).
 * Emits ONLY `Mayor:` entries and skips appointed `Clerk:` entries, addresses, phones, and emails.
 */
export function parseMoCarrollMunicipalPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory = 'mo-carroll-municipal-directory',
  asOf: string | null = '2025-06-17',
): DirectoryRow[] {
  if (isHeldByMoTurnover(readOn, asOf)) return [];
  const rows: DirectoryRow[] = [];
  const columns: readonly (readonly [number, number])[] = [
    [20, 215],
    [215, 405],
    [405, 620],
  ];

  for (const page of pages) {
    let detectedAsOf = asOf;
    for (const line of page) {
      const full = words(line.map((it) => it.str).join(' '));
      const upd = /Updated:\s*(\d{1,2}\/\d{1,2}\/20\d{2})/iu.exec(full);
      if (upd?.[1]) detectedAsOf = parseUsDate(upd[1]) ?? detectedAsOf;
    }

    for (const [xMin, xMax] of columns) {
      let currentCity = '';
      for (const line of page) {
        const cell = rangeX(line, xMin, xMax);
        if (cell === '') continue;
        if (/^(?:Carroll\s+County|Updated:|Clerk\s*:|P\.?\s*O\.?\s*Box|\d|.*@)/iu.test(cell)) {
          continue;
        }
        const mayorMatch = /^Mayor:\s*(.+)$/iu.exec(cell);
        if (mayorMatch?.[1]) {
          if (currentCity === '') continue;
          const holder = cleanMoPerson(mayorMatch[1]);
          if (holder === null) continue;
          const row = makeMoRow({
            directory,
            county: 'Carroll',
            unitName: currentCity,
            unitKind: 'city',
            officeTitle: 'Mayor',
            holder,
            termEnd: null,
            asOf: detectedAsOf,
            readOn,
            sourceUrl,
          });
          if (row !== null) rows.push(row);
          continue;
        }
        // Standalone city heading (Bogard, DeWitt, Norborne, Bosworth, Hale, Tina, Carrollton)
        if (/^[A-Z][A-Za-z ]{2,25}$/u.test(cell) && !/^(?:Street|nd|rd|th|st|fax)$/iu.test(cell)) {
          currentCity = words(cell);
        }
      }
    }
  }

  return finalizeMoRows(rows);
}

// ============================================================================
// DeKalb County MO (9 townships, 36 seats) & Linn County MO (14 townships, 56 seats)
// ============================================================================

const DEKALB_COUNTY_HEADER_SKIP_RE =
  /\b(?:presiding\s+commissioner|associate\s+commissioner|county\s+clerk|county\s+commission|collector|assessor|treasurer\s+of\s+dekalb|dekalb\s+county\s+officials)\b/iu;

const DEKALB_SCAN_PDF_RE = /\b(?:scan|scanned|map|boundary|plat)\b/iu;

/**
 * Discovers the April 2025 machine-readable township officials PDF on DeKalb County's
 * `townships.html` page while skipping the second scanned PDF on the same page.
 */
export function discoverMoDeKalbTownshipPdfUrl(html: string, baseUrl: string): string | null {
  const base = URL.parse(baseUrl);
  if (base === null) return null;
  const $ = load(html);
  const candidates: { readonly url: string; readonly priority: number }[] = [];

  $('a[href]').each((_idx, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    const label = words($(el).text());
    if (href === '' || !/\.pdf(?:$|\?)/iu.test(href)) return;
    const combined = `${href} ${label}`;
    if (DEKALB_SCAN_PDF_RE.test(combined)) return;
    const resolved = URL.parse(href, base);
    if (resolved === null || resolved.protocol !== 'https:') return;
    if (resolved.hostname.toLowerCase() !== base.hostname.toLowerCase()) return;

    const score =
      (/2025|2026|2027/u.test(combined) ? 4 : 0) +
      (/township|official|officer|board/iu.test(combined) ? 2 : 0);
    candidates.push({ url: resolved.href, priority: score });
  });

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.priority - a.priority);
  return candidates[0]?.url ?? null;
}

function classifyMoDeKalbTownshipOffice(
  rawOffice: string,
): { readonly officeTitle: string; readonly bodyName: string | null } | null {
  const text = words(rawOffice);
  if (text === '' || DEKALB_COUNTY_HEADER_SKIP_RE.test(text)) return null;
  if (/\btrustee[\s/-]*treasurer\b|\btrustee\b/iu.test(text)) {
    return { officeTitle: 'Trustee and Treasurer', bodyName: 'Township Board' };
  }
  if (/\bclerk\b/iu.test(text)) {
    return { officeTitle: 'Clerk', bodyName: 'Township Board' };
  }
  if (/\b(?:board\s*member|member)\b/iu.test(text)) {
    return { officeTitle: 'Board Member', bodyName: 'Township Board' };
  }
  return null;
}

/**
 * Parses DeKalb County MO township officials grid PDF (9 townships, 4 officers each under
 * RSMo 65.110). Township name stands only on the first row without the word "Township";
 * skips the 3 county officials at top of page, maps `Trustee-Treasurer` to `Trustee and Treasurer`,
 * and strips all street addresses and phone numbers at parse time.
 */
export function parseMoDeKalbTownshipsPdfPages(
  pages: readonly (readonly PdfLine[])[],
  sourceUrl: string,
  readOn: string,
  directory: string = 'mo-dekalb-townships-directory',
  asOf: string | null = '2025-04',
): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  let currentTownship = '';
  const seatCounts = new Map<string, { trustee: number; clerk: number; member: number }>();

  const bumpSeat = (town: string, officeTitle: string): boolean => {
    const key = town.toLowerCase();
    const counts = seatCounts.get(key) ?? { trustee: 0, clerk: 0, member: 0 };
    if (officeTitle === 'Trustee and Treasurer') {
      if (counts.trustee >= MO_TOWNSHIP_MAX_TRUSTEES) return false;
      counts.trustee += 1;
    } else if (officeTitle === 'Clerk') {
      if (counts.clerk >= MO_TOWNSHIP_MAX_CLERKS) return false;
      counts.clerk += 1;
    } else if (officeTitle === 'Board Member') {
      if (counts.member >= MO_TOWNSHIP_MAX_BOARD_MEMBERS) return false;
      counts.member += 1;
    }
    seatCounts.set(key, counts);
    return true;
  };

  for (const page of pages) {
    for (const line of page) {
      const full = words(line.map((it) => it.str).join(' '));
      if (full === '' || DEKALB_COUNTY_HEADER_SKIP_RE.test(full)) continue;
      if (/^township\s+name\s+office|^dekalb\s+county\s+township/iu.test(full)) continue;

      const sorted = [...line].sort((a, b) => a.x - b.x);
      // Expect grid columns: [Township (optional on continuation rows), Name, Office, ...]
      const twpCell = rangeX(sorted, 0, 145);
      const nameCell = rangeX(sorted, 145, 310);
      const officeCell = rangeX(sorted, 310, 460);

      if (
        twpCell !== '' &&
        !/^\d|^p\.?o\.?\s*box|commissioner|county\s+clerk|presiding/iu.test(twpCell)
      ) {
        currentTownship = words(twpCell.replace(/\btownship\b/giu, ''));
      }
      if (currentTownship === '') continue;

      const classified = classifyMoDeKalbTownshipOffice(officeCell);
      if (classified === null) continue;

      const holder = cleanMoPerson(nameCell);
      if (holder === null) continue;
      if (!bumpSeat(currentTownship, classified.officeTitle)) continue;

      const row = makeMoRow({
        directory,
        county: 'DeKalb',
        unitName: currentTownship,
        unitKind: 'township',
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        holder,
        termEnd: MO_APRIL_2027_ELECTION,
        asOf,
        readOn,
        sourceUrl,
      });
      if (row !== null) rows.push(row);
    }
  }

  return finalizeMoRows(rows);
}

/**
 * Parses Linn County MO township officials HTML table (`Township | Trustee | Clerk | Member | Member`,
 * offices as column headers, 14 townships × 4 seats = 56 seats under RSMo 65.110).
 * NOTE: The live Linn County page carries no date and is held in `HELD_COUNTY_LOCAL_DIRECTORIES`
 * until a dated edition or second source corroborates it after the last vote.
 */
export function parseMoLinnTownshipsHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory: string = 'mo-linn-townships-directory',
  asOf: string | null = null,
): DirectoryRow[] {
  const $ = load(html);
  $('nav, header, footer, aside, script, style').remove();

  const rows: DirectoryRow[] = [];
  const seenTownships = new Set<string>();

  $('table').each((_ti, table) => {
    const trs = $(table).find('tr').toArray();
    if (trs.length < 2) return;

    const headerCells = $(trs[0])
      .children('th,td')
      .toArray()
      .map((c) => words($(c).text()).toLowerCase());

    const twpIdx = headerCells.findIndex((h) => /\btownship\b/u.test(h));
    const trusteeIdx = headerCells.findIndex((h) => /\btrustee\b/u.test(h));
    const clerkIdx = headerCells.findIndex((h) => /\bclerk\b/u.test(h));
    const memberIdxs = headerCells
      .map((h, idx) => (/\bmember\b/u.test(h) ? idx : -1))
      .filter((idx) => idx >= 0);

    if (twpIdx < 0 || trusteeIdx < 0 || clerkIdx < 0 || memberIdxs.length === 0) return;

    for (const tr of trs.slice(1)) {
      const cells = $(tr)
        .children('td,th')
        .toArray()
        .map((c) => words($(c).text()));
      const rawTownship = cells[twpIdx] ?? '';
      const township = words(rawTownship.replace(/\btownship\b/giu, ''));
      if (township === '' || seenTownships.has(township.toLowerCase())) continue;
      seenTownships.add(township.toLowerCase());

      const colSpecs: readonly { readonly idx: number; readonly officeTitle: string }[] = [
        { idx: trusteeIdx, officeTitle: 'Trustee and Treasurer' },
        { idx: clerkIdx, officeTitle: 'Clerk' },
        ...memberIdxs.slice(0, MO_TOWNSHIP_MAX_BOARD_MEMBERS).map((idx) => ({
          idx,
          officeTitle: 'Board Member',
        })),
      ];

      for (const spec of colSpecs) {
        const holder = cleanMoPerson(cells[spec.idx] ?? '');
        if (holder === null) continue;
        const row = makeMoRow({
          directory,
          county: 'Linn',
          unitName: township,
          unitKind: 'township',
          officeTitle: spec.officeTitle,
          bodyName: 'Township Board',
          holder,
          termEnd: MO_APRIL_2027_ELECTION,
          asOf,
          readOn,
          sourceUrl,
        });
        if (row !== null) rows.push(row);
      }
    }
  });

  return finalizeMoRows(rows);
}

// ============================================================================
// Networked dispatcher for `shape: 'mo_local_book'`
// ============================================================================

/** Reads a Missouri county or regional local directory entry transiently in memory. */
export async function readMoLocalDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  if (entry.effective_from !== null && entry.effective_from > readOn) {
    return { kind: 'deferred', directory: entry.directory };
  }
  if (
    entry.turnover_hold_on !== null &&
    readOn >= entry.turnover_hold_on &&
    (entry.edition_date === null || entry.edition_date < entry.turnover_hold_on)
  ) {
    return finalizeDirectoryRead(entry.directory, entry.edition_link.direct_url, [], 0, []);
  }

  // --- Jackson County MO (Schools & Cities): WordPress media index lookup + even pages ONLY ---
  if (entry.directory === 'mo-jackson-school-boards' || entry.directory === 'mo-jackson-cities') {
    const category: MoJacksonMediaCategory =
      entry.directory === 'mo-jackson-cities' ? 'cities' : 'schools';
    let pdfUrl = entry.edition_link.direct_url;
    let editionDate = entry.edition_date;
    let documents = 0;

    const mediaRes = await streamTransient(ctx, MO_JACKSON_MEDIA_INDEX_URL, 'MO', 2_000_000);
    if (mediaRes.kind === 'ok') {
      documents += 1;
      try {
        const parsedJson: unknown = JSON.parse(mediaRes.bytes.toString('utf8'));
        const validated = MoJacksonMediaFeedSchema.safeParse(parsedJson);
        if (validated.success) {
          const selected = selectNewestMoJacksonMediaFiles(validated.data, readOn);
          if (selected.staleWarning) {
            ctx.log.warn('mo_jackson_media_stale', {
              directory: entry.directory,
              newestDate: selected.newestDate,
              readOn,
            });
          }
          const matched = selected.byCategory[category];
          if (matched !== undefined) {
            pdfUrl = matched.url;
            editionDate = matched.publishedDate;
          }
        }
      } catch {
        // Fall back to configured direct_url when media feed JSON is unreadable.
      }
    }

    const pdfFetch = await streamTransient(ctx, pdfUrl, 'MO', entry.max_bytes ?? undefined);
    if (pdfFetch.kind !== 'ok') return readFailure(entry.directory, pdfFetch);
    documents += 1;
    if (!isPdfBytes(pdfFetch.bytes)) {
      return { kind: 'format', directory: entry.directory, url: pdfFetch.finalUrl };
    }
    const evenPages = await extractEvenPdfPagesOnly(pdfFetch.bytes);
    const rows =
      entry.directory === 'mo-jackson-cities'
        ? parseMoJacksonCitiesPdfPages(
            evenPages,
            pdfFetch.finalUrl,
            readOn,
            entry.directory,
            editionDate,
          )
        : parseMoJacksonSchoolsPdfPages(
            evenPages,
            pdfFetch.finalUrl,
            readOn,
            entry.directory,
            editionDate,
          );
    return finalizeDirectoryRead(entry.directory, pdfFetch.finalUrl, rows, documents, []);
  }

  const fetched = await streamTransient(
    ctx,
    entry.edition_link.direct_url,
    'MO',
    entry.max_bytes ?? undefined,
  );
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);

  // --- DeKalb County MO (9 townships, 36 seats): text PDF linked on townships.html ---
  if (entry.directory === 'mo-dekalb-townships-directory') {
    const landingHtml = fetched.bytes.toString('utf8');
    const pdfUrl = discoverMoDeKalbTownshipPdfUrl(landingHtml, fetched.finalUrl);
    if (pdfUrl === null) {
      return { kind: 'not_found', directory: entry.directory, url: fetched.finalUrl };
    }
    const pdfFetch = await streamTransient(ctx, pdfUrl, 'MO', entry.max_bytes ?? undefined);
    if (pdfFetch.kind !== 'ok') return readFailure(entry.directory, pdfFetch);
    if (!isPdfBytes(pdfFetch.bytes)) {
      return { kind: 'format', directory: entry.directory, url: pdfFetch.finalUrl };
    }
    const pages = await pdfPageLines(pdfFetch.bytes);
    const rows = parseMoDeKalbTownshipsPdfPages(
      pages,
      pdfFetch.finalUrl,
      readOn,
      entry.directory,
      entry.edition_date,
    );
    return finalizeDirectoryRead(entry.directory, pdfFetch.finalUrl, rows, 2, []);
  }

  // --- Linn County MO (14 townships, 56 seats): undated web table, held unless dated/corroborated ---
  if (entry.directory === 'mo-linn-townships-directory') {
    if (entry.edition_date === null) {
      return { kind: 'deferred', directory: entry.directory };
    }
    const rows = parseMoLinnTownshipsHtml(
      fetched.bytes.toString('utf8'),
      fetched.finalUrl,
      readOn,
      entry.directory,
      entry.edition_date,
    );
    return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, 1, []);
  }

  // Multi-page regional directories (Boonslick, Meramec, SEMORPC)
  if (
    entry.directory === 'mo-boonslick-region-municipal-directory' ||
    entry.directory === 'mo-meramec-region-municipal-directory' ||
    entry.directory === 'mo-semorpc-municipal-directory'
  ) {
    const indexHtml = fetched.bytes.toString('utf8');
    const subLinks =
      entry.directory === 'mo-boonslick-region-municipal-directory'
        ? extractBoonslickCityLinks(indexHtml, fetched.finalUrl)
        : entry.directory === 'mo-meramec-region-municipal-directory'
          ? extractMeramecCityLinks(indexHtml, fetched.finalUrl)
          : extractSemorpcCountyLinks(indexHtml, fetched.finalUrl);

    if (subLinks.length === 0) {
      return { kind: 'not_found', directory: entry.directory, url: fetched.finalUrl };
    }

    const allRows: DirectoryRow[] = [];
    let documents = 1;
    for (const subUrl of subLinks) {
      const sub = await streamTransient(ctx, subUrl, 'MO', entry.max_bytes ?? undefined);
      if (sub.kind !== 'ok') continue;
      documents += 1;
      const subHtml = sub.bytes.toString('utf8');
      const subRows =
        entry.directory === 'mo-boonslick-region-municipal-directory'
          ? parseBoonslickCityPage(
              subHtml,
              sub.finalUrl,
              readOn,
              entry.directory,
              entry.edition_date,
            )
          : entry.directory === 'mo-meramec-region-municipal-directory'
            ? parseMeramecCityPage(
                subHtml,
                sub.finalUrl,
                readOn,
                entry.directory,
                entry.edition_date,
              )
            : parseSemorpcCountyPage(
                subHtml,
                sub.finalUrl,
                readOn,
                entry.directory,
                entry.edition_date,
              );
      allRows.push(...subRows);
    }
    const clean = finalizeMoRows(allRows);
    return finalizeDirectoryRead(entry.directory, fetched.finalUrl, clean, documents, []);
  }

  // DOCX directory (Barton County)
  if (entry.format === 'docx') {
    const paragraphs = extractDocxParagraphs(fetched.bytes);
    if (paragraphs.length === 0) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    const rows = parseMoBartonTownshipsParagraphs(
      paragraphs,
      fetched.finalUrl,
      readOn,
      entry.directory,
      entry.edition_date,
    );
    return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, 1, []);
  }

  // Single-page HTML directories (Daviess, Audrain, Andrew, Ralls)
  if (entry.format === 'html') {
    const html = fetched.bytes.toString('utf8');
    let rows: DirectoryRow[];
    switch (entry.directory) {
      case 'mo-daviess-local-directory':
        rows = parseMoDaviessHtml(
          html,
          fetched.finalUrl,
          readOn,
          entry.directory,
          entry.edition_date,
        );
        break;
      case 'mo-audrain-municipal-directory':
        rows = parseMoAudrainMunicipalHtml(
          html,
          fetched.finalUrl,
          readOn,
          entry.directory,
          entry.edition_date,
        );
        break;
      case 'mo-andrew-municipal-directory':
        rows = parseMoAndrewMunicipalHtml(
          html,
          fetched.finalUrl,
          readOn,
          entry.directory,
          entry.edition_date,
        );
        break;
      case 'mo-ralls-municipal-directory':
        rows = parseMoRallsMunicipalHtml(
          html,
          fetched.finalUrl,
          readOn,
          entry.directory,
          entry.edition_date,
        );
        break;
      case 'mo-carroll-townships-directory':
        rows = parseMoCarrollTownshipsHtml(
          html,
          fetched.finalUrl,
          readOn,
          entry.directory,
          entry.edition_date,
        );
        break;
      default:
        rows = [];
    }
    return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, 1, []);
  }

  // Single-document PDF directories (Bates, Texas, Vernon, SCOCOG, Jackson Schools, Polk Road, Pettis, Carroll)
  if (!isPdfBytes(fetched.bytes)) {
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }
  const pages = await pdfPageLines(fetched.bytes);
  let rows: DirectoryRow[];
  switch (entry.directory) {
    case 'mo-bates-townships-directory':
      rows = parseMoBatesTownshipsPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'mo-texas-townships-directory':
      rows = parseMoTexasTownshipsPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'mo-vernon-townships-directory':
      rows = parseMoVernonTownshipsPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'mo-scocog-municipal-directory':
      rows = parseScocogRosterPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'mo-jackson-school-boards':
      rows = parseMoJacksonSchoolsPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'mo-polk-special-districts':
      rows = parseMoPolkSpecialRoadPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'mo-pettis-local-directory':
      rows = parseMoPettisLocalPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    case 'mo-carroll-municipal-directory':
      rows = parseMoCarrollMunicipalPdfPages(
        pages,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    default:
      rows = [];
  }
  return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, 1, []);
}
