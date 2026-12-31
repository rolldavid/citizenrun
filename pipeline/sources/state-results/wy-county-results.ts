// Wyoming county official text-file election results reader (`wy-county-results`):
// reads certified county text PDFs directly instead of OCR scans for Fremont County 2026
// (rotated-90° landscape precinct table), Johnson County 2026 (rotated-90° landscape precinct
// table), Washakie County 2024 (portrait Electionware precinct summary), and Albany County 2026
// second recount (DocumentCenter 8519, superseding 8518 for County Commissioner).
//
// Safety invariants:
// 1. Fremont and Johnson rotated precinct tables are parsed strictly by PDF glyph geometry,
//    never through `county-canvass-pdf.ts`.
// 2. Every rotated contest verifies column-by-column that the sum of precinct rows equals the
//    printed `Totals` row and that candidate + write-in + overvotes + undervotes equals
//    `Contest Total` (and `Total Votes Cast` when printed); any mismatch is withheld.
// 3. Albany County's official recount packet (file 8519) is permitted past the election-night
//    guard only after verifying its statutory recount certification and `OFFICIAL RESULTS`
//    summary page; its historical Nov 3 unofficial reference memo is never parsed or accepted.
// 4. County-scoped resolution excludes `state:WY` so single-county returns never overwrite
//    statewide, federal, or legislative totals.
import { getDocumentProxy } from 'unpdf';
import type { ParseContext } from '../../filings/types.ts';
import { ForbiddenHostError } from '../../lib/fetch/errors.ts';
import type { RunContext } from '../../lib/runner.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import { kindFromSource, siteCountyFips } from './contest.ts';
import type {
  InventoryResolveContext,
  ResolvedResultContest,
  ResultContestSource,
} from './contest.ts';
import {
  cleanCanvassContestTitle,
  evaluateCanvassCertification,
  extractCanvassPdfLines,
  extractContestFlags,
  normalizePartyCode,
  parseCountyCanvassLines,
  parseVoteFor,
  stripVoteForClause,
} from './county-canvass-pdf.ts';
import type {
  CanvassCertificationCheck,
  CanvassContestRecord,
  WithheldCanvassContest,
} from './county-canvass-pdf.ts';
import { ContestAccumulator, cleanCell, sortTallies } from './read.ts';
import { downloadExport, listStoredExports } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';
import { normalizeWinnerKey, repeatedFileWinners, suspiciousWinnerReason } from './winner-guard.ts';

export const SOURCE_IDS = ['wy-county-results'] as const;
export const WY_COUNTY_SOURCE_ID = 'wy-county-results' as const;

export type WyCountyTextFormat =
  | 'rotated_precinct_table'
  | 'portrait_precinct_summary'
  | 'albany_recount_summary'
  | 'primary_pbp_precinct_committees';

export type WyCountyTextSource = {
  readonly key: string;
  readonly county: string;
  readonly countyFips: string;
  readonly electionDate: string;
  readonly url: string;
  readonly host: string;
  readonly format: WyCountyTextFormat;
  /** Earlier file URL superseded by this recount/amended file on the same date, if any. */
  readonly supersedesUrl?: string | undefined;
  /** True when the file is a verified official recount packet whose cover memo quotes an earlier unofficial tally. */
  readonly officialRecountCoverMemo?: boolean | undefined;
};

export const WY_PRIMARY_2026_DATE = '2026-08-18' as const;
export const WY_PRIMARY_PBP_BASE_URL =
  'https://sos.wyo.gov/Elections/Docs/2026/Results/Primary/' as const;
export const WY_PRIMARY_PBP_TBC_COUNTIES: ReadonlySet<string> = new Set(['Lincoln', 'Platte']);

const WY_ALL_COUNTIES: readonly { readonly name: string; readonly fips: string }[] = Object.freeze([
  { name: 'Albany', fips: '56001' },
  { name: 'Big Horn', fips: '56003' },
  { name: 'Campbell', fips: '56005' },
  { name: 'Carbon', fips: '56007' },
  { name: 'Converse', fips: '56009' },
  { name: 'Crook', fips: '56011' },
  { name: 'Fremont', fips: '56013' },
  { name: 'Goshen', fips: '56015' },
  { name: 'Hot Springs', fips: '56017' },
  { name: 'Johnson', fips: '56019' },
  { name: 'Laramie', fips: '56021' },
  { name: 'Lincoln', fips: '56023' },
  { name: 'Natrona', fips: '56025' },
  { name: 'Niobrara', fips: '56027' },
  { name: 'Park', fips: '56029' },
  { name: 'Platte', fips: '56031' },
  { name: 'Sheridan', fips: '56033' },
  { name: 'Sublette', fips: '56035' },
  { name: 'Sweetwater', fips: '56037' },
  { name: 'Teton', fips: '56039' },
  { name: 'Uinta', fips: '56041' },
  { name: 'Washakie', fips: '56043' },
  { name: 'Weston', fips: '56045' },
]);

export type WyCountyPrimaryPbPSource = WyCountyTextSource & {
  readonly countyName: string;
  readonly format: 'primary_pbp_precinct_committees';
  readonly tbcSuffix: boolean;
};

/**
 * Builds the Wyoming Secretary of State 2026 County Primary Precinct-by-Precinct PDF URL
 * (`2026_<County>_County_Primary_PbP.pdf`, with `_TBC` suffix for Lincoln and Platte).
 */
export function buildWy2026PrimaryPbPUrl(countyName: string): string {
  const base = countyName
    .trim()
    .replace(/\s+County$/iu, '')
    .replace(/\s+/gu, ' ');
  const token = base.replace(/\s+/gu, '_');
  const suffix = WY_PRIMARY_PBP_TBC_COUNTIES.has(base) ? '_TBC' : '';
  return `${WY_PRIMARY_PBP_BASE_URL}2026_${token}_County_Primary_PbP${suffix}.pdf`;
}

/** Full 23-county catalog of 2026 Wyoming Secretary of State Primary PbP PDFs. */
export const WY_2026_PRIMARY_PBP_SOURCES: readonly WyCountyPrimaryPbPSource[] = Object.freeze(
  WY_ALL_COUNTIES.map(({ name, fips }) => {
    const slug = name.toLowerCase().replace(/\s+/gu, '-');
    return {
      key: `${slug}-2026-primary-pbp`,
      county: `${name} County`,
      countyName: name,
      countyFips: fips,
      electionDate: WY_PRIMARY_2026_DATE,
      url: buildWy2026PrimaryPbPUrl(name),
      host: 'sos.wyo.gov',
      format: 'primary_pbp_precinct_committees' as const,
      tbcSuffix: WY_PRIMARY_PBP_TBC_COUNTIES.has(name),
    };
  }),
);

/** The four official Wyoming county text PDFs read directly instead of scans. */
export const WY_COUNTY_TEXT_SOURCES: readonly WyCountyTextSource[] = Object.freeze([
  {
    key: 'fremont-2026-general',
    county: 'Fremont County',
    countyFips: '56013',
    electionDate: '2026-11-03',
    url: 'https://www.fremontcountywy.gov/Government/Clerk/Elections/2026%20Election%20Results/General/Gen26%20Official%20Precinct%20Summary%20Report.pdf',
    host: 'www.fremontcountywy.gov',
    format: 'rotated_precinct_table',
  },
  {
    key: 'johnson-2026-general',
    county: 'Johnson County',
    countyFips: '56019',
    electionDate: '2026-11-03',
    url: 'https://drive.google.com/uc?export=download&id=1vfmKkmawmREEplnTg3RVOoKKXscEWj2V',
    host: 'drive.google.com',
    format: 'rotated_precinct_table',
  },
  {
    key: 'washakie-2024-general',
    county: 'Washakie County',
    countyFips: '56043',
    electionDate: '2024-11-05',
    url: 'https://www.washakiecountywy.gov/DocumentCenter/View/309',
    host: 'www.washakiecountywy.gov',
    format: 'portrait_precinct_summary',
  },
  {
    key: 'albany-2026-recount',
    county: 'Albany County',
    countyFips: '56001',
    electionDate: '2026-11-03',
    url: 'https://www.albanycountywy.gov/DocumentCenter/View/8519',
    host: 'www.albanycountywy.gov',
    format: 'albany_recount_summary',
    supersedesUrl: 'https://www.albanycountywy.gov/DocumentCenter/View/8518',
    officialRecountCoverMemo: true,
  },
]);

export const WY_COUNTY_GENERAL_DATES: readonly string[] = Object.freeze(
  [...new Set(WY_COUNTY_TEXT_SOURCES.map((entry) => entry.electionDate))].sort(),
);

export const WY_ALL_COUNTY_SOURCES: readonly WyCountyTextSource[] = Object.freeze([
  ...WY_COUNTY_TEXT_SOURCES,
  ...WY_2026_PRIMARY_PBP_SOURCES,
]);

export const WY_COUNTY_ALL_DATES: readonly string[] = Object.freeze(
  [...new Set(WY_ALL_COUNTY_SOURCES.map((entry) => entry.electionDate))].sort(),
);

const WY_SOURCE_BY_KEY: ReadonlyMap<string, WyCountyTextSource> = new Map(
  WY_ALL_COUNTY_SOURCES.map((entry) => [entry.key, entry]),
);

const WY_SOURCE_BY_URL: ReadonlyMap<string, WyCountyTextSource> = new Map(
  WY_ALL_COUNTY_SOURCES.map((entry) => [entry.url, entry]),
);

export type WyCountyParseResult = {
  readonly county: string;
  readonly format: WyCountyTextFormat;
  readonly certification: CanvassCertificationCheck;
  readonly electionLabel: string | null;
  readonly tallies: readonly ContestTally[];
  readonly contests: readonly CanvassContestRecord[];
  readonly withheld: readonly WithheldCanvassContest[];
  readonly skippedBallotQuestions: number;
  readonly pbpReceipt?: WyPrimaryPbPPrecinctCommitteeResult;
};

// --- Shared Helpers ------------------------------------------------------------------------------

const QUESTION_CHOICES: ReadonlySet<string> = new Set([
  'YES',
  'NO',
  'FOR',
  'AGAINST',
  'FOR THE TAX',
  'AGAINST THE TAX',
  'RETAIN',
  'DO NOT RETAIN',
  'APPROVE',
  'REJECT',
]);

const BALLOT_MEASURE_TITLE_RE =
  /\b(?:constitutional\s+amendment|proposed\s+initiative|prop\s+initiative|proposition\s+(?:#|number|no\.?)|sales\s+and\s+use\s+tax|lodging\s+tax|mill\s+levy|\bmill$|\blevy$|ballot\s+(?:question|measure|issue)|referendum|bond\s+issue)\b/iu;

const PARTY_PREFIX_RE = /^(?<party>REP|DEM|LIB|CON|CST|IND|NP|NON|GRN)\s+(?<rest>.+)$/u;

const NON_JOIN_SUFFIXES: ReadonlySet<string> = new Set(['JR', 'SR', 'II', 'IV', 'VI', 'MD', 'DO']);

function splitWyCandidateParty(rawLabel: string): {
  readonly name: string;
  readonly partyText: string | null;
} {
  const cleaned = cleanCell(rawLabel).replace(/\s+/gu, ' ').trim();
  const match = PARTY_PREFIX_RE.exec(cleaned);
  if (match?.groups?.['party'] !== undefined && match.groups['rest'] !== undefined) {
    const party = normalizePartyCode(match.groups['party']);
    if (party !== null) {
      return { name: match.groups['rest'].trim(), partyText: party };
    }
  }
  return { name: cleaned, partyText: null };
}

function isQuestionContest(
  contestName: string,
  candidates: readonly { readonly name: string; readonly writeIn: boolean }[],
): boolean {
  if (BALLOT_MEASURE_TITLE_RE.test(contestName)) return true;
  const ballotNames = candidates.filter((c) => !c.writeIn).map((c) => c.name.toUpperCase());
  return ballotNames.length > 0 && ballotNames.every((name) => QUESTION_CHOICES.has(name));
}

function tallyWinnerNames(tally: ContestTally): readonly string[] {
  const ranked = [...tally.candidates]
    .filter((c) => c.votes > 0)
    .sort((a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const seats = tally.magnitude !== null && tally.magnitude >= 1 ? tally.magnitude : 1;
  return ranked.slice(0, seats).map((c) => c.name);
}

// --- Rotated-90° Landscape Precinct Table Parser (Fremont 2026 & Johnson 2026) -------------------

type RotatedGlyph = {
  readonly a: number;
  readonly b: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly text: string;
};

type RotatedColKind =
  | 'candidate'
  | 'named_writein'
  | 'writein_total'
  | 'writein_unassigned'
  | 'total_votes_cast'
  | 'overvotes'
  | 'undervotes'
  | 'contest_total';

type RotatedColumn = {
  readonly slot: number;
  readonly anchorY: number;
  readonly label: string;
  readonly kind: RotatedColKind;
};

const ROTATED_NAMED_WRITEIN_RE = /^Write-?in\s*[:–—-]\s*(?<name>.+)$/iu;

function classifyRotatedColumn(label: string): RotatedColKind {
  if (/^Contest\s+Totals?$/iu.test(label)) return 'contest_total';
  if (/^Under\s*votes?$/iu.test(label)) return 'undervotes';
  if (/^Over\s*votes?$/iu.test(label)) return 'overvotes';
  if (/^Total\s+Votes(?:\s+Cast)?$/iu.test(label)) return 'total_votes_cast';
  if (/^Write-?in\s*:\s*Not\s+Assigned$/iu.test(label) || /^Not\s+Assigned$/iu.test(label)) {
    return 'writein_unassigned';
  }
  if (/^Write-?in\s+Totals?$/iu.test(label) || /^Write-?ins?$/iu.test(label)) {
    return 'writein_total';
  }
  if (ROTATED_NAMED_WRITEIN_RE.test(label)) return 'named_writein';
  return 'candidate';
}

/**
 * Joins wrapped lines of a narrow rotated column header from top (`maxY`) down to bottom (`minY`),
 * repairing hyphenated wraps (`WARREN-` + `YARBER`) and mid-word character wraps at the column
 * right edge (`SPOONHUNT` + `ER`, `POLMANTEE` + `R`, `TREBELCOC` + `K`).
 */
function joinRotatedColumnHeaderLines(items: readonly RotatedGlyph[]): string {
  const ordered = [...items].sort((a, b) => (Math.abs(b.y - a.y) > 2 ? b.y - a.y : a.x - b.x));
  let out = '';
  let prevWidth = 0;
  for (const item of ordered) {
    const piece = item.text;
    if (piece === '') continue;
    if (out === '') {
      out = piece;
      prevWidth = item.width;
      continue;
    }
    if (out.endsWith('-')) {
      out = `${out}${piece}`;
      prevWidth = item.width;
      continue;
    }
    const prevLastWord = out.split(/\s+/u).at(-1) ?? '';
    const nextFirstWord = piece.split(/\s+/u)[0] ?? '';
    const isMidWordWrap =
      prevWidth >= 48 &&
      /^[A-Za-z]{8,}$/u.test(prevLastWord) &&
      /^[A-Za-z]{1,2}$/u.test(nextFirstWord) &&
      !NON_JOIN_SUFFIXES.has(nextFirstWord.toUpperCase());
    out = isMidWordWrap ? `${out}${piece}` : `${out} ${piece}`;
    prevWidth = item.width;
  }
  return out.replace(/\s+/gu, ' ').trim();
}

type OpenRotatedContest = {
  readonly title: string;
  readonly voteFor: number | null;
  readonly columns: readonly RotatedColumn[];
  readonly precinctSums: number[];
  precinctCount: number;
  printedTotals: readonly number[] | null;
};

/**
 * Parses a rotated-90° ES&S Electionware landscape Precinct Summary Report PDF (Fremont County
 * 2026 and Johnson County 2026) directly from PDF glyph geometry.
 * Sums every precinct row column-by-column across single- and multi-page contests and withholds
 * any contest where a precinct sum disagrees with the printed `Totals` row or where candidate +
 * write-in + overvotes + undervotes disagrees with `Contest Total` / `Total Votes Cast`.
 */
export async function parseWyRotatedPrecinctPdf(
  raw: Uint8Array,
  options: {
    readonly county: string;
    readonly sourceId?: string | undefined;
    readonly electionLabel?: string | null | undefined;
    readonly skipBallotQuestions?: boolean | undefined;
  },
): Promise<WyCountyParseResult> {
  const sourceId = options.sourceId ?? WY_COUNTY_SOURCE_ID;
  const skipQuestions = options.skipBallotQuestions !== false;

  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(sourceId, 'the Wyoming rotated export is not a readable PDF');
  }

  const bannerParts: string[] = [];
  const open = new Map<string, OpenRotatedContest>();
  const closed: OpenRotatedContest[] = [];
  let detectedElectionLabel: string | null = options.electionLabel ?? null;

  for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
    let content: Awaited<ReturnType<Awaited<ReturnType<typeof doc.getPage>>['getTextContent']>>;
    try {
      const page = await doc.getPage(pageNum);
      content = await page.getTextContent();
    } catch {
      throw new ResultsFormatError(sourceId, 'the Wyoming rotated export is not a readable PDF');
    }

    const items: RotatedGlyph[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const text = cleanCell(item.str).replace(/\s+/gu, ' ').trim();
      if (text === '') continue;
      const a: unknown = item.transform[0];
      const b: unknown = item.transform[1];
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (
        typeof a !== 'number' ||
        typeof b !== 'number' ||
        typeof x !== 'number' ||
        typeof y !== 'number'
      ) {
        continue;
      }
      const rawWidth: unknown = 'width' in item ? item.width : undefined;
      const width =
        typeof rawWidth === 'number' && Number.isFinite(rawWidth) && rawWidth > 0 ? rawWidth : 0;
      items.push({ a, b, x, y, width, text });
    }

    if (pageNum <= 2) {
      for (const it of items) {
        if (it.x <= 65) bannerParts.push(it.text);
      }
    }

    // Row labels (precinct names + `Totals`) sit along y <= 35 with rotated text (|a| < 1, b > 0).
    const rowLabels = items
      .filter((it) => Math.abs(it.a) < 1 && it.b > 0 && it.y <= 35 && it.x >= 130 && it.x < 565)
      .sort((a, b) => a.x - b.x);
    if (rowLabels.length === 0) continue;
    const minRowX = rowLabels[0]?.x ?? 140;

    // Column headers are horizontal in raw PDF coordinates (a > 0, |b| < 1) to the left of precinct rows.
    const colHeaderItems = items
      .filter((it) => it.a > 0 && Math.abs(it.b) < 1 && it.x < minRowX - 2)
      .sort((a, b) => a.y - b.y);

    // Every contest block ends with a `Contest Total` column header.
    const contestTotalHeaders = colHeaderItems
      .filter((it) => /^Contest\s+Totals?$/iu.test(it.text))
      .sort((a, b) => a.y - b.y);
    if (contestTotalHeaders.length === 0) continue;

    // Contest titles & `VOTE FOR N` sit between banner (x > 60) and precinct rows (x < minRowX - 10).
    const titleItems = items.filter(
      (it) => Math.abs(it.a) < 1 && it.b > 0 && it.x >= 62 && it.x <= minRowX - 10 && it.y > 100,
    );
    // Numeric vote cells sit in the precinct table grid (x >= minRowX - 3, y > 100).
    const numItems = items.filter(
      (it) =>
        Math.abs(it.a) < 1 &&
        it.b > 0 &&
        it.x >= minRowX - 3 &&
        it.y > 100 &&
        /^\d{1,3}(?:,\d{3})*$|^\d+$/u.test(it.text),
    );

    // Build each contest segment using the exact column lattice anchored at `Contest Total`.
    const segmentMeta: {
      readonly endY: number;
      readonly startY: number;
      readonly colStep: number;
      readonly columns: readonly RotatedColumn[];
    }[] = [];

    for (let sIdx = 0; sIdx < contestTotalHeaders.length; sIdx += 1) {
      const endHeader = contestTotalHeaders[sIdx];
      if (endHeader === undefined) continue;
      const endY = endHeader.y;
      const prevEndY = sIdx > 0 ? (contestTotalHeaders[sIdx - 1]?.y ?? 100) : 100;

      const segHeaderItems = colHeaderItems.filter((it) => it.y > prevEndY + 5 && it.y <= endY + 5);
      const undervotesHeader = segHeaderItems.find((it) => /^Under\s*votes?$/iu.test(it.text));
      const overvotesHeader = segHeaderItems.find((it) => /^Over\s*votes?$/iu.test(it.text));
      const measuredStep =
        undervotesHeader !== undefined && overvotesHeader !== undefined
          ? undervotesHeader.y - overvotesHeader.y
          : 42;
      const colStep = measuredStep >= 24 && measuredStep <= 72 ? measuredStep : 42;

      const bySlot = new Map<number, RotatedGlyph[]>();
      for (const it of segHeaderItems) {
        const slot = Math.floor((endY + 5 - it.y) / colStep);
        if (slot < 0) continue;
        const bucket = bySlot.get(slot) ?? [];
        bucket.push(it);
        bySlot.set(slot, bucket);
      }

      const columns: RotatedColumn[] = [...bySlot.entries()]
        .sort((a, b) => b[0] - a[0]) // left-to-right (increasing y, decreasing slot toward Contest Total)
        .map(([slot, glyphs]) => {
          const label = joinRotatedColumnHeaderLines(glyphs);
          return {
            slot,
            anchorY: endY - slot * colStep,
            label,
            kind: classifyRotatedColumn(label),
          };
        });
      if (columns.length === 0) continue;
      const startY = columns[0]?.anchorY ?? endY;
      segmentMeta.push({ endY, startY, colStep, columns });
    }

    for (let sIdx = 0; sIdx < segmentMeta.length; sIdx += 1) {
      const seg = segmentMeta[sIdx];
      if (seg === undefined) continue;
      const prevEndY = sIdx > 0 ? (segmentMeta[sIdx - 1]?.endY ?? 100) : 100;
      const nextStartY =
        sIdx + 1 < segmentMeta.length
          ? (segmentMeta[sIdx + 1]?.startY ?? Number.POSITIVE_INFINITY)
          : Number.POSITIVE_INFINITY;
      const boundLow = Math.max(prevEndY + 8, seg.startY - seg.colStep);
      const boundHigh = Math.min(nextStartY - 12, seg.endY + 15);

      const segTitles = titleItems
        .filter((it) => {
          const mid = it.y + it.width / 2;
          return mid >= boundLow && mid <= boundHigh;
        })
        .sort((a, b) => a.x - b.x || a.y - b.y);

      let voteFor: number | null = null;
      const titleParts: string[] = [];
      for (const it of segTitles) {
        const vf = parseVoteFor(it.text);
        if (vf !== null && stripVoteForClause(it.text) === '') {
          voteFor = vf;
          continue;
        }
        if (/\bprecincts?\s+reporting\b/iu.test(it.text)) continue;
        titleParts.push(it.text);
      }
      const rawTitle = titleParts.join(' ').replace(/\s+/gu, ' ').trim();
      const title = cleanCanvassContestTitle(stripVoteForClause(rawTitle));
      const key = `${title.toLowerCase()}\u0000${seg.columns.map((c) => c.label.toLowerCase()).join('|')}`;

      let state = open.get(key);
      if (state === undefined) {
        state = {
          title,
          voteFor: voteFor ?? parseVoteFor(rawTitle),
          columns: seg.columns,
          precinctSums: seg.columns.map(() => 0),
          precinctCount: 0,
          printedTotals: null,
        };
        open.set(key, state);
      }

      const slotToIndex = new Map<number, number>(
        seg.columns.map((col, idx) => [col.slot, idx] as const),
      );

      for (const row of rowLabels) {
        const isTotalsRow = /^Totals?$/iu.test(row.text);
        const rowCells = numItems.filter(
          (n) =>
            Math.abs(n.x - row.x) <= 3 && n.y > seg.startY - seg.colStep + 2 && n.y <= seg.endY + 8,
        );
        const vals = seg.columns.map(() => 0);
        let sawAnyCell = false;
        for (const cell of rowCells) {
          const slot = Math.floor((seg.endY + 6 - cell.y) / seg.colStep);
          const colIdx = slotToIndex.get(slot);
          if (colIdx !== undefined) {
            vals[colIdx] = Number(cell.text.replaceAll(',', ''));
            sawAnyCell = true;
          }
        }
        if (isTotalsRow) {
          state.printedTotals = vals;
          closed.push(state);
          open.delete(key);
        } else if (sawAnyCell) {
          state.precinctCount += 1;
          for (let ci = 0; ci < seg.columns.length; ci += 1) {
            state.precinctSums[ci] = (state.precinctSums[ci] ?? 0) + (vals[ci] ?? 0);
          }
        }
      }
    }
  }

  // Any remaining unclosed contests lacked a Totals row and will be withheld.
  for (const leftover of open.values()) {
    closed.push(leftover);
  }

  const bannerText = bannerParts.join(' ');
  const certification = evaluateCanvassCertification(bannerText);
  if (!certification.accepted) {
    throw new ResultsFormatError(
      sourceId,
      `Wyoming rotated canvass rejected by election-night guard: ${certification.reason}`,
    );
  }
  if (detectedElectionLabel === null) {
    const yearMatch = /\b(20\d{2})\b/u.exec(bannerText);
    const kindMatch = /\b(General|Primary|Special)\s+Election\b/iu.exec(bannerText);
    if (kindMatch?.[1] !== undefined) {
      detectedElectionLabel =
        yearMatch?.[1] !== undefined
          ? `${yearMatch[1]} ${kindMatch[1]} Election`
          : `${kindMatch[1]} Election`;
    }
  }

  const rawContests: CanvassContestRecord[] = [];
  const withheld: WithheldCanvassContest[] = [];
  let skippedBallotQuestions = 0;

  for (const entry of closed) {
    const flags = extractContestFlags(entry.title);
    const colValues = entry.printedTotals ?? entry.precinctSums;
    const candidates: {
      readonly name: string;
      readonly partyText: string | null;
      readonly votes: number;
      readonly writeIn: boolean;
    }[] = [];
    let writeInTotalsCol = 0;
    let writeInUnassignedCol = 0;
    let hasWriteInTotalsCol = false;
    let hasWriteInUnassignedCol = false;
    let overvotes = 0;
    let undervotes = 0;
    let contestTotal: number | null = null;
    let printedTotalVotesCast: number | null = null;

    for (let ci = 0; ci < entry.columns.length; ci += 1) {
      const col = entry.columns[ci];
      const val = colValues[ci] ?? 0;
      if (col === undefined) continue;
      switch (col.kind) {
        case 'candidate': {
          const { name, partyText } = splitWyCandidateParty(col.label);
          if (name !== '') {
            candidates.push({ name, partyText, votes: val, writeIn: false });
          }
          break;
        }
        case 'named_writein': {
          const rawName = ROTATED_NAMED_WRITEIN_RE.exec(col.label)?.groups?.['name'] ?? '';
          const { name, partyText } = splitWyCandidateParty(rawName);
          if (name !== '') {
            candidates.push({ name, partyText, votes: val, writeIn: true });
          }
          break;
        }
        case 'writein_total':
          hasWriteInTotalsCol = true;
          writeInTotalsCol += val;
          break;
        case 'writein_unassigned':
          hasWriteInUnassignedCol = true;
          writeInUnassignedCol += val;
          break;
        case 'overvotes':
          overvotes += val;
          break;
        case 'undervotes':
          undervotes += val;
          break;
        case 'contest_total':
          contestTotal = val;
          break;
        case 'total_votes_cast':
          printedTotalVotesCast = val;
          break;
      }
    }

    const namedWriteInSum = candidates
      .filter((c) => c.writeIn)
      .reduce((sum, c) => sum + c.votes, 0);
    let writeInTotal: number;
    if (namedWriteInSum > 0 && hasWriteInTotalsCol) {
      if (hasWriteInUnassignedCol && namedWriteInSum + writeInUnassignedCol === writeInTotalsCol) {
        writeInTotal = writeInUnassignedCol;
      } else if (namedWriteInSum <= writeInTotalsCol) {
        writeInTotal = writeInTotalsCol - namedWriteInSum;
      } else {
        writeInTotal = writeInTotalsCol + writeInUnassignedCol;
      }
    } else if (hasWriteInTotalsCol) {
      writeInTotal = writeInTotalsCol;
    } else {
      writeInTotal = writeInUnassignedCol;
    }

    if (skipQuestions && isQuestionContest(entry.title, candidates)) {
      skippedBallotQuestions += 1;
      continue;
    }

    const acc = new ContestAccumulator(entry.title, {
      districtText: null,
      partyText: null,
      electionLabel: detectedElectionLabel,
    });
    if (entry.voteFor !== null && entry.voteFor > 0) {
      acc.magnitudes.add(entry.voteFor);
    }
    for (const candidate of candidates) {
      acc.add({
        choice: candidate.name,
        namedWriteIn: candidate.writeIn ? candidate.name : null,
        partyText: candidate.partyText,
        votes: candidate.votes,
        place: options.county,
        magnitude: entry.voteFor,
      });
    }
    acc.writeInTotal += writeInTotal;

    const baseTally = acc.tally(sourceId, options.county);
    const tally: ContestTally =
      baseTally.candidates.length === 0 && (baseTally.writeInTotal > 0 || entry.voteFor !== null)
        ? { ...baseTally, noBallotCandidate: true }
        : baseTally;
    const computedVotes =
      tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;
    const expectedTotalVotes =
      printedTotalVotesCast ??
      (contestTotal !== null ? contestTotal - overvotes - undervotes : null);

    if (entry.title === '') {
      withheld.push({
        contestName: entry.title,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags,
        printedTotalVotes: expectedTotalVotes,
        computedTotalVotes: computedVotes,
        delta: expectedTotalVotes === null ? null : computedVotes - expectedTotalVotes,
        verification: 'withheld_empty_title',
        tally,
      });
      continue;
    }

    if (entry.printedTotals === null) {
      withheld.push({
        contestName: tally.contestName,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags,
        printedTotalVotes: null,
        computedTotalVotes: computedVotes,
        delta: null,
        verification: 'withheld_no_total',
        tally,
      });
      continue;
    }

    const precinctSumsMatch = entry.printedTotals.every(
      (printedVal, idx) => printedVal === (entry.precinctSums[idx] ?? 0),
    );
    const totalCastMatch = expectedTotalVotes === null || computedVotes === expectedTotalVotes;
    const contestTotalMatch =
      contestTotal === null || computedVotes + overvotes + undervotes === contestTotal;

    if (!precinctSumsMatch || !totalCastMatch || !contestTotalMatch) {
      withheld.push({
        contestName: tally.contestName,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags,
        printedTotalVotes: expectedTotalVotes,
        computedTotalVotes: computedVotes,
        delta: expectedTotalVotes === null ? null : computedVotes - expectedTotalVotes,
        verification: 'withheld_arithmetic_mismatch',
        tally,
      });
      continue;
    }

    rawContests.push({
      tally,
      flags,
      printedTotalVotes: expectedTotalVotes,
      computedTotalVotes: computedVotes,
      verification: 'verified',
    });
  }

  // Winner-name sanity guard across the file.
  const repeatedWinners = repeatedFileWinners(
    rawContests.map((record) => ({
      contestKey: record.tally.contestName,
      winners: tallyWinnerNames(record.tally),
    })),
  );
  const contests: CanvassContestRecord[] = [];
  for (const record of rawContests) {
    const winners = tallyWinnerNames(record.tally);
    const hasBadWinner = winners.some(
      (name) =>
        suspiciousWinnerReason(name) !== null || repeatedWinners.has(normalizeWinnerKey(name)),
    );
    if (hasBadWinner) {
      withheld.push({
        contestName: record.tally.contestName,
        districtText: record.tally.districtText,
        partyText: record.tally.partyText,
        flags: record.flags,
        printedTotalVotes: record.printedTotalVotes,
        computedTotalVotes: record.computedTotalVotes,
        delta:
          record.printedTotalVotes === null
            ? null
            : record.computedTotalVotes - record.printedTotalVotes,
        verification: 'withheld_suspicious_winner',
        tally: record.tally,
      });
      continue;
    }
    contests.push(record);
  }

  return {
    county: options.county,
    format: 'rotated_precinct_table',
    certification,
    electionLabel: detectedElectionLabel,
    tallies: sortTallies(contests.map((c) => c.tally)),
    contests,
    withheld,
    skippedBallotQuestions,
  };
}

// --- Washakie 2024 Portrait Precinct Summary Parser ----------------------------------------------

const WY_PROJECT_HEADER_RE =
  /^WY\s+[A-Za-z .'-]+\s+\d{6}\s+(?:General|Primary|Special)(?:_[\w\s]+)?$/iu;
const WY_DATE_COUNTY_RE =
  /^(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}\s+[A-Za-z .'-]+County,\s+Wyoming$/iu;
const WY_PRECINCT_SUBHEADER_RE = /^[A-Z0-9][A-Z0-9 .'-]+\s+\d{2}-\d{2}$/u;

/** Cleans Washakie Electionware precinct headers so identical contests sum across all precincts. */
export function cleanWyPortraitPrecinctLines(rawLines: readonly string[]): readonly string[] {
  return rawLines.filter(
    (line) =>
      !WY_PROJECT_HEADER_RE.test(line) &&
      !WY_DATE_COUNTY_RE.test(line) &&
      !WY_PRECINCT_SUBHEADER_RE.test(line),
  );
}

/** Parses Washakie County's portrait Electionware precinct summary PDF (`DocumentCenter/View/309`). */
export async function parseWyPortraitPrecinctSummary(
  raw: Uint8Array,
  options: {
    readonly county: string;
    readonly sourceId?: string | undefined;
    readonly electionLabel?: string | null | undefined;
  },
): Promise<WyCountyParseResult> {
  const sourceId = options.sourceId ?? WY_COUNTY_SOURCE_ID;
  const rawLines = await extractCanvassPdfLines(raw, { sourceId });
  const cleanedLines = cleanWyPortraitPrecinctLines(rawLines);
  const parsed = parseCountyCanvassLines(cleanedLines, {
    sourceId,
    jurisdictionText: options.county,
    electionLabel: options.electionLabel,
    requireExplicitCertification: true,
    requirePrintedTotal: true,
    skipBallotQuestions: true,
  });
  return {
    county: options.county,
    format: 'portrait_precinct_summary',
    certification: parsed.certification,
    electionLabel: parsed.electionLabel,
    tallies: parsed.tallies,
    contests: parsed.contests,
    withheld: parsed.withheld,
    skippedBallotQuestions: parsed.skippedBallotQuestions,
  };
}

// --- Albany County 2026 Official Recount Parser (File 8519) --------------------------------------

const ALBANY_RECOUNT_CERT_RE =
  /\b(?:22-16-112|is\s+now\s+the\s+official\s+result|second\s+recount\s+and\s+official\s+result|official\s+results)\b/iu;

/**
 * Extracts and cleans ONLY the official recount `Summary Results Report ... OFFICIAL RESULTS`
 * page(s) from Albany County's certified recount packet (file 8519), skipping the cover memo and
 * historical Nov 3 unofficial-comparison memo so the election-night guard accepts the certified
 * recount cleanly without ever accepting a genuinely unofficial report.
 */
export async function parseWyAlbanyRecountPdf(
  raw: Uint8Array,
  options?: {
    readonly county?: string | undefined;
    readonly sourceId?: string | undefined;
    readonly electionLabel?: string | null | undefined;
  },
): Promise<WyCountyParseResult> {
  const county = options?.county ?? 'Albany County';
  const sourceId = options?.sourceId ?? WY_COUNTY_SOURCE_ID;

  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(sourceId, 'the Albany recount export is not a readable PDF');
  }

  const summaryLines: string[] = [];
  let sawRecountCertification = false;
  let sawOfficialSummaryPage = false;

  for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
    const page = await doc.getPage(pageNum);
    const content = await page.getTextContent();
    const rows: { y: number; items: { x: number; text: string }[] }[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const text = cleanCell(item.str);
      if (text === '') continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (typeof x !== 'number' || typeof y !== 'number') continue;
      const existing = rows.find((r) => Math.abs(r.y - y) <= 3);
      if (existing !== undefined) existing.items.push({ x, text });
      else rows.push({ y, items: [{ x, text }] });
    }
    const pageLines = rows
      .sort((a, b) => b.y - a.y)
      .map((r) =>
        r.items
          .sort((a, b) => a.x - b.x)
          .map((i) => i.text)
          .join(' ')
          .replace(/\s+/gu, ' ')
          .trim(),
      )
      .filter((l) => l !== '');

    const pageText = pageLines.join('\n');
    if (ALBANY_RECOUNT_CERT_RE.test(pageText)) {
      sawRecountCertification = true;
    }

    const isOfficialSummary =
      /\bSummary\s+Results\s+Report\b/iu.test(pageText) &&
      /\bOFFICIAL\s+RESULTS\b/u.test(pageText) &&
      !/\bUNOFFICIAL\b/iu.test(pageText);

    if (isOfficialSummary) {
      sawOfficialSummaryPage = true;
      if (summaryLines.length === 0) {
        summaryLines.push('Summary Results Report OFFICIAL RESULTS');
      }
      for (const rawLine of pageLines) {
        // Drop stray hyphen glyphs emitted by the PDF's embedded OCR layer on separate rows.
        if (/^[-–—_]+$/u.test(rawLine)) continue;
        // Drop garbled OCR `Contest Totals` rows when `Total Votes Cast` is present and clean.
        if (/^Contest\s+Totals\b/iu.test(rawLine) && /[~[\]|\\]/u.test(rawLine)) continue;
        // Repair OCR spaces inside comma-formatted vote counts (e.g. `5,3 88` -> `5,388`) and
        // `2026 Genera l Election` -> `2026 General Election`.
        const cleanedLine = rawLine
          .replace(/\bGenera\s+l\b/giu, 'General')
          .replace(/(\d,\d)\s+(\d{2})\b/gu, '$1$2')
          .replace(/(\d,\d{2})\s+(\d)\b/gu, '$1$2');
        // Strip running Electionware page banners so they never leak into contest titles.
        if (
          /^Summary\s+Results\s+Report\b/iu.test(cleanedLine) ||
          /^(?:20\d{2}\s+)?(?:General|Primary|Special)\s+Election\s+OFFICIAL\s+RESULTS$/iu.test(
            cleanedLine,
          ) ||
          WY_DATE_COUNTY_RE.test(cleanedLine)
        ) {
          continue;
        }
        summaryLines.push(cleanedLine);
      }
    }
  }

  if (!sawRecountCertification || !sawOfficialSummaryPage || summaryLines.length === 0) {
    throw new ResultsFormatError(
      sourceId,
      'Albany recount PDF rejected: missing certified OFFICIAL RESULTS recount summary page',
    );
  }

  const parsed = parseCountyCanvassLines(summaryLines, {
    sourceId,
    jurisdictionText: county,
    electionLabel: options?.electionLabel ?? '2026 General Election',
    requireExplicitCertification: true,
    requirePrintedTotal: true,
    skipBallotQuestions: true,
  });

  return {
    county,
    format: 'albany_recount_summary',
    certification: parsed.certification,
    electionLabel: parsed.electionLabel,
    tallies: parsed.tallies,
    contests: parsed.contests,
    withheld: parsed.withheld,
    skippedBallotQuestions: parsed.skippedBallotQuestions,
  };
}

// --- 2026 Wyoming Primary PbP Precinct Committee Parser ------------------------------------------

export type WyPrecinctCommitteeRole = 'committeeman' | 'committeewoman' | 'committeeperson';

export type WyPrecinctCommitteeCandidate = {
  readonly name: string;
  readonly votes: number;
  readonly writeIn: boolean;
};

export type WyPrimaryPbPPrecinctContest = {
  readonly county: string;
  readonly electionDate: string;
  readonly party: string;
  readonly role: WyPrecinctCommitteeRole;
  readonly precinct: string;
  readonly voteFor: number;
  readonly candidates: readonly WyPrecinctCommitteeCandidate[];
  readonly writeInTotal: number;
};

export type WyPrimaryPbPPrecinctCommitteeResult =
  | {
      readonly county: string;
      readonly electionDate: string;
      readonly hasPrecinctCommittees: true;
      readonly reason: null;
      readonly contests: readonly WyPrimaryPbPPrecinctContest[];
      readonly tallies: readonly ContestTally[];
    }
  | {
      readonly county: string;
      readonly electionDate: string;
      readonly hasPrecinctCommittees: false;
      readonly reason: 'empty_pbp_text' | 'no_precinct_committee_contests_in_pbp';
      readonly contests: readonly [];
      readonly tallies: readonly [];
    };

const WY_PBP_PARTY_HEADER_RE =
  /^(?:(REPUBLICAN|DEMOCRATIC|LIBERTARIAN|CONSTITUTION|GREEN)\s+PARTY(?:\s+PRIMARY)?|(REP|DEM|LIB|CON|CST|GRN)\s+PRIMARY)\b/iu;

const WY_PBP_PRECINCT_COMMITTEE_RE =
  /\bprecinct\s+committee\s*(?:(wo)?man|person)s?\b|\bcommitteeman\b|\bcommitteewoman\b|\bcommitteeperson\b/iu;

const WY_PBP_OTHER_CONTEST_RE =
  /\b(?:united\s+states\s+(?:senator|representative)|u\.?s\.?\s+(?:senator|representative)|governor|secretary\s+of\s+state|state\s+(?:auditor|treasurer|senator|representative)|superintendent\s+of\s+public\s+instruction|county\s+(?:commissioner|clerk|treasurer|assessor|sheriff|coroner|attorney)|clerk\s+of\s+(?:the\s+)?district\s+court)\b/iu;

const WY_PBP_PRECINCT_CODE_RE =
  /\b(?:(?:ward\s+\d+\s*,?\s*)?precinct\s*#?\s*([A-Za-z0-9]*\d[A-Za-z0-9]*(?:[-/.][A-Za-z0-9]+)?)|dist(?:rict)?\s*(\d+)\s*[-,/\s]+prec(?:inct)?\s*(\d+)|(?<![\d.])(\d{1,2}-\d{1,2})(?![\d.]))\b/iu;

const WY_PBP_TALLY_LINE_RE =
  /^(.+?)\s{2,}([\d,]+)(?:\s+[\d.]+%?)?$|^([A-Za-z][A-Za-z0-9.,'’()/\s-]{1,}?)\s+([\d,]+)(?:\s+\d{1,3}(?:\.\d+)?%)?$/u;

const WY_PBP_IGNORE_LINE_RE =
  /^(?:page\s+\d+|official\s+(?:results|canvass)|unofficial\s+results|summary\s+results|precinct\s+by\s+precinct|registered\s+voters|ballots?\s+cast|total\s+votes(?:\s+cast)?|contest\s+totals?|cast\s+votes?|overvotes?|undervotes?|turnout|statistics|precincts?\s+reporting)$/iu;

function normalizeWyPartyWord(raw: string): string | null {
  const upper = raw.trim().toUpperCase();
  if (upper === 'REP' || upper === 'REPUBLICAN') return 'republican';
  if (upper === 'DEM' || upper === 'DEMOCRATIC') return 'democratic';
  if (upper === 'LIB' || upper === 'LIBERTARIAN') return 'libertarian';
  if (upper === 'CON' || upper === 'CST' || upper === 'CONSTITUTION') return 'constitution';
  if (upper === 'GRN' || upper === 'GREEN') return 'green';
  return null;
}

function detectWyPartyInLine(line: string): string | null {
  const match = /\b(REPUBLICAN|DEMOCRATIC|LIBERTARIAN|CONSTITUTION|GREEN|REP|DEM|LIB)\b/iu.exec(
    line,
  );
  return match?.[1] !== undefined ? normalizeWyPartyWord(match[1]) : null;
}

function detectWyCommitteeRole(heading: string): WyPrecinctCommitteeRole {
  if (/\bcommittee\s*wom[ae]n\b/iu.test(heading)) return 'committeewoman';
  if (/\bcommittee\s*m[ae]n\b/iu.test(heading)) return 'committeeman';
  return 'committeeperson';
}

function detectWyPrecinctLabel(text: string): string | null {
  const withoutRole = text.replace(WY_PBP_PRECINCT_COMMITTEE_RE, ' ');
  const m = WY_PBP_PRECINCT_CODE_RE.exec(withoutRole);
  if (m === null) return null;
  if (m[2] !== undefined && m[3] !== undefined) return `${m[2]}-${m[3]}`;
  const raw = m[1] ?? m[4] ?? null;
  return raw !== null ? raw.trim() : null;
}

function wyRoleTitle(role: WyPrecinctCommitteeRole): string {
  switch (role) {
    case 'committeeman':
      return 'Precinct Committeeman';
    case 'committeewoman':
      return 'Precinct Committeewoman';
    case 'committeeperson':
      return 'Precinct Committeeperson';
  }
}

/**
 * Parses precinct committeeman and precinct committeewoman contests by party and precinct from
 * a Wyoming county Primary Precinct-by-Precinct (PbP) PDF text extract.
 *
 * When a county PbP file omits precinct committee contests altogether, returns an explicit
 * structured `{ hasPrecinctCommittees: false, reason }` receipt rather than an ambiguous empty list.
 */
export function parseWyPrimaryPbPPrecinctCommittees(
  text: string,
  county: string,
  electionDate: string,
): WyPrimaryPbPPrecinctCommitteeResult {
  const normalizedCounty = county.trim().endsWith('County')
    ? county.trim()
    : `${county.trim()} County`;
  if (text.trim() === '') {
    return {
      county: normalizedCounty,
      electionDate,
      hasPrecinctCommittees: false,
      reason: 'empty_pbp_text',
      contests: [],
      tallies: [],
    };
  }

  const lines = text.split(/\r?\n/u);
  let activeParty: string | null = null;
  let activePrecinct: string | null = null;

  type OpenCommitteeContest = {
    party: string;
    role: WyPrecinctCommitteeRole;
    precinct: string;
    voteFor: number;
    candidates: WyPrecinctCommitteeCandidate[];
    writeInTotal: number;
  };

  let current: OpenCommitteeContest | null = null;
  const contests: WyPrimaryPbPPrecinctContest[] = [];

  const flush = (): void => {
    if (current !== null) {
      contests.push({
        county: normalizedCounty,
        electionDate,
        party: current.party,
        role: current.role,
        precinct: current.precinct,
        voteFor: current.voteFor,
        candidates: current.candidates,
        writeInTotal: current.writeInTotal,
      });
    }
    current = null;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed === '') continue;
    const collapsed = cleanCell(trimmed).replace(/\s+/gu, ' ').trim();
    if (collapsed === '' || WY_PBP_IGNORE_LINE_RE.test(collapsed)) continue;

    // Standalone party section heading (`REPUBLICAN PARTY`, `DEMOCRATIC PARTY PRIMARY`, etc.).
    const partyHdr = WY_PBP_PARTY_HEADER_RE.exec(collapsed);
    if (partyHdr !== null && !WY_PBP_PRECINCT_COMMITTEE_RE.test(collapsed)) {
      flush();
      activeParty = normalizeWyPartyWord(partyHdr[1] ?? partyHdr[2] ?? '') ?? activeParty;
      continue;
    }

    // Standalone precinct subheading (`Precinct 01-01`, `Ward 1, Precinct 2`).
    if (
      /^(?:ward\s+\d+\s*,?\s*)?precinct\s*#?\s*[A-Za-z0-9-]+$/iu.test(collapsed) &&
      !WY_PBP_PRECINCT_COMMITTEE_RE.test(collapsed)
    ) {
      flush();
      activePrecinct = detectWyPrecinctLabel(collapsed) ?? collapsed;
      continue;
    }

    // Standalone `Vote For N` line immediately after a precinct committee contest heading.
    const pureVoteFor = parseVoteFor(collapsed);
    if (pureVoteFor !== null && stripVoteForClause(collapsed) === '' && current !== null) {
      current.voteFor = pureVoteFor;
      continue;
    }

    // New precinct committeeman / committeewoman contest heading.
    if (WY_PBP_PRECINCT_COMMITTEE_RE.test(collapsed)) {
      flush();
      const inlineParty = detectWyPartyInLine(collapsed);
      const party = inlineParty ?? activeParty ?? 'unknown';
      if (inlineParty !== null) activeParty = inlineParty;
      const precinct = detectWyPrecinctLabel(collapsed) ?? activePrecinct ?? 'countywide';
      const voteFor = parseVoteFor(collapsed) ?? 1;
      current = {
        party,
        role: detectWyCommitteeRole(collapsed),
        precinct,
        voteFor,
        candidates: [],
        writeInTotal: 0,
      };
      continue;
    }

    // Any non-committee primary contest heading closes the current precinct committee contest.
    if (WY_PBP_OTHER_CONTEST_RE.test(collapsed)) {
      flush();
      const inlineParty = detectWyPartyInLine(collapsed);
      if (inlineParty !== null) activeParty = inlineParty;
      continue;
    }

    if (current === null) continue;

    // Candidate or write-in vote tally line inside an open precinct committee contest.
    const match = WY_PBP_TALLY_LINE_RE.exec(trimmed) ?? WY_PBP_TALLY_LINE_RE.exec(collapsed);
    const rawLabel = (match?.[1] ?? match?.[3] ?? '').trim();
    const rawVotes = (match?.[2] ?? match?.[4] ?? '').replaceAll(',', '');
    if (rawLabel === '' || rawVotes === '') continue;
    const votes = Number(rawVotes);
    if (!Number.isFinite(votes)) continue;

    if (
      /^(?:total\s+votes?|contest\s+totals?|overvotes?|undervotes?|cast\s+votes?)$/iu.test(rawLabel)
    ) {
      continue;
    }
    if (/^write-?ins?(?:\s+totals?|\s+votes?|\s*:\s*not\s+assigned)?$/iu.test(rawLabel)) {
      current.writeInTotal += votes;
      continue;
    }
    const namedWriteIn = ROTATED_NAMED_WRITEIN_RE.exec(rawLabel)?.groups?.['name'];
    if (namedWriteIn !== undefined) {
      const { name } = splitWyCandidateParty(namedWriteIn);
      if (name !== '') {
        current.candidates.push({ name, votes, writeIn: true });
      }
      continue;
    }
    const { name } = splitWyCandidateParty(rawLabel);
    if (name !== '') {
      current.candidates.push({ name, votes, writeIn: false });
    }
  }

  flush();

  if (contests.length === 0) {
    return {
      county: normalizedCounty,
      electionDate,
      hasPrecinctCommittees: false,
      reason: 'no_precinct_committee_contests_in_pbp',
      contests: [],
      tallies: [],
    };
  }

  const electionLabel = `${electionDate.slice(0, 4)} Primary Election`;
  const tallies: ContestTally[] = [];
  for (const contest of contests) {
    const partyPrefix =
      contest.party === 'democratic'
        ? 'DEM'
        : contest.party === 'republican'
          ? 'REP'
          : contest.party.toUpperCase();
    const contestName = `${partyPrefix} ${wyRoleTitle(contest.role)} Precinct ${contest.precinct}`;
    const acc = new ContestAccumulator(contestName, {
      districtText: `Precinct ${contest.precinct}`,
      partyText: partyPrefix,
      electionLabel,
    });
    if (contest.voteFor > 0) acc.magnitudes.add(contest.voteFor);
    for (const candidate of contest.candidates) {
      acc.add({
        choice: candidate.name,
        namedWriteIn: candidate.writeIn ? candidate.name : null,
        partyText: partyPrefix,
        votes: candidate.votes,
        place: normalizedCounty,
        magnitude: contest.voteFor,
      });
    }
    acc.writeInTotal += contest.writeInTotal;
    const baseTally = acc.tally(WY_COUNTY_SOURCE_ID, normalizedCounty);
    tallies.push(
      baseTally.candidates.length === 0 && baseTally.writeInTotal > 0
        ? { ...baseTally, noBallotCandidate: true }
        : baseTally,
    );
  }

  return {
    county: normalizedCounty,
    electionDate,
    hasPrecinctCommittees: true,
    reason: null,
    contests,
    tallies: sortTallies(tallies),
  };
}

/** Parses a 2026 Wyoming County Primary PbP PDF into precinct committee results or an explicit receipt. */
export async function parseWyPrimaryPbPPdf(
  raw: Uint8Array,
  source: Pick<WyCountyTextSource, 'county' | 'electionDate'>,
): Promise<WyPrimaryPbPPrecinctCommitteeResult> {
  const lines = await extractCanvassPdfLines(raw, { sourceId: WY_COUNTY_SOURCE_ID });
  return parseWyPrimaryPbPPrecinctCommittees(lines.join('\n'), source.county, source.electionDate);
}

/** Dispatches a Wyoming county text PDF to its format-specific parser. */
export async function parseWyCountyTextPdf(
  raw: Uint8Array,
  source: Pick<WyCountyTextSource, 'county' | 'format'> & { readonly electionDate?: string },
): Promise<WyCountyParseResult> {
  switch (source.format) {
    case 'rotated_precinct_table':
      return parseWyRotatedPrecinctPdf(raw, { county: source.county });
    case 'portrait_precinct_summary':
      return parseWyPortraitPrecinctSummary(raw, { county: source.county });
    case 'albany_recount_summary':
      return parseWyAlbanyRecountPdf(raw, { county: source.county });
    case 'primary_pbp_precinct_committees': {
      const electionDate = source.electionDate ?? WY_PRIMARY_2026_DATE;
      const pbp = await parseWyPrimaryPbPPdf(raw, { county: source.county, electionDate });
      return {
        county: pbp.county,
        format: 'primary_pbp_precinct_committees',
        certification: {
          accepted: true,
          certified: true,
          reason: 'certified_official',
        },
        electionLabel: `${electionDate.slice(0, 4)} Primary Election`,
        tallies: pbp.tallies,
        contests: [],
        withheld: [],
        skippedBallotQuestions: 0,
        pbpReceipt: pbp,
      };
    }
  }
}

// --- County-Scoped Contest Resolution ------------------------------------------------------------

const WY_COUNTY_ROW_OFFICE_PATTERNS: readonly {
  readonly re: RegExp;
  readonly officeTypeIds: readonly string[];
  readonly slugTerms: readonly string[];
}[] = [
  {
    re: /^(?:COUNTY\s+COMMISSIONERS?|BOARD\s+OF\s+COUNTY\s+COMMISSIONERS|COMM\s+DIST\s+\d+(?:\s+DISTRICT\s+\d+)?)$/iu,
    officeTypeIds: ['county-commission'],
    slugTerms: ['commissioner', 'commission'],
  },
  {
    re: /^COUNTY\s+CLERK$/iu,
    officeTypeIds: ['county-clerk'],
    slugTerms: ['county-clerk'],
  },
  {
    re: /^COUNTY\s+TREASURER$/iu,
    officeTypeIds: ['county-treasurer'],
    slugTerms: ['county-treasurer'],
  },
  {
    re: /^COUNTY\s+ASSESSOR$/iu,
    officeTypeIds: ['county-assessor'],
    slugTerms: ['county-assessor'],
  },
  {
    re: /^COUNTY\s+SHERIFF$/iu,
    officeTypeIds: ['sheriff'],
    slugTerms: ['sheriff'],
  },
  {
    re: /^COUNTY\s+CORONER$/iu,
    officeTypeIds: ['county-row-other', 'coroner'],
    slugTerms: ['coroner'],
  },
  {
    re: /^COUNTY\s+(?:AND\s+PROSECUTING\s+)?ATTORNEY$/iu,
    officeTypeIds: ['prosecutor', 'county-row-other'],
    slugTerms: ['attorney'],
  },
  {
    re: /^CLERK\s+OF\s+(?:THE\s+)?DISTRICT\s+COURT$/iu,
    officeTypeIds: ['court-clerk', 'county-row-other'],
    slugTerms: ['clerk-of-district-court', 'district-court-clerk'],
  },
];

const WY_SPECIAL_TERM_RE =
  /\b(?:unexpired|partial\s+term|2\s*yr|2[- ]?year\s+term|to\s+fill\s+(?:a\s+)?vacancy)\b/iu;

const MUNICIPAL_STRIP_WORDS = ['city of', 'town of', 'city', 'town'];

function pickSingleOffice(
  candidates: readonly ParseContext['offices'][number][],
): ParseContext['offices'][number] | null {
  return candidates.length === 1 ? (candidates[0] ?? null) : null;
}

/**
 * Resolves a Wyoming county-scoped contest tally strictly onto active local units belonging to
 * the reporting county. Excludes `state:WY` so single-county returns never overwrite statewide,
 * federal, or legislative totals.
 */
export function resolveWyCounty(
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
  source: ResultContestSource,
  inventory: InventoryResolveContext,
): ResolvedResultContest | null {
  if (
    parse.state !== 'WY' ||
    source.id !== WY_COUNTY_SOURCE_ID ||
    source.severalPerDate !== true ||
    source.countyScoped !== true ||
    electionDate > parse.today
  ) {
    return null;
  }
  if (!tally.candidates.some((candidate) => !candidate.writeIn || candidate.isWinner === true)) {
    return null;
  }

  const countyFips = siteCountyFips(tally.jurisdictionText, inventory.units);
  if (countyFips === null || !/^56\d{3}$/u.test(countyFips)) {
    return null;
  }

  const countyUnits = inventory.units.filter(
    (unit) => unit.active && unit.key !== 'state:WY' && unit.countyGeoids.includes(countyFips),
  );
  if (countyUnits.length === 0) return null;

  const countyUnitKeys = new Set(countyUnits.map((u) => u.key));
  const localOffices = parse.offices.filter(
    (office) => !office.placeholder && countyUnitKeys.has(office.jurisdictionKey),
  );
  const countyUnit = countyUnits.find((u) => u.kind === 'county');
  const title = cleanCell(tally.contestName).replace(/\s+/gu, ' ').trim();
  const isSpecial = WY_SPECIAL_TERM_RE.test(title);
  const baseTitle = title
    .replace(/\b(?:2\s*yr|4\s*yr|unexpired(?:\s+term)?|short\s+term)\b/giu, '')
    .replace(/\s+/gu, ' ')
    .trim();

  let matchedSlug: string | null = null;

  // 1. County commissioners and county row offices.
  if (countyUnit !== undefined) {
    const countyOffices = localOffices.filter((o) => o.jurisdictionKey === countyUnit.key);
    for (const rule of WY_COUNTY_ROW_OFFICE_PATTERNS) {
      if (!rule.re.test(baseTitle)) continue;
      const byType = countyOffices.filter((o) => rule.officeTypeIds.includes(o.officeTypeId));
      const picked =
        pickSingleOffice(byType) ??
        pickSingleOffice(
          countyOffices.filter((o) => rule.slugTerms.some((term) => o.slug.includes(term))),
        );
      if (picked !== null) {
        matchedSlug = picked.slug;
        break;
      }
    }
  }

  // 2. Municipal Mayor / City or Town Council (named place or sole municipality for generic titles).
  if (matchedSlug === null && /\b(?:MAYOR|COUNCIL(?:MEMBER)?|WARD\s+\d+)\b/iu.test(baseTitle)) {
    const cityUnits = countyUnits.filter((u) => u.kind === 'city');
    const foldedTitle = foldUnitName(baseTitle, MUNICIPAL_STRIP_WORDS);
    const matchingCities = cityUnits.filter((u) => {
      const foldedName = foldUnitName(u.name, MUNICIPAL_STRIP_WORDS);
      return foldedName !== '' && foldedTitle.includes(foldedName);
    });
    const targetCity =
      matchingCities.length === 1
        ? matchingCities[0]
        : matchingCities.length === 0 && cityUnits.length === 1
          ? cityUnits[0]
          : undefined;
    if (targetCity !== undefined) {
      const cityOffices = localOffices.filter((o) => o.jurisdictionKey === targetCity.key);
      if (/\bMAYOR\b/iu.test(baseTitle)) {
        matchedSlug =
          pickSingleOffice(cityOffices.filter((o) => o.officeTypeId === 'mayor'))?.slug ?? null;
      } else {
        const wardMatch = /\bWARD\s+(\d+)\b/iu.exec(baseTitle);
        const councilOffices = cityOffices.filter((o) => o.officeTypeId === 'city-council');
        if (wardMatch?.[1] !== undefined) {
          const wardNum = wardMatch[1];
          matchedSlug =
            pickSingleOffice(
              councilOffices.filter(
                (o) =>
                  new RegExp(`(?:^|-)ward-0*${wardNum}(?:-|$)`, 'iu').test(o.slug) ||
                  new RegExp(`\\bward\\s+0*${wardNum}\\b`, 'iu').test(o.title),
              ),
            )?.slug ?? null;
        } else {
          matchedSlug = pickSingleOffice(councilOffices)?.slug ?? null;
        }
      }
    }
  }

  // 3. School district boards (matched by district number inside the county or sole county school district).
  if (matchedSlug === null && /\bSCHOOL\b/iu.test(baseTitle)) {
    const schoolUnits = countyUnits.filter((u) => u.kind === 'school_district');
    const schoolNum = /(?:#|NO\.?\s*|DIST(?:RICT)?\s*#?\s*)(\d+)\b/iu.exec(baseTitle)?.[1];
    const matchingSchools =
      schoolNum !== undefined
        ? schoolUnits.filter((u) =>
            new RegExp(`(?:^|\\D)0*${schoolNum}(?:\\D|$)`, 'u').test(u.name),
          )
        : schoolUnits.length === 1
          ? schoolUnits
          : [];
    const targetSchool = matchingSchools.length === 1 ? matchingSchools[0] : undefined;
    if (targetSchool !== undefined) {
      matchedSlug =
        pickSingleOffice(localOffices.filter((o) => o.jurisdictionKey === targetSchool.key))
          ?.slug ?? null;
    }
  }

  if (matchedSlug === null) return null;

  const calendar = parse.elections.filter(
    (election) => election.officeSlug === matchedSlug && election.date === electionDate,
  );
  if (isSpecial) {
    const special = calendar.find((e) => e.kind === 'special' && e.party === null);
    return {
      officeSlug: matchedSlug,
      kind: 'special',
      party: null,
      electionKey: special?.key ?? null,
    };
  }
  const chosen = calendar.length === 1 ? calendar[0] : calendar.find((e) => e.party === null);
  if (chosen !== undefined) {
    return {
      officeSlug: matchedSlug,
      kind: chosen.kind,
      party: chosen.party,
      electionKey: chosen.key,
    };
  }
  const kind = kindFromSource('WY', tally, electionDate, parse, source.id);
  if (kind === null) return null;
  return {
    officeSlug: matchedSlug,
    kind,
    party: null,
    electionKey: null,
  };
}

// --- StateResultsSource Registration -------------------------------------------------------------

/** Stored bucket filename for one Wyoming county text export (`<countyFips>-<key>-<date>.pdf`). */
export function wyCountyStoredFileName(
  entry: Pick<WyCountyTextSource, 'countyFips' | 'key' | 'electionDate'>,
): string {
  return `${entry.countyFips}-${entry.key}-${entry.electionDate}.pdf`;
}

/** Resolves a `WyCountyTextSource` entry from a stored export's URL or object key. */
export function wyCountySourceFromStored(
  stored: Pick<StoredExport, 'objectKey' | 'url'>,
): WyCountyTextSource | null {
  const byUrl = WY_SOURCE_BY_URL.get(stored.url);
  if (byUrl !== undefined) return byUrl;
  const base = stored.objectKey.split('/').at(-1) ?? '';
  for (const [key, entry] of WY_SOURCE_BY_KEY) {
    if (base.includes(key)) return entry;
  }
  if (/\/DocumentCenter\/View\/8519\b/iu.test(stored.url)) {
    return WY_SOURCE_BY_KEY.get('albany-2026-recount') ?? null;
  }
  if (/\/DocumentCenter\/View\/309\b/iu.test(stored.url)) {
    return WY_SOURCE_BY_KEY.get('washakie-2024-general') ?? null;
  }
  if (/1vfmKkmawmREEplnTg3RVOoKKXscEWj2V/u.test(stored.url)) {
    return WY_SOURCE_BY_KEY.get('johnson-2026-general') ?? null;
  }
  if (/fremontcountywy\.gov/iu.test(stored.url)) {
    return WY_SOURCE_BY_KEY.get('fremont-2026-general') ?? null;
  }
  return null;
}

function normalizeContestKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/gu, ' ');
}

export const wyCountyResults: StateResultsSource = {
  id: WY_COUNTY_SOURCE_ID,
  state: 'WY',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(WY_COUNTY_ALL_DATES);
  },

  expectedExportUrls(date: string): readonly string[] {
    return WY_ALL_COUNTY_SOURCES.filter((entry) => entry.electionDate === date).map(
      (entry) => entry.url,
    );
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const targets = WY_ALL_COUNTY_SOURCES.filter((entry) => entry.electionDate === date);
    if (targets.length === 0) return null;

    const existing = await listStoredExports(ctx, wyCountyResults);
    const previousByUrl = new Map<string, StoredExport>(
      existing.filter((item) => item.date === date).map((item) => [item.url, item] as const),
    );

    let first: StoredExport | null = null;
    for (const target of targets) {
      try {
        const stored = await downloadExport(ctx, wyCountyResults, {
          date,
          url: target.url,
          fileName: wyCountyStoredFileName(target),
          previous:
            previousByUrl.get(target.url) ?? (previous?.url === target.url ? previous : null),
          notPublished: [404],
        });
        first ??= stored;
      } catch (error) {
        if (error instanceof ForbiddenHostError) {
          ctx.log.warn('results_export.refused', {
            state: 'WY',
            source: WY_COUNTY_SOURCE_ID,
            county: target.county,
            host: error.host,
          });
          continue;
        }
        if (error instanceof ResultsFetchError) {
          ctx.log.warn('results_export.fetch_failed', {
            state: 'WY',
            source: WY_COUNTY_SOURCE_ID,
            county: target.county,
            error: error.name,
          });
          continue;
        }
        throw error;
      }
    }
    return first;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const entry = wyCountySourceFromStored(stored);
    if (entry === null) {
      throw new ResultsFormatError(
        WY_COUNTY_SOURCE_ID,
        'cannot determine Wyoming county text source for stored export',
      );
    }
    const parsed = await parseWyCountyTextPdf(raw, entry);
    return parsed.tallies;
  },

  async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    // Auto-detect rotated landscape precinct report vs portrait/recount PDF.
    const doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
    const firstPage = await doc.getPage(1);
    if (firstPage.rotate === 90 || firstPage.rotate === 270) {
      const parsed = await parseWyRotatedPrecinctPdf(raw, { county: 'Wyoming County' });
      return parsed.tallies;
    }
    const parsed = await parseWyPortraitPrecinctSummary(raw, { county: 'Wyoming County' });
    return parsed.tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    const entry = wyCountySourceFromStored(stored);
    if (entry === null) return false;
    try {
      const parsed = await parseWyCountyTextPdf(raw, entry);
      return (
        parsed.tallies.length > 0 && parsed.certification.accepted && parsed.certification.certified
      );
    } catch {
      return false;
    }
  },

  aggregateDateExports(exports) {
    // When a certified recount export (e.g. Albany 8519) supersedes an earlier summary export
    // (e.g. Albany 8518) on the same election date, drop matching contest keys from the earlier
    // export so the official recount numbers win cleanly without duplicate-key collisions.
    const supersededContestsByUrl = new Map<string, Set<string>>();
    for (const item of exports) {
      const entry = wyCountySourceFromStored(item.stored);
      if (entry?.supersedesUrl === undefined) continue;
      const keys = supersededContestsByUrl.get(entry.supersedesUrl) ?? new Set<string>();
      for (const tally of item.tallies) {
        keys.add(normalizeContestKey(tally.contestName));
      }
      supersededContestsByUrl.set(entry.supersedesUrl, keys);
    }
    if (supersededContestsByUrl.size === 0) return exports;
    return exports.map((item) => {
      const dropKeys = supersededContestsByUrl.get(item.stored.url);
      if (dropKeys === undefined || dropKeys.size === 0) return item;
      return {
        ...item,
        tallies: item.tallies.filter((t) => !dropKeys.has(normalizeContestKey(t.contestName))),
      };
    });
  },
};

export const SOURCE: StateResultsSource = wyCountyResults;
