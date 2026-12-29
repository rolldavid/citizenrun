// Mohave County, Arizona school district governing board members from the Mohave County School
// Superintendent (`https://www.mohave.gov/departments/school-superintendent/documents/governing-board-members/`).
//
// Reads all 14 accordion tables (13 K-12 school districts plus Western Arizona Vocational
// Education (WAVE) #50). Explicitly ignores the `Official Email` column and any contact fields at
// parse time so personal or official contact details never enter rows or quotes.
//
// Drops vacant seats and any member whose term ends on or before 2026-12-31 (the class of 2022 and
// 2026-expiring open seats, including seats whose Term Expiration note says "open seat in the 2026
// election ...") or prior to `readOn`, so expired terms never load as current. Appointed members
// sitting on elected school board seats are kept with `selection: 'appointed'`, while both
// `Elected` and `Appointed as if Elected` (A.R.S. § 15-424(D)) map to `selection: 'elected'`.
import { load } from 'cheerio';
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
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, SelectionMethod } from './types.ts';
import { containsPii, scrubPiiText } from './unopposed-winners.ts';

export const SOURCE_IDS = ['az-mohave-school-boards'] as const;

export const AZ_MOHAVE_SCHOOL_BOARDS_URL =
  'https://www.mohave.gov/departments/school-superintendent/documents/governing-board-members/';

export const AZ_MOHAVE_CANCELLATIONS_2026_URL =
  'https://www.mohave.gov/media/kpkjhqh3/2026-school-district-governing-board-election-cancellations-board-of-supervisors.pdf';

/** Class-of-2022 terms end on 2026-12-31 and must never load as current. */
export const AZ_MOHAVE_MIN_TERM_END = '2027-01-01';

export const AZ_MOHAVE_SCHOOL_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AZ',
  name: 'Mohave County School Superintendent — Governing Board Members',
  publisher: 'Mohave County School Superintendent',
  url: AZ_MOHAVE_SCHOOL_BOARDS_URL,
  hosts: ['www.mohave.gov'],
  form: 'html',
  cadence: 'weekly',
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
    'termStart',
    'termEnd',
    'termYears',
    'selection',
  ],
  notes:
    'Public county superintendent directory of Mohave County public school district and WAVE #50 governing boards. Drops email/contact columns at parse time, skips vacant seats, and excludes 2026-ending terms so only active post-2026 terms load.',
};

const MAX_HTML_BYTES = 2_000_000;
const MAX_PDF_BYTES = 5_000_000;
const SNAPSHOT_KEY = 'state-local-rosters/az-mohave-school-boards/last-good.json';
const IsoDateSchema = z.iso.date();

const SnapshotSchema = z.object({
  version: z.literal(1),
  savedAt: z.string(),
  rows: z.array(z.custom<DirectoryRow>((val) => typeof val === 'object' && val !== null)),
});

const HONORIFIC_RE = /^(?:(?:The\s+)?Hon(?:orable)?\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|open|tbd|none|pending|superintendent)\b/iu;
const OPEN_SEAT_YEAR_RE = /\bopen\s+seat\s+in\s+the\s+(20\d\d)\s+election\b/iu;
const YEAR_ONLY_RE = /^(20\d\d)$/u;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalizes Mohave accordion headings into Census-matchable Arizona school district names. */
export function normalizeMohaveDistrictName(raw: string): string {
  const clean = words(raw);
  if (/^Western\s+Arizona\s+Vocational\s+Education\b/iu.test(clean)) {
    return 'Western Arizona Vocational Education District #50';
  }
  return clean;
}

/**
 * Extracts the ISO `YYYY-12-31` term expiration date from Mohave's `Term Expiration` column.
 * Handles `"This open seat in the 2026 election ... ends in 2028"` by anchoring on the 2026
 * election year rather than the subsequent term's 2028 end year.
 */
export function parseMohaveTermEnd(raw: string): string | null {
  const clean = words(raw);
  const openSeat = OPEN_SEAT_YEAR_RE.exec(clean);
  if (openSeat?.[1] !== undefined) {
    return `${openSeat[1]}-12-31`;
  }
  const exactYear = YEAR_ONLY_RE.exec(clean);
  if (exactYear?.[1] !== undefined) {
    return `${exactYear[1]}-12-31`;
  }
  return null;
}

function parseMohaveSelection(raw: string): SelectionMethod | null {
  const clean = words(raw).toLowerCase();
  if (clean === 'elected' || clean === 'appointed as if elected') return 'elected';
  if (clean === 'appointed') return 'appointed';
  return null;
}

function isActiveTermEnd(termEnd: string, readOn: string): boolean {
  return termEnd >= AZ_MOHAVE_MIN_TERM_END && termEnd >= readOn;
}

/**
 * Parses the Mohave County School Superintendent Governing Board Members page into active
 * `DirectoryRow` entries, stripping emails/contacts and excluding 2026-ending or vacant seats.
 */
export function parseAzMohaveSchoolBoardsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const tables = $('table').toArray();
  if (tables.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let recognizedTables = 0;

  for (const tbl of tables) {
    const accordionBody = $(tbl).closest('.info.repeatable-content');
    const rawHeading =
      accordionBody.length > 0
        ? words(accordionBody.prev().text())
        : words($(tbl).prev('h2, h3, h4, p, strong').text());
    if (rawHeading === '') continue;

    const trs = $(tbl).find('tr').toArray();
    if (trs.length < 2) continue;

    const headers = $(trs[0])
      .find('th, td')
      .toArray()
      .map((cell) => words($(cell).text()).toLowerCase());

    const nameIdx = headers.findIndex((h) => h === 'name');
    const electionTypeIdx = headers.findIndex((h) => h === 'election type');
    const termLengthIdx = headers.findIndex((h) => h === 'term length');
    const termExpIdx = headers.findIndex((h) => h === 'term expiration');
    const yearElectedIdx = headers.findIndex((h) => h === 'year elected');
    const seatIdx = headers.findIndex((h) => h === 'school district' || h === 'seat');

    if (nameIdx < 0 || termExpIdx < 0) continue;
    recognizedTables += 1;

    const unitName = normalizeMohaveDistrictName(rawHeading);

    for (const tr of trs.slice(1)) {
      const cells = $(tr)
        .find('td, th')
        .toArray()
        .map((cell) => words($(cell).text()));
      const rawName = cells[nameIdx] ?? '';
      if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) continue;

      const rawTermExp = cells[termExpIdx] ?? '';
      const termEnd = parseMohaveTermEnd(rawTermExp);
      if (termEnd === null) {
        unread.push(`${unitName} | missing_term_end:${rawName}`);
        continue;
      }
      if (!isActiveTermEnd(termEnd, source.readOn)) {
        continue;
      }

      const strippedName = words(rawName.replace(HONORIFIC_RE, ''));
      const holder = holderName(strippedName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(strippedName, holder)
      ) {
        unread.push(`${unitName} | invalid_name:${strippedName}`);
        continue;
      }

      const rawElectionType = electionTypeIdx >= 0 ? (cells[electionTypeIdx] ?? '') : '';
      const selection = parseMohaveSelection(rawElectionType);

      const rawTermLength = termLengthIdx >= 0 ? (cells[termLengthIdx] ?? '') : '';
      const parsedTermYears = /^[1-8]$/u.test(rawTermLength) ? Number(rawTermLength) : null;

      const rawYearElected = yearElectedIdx >= 0 ? (cells[yearElectedIdx] ?? '') : '';
      const yearElectedMatch = YEAR_ONLY_RE.exec(rawYearElected);
      const termStart =
        yearElectedMatch?.[1] !== undefined
          ? `${String(Number(yearElectedMatch[1]) + 1)}-01-01`
          : null;

      const rawSeat = seatIdx >= 0 ? (cells[seatIdx] ?? '') : '';
      const seat = rawSeat === '' ? null : rawSeat;

      const dedupKey = `${unitName.toLowerCase()}|${(seat ?? '').toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const quoteParts = [
        unitName,
        seat === null ? 'Governing Board' : `Governing Board (${seat})`,
        holder.full,
        ...(rawElectionType !== '' ? [rawElectionType] : []),
        `Term Expiration: ${termEnd.slice(0, 4)}`,
      ];

      rows.push(
        directoryRow({
          directory: AZ_MOHAVE_SCHOOL_BOARDS.key,
          unit: {
            state: 'AZ',
            name: unitName,
            kind: 'school_district',
            county: 'Mohave',
          },
          officeTitle: 'Governing Board Member',
          bodyName: 'Governing Board',
          seat,
          holder,
          termStart,
          termEnd,
          termYears: parsedTermYears,
          selection,
          sourceUrl: source.sourceUrl,
          quote: quoteParts.join(' | '),
          readOn: source.readOn,
        }),
      );
    }
  }

  if (recognizedTables === 0) return null;

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${(a.seat ?? '').toLowerCase()}|${a.holder?.full.toLowerCase() ?? ''}`,
      `${b.unit.name.toLowerCase()}|${(b.seat ?? '').toLowerCase()}|${b.holder?.full.toLowerCase() ?? ''}`,
    ),
  );
  return { rows, unread };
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

const MOHAVE_CANCEL_DISTRICT_RE =
  /^(?<dist>.+?(?:\b(?:Elementary|Unified|Union\s+High|School)\s+(?:School\s+)?District|\bWestern\s+Arizona\s+Vocational\s+Education|\bWAVE|\bColorado\s+River\s+Union\s+High))(?:\s*(?:#|No\.?)\s*\d{1,3})?\s*:?$/iu;

const MOHAVE_NON_PERSON_RE =
  /\b(?:District|Schools?|Elementary|Unified|Union\s+High|Vocational|Education|Board\s+of\s+Supervisors|Colorado\s+River|Cancellation|Revised|Election|Superintendent|County|Mohave\s+Valley|Kingman|Lake\s+Havasu|Bullhead\s+City|Peach\s+Springs|Littlefield|Hackberry|Owens-Whitney|Valentine|Yucca)\b/iu;

/**
 * Parses Mohave County's 2026 School District Governing Board Election Cancellations PDF text
 * (`district with #`, followed by `Name [\t] 4 Year Term` / `2 Year Term`, optional trailing
 * `write in`, and open/no-candidate seats). Rejects district names as persons, strips PII, and
 * records open seats without inventing holders.
 */
export function parseAzMohaveCancellationsPdfText(
  rawText: string,
  source: { readonly sourceUrl: string; readonly readOn: string; readonly electionYear?: number },
): {
  readonly rows: readonly DirectoryRow[];
  readonly openSeats: number;
  readonly unread: readonly string[];
} {
  if (!IsoDateSchema.safeParse(source.readOn).success) {
    return { rows: [], openSeats: 0, unread: [] };
  }
  const electionYear = source.electionYear ?? 2026;
  const { text: scrubbed } = scrubPiiText(rawText);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let openSeats = 0;
  let currentUnit: string | null = null;

  for (const rawLine of scrubbed.split(/\r?\n/u)) {
    const trimmed = rawLine.trim();
    if (trimmed === '') continue;
    const flat = words(trimmed);
    if (
      /^===\s*PAGE\b/iu.test(flat) ||
      /^(?:MOHAVE\s+COUNTY|2026\s+SCHOOL\s+DISTRICT|BOARD\s+OF\s+SUPERVISORS|REVISED|CANDIDATE\s+NAME|TERM\s+LENGTH|ELECTION\s+CANCELLATIONS)/iu.test(
        flat,
      )
    ) {
      continue;
    }

    const dMatch = MOHAVE_CANCEL_DISTRICT_RE.exec(flat);
    if (dMatch?.groups?.['dist'] !== undefined && !/\b[24]\s*[-\s]?\s*year\s+term\b/iu.test(flat)) {
      currentUnit = normalizeMohaveDistrictName(
        dMatch.groups['dist'].replace(/\s*(?:#|No\.?)\s*\d{1,3}\s*$/iu, ''),
      );
      continue;
    }

    if (currentUnit === null) continue;

    // Count open seats where no candidate filed without ever inventing a holder.
    const noCandMatch =
      /(?:no\s+(?:candidates?|filings?|filers?)|vacant|vacancy|unfilled|open\s+seat)/iu.exec(flat);
    if (noCandMatch !== null) {
      const nMatch = /\b(\d{1,2})\s*(?:seats?|positions?|open)\b/iu.exec(flat);
      openSeats += nMatch?.[1] !== undefined ? Number(nMatch[1]) : 1;
      continue;
    }

    // Candidate line: `Name [\t or spaces] [write in] [4 Year Term | 2 Year Term]`
    const termMatch = /(?:\t+|\s+)([24])\s*[-\s]?\s*(?:yr\.?|year)\s*term\s*$/iu.exec(trimmed);
    if (termMatch?.[1] === undefined) continue;

    const termYears = Number(termMatch[1]);
    const rawName = words(
      trimmed
        .slice(0, termMatch.index)
        .replace(/\s*[-–—(]?\s*\bwrite[\s-]*in\b\s*\)?\s*$/iu, '')
        .replace(HONORIFIC_RE, ''),
    );
    if (
      rawName === '' ||
      BLOCKED_NAME_RE.test(rawName) ||
      MOHAVE_NON_PERSON_RE.test(rawName) ||
      containsPii(rawName)
    ) {
      unread.push(`${currentUnit} | skipped_non_person`);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${currentUnit} | invalid_name:${rawName}`);
      continue;
    }

    const termStart = `${String(electionYear + 1)}-01-01`;
    const termEnd = `${String(electionYear + termYears)}-12-31`;
    if (!isActiveTermEnd(termEnd, source.readOn)) continue;

    const dedupKey = `${currentUnit.toLowerCase()}||${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rows.push(
      directoryRow({
        directory: AZ_MOHAVE_SCHOOL_BOARDS.key,
        unit: {
          state: 'AZ',
          name: currentUnit,
          kind: 'school_district',
          county: 'Mohave',
        },
        officeTitle: 'Governing Board Member',
        bodyName: 'Governing Board',
        seat: null,
        holder,
        termStart,
        termEnd,
        termYears,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${currentUnit} | Governing Board | ${holder.full} | Appointed as if elected (${String(termYears)}-year term through ${termEnd})`,
        readOn: source.readOn,
      }),
    );
  }

  return { rows, openSeats, unread };
}

/** Fetches and parses active Mohave County school district governing board members and 2026 cancellations. */
export async function readAzMohaveSchoolBoards(
  ctx: RunContext,
  options: {
    readonly previousRows?: readonly DirectoryRow[];
    readonly extractPdf?: AzPdfTextExtractor;
  } = {},
): Promise<DirectoryRead> {
  const directory = AZ_MOHAVE_SCHOOL_BOARDS.key;
  const page = await fetchBody(ctx, AZ_MOHAVE_SCHOOL_BOARDS_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'AZ',
  });

  let pagesFetched = 0;
  const combinedRows: DirectoryRow[] = [];
  const seenKeys = new Set<string>();
  const unread: string[] = [];
  const failed: string[] = [];

  const pushUnique = (row: DirectoryRow): void => {
    const key = `${row.unit.name.toLowerCase()}|${(row.seat ?? '').toLowerCase()}|${row.holder?.full.toLowerCase() ?? ''}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    combinedRows.push(row);
  };

  if (page.kind === 'ok') {
    pagesFetched += 1;
    const html = new TextDecoder('utf-8').decode(page.bytes);
    const parsed = parseAzMohaveSchoolBoardsHtml(html, {
      sourceUrl: page.finalUrl,
      readOn: ctx.today,
    });
    if (parsed !== null) {
      for (const row of parsed.rows) pushUnique(row);
      unread.push(...parsed.unread);
    }
  }

  // Also fetch the 2026 Mohave school board cancellation PDF (gracefully optional if unavailable).
  const cancelPdf = await fetchBody(ctx, AZ_MOHAVE_CANCELLATIONS_2026_URL, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'AZ',
  });
  if (
    cancelPdf.kind === 'ok' &&
    !isHtmlAtPdfUrl(cancelPdf.finalUrl, cancelPdf.contentType, cancelPdf.bytes, true)
  ) {
    pagesFetched += 1;
    try {
      const pdfText = await (options.extractPdf ?? extractAzPdfLines)(cancelPdf.bytes);
      const parsedCancel = parseAzMohaveCancellationsPdfText(pdfText, {
        sourceUrl: cancelPdf.finalUrl,
        readOn: ctx.today,
        electionYear: 2026,
      });
      for (const row of parsedCancel.rows) pushUnique(row);
      unread.push(...parsedCancel.unread);
    } catch {
      unread.push('mohave-2026-cancellations | pdf_extract_failed');
    }
  }

  if (combinedRows.length === 0) {
    const previous = await loadLastGoodRows(ctx, options.previousRows);
    if (previous !== null) return preservedRead(directory, previous, AZ_MOHAVE_SCHOOL_BOARDS_URL);
    if (page.kind !== 'ok') return readFailure(directory, page);
    return { kind: 'format', directory, url: page.finalUrl };
  }

  const cleaned = cleanRows(combinedRows);
  if (cleaned.rows.length === 0) {
    const previous = await loadLastGoodRows(ctx, options.previousRows);
    if (previous !== null) return preservedRead(directory, previous, AZ_MOHAVE_SCHOOL_BOARDS_URL);
    return { kind: 'format', directory, url: AZ_MOHAVE_SCHOOL_BOARDS_URL };
  }

  const sorted = [...cleaned.rows].sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${(a.seat ?? '').toLowerCase()}|${a.holder?.full.toLowerCase() ?? ''}`,
      `${b.unit.name.toLowerCase()}|${(b.seat ?? '').toLowerCase()}|${b.holder?.full.toLowerCase() ?? ''}`,
    ),
  );

  await saveLastGoodRows(ctx, sorted);
  return {
    kind: 'ok',
    directory,
    rows: sorted,
    counts: countsOf(sorted, pagesFetched, cleaned.droppedContact, unread.length),
    refused: [],
    failed,
    unreadLines: withoutContact(unread),
  };
}
