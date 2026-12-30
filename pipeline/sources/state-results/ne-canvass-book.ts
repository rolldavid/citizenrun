// Official Nebraska Secretary of State general election canvass books (`ne-canvass-book`):
// parses the multi-county special-district, natural resources district, public power district,
// reclamation district, metropolitan utilities district, educational service unit, community
// college, and Learning Community boards directly from PDF page coordinates (board heading,
// subdistrict/division label, candidate name, vote totals, and official winner check mark).
// For 2022, only six-year public power, reclamation, and metropolitan utilities district seats are
// retained; four-year and two-year seats whose terms have expired are excluded. Ballot measure
// pages terminate parsing.
import { novemberElectionDay } from '@citizenrun/rules';
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import { FetcherUnavailableError } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { decodeText, fetchPage, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ne-canvass-book'] as const;
export const NE_CANVASS_SOURCE_ID = 'ne-canvass-book' as const;

export const NE_ELECTIONS_URL = 'https://sos.nebraska.gov/elections';
export const NE_PREVIOUS_ELECTIONS_URL = 'https://sos.nebraska.gov/previous-elections';
export const NE_CANVASS_CERTIFIED_LABEL = 'OFFICIAL REPORT';

const MIN_ELECTION_YEAR = 2022;
const PAGE_WIDTH = 612;
const FOOTER_MIN_Y = 28;
const LINE_Y_TOLERANCE = 2.5;
const HEADER_SEGMENT_GAP = 25;
const ROW_GAP_STOP = 20;

/** One positioned text item extracted from a PDF page. */
export type PdfTextItem = {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
};

export type NeCanvassSection =
  | 'community_colleges'
  | 'learning_community'
  | 'natural_resources'
  | 'metropolitan_utilities'
  | 'public_power'
  | 'reclamation'
  | 'educational_service_units';

const BOARD_HEADING_PATTERN =
  /Natural Resources District|Public Power|Reclamation District|Utilities District of|Educational Service Unit No|Community College|Learning Community/iu;
const STOP_BALLOT_MEASURE_PATTERN =
  /Initiative Measure|Referendum Measure|Proposed Constitutional|Proposed Amendment/iu;
const SECTION_TITLE_ONLY_PATTERN =
  /^(?:Natural Resources Districts|Public Power Districts(?:\s*\([^)]*\))?|Reclamation Districts|Educational Service Units|Community Colleges)$/iu;
const SEAT_HEADING_PATTERN =
  /^(?:Subdistrict|Subdivision|Subcouncil|District|At[- ]Large|Ward|Division|[A-Z][a-z]+(?: [A-Z][a-z]+)? Subdivision)\b|\(Vote for|\((?:Two|Three|Four)\s+Elected|Year Term/iu;

const VOTE_NUMBER_PATTERN = /^\d{1,3}(?:,\d{3})*$/u;
const WRITE_IN_SCATTERINGS_PATTERN = /^Write[- ]?in\s+Scatterings$/iu;
const WRITE_IN_SUFFIX_PATTERN = /\s*\(Write[- ]?in\)\s*$/iu;
const WINNER_MARK_PATTERN = /[\u2713\u2714]/gu;

const GENERAL_CANVASS_LINK_PATTERN =
  /general.*(?:canvass|official\s+results)|general_canvass_book/iu;
const NON_GENERAL_LINK_PATTERN =
  /primary|special|sample|candidate|judicial|retention|logic|accuracy|calendar|map/iu;

/**
 * Extracts official general election canvass book PDF URLs keyed by election date (`YYYY-MM-DD`)
 * from a Nebraska Secretary of State elections or previous-elections page. Only even-year
 * general elections from 2022 onward are returned.
 */
export function extractNeCanvassBookLinks(
  html: string,
  pageUrl: string,
): ReadonlyMap<string, string> {
  const $ = load(html);
  const byDate = new Map<string, string>();
  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '') return;
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (!/\.pdf$/iu.test(resolved.pathname)) return;
    const combined = `${text} ${decodeURIComponent(resolved.pathname)}`;
    if (NON_GENERAL_LINK_PATTERN.test(combined)) return;
    if (!GENERAL_CANVASS_LINK_PATTERN.test(combined)) return;
    const yearMatch =
      /\/elections\/(20\d{2})\//u.exec(resolved.pathname) ??
      /\b(20\d{2})\b/u.exec(`${text} ${decodeURIComponent(resolved.pathname)}`);
    if (yearMatch?.[1] === undefined) return;
    const year = Number(yearMatch[1]);
    if (!Number.isInteger(year) || year < MIN_ELECTION_YEAR || year % 2 !== 0) return;
    const date = novemberElectionDay(year);
    if (!byDate.has(date)) {
      byDate.set(date, resolved.toString());
    }
  });
  return byDate;
}

type LineSegment = {
  readonly x: number;
  readonly right: number;
  readonly y: number;
  readonly items: readonly PdfTextItem[];
  readonly text: string;
};

type BoardHeading = {
  readonly x: number;
  readonly right: number;
  readonly center: number;
  readonly y: number;
  readonly text: string;
};

type TableAnchor = {
  readonly tot: PdfTextItem;
  readonly county: PdfTextItem;
  readonly x: number;
  bottomY: number;
  topY: number;
  L: number;
  R: number;
};

function groupLines(items: readonly PdfTextItem[]): readonly (readonly PdfTextItem[])[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: PdfTextItem[][] = [];
  for (const item of sorted) {
    const last = lines.at(-1);
    const anchor = last?.[0];
    if (
      last !== undefined &&
      anchor !== undefined &&
      Math.abs(anchor.y - item.y) <= LINE_Y_TOLERANCE
    ) {
      last.push(item);
    } else {
      lines.push([item]);
    }
  }
  return lines;
}

function splitHorizontalSegments(
  lineItems: readonly PdfTextItem[],
  gap: number = HEADER_SEGMENT_GAP,
): readonly LineSegment[] {
  const sorted = [...lineItems].sort((a, b) => a.x - b.x);
  const segs: { x: number; right: number; y: number; items: PdfTextItem[] }[] = [];
  for (const item of sorted) {
    const cur = segs.at(-1);
    if (cur === undefined || item.x - cur.right > gap) {
      segs.push({ x: item.x, right: item.x + item.width, y: item.y, items: [item] });
    } else {
      cur.items.push(item);
      cur.right = Math.max(cur.right, item.x + item.width);
    }
  }
  return segs.map((seg) => ({
    ...seg,
    text: seg.items
      .map((i) => i.text)
      .join(' ')
      .replace(/\s+/gu, ' ')
      .trim(),
  }));
}

function sectionFromTopLine(topLine: string): NeCanvassSection | null {
  if (/^Community Colleges\b/iu.test(topLine)) return 'community_colleges';
  if (/^Member of the Douglas-Sarpy Learning Community\b/iu.test(topLine)) {
    return 'learning_community';
  }
  if (/^Natural Resources Districts\b/iu.test(topLine)) return 'natural_resources';
  if (/^Metropolitan Utilities District of Omaha\b/iu.test(topLine)) {
    return 'metropolitan_utilities';
  }
  if (/^Public Power Districts\b/iu.test(topLine)) return 'public_power';
  if (/^Reclamation Districts\b/iu.test(topLine)) return 'reclamation';
  if (/^Educational Service Units\b/iu.test(topLine)) return 'educational_service_units';
  return null;
}

function defaultBoardForSection(section: NeCanvassSection): string | null {
  if (section === 'learning_community') return 'Douglas-Sarpy Learning Community';
  if (section === 'metropolitan_utilities') return 'Metropolitan Utilities District of Omaha';
  return null;
}

function cleanBoardName(raw: string): string {
  return raw
    .replace(/^\(/u, '')
    .replace(/\)$/u, '')
    .replace(/\s*[\u2013\u2014-]\s*continued\b/giu, '')
    .replace(/^(?:Director|Member of the Board of Governors|Member of the)\s+/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function parseTermYears(seatText: string, section: NeCanvassSection): number {
  if (/\bTwo\s+Year\s+Term\b|\b2[- ]?Year\s+Term\b/iu.test(seatText)) return 2;
  if (/\bFour\s+Year\s+Term\b|\b4[- ]?Year\s+Term\b/iu.test(seatText)) return 4;
  if (/\bSix\s+Year\s+Term\b|\b6[- ]?Year\s+Term\b/iu.test(seatText)) return 6;
  if (
    section === 'public_power' ||
    section === 'metropolitan_utilities' ||
    section === 'reclamation'
  ) {
    return 6;
  }
  return 4;
}

function parseExplicitMagnitude(seatText: string, section: NeCanvassSection): number | null {
  if (/\b(?:Three Elected|Vote for up to THREE)\b/iu.test(seatText)) return 3;
  if (/\b(?:Two Elected|Vote for up to TWO)\b/iu.test(seatText)) return 2;
  if (/\b(?:Four Elected|Vote for up to FOUR)\b/iu.test(seatText)) return 4;
  if (section === 'learning_community') return 2;
  return null;
}

function cleanSeatLabel(seatText: string): string {
  return seatText
    .replace(/\s*At Large \(Cont\.\)/giu, '')
    .replace(/\s*[\u2013\u2014-]\s*Statutory Recount\b.*$/iu, '')
    .replace(/\s*[\u2013\u2014-]\s*(?:Two|Four|Six|2|4|6)[- ]?Year\s+Term\b/giu, '')
    .replace(/\s*\(Vote for [^)]+\)/giu, '')
    .replace(/\s*\((?:Two|Three|Four)\s+Elected\)/giu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function formatContestName(
  board: string,
  seatLabel: string,
  termYears: number,
  section: NeCanvassSection,
): string {
  const defaultTerm =
    section === 'public_power' || section === 'metropolitan_utilities' || section === 'reclamation'
      ? 6
      : 4;
  const termSuffix = termYears !== defaultTerm ? ` - ${String(termYears)} Year Term` : '';
  return seatLabel !== '' ? `${board} - ${seatLabel}${termSuffix}` : `${board}${termSuffix}`;
}

/**
 * Extracts positioned text items from every page of a Nebraska canvass book PDF using `unpdf`.
 */
export async function extractCanvassPdfPages(
  raw: Uint8Array,
): Promise<readonly (readonly PdfTextItem[])[]> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(NE_CANVASS_SOURCE_ID, 'the export is not a readable PDF');
  }
  const pages: (readonly PdfTextItem[])[] = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const content = await (await doc.getPage(n)).getTextContent();
    const items: PdfTextItem[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const text = item.str.trim();
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (text === '' || typeof x !== 'number' || typeof y !== 'number') continue;
      items.push({ text, x, y, width: item.width });
    }
    pages.push(items);
  }
  return pages;
}

/**
 * Parses extracted page items of a Nebraska SOS General Canvass Book into contest tallies for
 * river (NRD), public power, reclamation, metropolitan utilities, educational service unit,
 * community college, and Learning Community boards.
 *
 * - Stops immediately before the first ballot measure page.
 * - For 2022, retains only six-year Public Power, Reclamation, and Metropolitan Utilities District
 *   seats (excluding expired 2-year and 4-year terms and all four-year boards).
 * - For 2024, 2026, and later general canvass books, records official winner check marks
 *   (`✔` U+2714 and `✓` U+2713) on winning candidates and in `certifiedWinners`.
 */
export function parseNeCanvassBookPages(
  pages: readonly (readonly PdfTextItem[])[],
  date: string,
): readonly ContestTally[] {
  if (pages.length === 0) {
    throw new ResultsFormatError(NE_CANVASS_SOURCE_ID, 'the canvass book has no pages');
  }
  const year = Number(date.slice(0, 4));
  if (!Number.isInteger(year) || year < MIN_ELECTION_YEAR) {
    throw new ResultsFormatError(NE_CANVASS_SOURCE_ID, `unsupported election date ${date}`);
  }

  // Validate cover page year when a cover page is present.
  const coverText = (pages[0] ?? [])
    .map((i) => i.text)
    .join(' ')
    .replace(/\s+/gu, ' ');
  if (/NEBRASKA BOARD OF STATE CANVASSERS/iu.test(coverText)) {
    const coverYearMatch = /NOVEMBER\s+\d{1,2},\s+(20\d{2})\b/iu.exec(coverText);
    if (coverYearMatch?.[1] !== undefined && Number(coverYearMatch[1]) !== year) {
      throw new ResultsFormatError(
        NE_CANVASS_SOURCE_ID,
        `canvass book cover year ${coverYearMatch[1]} does not match ${date}`,
      );
    }
  }

  // Find the first non-TOC target section page and stop before the first ballot measure page.
  let startPage = -1;
  let stopPage = pages.length;
  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i] ?? [];
    const joined = page.map((item) => item.text).join(' ');
    if (/\.{6,}/u.test(joined)) continue; // skip Table of Contents
    const topLine = page
      .filter((item) => item.y > 720)
      .sort((a, b) => a.x - b.x)
      .map((item) => item.text)
      .join(' ')
      .trim();
    if (startPage === -1 && sectionFromTopLine(topLine) !== null) {
      startPage = i;
    }
    if (startPage !== -1 && STOP_BALLOT_MEASURE_PATTERN.test(topLine)) {
      stopPage = i;
      break;
    }
    if (startPage !== -1 && STOP_BALLOT_MEASURE_PATTERN.test(joined)) {
      stopPage = i;
      break;
    }
  }

  if (startPage === -1) {
    throw new ResultsFormatError(
      NE_CANVASS_SOURCE_ID,
      'no special-district or education board section found in canvass book',
    );
  }

  const tallies: ContestTally[] = [];
  let section: NeCanvassSection | null = null;
  let currentBoard: string | null = null;

  for (let p = startPage; p < stopPage; p += 1) {
    const rawPage = pages[p] ?? [];
    const pageItems = rawPage.filter((item) => item.y > FOOTER_MIN_Y);
    const lines = groupLines(pageItems);

    const topLine = pageItems
      .filter((item) => item.y > 720)
      .sort((a, b) => a.x - b.x)
      .map((item) => item.text)
      .join(' ')
      .trim();
    const detectedSection = sectionFromTopLine(topLine);
    if (detectedSection !== null) {
      section = detectedSection;
      const defaultBoard = defaultBoardForSection(detectedSection);
      if (defaultBoard !== null) {
        currentBoard = defaultBoard;
      }
    }

    const boardHeads: BoardHeading[] = [];
    for (const line of lines) {
      for (const seg of splitHorizontalSegments(line, HEADER_SEGMENT_GAP)) {
        const txt = seg.text;
        if (
          !BOARD_HEADING_PATTERN.test(txt) ||
          txt.endsWith('.') ||
          /Statutory Reference|Term Length/iu.test(txt) ||
          SECTION_TITLE_ONLY_PATTERN.test(txt)
        ) {
          continue;
        }
        boardHeads.push({
          x: seg.x,
          right: seg.right,
          center: (seg.x + seg.right) / 2,
          y: seg.y,
          text: txt,
        });
      }
    }

    const counties = pageItems.filter((item) => item.text === 'County');
    const totals = pageItems.filter(
      (item) => item.text === 'Total' || item.text.startsWith('Total '),
    );
    const tables: TableAnchor[] = [];
    for (const tot of totals) {
      const matchingCounties = counties.filter(
        (c) => Math.abs(c.x - tot.x) < 10 && c.y > tot.y + 4 && c.y - tot.y < 35,
      );
      if (matchingCounties.length === 0) continue;
      matchingCounties.sort((a, b) => a.y - tot.y - (b.y - tot.y));
      const county = matchingCounties[0];
      if (county === undefined) continue;
      tables.push({
        tot,
        county,
        x: tot.x,
        bottomY: tot.y - 3,
        topY: county.y + 55,
        L: tot.x - 10,
        R: PAGE_WIDTH,
      });
    }

    // Walk contiguous county rows below each Total row to compute exact bottomY.
    for (const table of tables) {
      const colItems = pageItems
        .filter((item) => Math.abs(item.x - table.x) < 8 && item.y < table.tot.y - 2)
        .sort((a, b) => b.y - a.y);
      let prevY = table.tot.y;
      for (const item of colItems) {
        if (
          item.text === 'County' ||
          item.text === 'Total' ||
          SEAT_HEADING_PATTERN.test(item.text)
        ) {
          break;
        }
        if (prevY - item.y > ROW_GAP_STOP) break;
        prevY = item.y;
      }
      table.bottomY = prevY - 3;
    }

    // Determine horizontal right bound [L, R) without clipping wide single-column tables.
    for (const table of tables) {
      const overlappingRight = tables.filter(
        (other) =>
          other !== table &&
          other.x > table.x + 50 &&
          other.bottomY <= table.county.y + 20 &&
          other.topY >= table.tot.y - 5,
      );
      let rightBound =
        overlappingRight.length > 0
          ? Math.min(...overlappingRight.map((other) => other.x)) - 12
          : PAGE_WIDTH;
      if (rightBound === PAGE_WIDTH && table.x < 100) {
        const rightHeads = boardHeads.filter(
          (head) => head.x > 300 && head.y >= table.tot.y - 20 && head.y <= table.county.y + 60,
        );
        if (rightHeads.length > 0) {
          rightBound = Math.min(...rightHeads.map((head) => head.x)) - 10;
        }
      }
      table.R = rightBound;
    }

    tables.sort((a, b) => b.tot.y - a.tot.y || a.x - b.x);
    let lastPageBoard = currentBoard;

    for (const table of tables) {
      const matchingHeads = boardHeads.filter((head) => {
        if (head.y <= table.county.y + 5) return false;
        const centeredFullWidth = head.x < 280 && head.right > 330;
        const inBand = head.x >= table.L - 40 && head.right <= table.R + 40;
        return (
          centeredFullWidth || inBand || (head.center >= table.L - 20 && head.center <= table.R)
        );
      });
      matchingHeads.sort((a, b) => a.y - b.y);
      const boardHead = matchingHeads[0] ?? null;
      const rawBoard = boardHead?.text ?? lastPageBoard;
      if (boardHead !== null && boardHead.x < 300) {
        lastPageBoard = boardHead.text;
      }
      if (section === null || rawBoard === null) continue;

      const aboveTables = tables.filter((other) => {
        if (other === table || other.bottomY <= table.county.y + 3) return false;
        const overlap = Math.min(other.R, table.R) - Math.max(other.L, table.L);
        return overlap > 30;
      });
      const aboveBottom =
        aboveTables.length > 0 ? Math.min(...aboveTables.map((other) => other.bottomY)) : 9999;
      const upperLimit = Math.min(
        table.county.y + 68,
        boardHead !== null ? boardHead.y - 5 : 9999,
        aboveBottom,
      );

      const blockLines: { y: number; items: readonly PdfTextItem[]; text: string }[] = [];
      for (const line of lines) {
        const ly = line[0]?.y ?? 0;
        if (ly <= table.county.y + 4 || ly > upperLimit) continue;
        const inCols = line.filter((item) => item.x >= table.L - 10 && item.x < table.R);
        if (inCols.length === 0) continue;
        inCols.sort((a, b) => a.x - b.x);
        blockLines.push({
          y: ly,
          items: inCols,
          text: inCols
            .map((i) => i.text)
            .join(' ')
            .trim(),
        });
      }

      const seatLines = blockLines
        .filter((line) => SEAT_HEADING_PATTERN.test(line.text))
        .sort((a, b) => a.y - b.y);
      const pickedSeatLines: typeof seatLines = [];
      for (const sl of seatLines) {
        if (pickedSeatLines.length === 0) {
          if (sl.y - table.county.y <= 65) pickedSeatLines.push(sl);
        } else {
          const prev = pickedSeatLines.at(-1);
          if (prev !== undefined && sl.y - prev.y <= 20) {
            pickedSeatLines.push(sl);
          } else {
            break;
          }
        }
      }
      pickedSeatLines.sort((a, b) => b.y - a.y);
      const rawSeatText = pickedSeatLines
        .map((sl) => sl.text)
        .join(' ')
        .trim();
      const seatItemSet = new Set(pickedSeatLines.flatMap((sl) => sl.items));
      const candTopY =
        pickedSeatLines.length > 0
          ? Math.min(...pickedSeatLines.map((sl) => sl.y)) - 1.5
          : Math.min(table.county.y + 30, upperLimit);

      const termYears = parseTermYears(rawSeatText, section);
      // 2022 rule: retain ONLY six-year Public Power, Reclamation, and Metropolitan Utilities seats.
      const isSixYearBoard =
        section === 'public_power' ||
        section === 'reclamation' ||
        section === 'metropolitan_utilities';
      if (year === 2022 && (!isSixYearBoard || termYears !== 6)) {
        continue;
      }

      const totalItems = pageItems
        .filter(
          (item) =>
            Math.abs(item.y - table.tot.y) <= 3 && item.x > table.tot.x + 15 && item.x < table.R,
        )
        .sort((a, b) => a.x - b.x);
      if (totalItems.some((item) => /No Candidate Filed/iu.test(item.text))) {
        continue;
      }
      const voteCols = totalItems.filter((item) => VOTE_NUMBER_PATTERN.test(item.text));
      if (voteCols.length === 0) continue;

      const nameItems = pageItems.filter(
        (item) =>
          !seatItemSet.has(item) &&
          item.y > table.tot.y + 3 &&
          item.y < candTopY &&
          item.x > table.tot.x + 15 &&
          item.x < table.R &&
          item.text !== 'County',
      );

      const cols = voteCols.map((vc) => ({
        colX: vc.x + vc.width / 2,
        votes: Number(vc.text.replaceAll(',', '')),
        parts: [] as PdfTextItem[],
        tick: false,
      }));

      for (const item of nameItems) {
        const centerX = item.x + item.width / 2;
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let k = 0; k < cols.length; k += 1) {
          const col = cols[k];
          if (col === undefined) continue;
          const dist = Math.abs(col.colX - centerX);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = k;
          }
        }
        const target = cols[bestIdx];
        if (target === undefined) continue;
        if (item.text === '\u2713' || item.text === '\u2714') {
          target.tick = true;
          continue;
        }
        if (WINNER_MARK_PATTERN.test(item.text)) {
          target.tick = true;
        }
        const stripped = item.text.replace(WINNER_MARK_PATTERN, '').trim();
        if (stripped !== '') {
          target.parts.push({ ...item, text: stripped });
        }
      }

      let writeInTotal = 0;
      const candidates: {
        readonly name: string;
        readonly partyText: string | null;
        readonly votes: number;
        readonly writeIn: boolean;
        readonly isWinner?: boolean;
      }[] = [];
      const tickedWinners: string[] = [];

      for (const col of cols) {
        col.parts.sort((a, b) => (Math.abs(a.y - b.y) > LINE_Y_TOLERANCE ? b.y - a.y : a.x - b.x));
        const rawName = col.parts
          .map((part) => part.text)
          .join(' ')
          .replace(/\s+/gu, ' ')
          .trim();
        if (rawName === '') continue;
        if (WRITE_IN_SCATTERINGS_PATTERN.test(rawName)) {
          writeInTotal += col.votes;
          continue;
        }
        const isWriteIn = WRITE_IN_SUFFIX_PATTERN.test(rawName);
        const cleanName = isWriteIn ? rawName.replace(WRITE_IN_SUFFIX_PATTERN, '').trim() : rawName;
        if (cleanName === '') continue;
        if (col.tick) {
          tickedWinners.push(cleanName);
        }
        candidates.push({
          name: cleanName,
          partyText: null,
          votes: col.votes,
          writeIn: isWriteIn,
          ...(col.tick ? { isWinner: true } : {}),
        });
      }

      if (candidates.length === 0) continue;

      const explicitMag = parseExplicitMagnitude(rawSeatText, section);
      const magnitude = explicitMag ?? (tickedWinners.length > 0 ? tickedWinners.length : 1);
      const board = cleanBoardName(rawBoard);
      const seatLabel = cleanSeatLabel(rawSeatText);
      const contestName = formatContestName(board, seatLabel, termYears, section);

      tallies.push({
        contestName,
        jurisdictionText: null,
        districtText: seatLabel !== '' ? seatLabel : null,
        partyText: null,
        electionLabel: `${String(year)} General Election Canvass Book`,
        magnitude,
        candidates,
        writeInTotal,
        ...(tickedWinners.length > 0 ? { certifiedWinners: tickedWinners } : {}),
      });
    }

    if (boardHeads.length > 0) {
      const lowest = [...boardHeads].sort((a, b) => a.y - b.y || b.x - a.x)[0];
      if (lowest !== undefined) {
        currentBoard = lowest.text;
      }
    }
  }

  return sortTallies(tallies);
}

/** Parses raw bytes of an official Nebraska SOS General Canvass Book PDF. */
export async function parseNeCanvassBookPdf(
  raw: Uint8Array,
  date: string,
): Promise<readonly ContestTally[]> {
  const pages = await extractCanvassPdfPages(raw);
  return parseNeCanvassBookPages(pages, date);
}

/** True when a stored PDF carries the official Nebraska Board of State Canvassers cover report. */
export async function isCertifiedNeCanvassBookPdf(raw: Uint8Array): Promise<boolean> {
  try {
    const doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
    if (doc.numPages === 0) return false;
    const page1 = await doc.getPage(1);
    const content = await page1.getTextContent();
    const text = content.items
      .filter((item): item is typeof item & { str: string } => 'str' in item)
      .map((item) => item.str)
      .join(' ')
      .replace(/\s+/gu, ' ');
    return /OFFICIAL REPORT/u.test(text) && /NEBRASKA BOARD OF STATE CANVASSERS/iu.test(text);
  } catch {
    return false;
  }
}

async function discoverCanvassBooks(ctx: RunContext): Promise<ReadonlyMap<string, string>> {
  const merged = new Map<string, string>();
  const pages = [NE_ELECTIONS_URL, NE_PREVIOUS_ELECTIONS_URL];
  let succeeded = 0;
  let lastError: unknown = null;

  for (const url of pages) {
    try {
      const page = await fetchPage(ctx, { id: NE_CANVASS_SOURCE_ID, state: 'NE' }, url);
      if (page === null) continue;
      succeeded += 1;
      for (const [date, pdfUrl] of extractNeCanvassBookLinks(decodeText(page.bytes), url)) {
        if (!merged.has(date)) {
          merged.set(date, pdfUrl);
        }
      }
    } catch (error) {
      if (error instanceof FetcherUnavailableError) throw error;
      lastError = error;
    }
  }

  if (succeeded === 0) {
    if (lastError instanceof FetcherUnavailableError) throw lastError;
    if (lastError instanceof ResultsFetchError) throw lastError;
    throw new ResultsFetchError(
      NE_CANVASS_SOURCE_ID,
      lastError instanceof Error ? lastError.message : 'failed to fetch Nebraska elections index',
    );
  }
  return merged;
}

export const SOURCE: StateResultsSource = {
  id: NE_CANVASS_SOURCE_ID,
  state: 'NE',
  status: 'export',
  resolver: 'filing_map',
  certifiedLabel: NE_CANVASS_CERTIFIED_LABEL,
  backfillListedDates: true,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    // Live index lookup; a refused or unavailable fetch leaves the state's own dates to serve this run.
    try {
      const books = await discoverCanvassBooks(ctx);
      return [...books.keys()].sort();
    } catch (error) {
      if (error instanceof FetcherUnavailableError) return null;
      if (!(error instanceof ResultsFetchError)) throw error;
      ctx.log.warn('results_export.listing_failed', {
        state: 'NE',
        source: NE_CANVASS_SOURCE_ID,
        error: error.name,
      });
      return null;
    }
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const books = await discoverCanvassBooks(ctx);
    const url = books.get(date);
    if (url === undefined) return null;
    return downloadExport(ctx, SOURCE, {
      date,
      url,
      fileName: `ne-canvass-book-${date}.pdf`,
      previous,
    });
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return parseNeCanvassBookPdf(raw, date);
  },

  async certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return isCertifiedNeCanvassBookPdf(raw);
  },
};
