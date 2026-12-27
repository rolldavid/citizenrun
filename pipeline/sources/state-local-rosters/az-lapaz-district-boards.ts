// La Paz County, Arizona special district and school district board members from the La Paz County
// Elections board chart PDF (`SPECIAL-DIST-BOARD-MEMBERS--rev-9-2025`).
//
// The 3-page PDF is laid out in two side-by-side columns (x < 320 pt left, x >= 320 pt right).
// Extracting positioned text items and splitting left/right columns preserves exact board-to-member
// and member-to-term-end alignment even when neighboring boards have different row counts.
//
// Excludes:
// - All rows whose Term End is 2026 or earlier (or prior to `readOn`), since the class of 2022
//   ended on 2026-12-31 and must not load as current;
// - Vacant seats and non-board staff lines (Superintendents, Principals, General Managers, footnotes);
// - The bottom section of page 3 (`WATER DISTRICTS THAT HOLD THEIR OWN ELECTIONS`), which covers
//   landowner-voted irrigation/drainage districts (A.R.S. Title 48 ch. 19, `elected: false`) that
//   also print no term dates;
// - Any contact details (checked via `cleanRows`).
import { extractTextItems, getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import { isHtmlAtPdfUrl } from '../../crawlers/text-pdf.ts';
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
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  SelectionMethod,
} from './types.ts';

export const SOURCE_IDS = ['az-lapaz-district-boards'] as const;

export const AZ_LAPAZ_DISTRICT_BOARDS_URL =
  'https://www.lapaz.gov/DocumentCenter/View/9352/SPECIAL-DIST-BOARD-MEMBERS--rev-9-2025';

/** Class-of-2022 terms end in 2026 and must never load as current. */
export const AZ_LAPAZ_MIN_TERM_END_YEAR = 2027;

export const AZ_LAPAZ_DISTRICT_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AZ',
  name: 'La Paz County — Special District and School District Board Members',
  publisher: 'La Paz County Elections',
  url: AZ_LAPAZ_DISTRICT_BOARDS_URL,
  hosts: ['www.lapaz.gov'],
  form: 'pdf',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'termEnd',
    'termYears',
    'selection',
  ],
  notes:
    'Two-column county elections PDF covering La Paz County fire, hospital, sanitary, domestic water improvement, and school district boards. Reads positioned PDF columns, excludes 2026-ending terms, skips staff/vacancies and landowner-voted irrigation districts, and drops any contact data.',
};

const MAX_PDF_BYTES = 5_000_000;
const COLUMN_SPLIT_X = 320;
const ROW_Y_TOLERANCE = 3;
const SNAPSHOT_KEY = 'state-local-rosters/az-lapaz-district-boards/last-good.json';
const IsoDateSchema = z.iso.date();

const SnapshotSchema = z.object({
  version: z.literal(1),
  savedAt: z.string(),
  rows: z.array(z.custom<DirectoryRow>((val) => typeof val === 'object' && val !== null)),
});

export type LapazPdfItem = {
  readonly x: number;
  readonly y: number;
  readonly text: string;
};

export type LapazPdfPage = readonly LapazPdfItem[];

export type LapazPdfExtractor = (bytes: Uint8Array) => Promise<readonly LapazPdfPage[]>;

const FILE_HEADER_RE = /^(?:[A-Z]:\\|SPECIAL\s+DISTRICT\s+BOARDS\b)/iu;
const SECTION_FIRE_RE = /^FIRE\s+DISTRICTS$/iu;
const SECTION_SCHOOL_RE = /^LA\s+PAZ\s+COUNTY\s+SCHOOL\s+DISTRICTS$/iu;
const SECTION_DWID_RE = /^DOMESTIC\s+WATER\s+IMPROVEMENT\s+DISTRICT$/iu;
const SECTION_LANDOWNER_RE = /^WATER\s+DISTRICTS\s+THAT\s+HOLD\s+THEIR\s+OWN\s+ELECTIONS$/iu;
const FOOTNOTE_RE = /^\*\s+.+\bcontact\s+person\b/iu;
const STAFF_RE = /\b(?:Super\.?|Superintendent|principal|Gen\s*Mgr|General\s+Manager)\b/iu;
const VACANT_RE = /^\s*vacant\s*$/iu;
const TERM_HEADER_RE = /^(?:Term\s+)?Term\s+End$/iu;
const YEAR_TOKEN_RE = /^(20\d\d)$/u;
const TERM_LEN_TOKEN_RE = /^([246])$/u;
const APPOINT_NOTE_RE = /\s*\(\s*\d{1,2}\/\d{2}\s*\)\s*/gu;
const PRES_ROLE_RE = /\s*\(\s*Pres\.?\s*\)\s*$/iu;
const DASH_ROLE_RE =
  /\s+-\s+(Chairman|Chair|Vice\s+Chair(?:man)?|Clerk|Secretary|Treasurer|President)\s*$/iu;
const DISTRICT_SEAT_PREFIX_RE = /^District\s*#?\s*(\d+)\s*-\s*(.+)$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

type DistrictSpec = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
};

/** Normalizes abbreviated La Paz board headings into Census-matchable unit names and kinds. */
export function normalizeLapazBoardName(raw: string, sectionKind: DirectoryUnitKind): DistrictSpec {
  const clean = words(raw);
  if (/^LA\s+PAZ\s+COUNTY\s+HOSPITAL\s+DIST\.?$/iu.test(clean)) {
    return { unitName: 'La Paz County Hospital District', unitKind: 'special_district' };
  }
  if (/^BUCKSKIN\s+SANITARY\s+DISTRICT$/iu.test(clean)) {
    return { unitName: 'Buckskin Sanitary District', unitKind: 'special_district' };
  }
  if (/^Bicentennial\s+U\.?H\.?S\.?\s*#?\s*76$/iu.test(clean)) {
    return {
      unitName: 'Bicentennial Union High School District #76',
      unitKind: 'school_district',
    };
  }
  if (/^Bouse\s+Elem\.?\s*#?\s*26$/iu.test(clean)) {
    return { unitName: 'Bouse Elementary School District #26', unitKind: 'school_district' };
  }
  if (/^Parker\s+Unified\s+District\s*#?\s*27$/iu.test(clean)) {
    return { unitName: 'Parker Unified School District #27', unitKind: 'school_district' };
  }
  if (/^Quartzsite\s+Elementary\s*#?\s*4$/iu.test(clean)) {
    return {
      unitName: 'Quartzsite Elementary School District #4',
      unitKind: 'school_district',
    };
  }
  if (/^Salome\s+Cons\.?\s+Elem\.?\s*#?\s*30$/iu.test(clean)) {
    return {
      unitName: 'Salome Consolidated Elementary School District #30',
      unitKind: 'school_district',
    };
  }
  if (/^Wenden\s+Elem\.?\s*#?\s*19$/iu.test(clean)) {
    return { unitName: 'Wenden Elementary School District #19', unitKind: 'school_district' };
  }
  if (/^W\.?A\.?V\.?E\.?\s+District\s*#?\s*50$/iu.test(clean)) {
    return {
      unitName: 'Western Arizona Vocational Education District #50',
      unitKind: 'school_district',
    };
  }
  if (/^AWC\s+Governing\s+Board\s+Dist\.?$/iu.test(clean)) {
    return { unitName: 'Arizona Western College', unitKind: 'school_district' };
  }
  if (/^Cibola\s+Water\s+Improvement$/iu.test(clean)) {
    return {
      unitName: 'Cibola Domestic Water Improvement District',
      unitKind: 'special_district',
    };
  }
  if (/^Ehrenberg\s+Improvement\s+Dist\.?$/iu.test(clean)) {
    return { unitName: 'Ehrenberg Improvement District', unitKind: 'special_district' };
  }
  if (/\bDWID$/u.test(clean)) {
    return {
      unitName: words(clean.replace(/\bDWID$/u, 'Domestic Water Improvement District')),
      unitKind: 'special_district',
    };
  }
  if (/\bDist\.?$/iu.test(clean)) {
    return {
      unitName: words(clean.replace(/\bDist\.?$/iu, 'District')),
      unitKind: sectionKind,
    };
  }
  return { unitName: clean, unitKind: sectionKind };
}

function groupByRow(items: readonly LapazPdfItem[]): readonly (readonly LapazPdfItem[])[] {
  const buckets: { y: number; items: LapazPdfItem[] }[] = [];
  for (const item of items) {
    const text = words(item.text);
    if (text === '') continue;
    const match = buckets.find((b) => Math.abs(b.y - item.y) <= ROW_Y_TOLERANCE);
    if (match !== undefined) {
      match.items.push({ ...item, text });
    } else {
      buckets.push({ y: item.y, items: [{ ...item, text }] });
    }
  }
  buckets.sort((a, b) => b.y - a.y);
  return buckets.map((bucket) => [...bucket.items].sort((a, b) => a.x - b.x));
}

function normalizeLapazName(raw: string): {
  readonly name: string;
  readonly role: string | null;
  readonly seat: string | null;
  readonly selection: SelectionMethod;
} {
  let text = words(raw).replace(/^\*\s*/u, '');
  let selection: SelectionMethod = 'elected';
  const withoutAppointNote = words(text.replace(APPOINT_NOTE_RE, ' '));
  if (withoutAppointNote !== text) {
    selection = 'appointed';
    text = withoutAppointNote;
  }

  let seat: string | null = null;
  const seatPrefix = DISTRICT_SEAT_PREFIX_RE.exec(text);
  if (seatPrefix?.[1] !== undefined && seatPrefix[2] !== undefined) {
    seat = `District ${seatPrefix[1]}`;
    text = words(seatPrefix[2]);
  }

  let role: string | null = null;
  if (PRES_ROLE_RE.test(text)) {
    role = 'President';
    text = words(text.replace(PRES_ROLE_RE, ''));
  } else {
    const dashRole = DASH_ROLE_RE.exec(text);
    if (dashRole?.[1] !== undefined) {
      role = words(dashRole[1]);
      text = words(text.replace(DASH_ROLE_RE, ''));
    }
  }

  // Normalize lowercase middle-word typos like "Maria De jesus Martinez" for strict holderName parsing.
  text = text.replace(/\b(De)\s+([a-z])(\p{L}+)/gu, (_m, p1: string, c: string, rest: string) => {
    return `${p1} ${c.toUpperCase()}${rest}`;
  });

  return { name: text, role, seat, selection };
}

function isActiveTermEndYear(year: number, readOn: string): boolean {
  if (year < AZ_LAPAZ_MIN_TERM_END_YEAR) return false;
  return `${String(year)}-12-31` >= readOn;
}

/**
 * Parses positioned text items from the 3-page La Paz County Special District Board Members PDF
 * into active `DirectoryRow` entries (excluding 2026-ending terms, vacancies, staff, and
 * landowner-voted irrigation/drainage districts).
 */
export function parseAzLapazBoardPages(
  pages: readonly LapazPdfPage[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  if (pages.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let recognizedBoards = 0;

  for (const pageItems of pages) {
    // Detect section kind and landowner cutoff y-coordinate across the whole page.
    let sectionKind: DirectoryUnitKind = 'special_district';
    let landownerCutoffY = -Infinity;

    for (const item of pageItems) {
      const t = words(item.text);
      if (SECTION_SCHOOL_RE.test(t)) sectionKind = 'school_district';
      else if (SECTION_FIRE_RE.test(t) || SECTION_DWID_RE.test(t)) {
        sectionKind = 'special_district';
      }
      if (SECTION_LANDOWNER_RE.test(t)) {
        landownerCutoffY = Math.max(landownerCutoffY, item.y + ROW_Y_TOLERANCE);
      }
    }

    const filteredItems = pageItems.filter((item) => item.y > landownerCutoffY);
    const leftItems = filteredItems.filter((item) => item.x < COLUMN_SPLIT_X);
    const rightItems = filteredItems.filter((item) => item.x >= COLUMN_SPLIT_X);

    for (const columnItems of [leftItems, rightItems]) {
      const groupedRows = groupByRow(columnItems);
      let currentBoard: DistrictSpec | null = null;

      for (const lineItems of groupedRows) {
        const texts = lineItems.map((it) => it.text);
        const joined = words(texts.join(' '));
        if (
          joined === '' ||
          FILE_HEADER_RE.test(joined) ||
          SECTION_FIRE_RE.test(joined) ||
          SECTION_SCHOOL_RE.test(joined) ||
          SECTION_DWID_RE.test(joined) ||
          SECTION_LANDOWNER_RE.test(joined) ||
          FOOTNOTE_RE.test(joined) ||
          TERM_HEADER_RE.test(joined)
        ) {
          continue;
        }

        // Board heading row with `Term End` on the same row (e.g., `Bouse Fire District | Term End`
        // or `Term | Bicentennial U.H.S. #76 | Term End`).
        const hasTermEndHeader = texts.some((t) => /^Term\s+End$/iu.test(t));
        if (hasTermEndHeader) {
          const headingParts = texts.filter((t) => !/^Term(?:\s+End)?$/iu.test(t));
          const headingText = words(headingParts.join(' '));
          if (headingText !== '') {
            currentBoard = normalizeLapazBoardName(headingText, sectionKind);
            recognizedBoards += 1;
          }
          continue;
        }

        // Standalone board heading row (e.g., `LA PAZ COUNTY HOSPITAL DIST.` or `BUCKSKIN SANITARY DISTRICT`)
        // whose `Term End` header sits on the next line.
        if (
          texts.length === 1 &&
          /\b(?:HOSPITAL\s+DIST\.?|SANITARY\s+DISTRICT|FIRE\s+DISTRICT|DWID)\b/iu.test(joined)
        ) {
          currentBoard = normalizeLapazBoardName(joined, sectionKind);
          recognizedBoards += 1;
          continue;
        }

        if (currentBoard === null) continue;
        if (STAFF_RE.test(joined)) continue;

        // Member row: trailing 4-digit Term End year, optional leading term length (`2`/`4`/`6`),
        // middle text containing member name (and optional `(7/25)` / `(Pres)` / `- Clerk`).
        const lastToken = texts.at(-1) ?? '';
        const yearMatch = YEAR_TOKEN_RE.exec(lastToken);
        if (yearMatch?.[1] === undefined) {
          continue;
        }
        const termEndYear = Number(yearMatch[1]);
        const bodyTokens = texts.slice(0, -1);
        let termYears: number | null = null;
        if (bodyTokens.length >= 2 && TERM_LEN_TOKEN_RE.test(bodyTokens[0] ?? '')) {
          termYears = Number(bodyTokens[0]);
          bodyTokens.shift();
        }

        const rawMember = words(bodyTokens.join(' '));
        if (rawMember === '' || VACANT_RE.test(rawMember) || STAFF_RE.test(rawMember)) {
          continue;
        }
        if (!isActiveTermEndYear(termEndYear, source.readOn)) {
          continue;
        }

        const parsedMember = normalizeLapazName(rawMember);
        if (parsedMember.name === '' || VACANT_RE.test(parsedMember.name)) continue;

        const holder = holderName(parsedMember.name);
        if (
          holder === null ||
          holder.first === null ||
          holder.last === null ||
          hasUnsafeComma(parsedMember.name, holder)
        ) {
          unread.push(`${currentBoard.unitName} | invalid_name:${parsedMember.name}`);
          continue;
        }

        const isSchool = currentBoard.unitKind === 'school_district';
        const yearText = String(termEndYear);
        const termEnd = isSchool ? `${yearText}-12-31` : yearText;
        const officeTitle = isSchool ? 'Governing Board Member' : 'Board Member';
        const bodyName = isSchool ? 'Governing Board' : 'Board of Directors';

        const dedupKey = `${currentBoard.unitName.toLowerCase()}|${(parsedMember.seat ?? '').toLowerCase()}|${holder.full.toLowerCase()}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);

        const quoteParts = [
          currentBoard.unitName,
          parsedMember.seat === null ? bodyName : `${bodyName} (${parsedMember.seat})`,
          parsedMember.role === null ? holder.full : `${holder.full} (${parsedMember.role})`,
          `Term End: ${yearText}`,
        ];

        rows.push(
          directoryRow({
            directory: AZ_LAPAZ_DISTRICT_BOARDS.key,
            unit: {
              state: 'AZ',
              name: currentBoard.unitName,
              kind: currentBoard.unitKind,
              county: 'La Paz',
            },
            officeTitle,
            bodyName,
            seat: parsedMember.seat,
            holder,
            role: parsedMember.role,
            termEnd,
            termYears,
            selection: parsedMember.selection,
            sourceUrl: source.sourceUrl,
            quote: quoteParts.join(' | '),
            readOn: source.readOn,
          }),
        );
      }
    }
  }

  if (recognizedBoards === 0) return null;

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${(a.seat ?? '').toLowerCase()}|${a.holder?.full.toLowerCase() ?? ''}`,
      `${b.unit.name.toLowerCase()}|${(b.seat ?? '').toLowerCase()}|${b.holder?.full.toLowerCase() ?? ''}`,
    ),
  );
  return { rows, unread };
}

/** Extracts positioned PDF text items per page from La Paz County board chart PDF bytes. */
export async function extractLapazPdfPages(bytes: Uint8Array): Promise<readonly LapazPdfPage[]> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  const { items: pageArrays } = await extractTextItems(pdf);
  return pageArrays.map((pageItems) =>
    pageItems
      .filter((it) => typeof it.str === 'string' && it.str.trim() !== '')
      .map((it) => ({
        x: it.x,
        y: it.y,
        text: it.str,
      })),
  );
}

function filterActiveSnapshotRows(
  rows: readonly DirectoryRow[],
  today: string,
): readonly DirectoryRow[] {
  return rows.filter((row) => {
    if (row.termEnd === null) return false;
    const year = Number(row.termEnd.slice(0, 4));
    return Number.isInteger(year) && isActiveTermEndYear(year, today);
  });
}

async function loadLastGoodRows(
  ctx: RunContext,
  explicit?: readonly DirectoryRow[],
): Promise<readonly DirectoryRow[] | null> {
  const raw =
    explicit !== undefined && explicit.length > 0
      ? explicit
      : await ctx.bucket
          .getJson(SNAPSHOT_KEY, SnapshotSchema)
          .then((saved) => (saved !== null && saved.rows.length > 0 ? saved.rows : null))
          .catch(() => null);
  if (raw === null) return null;
  const active = filterActiveSnapshotRows(raw, ctx.today);
  return active.length > 0 ? active : null;
}

async function saveLastGoodRows(ctx: RunContext, rows: readonly DirectoryRow[]): Promise<void> {
  if (rows.length === 0) return;
  try {
    await ctx.bucket.putJson(
      SNAPSHOT_KEY,
      { version: 1, savedAt: ctx.now.toISOString(), rows: [...rows] },
      SnapshotSchema,
    );
  } catch {
    // Non-fatal: snapshot persistence should never fail an otherwise valid read.
  }
}

function preservedRead(
  directory: string,
  previousRows: readonly DirectoryRow[],
  failedUrl: string,
): DirectoryRead {
  const clean = cleanRows(previousRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 0, clean.droppedContact, 0),
    refused: [],
    failed: [failedUrl],
    unreadLines: [],
  };
}

/** Fetches and parses active La Paz County special district and school district board members. */
export async function readAzLapazDistrictBoards(
  ctx: RunContext,
  options: {
    readonly previousRows?: readonly DirectoryRow[];
    readonly extractPages?: LapazPdfExtractor;
  } = {},
): Promise<DirectoryRead> {
  const directory = AZ_LAPAZ_DISTRICT_BOARDS.key;
  const file = await fetchBody(ctx, AZ_LAPAZ_DISTRICT_BOARDS_URL, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'AZ',
  });
  if (file.kind !== 'ok') {
    const previous = await loadLastGoodRows(ctx, options.previousRows);
    if (previous !== null) return preservedRead(directory, previous, AZ_LAPAZ_DISTRICT_BOARDS_URL);
    return readFailure(directory, file);
  }
  if (isHtmlAtPdfUrl(file.finalUrl, file.contentType, file.bytes, true)) {
    const previous = await loadLastGoodRows(ctx, options.previousRows);
    if (previous !== null) return preservedRead(directory, previous, file.finalUrl);
    return { kind: 'format', directory, url: file.finalUrl };
  }

  let pages: readonly LapazPdfPage[];
  try {
    const extractor = options.extractPages ?? extractLapazPdfPages;
    pages = await extractor(file.bytes);
  } catch {
    const previous = await loadLastGoodRows(ctx, options.previousRows);
    if (previous !== null) return preservedRead(directory, previous, file.finalUrl);
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const parsed = parseAzLapazBoardPages(pages, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    const previous = await loadLastGoodRows(ctx, options.previousRows);
    if (previous !== null) return preservedRead(directory, previous, file.finalUrl);
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const cleaned = cleanRows(parsed.rows);
  if (cleaned.rows.length === 0) {
    const previous = await loadLastGoodRows(ctx, options.previousRows);
    if (previous !== null) return preservedRead(directory, previous, file.finalUrl);
    return { kind: 'format', directory, url: file.finalUrl };
  }

  await saveLastGoodRows(ctx, cleaned.rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: withoutContact(parsed.unread),
  };
}
