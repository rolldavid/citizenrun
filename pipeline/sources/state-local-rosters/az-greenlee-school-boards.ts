// Greenlee County, Arizona school district governing board roster PDF reader
// (`https://greenlee.az.gov/wp-content/uploads/2020/07/SCHOOL-BOARDS-1.pdf`).
//
// Reads active Greenlee County school board members (Clifton, Duncan, Morenci, Blue; skips
// non-active Eagle Elementary District 45 listed as "None") where the PDF prints a district
// heading, bulleted member name, and `"Must run in YYYY"` line. Excludes terms ending on or
// before 2026-12-31 and strips any contact fields at parse time.
import { z } from 'zod';
import { isHtmlAtPdfUrl } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import { extractAzPdfLines } from './az-unopposed-boards.ts';
import type { AzPdfTextExtractor } from './az-unopposed-boards.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { containsPii, scrubPiiText } from './unopposed-winners.ts';

export const SOURCE_IDS = ['az-greenlee-school-boards'] as const;

export const AZ_GREENLEE_SCHOOL_BOARDS_URL =
  'https://greenlee.az.gov/wp-content/uploads/2020/07/SCHOOL-BOARDS-1.pdf';

/** Terms ending on or before 2026-12-31 must never load as current. */
export const AZ_GREENLEE_MIN_TERM_END = '2027-01-01';

export const AZ_GREENLEE_SCHOOL_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AZ',
  name: 'Greenlee County — School Boards Roster',
  publisher: 'Greenlee County Elections / School Superintendent',
  url: AZ_GREENLEE_SCHOOL_BOARDS_URL,
  hosts: ['greenlee.az.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Reads active Greenlee County school board members and next election year ("Must run in YYYY") from the official county school boards PDF. Excludes 2026-ending terms and non-active Eagle Elementary.',
};

const MAX_PDF_BYTES = 5_000_000;
const SNAPSHOT_KEY = 'state-local-rosters/az-greenlee-school-boards/last-good.json';
const IsoDateSchema = z.iso.date();

const SnapshotSchema = z.object({
  version: z.literal(1),
  savedAt: z.string(),
  rows: z.array(z.custom<DirectoryRow>((val) => typeof val === 'object' && val !== null)),
});

const DISTRICT_HEADING_RE =
  /^(?:Clifton|Duncan|Morenci|Blue|Eagle|Greenlee)(?:\s+(?:Unified|Elementary|School|District|USD|ESD|School\s+Board))?(?:\s*(?:#|No\.?)\s*\d{1,3})?\s*:?$/iu;
const MUST_RUN_RE = /\bmust\s+run\s+in\s+(20[2-3]\d)\b/iu;
const BLOCKED_NAME_RE = /\b(?:none|vacant|vacancy|open|tbd|no\s+board|n\/a)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isActiveTermEnd(termEnd: string, readOn: string): boolean {
  return termEnd >= AZ_GREENLEE_MIN_TERM_END && !isTermEndBeyondReaderFloor(termEnd, readOn);
}

/** Normalizes Greenlee County PDF school headings into canonical Arizona school district names. */
export function normalizeGreenleeDistrictName(raw: string): string {
  const clean = words(raw).replace(/:+$/u, '').trim();
  const lower = clean.toLowerCase();
  if (lower.startsWith('clifton')) return 'Clifton Unified School District';
  if (lower.startsWith('duncan')) return 'Duncan Unified School District';
  if (lower.startsWith('morenci')) return 'Morenci Unified School District';
  if (lower.startsWith('blue')) return 'Blue Elementary School District';
  if (lower.startsWith('eagle')) return 'Eagle Elementary School District';
  return clean;
}

/**
 * Parses extracted text from Greenlee County's School Boards PDF (`heading`, bulleted name,
 * next line `"Must run in YYYY"`), keeping only active post-2026 terms and stripping any PII.
 */
export function parseAzGreenleeSchoolBoardsText(
  rawText: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly skippedExpired: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const { text: scrubbed } = scrubPiiText(rawText);

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let skippedExpired = 0;
  let currentDistrict: string | null = null;
  let pendingName: string | null = null;
  let recognizedDistricts = 0;

  const emitMember = (district: string, rawName: string, runYear: number): void => {
    const termEnd = `${String(runYear)}-12-31`;
    if (!isActiveTermEnd(termEnd, source.readOn)) {
      skippedExpired += 1;
      return;
    }
    const cleanName = words(rawName.replace(/^[•*·-]\s*/u, ''));
    if (cleanName === '' || BLOCKED_NAME_RE.test(cleanName) || containsPii(cleanName)) return;
    const holder = holderName(cleanName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanName, holder)
    ) {
      unread.push(`${district} | invalid_name`);
      return;
    }
    const dedupKey = `${district.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    rows.push(
      directoryRow({
        directory: AZ_GREENLEE_SCHOOL_BOARDS.key,
        unit: {
          state: 'AZ',
          name: district,
          kind: 'school_district',
          county: 'Greenlee',
        },
        officeTitle: 'Governing Board Member',
        bodyName: 'Governing Board',
        seat: null,
        holder,
        termStart: null,
        termEnd,
        termYears: 4,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${district} | ${holder.full} | Must run in ${String(runYear)}`,
        readOn: source.readOn,
      }),
    );
  };

  for (const rawLine of scrubbed.split(/\r?\n/u)) {
    const flat = words(rawLine);
    if (flat === '' || /^===\s*PAGE\b/iu.test(flat) || /^SCHOOL\s+BOARDS$/iu.test(flat)) {
      continue;
    }

    // Inline `"Eagle School Board: None"` or heading line
    const inlineNone = /^(Eagle\b[^:]*):\s*None$/iu.exec(flat);
    if (inlineNone !== null) {
      currentDistrict = null;
      pendingName = null;
      recognizedDistricts += 1;
      continue;
    }

    if (
      (DISTRICT_HEADING_RE.test(flat) ||
        /^(?:Clifton|Duncan|Morenci|Blue|Eagle)\s+(?:Unified|Elementary|School|USD|ESD)\b/iu.test(
          flat,
        )) &&
      !MUST_RUN_RE.test(flat)
    ) {
      currentDistrict = normalizeGreenleeDistrictName(flat);
      recognizedDistricts += 1;
      pendingName = null;
      continue;
    }

    if (currentDistrict === null) continue;

    if (BLOCKED_NAME_RE.test(flat) && !MUST_RUN_RE.test(flat)) {
      pendingName = null;
      continue;
    }

    const runMatch = MUST_RUN_RE.exec(flat);
    if (runMatch?.[1] !== undefined) {
      const year = Number(runMatch[1]);
      const before = words(
        flat
          .slice(0, runMatch.index)
          .replace(/^[•*·-]\s*/u, '')
          .replace(/[-–—,:|]+$/u, ''),
      );
      if (before !== '') {
        emitMember(currentDistrict, before, year);
      } else if (pendingName !== null) {
        emitMember(currentDistrict, pendingName, year);
      }
      pendingName = null;
      continue;
    }

    // Bullet or standalone member name line preceding `"Must run in YYYY"`
    const stripped = words(flat.replace(/^[•*·-]\s*/u, ''));
    if (stripped !== '' && !containsPii(stripped) && holderName(stripped)?.last !== null) {
      pendingName = stripped;
    }
  }

  if (recognizedDistricts === 0) return null;

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.holder?.full.toLowerCase() ?? ''}`,
      `${b.unit.name.toLowerCase()}|${b.holder?.full.toLowerCase() ?? ''}`,
    ),
  );
  return { rows, skippedExpired, unread };
}

function filterActiveSnapshotRows(
  rows: readonly DirectoryRow[],
  today: string,
): readonly DirectoryRow[] {
  return rows.filter((row) => row.termEnd !== null && isActiveTermEnd(row.termEnd, today));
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

/** Fetches and parses active Greenlee County school board members from the county PDF. */
export async function readAzGreenleeSchoolBoards(
  ctx: RunContext,
  options: {
    readonly previousRows?: readonly DirectoryRow[];
    readonly extractPdf?: AzPdfTextExtractor;
  } = {},
): Promise<DirectoryRead> {
  const directory = AZ_GREENLEE_SCHOOL_BOARDS.key;
  const page = await fetchBody(ctx, AZ_GREENLEE_SCHOOL_BOARDS_URL, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'AZ',
  });
  if (page.kind !== 'ok') {
    const previous = await loadLastGoodRows(ctx, options.previousRows);
    if (previous !== null) {
      const clean = cleanRows(previous);
      return {
        kind: 'ok',
        directory,
        rows: clean.rows,
        counts: countsOf(clean.rows, 0, clean.droppedContact, 0),
        refused: [],
        failed: [AZ_GREENLEE_SCHOOL_BOARDS_URL],
        unreadLines: [],
      };
    }
    return readFailure(directory, page);
  }

  if (isHtmlAtPdfUrl(page.finalUrl, page.contentType, page.bytes, true)) {
    return { kind: 'format', directory, url: page.finalUrl };
  }

  let pdfText: string;
  try {
    pdfText = await (options.extractPdf ?? extractAzPdfLines)(page.bytes);
  } catch {
    return { kind: 'format', directory, url: page.finalUrl };
  }

  const parsed = parseAzGreenleeSchoolBoardsText(pdfText, {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    const previous = await loadLastGoodRows(ctx, options.previousRows);
    if (previous !== null) {
      const clean = cleanRows(previous);
      return {
        kind: 'ok',
        directory,
        rows: clean.rows,
        counts: countsOf(clean.rows, 0, clean.droppedContact, 0),
        refused: [],
        failed: [page.finalUrl],
        unreadLines: [],
      };
    }
    return { kind: 'format', directory, url: page.finalUrl };
  }

  const cleaned = cleanRows(parsed.rows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory, url: page.finalUrl };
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
