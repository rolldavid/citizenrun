// Navajo Nation 110 Chapters official directory reader.
// Reads ONLY the public officials tab (`gid=1`) of the Navajo Nation Division of Community
// Development Chapter Directory spreadsheet as CSV — never reads tabs containing phone numbers
// or administrative staff.
//
// Guards enforced:
// - Completeness gate: rejects any read returning fewer than 100 chapters (caller keeps prior rows).
// - Council delegate gate: the sheet's council delegate column covers the 2023-2027 term and is
//   suppressed automatically on or after 2027-01-01 until the new council is sworn in.
// - Vacancy handling: Vacant / N/A / TBD / blank cells are counted as vacant, never as holders.
// - Personal-data guard: strips any contact details via `cleanRows`.
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  words,
} from './state-local-rosters/types.ts';
import type { DirectoryRead, DirectoryRow, DirectoryUnit } from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['navajo-chapters'] as const;
export const NAVAJO_CHAPTERS_KEY = 'navajo-chapters';
export const NAVAJO_CHAPTERS_CSV_URL =
  'https://docs.google.com/spreadsheets/d/19pHQM1NK5gB6ky_uS7Bne3fkPDkEhqqyxDerTMqtmYI/export?format=csv&gid=1';
export const NAVAJO_MIN_CHAPTER_COUNT = 100;

const IsoDateSchema = z.iso.date();

const AGENCY_CODE_RE = /^(?:CH|ENA|FD|FDA|SR|NNA|NA|WNA|WA|EA|[A-Z]{2,3}(?:-[A-Z]{2,3})?)$/;
const VACANT_RE = /vacan|^\W*$|^n\/a$|^tbd$/i;

export type NavajoChapterParseResult = {
  readonly kind: 'ok' | 'incomplete';
  readonly chapterCount: number;
  readonly rows: readonly DirectoryRow[];
  readonly vacantOfficerCount: number;
  readonly boardMemberCount: number;
  readonly councilDelegateIncluded: boolean;
  readonly droppedContact: number;
};

function joinName(first: string | undefined, last: string | undefined): string {
  return words(`${first ?? ''} ${last ?? ''}`);
}

/**
 * Parses the Navajo Nation Chapter Directory officials CSV (`gid=1`).
 * Expected column layout:
 * 0: Chapter, 1: Agency, 2-3: Council Delegate (First, Last),
 * 4-5: President (First, Last), 6-7: Vice President (First, Last),
 * 8-9: Secretary/Treasurer (First, Last), 10: Grazing/Land/Farm Board.
 */
export function parseNavajoChaptersCsv(
  csvText: string,
  opts: {
    readonly readOn: string;
    readonly sourceUrl?: string;
    /** Defaults to false on or after 2027-01-01 because the sheet's delegate column ends Jan 2027. */
    readonly includeCouncilDelegates?: boolean;
    readonly minChapters?: number;
  },
): NavajoChapterParseResult {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    throw new Error(`Invalid readOn date: ${opts.readOn}`);
  }
  const sourceUrl = opts.sourceUrl ?? NAVAJO_CHAPTERS_CSV_URL;
  const includeDelegates = opts.includeCouncilDelegates ?? opts.readOn < '2027-01-01';
  const minChapters = opts.minChapters ?? NAVAJO_MIN_CHAPTER_COUNT;

  const records: string[][] = parseCsv(csvText, {
    bom: true,
    relax_column_count: true,
    skip_empty_lines: true,
  });

  const dataRows = records.slice(1).filter((row) => AGENCY_CODE_RE.test((row[1] ?? '').trim()));

  if (dataRows.length < minChapters) {
    return {
      kind: 'incomplete',
      chapterCount: dataRows.length,
      rows: [],
      vacantOfficerCount: 0,
      boardMemberCount: 0,
      councilDelegateIncluded: includeDelegates,
      droppedContact: 0,
    };
  }

  const rawRows: DirectoryRow[] = [];
  let vacantOfficerCount = 0;
  let boardMemberCount = 0;

  const officerCols: readonly (readonly [string, number])[] = [
    ['Chapter President', 4],
    ['Chapter Vice President', 6],
    ['Chapter Secretary/Treasurer', 8],
  ];

  for (const row of dataRows) {
    const chapter = words(row[0] ?? '');
    const agency = words(row[1] ?? '');
    if (chapter === '') continue;

    const unit: DirectoryUnit = {
      state: 'AZ',
      kind: 'special_district',
      name: `${chapter} Chapter`,
      county: agency,
    };

    for (const [officeTitle, colIdx] of officerCols) {
      const fullName = joinName(row[colIdx], row[colIdx + 1]);
      if (VACANT_RE.test(fullName)) {
        vacantOfficerCount += 1;
        continue;
      }
      const holder = holderName(fullName);
      if (holder === null || holder.first === null || holder.last === null) continue;
      rawRows.push(
        directoryRow({
          directory: NAVAJO_CHAPTERS_KEY,
          unit,
          officeTitle,
          bodyName: 'Chapter Officials',
          holder,
          termStart: '2025',
          termEnd: '2029',
          selection: 'elected',
          sourceUrl,
          quote: `${chapter} (${agency}) | ${officeTitle}: ${holder.full}`,
          readOn: opts.readOn,
        }),
      );
    }

    if (includeDelegates) {
      const delName = joinName(row[2], row[3]);
      if (!VACANT_RE.test(delName)) {
        const holder = holderName(delName);
        if (holder !== null && holder.first !== null && holder.last !== null) {
          rawRows.push(
            directoryRow({
              directory: NAVAJO_CHAPTERS_KEY,
              unit,
              officeTitle: 'Council Delegate',
              bodyName: 'Navajo Nation Council',
              holder,
              termStart: '2023',
              termEnd: '2027-01',
              selection: 'elected',
              sourceUrl,
              quote: `${chapter} (${agency}) | Council Delegate: ${holder.full}`,
              readOn: opts.readOn,
            }),
          );
        }
      }
    }

    const grazingCell = row[10] ?? '';
    const boardMembers = grazingCell
      .split(/[,/]|FB\s+/u)
      .map((s) => words(s))
      .filter((s) => s !== '' && !VACANT_RE.test(s));
    for (const memberName of boardMembers) {
      const holder = holderName(memberName);
      if (holder === null || holder.first === null || holder.last === null) continue;
      boardMemberCount += 1;
      rawRows.push(
        directoryRow({
          directory: NAVAJO_CHAPTERS_KEY,
          unit,
          officeTitle: 'Grazing/Land/Farm Board Member',
          bodyName: 'Chapter Grazing/Land/Farm Board',
          holder,
          termStart: '2025',
          termEnd: '2029',
          selection: 'elected',
          sourceUrl,
          quote: `${chapter} (${agency}) | Board Member: ${holder.full}`,
          readOn: opts.readOn,
        }),
      );
    }
  }

  const cleaned = cleanRows(rawRows);
  return {
    kind: 'ok',
    chapterCount: dataRows.length,
    rows: cleaned.rows,
    vacantOfficerCount,
    boardMemberCount,
    councilDelegateIncluded: includeDelegates,
    droppedContact: cleaned.droppedContact,
  };
}

const MAX_NAVAJO_CSV_BYTES = 4_000_000;

/**
 * Fetches and parses the Navajo Nation 110 Chapters officials CSV (`gid=1`) as a `DirectoryRead`,
 * enforcing the 100-chapter completeness gate and Jan 2027 council delegate cutoff.
 */
export async function readNavajoChapters(
  ctx: RunContext,
  opts: {
    readonly url?: string;
    readonly minChapters?: number;
  } = {},
): Promise<DirectoryRead> {
  const url = opts.url ?? NAVAJO_CHAPTERS_CSV_URL;
  const fetched = await fetchBody(ctx, url, {
    class: 'adapter',
    state: 'AZ',
    maxBytes: MAX_NAVAJO_CSV_BYTES,
  });
  if (fetched.kind !== 'ok') return readFailure(NAVAJO_CHAPTERS_KEY, fetched);

  const csvText = Buffer.from(fetched.bytes).toString('utf8');
  const parsed = parseNavajoChaptersCsv(csvText, {
    readOn: ctx.today,
    sourceUrl: fetched.finalUrl,
    ...(opts.minChapters !== undefined ? { minChapters: opts.minChapters } : {}),
  });
  if (parsed.kind !== 'ok') {
    return {
      kind: 'format',
      directory: NAVAJO_CHAPTERS_KEY,
      url: fetched.finalUrl,
    };
  }

  return {
    kind: 'ok',
    directory: NAVAJO_CHAPTERS_KEY,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
