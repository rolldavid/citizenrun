// New Hampshire's official election results (`nh-sos-results`): the Secretary of State publishes
// election result workbooks by office and county on `sos.nh.gov/2026-election-details` (town
// meeting elections are held and published by each town). Because the host challenges automated
// requests (403), this source remains offline (`robots`, making no HTTP requests) and parses saved
// official `.xlsx` workbooks (or a `.zip` archive of workbooks) from storage.
//
// Workbook layout (ST-NH-05):
// - Row 1: election / office title
// - Row 2: county name (or Statewide / blank on statewide workbooks)
// - Row 3: election date
// - Multi-district sheets (State House, State Senate, Executive Council, U.S. House): vertical
//   blocks starting with `District No. N (seats)`, candidate header cells `Name, d` / `Name, r` /
//   `Name, r&d` (dual-primary winners stored with both parties `REP/DEM`), town rows, and a
//   `Totals` / `TOTALS` row (single-town districts have no Totals row and are summed directly).
// - County officer sheets: multiple offices placed side by side across column groups separated by
//   blank columns, each with candidate columns and a `Write-Ins` column.
import { Readable } from 'node:stream';
import { XlsxFormatError, readXlsxSheets } from '../../lib/xlsx.ts';
import type { XlsxValue } from '../../lib/xlsx.ts';
import { ContestAccumulator, cleanCell, sortTallies, withZip } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'nh-sos-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04] as const;

const NH_COUNTIES: readonly string[] = [
  'Belknap',
  'Carroll',
  'Cheshire',
  'Coos',
  'Grafton',
  'Hillsborough',
  'Merrimack',
  'Rockingham',
  'Strafford',
  'Sullivan',
];

const MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

const DATE_RE =
  /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(\d{4})\b/iu;

const PARTY_TOKEN_MAP: Readonly<Record<string, string>> = {
  d: 'DEM',
  dem: 'DEM',
  democratic: 'DEM',
  r: 'REP',
  rep: 'REP',
  republican: 'REP',
  l: 'LIB',
  lib: 'LIB',
  libertarian: 'LIB',
  i: 'IND',
  ind: 'IND',
  independent: 'IND',
  u: 'IND',
  und: 'IND',
  undeclared: 'IND',
  g: 'GRN',
  grn: 'GRN',
  green: 'GRN',
};

const WRITEIN_COL_RE =
  /^(?:write[- ]?ins?|scatter(?:ing|ed|s)?|all\s+others?|others?|misc(?:ellaneous)?)$/iu;
const IGNORE_COL_RE =
  /^(?:total(?:\s+votes?|\s+ballots?)?|blanks?|over[- ]?votes?|under[- ]?votes?|ballots?\s+cast|town|city\/town|ward|county|municipality|district)$/iu;
const TOTALS_ROW_RE = /^(?:grand\s+)?totals?$/iu;
const DISTRICT_HEADER_RE =
  /^(?:(?:(?:state\s+)?senate|(?:state\s+)?house|executive\s+council(?:or)?|congressional|county\s+commissioner)\s+)?district(?:\s+no\.?)?\s+(\d{1,3})(?:\s*\(\s*(\d{1,2})\s*\))?$/iu;
const COUNTY_OFFICE_HEADER_RE =
  /\b(?:sheriff|county\s+attorney|attorney|county\s+treasurer|treasurer|register\s+of\s+deeds|register\s+of\s+probate|(?:county\s+)?commissioner)\b/iu;
const CANDIDATE_PARTY_SUFFIX_RE = /^(.+?),\s*([a-z]+(?:\s*(?:&|\/|\+)\s*[a-z]+)*)\s*$/iu;

export type ParsedNhCandidateHeader =
  | { readonly kind: 'candidate'; readonly name: string; readonly partyText: string | null }
  | { readonly kind: 'writein' }
  | { readonly kind: 'ignore' };

function fail(message: string): never {
  throw new ResultsFormatError(SOURCE_ID, message);
}

function cellText(value: XlsxValue | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return cleanCell(value).replace(/\s+/gu, ' ');
  if (typeof value === 'number') return String(value);
  return value ? 'TRUE' : 'FALSE';
}

function parseVoteValue(value: XlsxValue | undefined): number | null {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 0) return null;
    return value;
  }
  if (typeof value === 'boolean') return null;
  const text = cleanCell(value).replaceAll(',', '').replace(/\*+$/u, '').trim();
  if (text === '' || text === '-' || text === '\u2013' || text === '\u2014') return 0;
  if (!/^\d{1,12}$/u.test(text)) return null;
  return Number(text);
}

function mapNhPartyCode(raw: string): string | null {
  const tokens = raw
    .split(/\s*(?:&|\/|\+)\s*/u)
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part !== '');
  if (tokens.length === 0) return null;
  const mapped: string[] = [];
  for (const token of tokens) {
    const code = PARTY_TOKEN_MAP[token];
    if (code === undefined) return null;
    if (!mapped.includes(code)) mapped.push(code);
  }
  // Dual-primary fusion labels (`r&d`, `d&r`) store both parties (`REP/DEM` / `DEM/REP`),
  // never collapsing to a single party.
  return mapped.join('/');
}

/**
 * Parses one NH SOS candidate column header such as `"Jane Doe, d"`, `"John Smith, r"`,
 * `"Pat Lee, r&d"`, `"Robert Jones, Jr., d"`, or `"Write-Ins"`.
 */
export function parseNhCandidateHeader(raw: string): ParsedNhCandidateHeader {
  const cleaned = cleanCell(raw).replace(/\s+/gu, ' ');
  if (cleaned === '') return { kind: 'ignore' };
  if (WRITEIN_COL_RE.test(cleaned)) return { kind: 'writein' };
  if (IGNORE_COL_RE.test(cleaned)) return { kind: 'ignore' };
  const match = CANDIDATE_PARTY_SUFFIX_RE.exec(cleaned);
  if (match?.[1] && match[2]) {
    const partyText = mapNhPartyCode(match[2]);
    if (partyText !== null) {
      return { kind: 'candidate', name: match[1].trim(), partyText };
    }
  }
  return { kind: 'candidate', name: cleaned, partyText: null };
}

function parseNhDate(text: string): string | null {
  const match = DATE_RE.exec(text);
  if (match === null) return null;
  const month = MONTHS[(match[1] ?? '').toLowerCase()];
  if (month === undefined) return null;
  const day = (match[2] ?? '').padStart(2, '0');
  const year = match[3] ?? '';
  return `${year}-${month}-${day}`;
}

function extractCounty(text: string): string | null {
  const lower = text.toLowerCase();
  for (const county of NH_COUNTIES) {
    if (new RegExp(`\\b${county.toLowerCase()}\\b`, 'u').test(lower)) {
      return county;
    }
  }
  return null;
}

type NhOfficeKind =
  | 'governor'
  | 'executive-council'
  | 'state-senate'
  | 'state-house'
  | 'us-senate'
  | 'us-house'
  | 'county-offices'
  | 'county-commissioner'
  | 'other';

function classifyTitleOffice(title: string): NhOfficeKind {
  const lower = title.toLowerCase();
  if (/\b(?:county\s+offices?|county\s+officers?)\b/u.test(lower)) return 'county-offices';
  if (/\bcounty\s+commissioner/u.test(lower)) return 'county-commissioner';
  if (/\bexecutive\s+council/u.test(lower)) return 'executive-council';
  if (/\b(?:u\.?\s*s\.?|united\s+states)\s+senat/u.test(lower)) return 'us-senate';
  if (/\b(?:u\.?\s*s\.?|united\s+states)\s+rep|\brepresentative\s+in\s+congress\b/u.test(lower)) {
    return 'us-house';
  }
  if (/\bstate\s+senat|\bsenate\b/u.test(lower)) return 'state-senate';
  if (/\bstate\s+rep|\brepresentatives?\b|\bhouse\b/u.test(lower)) return 'state-house';
  if (/\bgovernor\b/u.test(lower)) return 'governor';
  return 'other';
}

function electionLabelFromHeader(title: string, dateText: string): string | null {
  const joined = [title, dateText].filter((s) => s !== '').join(' - ');
  if (/\bprimary\b/iu.test(joined)) return joined;
  if (/\bgeneral\b/iu.test(joined)) return joined;
  if (dateText !== '') return `General Election - ${dateText}`;
  return title || null;
}

function isCandidateHeaderRow(row: readonly XlsxValue[], startCol = 1): boolean {
  let partyMatches = 0;
  let writeInMatches = 0;
  let nonEmpty = 0;
  for (let col = startCol; col < row.length; col += 1) {
    const text = cellText(row[col]);
    if (text === '') continue;
    nonEmpty += 1;
    if (WRITEIN_COL_RE.test(text)) {
      writeInMatches += 1;
      continue;
    }
    const parsed = parseNhCandidateHeader(text);
    if (parsed.kind === 'candidate' && parsed.partyText !== null) {
      partyMatches += 1;
    }
  }
  return nonEmpty > 0 && (partyMatches > 0 || (writeInMatches > 0 && nonEmpty >= 2));
}

type ColumnSpec = {
  readonly col: number;
  readonly header: ParsedNhCandidateHeader;
};

function readColumns(row: readonly XlsxValue[], fromCol: number, toCol: number): ColumnSpec[] {
  const specs: ColumnSpec[] = [];
  for (let col = fromCol; col <= toCol && col < row.length; col += 1) {
    const text = cellText(row[col]);
    if (text === '') continue;
    const header = parseNhCandidateHeader(text);
    if (header.kind !== 'ignore') {
      specs.push({ col, header });
    }
  }
  return specs;
}

function buildBlockTally(input: {
  readonly contestName: string;
  readonly districtText: string | null;
  readonly jurisdictionText: string | null;
  readonly electionLabel: string | null;
  readonly magnitude: number | null;
  readonly columns: readonly ColumnSpec[];
  readonly townRows: readonly (readonly XlsxValue[])[];
  readonly totalsRow: readonly XlsxValue[] | null;
}): ContestTally | null {
  if (input.columns.length === 0) return null;
  // Prefer the explicit Totals/TOTALS row when it has valid integer counts; fall back to summing
  // town rows for single-town districts (which have no Totals row) or uncached formula cells.
  let totals: Map<number, number> | null = null;
  if (input.totalsRow !== null) {
    const fromTotals = new Map<number, number>();
    let valid = true;
    let nonZeroOrPresent = false;
    for (const spec of input.columns) {
      const rawCell = input.totalsRow[spec.col];
      if (rawCell !== null && rawCell !== undefined && cellText(rawCell) !== '') {
        nonZeroOrPresent = true;
      }
      const n = parseVoteValue(rawCell);
      if (n === null) {
        valid = false;
        break;
      }
      fromTotals.set(spec.col, n);
    }
    if (valid && nonZeroOrPresent) {
      totals = fromTotals;
    }
  }

  if (totals === null) {
    if (input.townRows.length === 0) return null;
    const summed = new Map<number, number>();
    for (const spec of input.columns) summed.set(spec.col, 0);
    for (const row of input.townRows) {
      for (const spec of input.columns) {
        const n = parseVoteValue(row[spec.col]);
        if (n === null) {
          // Malformed vote cell: keep the workbook, publish no votes for this district.
          return null;
        }
        summed.set(spec.col, (summed.get(spec.col) ?? 0) + n);
      }
    }
    totals = summed;
  }

  const acc = new ContestAccumulator(input.contestName, {
    districtText: input.districtText,
    partyText: null,
    electionLabel: input.electionLabel,
  });
  for (const spec of input.columns) {
    const votes = totals.get(spec.col) ?? 0;
    if (spec.header.kind === 'writein') {
      acc.writeInTotal += votes;
    } else if (spec.header.kind === 'candidate') {
      acc.add({
        choice: spec.header.name,
        namedWriteIn: null,
        partyText: spec.header.partyText,
        votes,
        place: input.jurisdictionText,
        magnitude: input.magnitude,
      });
    }
  }
  const tally = acc.tally(SOURCE_ID, input.jurisdictionText);
  return tally.candidates.length > 0 || tally.writeInTotal > 0 ? tally : null;
}

function normalizeCountyOfficeHeading(
  rawHeading: string,
  county: string | null,
): {
  readonly contestName: string;
  readonly districtText: string | null;
  readonly jurisdictionText: string | null;
  readonly magnitude: number;
} {
  const cleaned = cleanCell(rawHeading).replace(/\s+/gu, ' ');
  const seatsMatch = /\(\s*(\d{1,2})\s*\)\s*$/u.exec(cleaned);
  const magnitude = seatsMatch?.[1] ? Number(seatsMatch[1]) : 1;
  const withoutSeats = seatsMatch ? cleaned.slice(0, seatsMatch.index).trim() : cleaned;
  const jurisdictionText = county !== null ? `${county} County` : null;

  const commDist =
    /\bcommissioner\b.*?\b(?:dist(?:rict)?\.?\s*(?:no\.?\s*)?(\d{1,2})|(\d{1,2})(?:st|nd|rd|th)\s+dist(?:rict)?)\b/iu.exec(
      withoutSeats,
    ) ??
    /\b(?:dist(?:rict)?\.?\s*(?:no\.?\s*)?(\d{1,2})|(\d{1,2})(?:st|nd|rd|th)\s+dist(?:rict)?)\b.*?\bcommissioner\b/iu.exec(
      withoutSeats,
    );
  if (commDist !== null) {
    const n = commDist[1] ?? commDist[2] ?? '';
    return {
      contestName: 'County Commissioner',
      districtText: `District ${String(Number(n))}`,
      jurisdictionText,
      magnitude,
    };
  }
  if (/\bregister\s+of\s+probate\b/iu.test(withoutSeats)) {
    return { contestName: 'Register of Probate', districtText: null, jurisdictionText, magnitude };
  }
  if (/\bregister\s+of\s+deeds\b/iu.test(withoutSeats)) {
    return { contestName: 'Register of Deeds', districtText: null, jurisdictionText, magnitude };
  }
  if (/\bsheriff\b/iu.test(withoutSeats)) {
    return { contestName: 'Sheriff', districtText: null, jurisdictionText, magnitude };
  }
  if (/\battorney\b/iu.test(withoutSeats)) {
    return { contestName: 'County Attorney', districtText: null, jurisdictionText, magnitude };
  }
  if (/\btreasurer\b/iu.test(withoutSeats)) {
    return { contestName: 'Treasurer', districtText: null, jurisdictionText, magnitude };
  }
  return { contestName: withoutSeats, districtText: null, jurisdictionText, magnitude };
}

function parseDistrictBlocks(
  rows: readonly (readonly XlsxValue[])[],
  startRow: number,
  meta: {
    readonly officeKind: NhOfficeKind;
    readonly title: string;
    readonly county: string | null;
    readonly electionLabel: string | null;
  },
): ContestTally[] {
  const tallies: ContestTally[] = [];
  let i = startRow;
  while (i < rows.length) {
    const row = rows[i] ?? [];
    const first = cellText(row[0]);
    const distMatch = DISTRICT_HEADER_RE.exec(first);
    if (distMatch === null) {
      i += 1;
      continue;
    }
    const districtNum = Number(distMatch[1]);
    const seats = distMatch[2] ? Number(distMatch[2]) : 1;

    // Candidate headers live on the District row (cols 1..k) or on the immediately following row.
    let headerRow = row;
    let dataStart = i + 1;
    let columns = readColumns(headerRow, 1, headerRow.length - 1);
    if (columns.length === 0 && i + 1 < rows.length) {
      const nextRow = rows[i + 1] ?? [];
      if (cellText(nextRow[0]) === '' || IGNORE_COL_RE.test(cellText(nextRow[0]))) {
        const nextCols = readColumns(nextRow, 1, nextRow.length - 1);
        if (nextCols.length > 0) {
          headerRow = nextRow;
          columns = nextCols;
          dataStart = i + 2;
        }
      }
    }

    const townRows: (readonly XlsxValue[])[] = [];
    let totalsRow: readonly XlsxValue[] | null = null;
    let cursor = dataStart;
    while (cursor < rows.length) {
      const candidateRow = rows[cursor] ?? [];
      const label = cellText(candidateRow[0]);
      if (DISTRICT_HEADER_RE.test(label)) break;
      if (TOTALS_ROW_RE.test(label)) {
        totalsRow = candidateRow;
        cursor += 1;
        break;
      }
      if (label !== '') {
        townRows.push(candidateRow);
      }
      cursor += 1;
    }

    let contestName = meta.title;
    let districtText: string | null = `District ${String(districtNum)}`;
    let jurisdictionText: string | null = null;
    if (meta.officeKind === 'state-house') {
      contestName = 'State Representative';
      districtText =
        meta.county !== null
          ? `${meta.county} District ${String(districtNum)}`
          : `District ${String(districtNum)}`;
    } else if (meta.officeKind === 'state-senate') {
      contestName = 'State Senator';
    } else if (meta.officeKind === 'executive-council') {
      contestName = 'Executive Councilor';
    } else if (meta.officeKind === 'us-house') {
      contestName = 'Representative in Congress';
    } else if (meta.officeKind === 'county-commissioner') {
      contestName = 'County Commissioner';
      jurisdictionText = meta.county !== null ? `${meta.county} County` : null;
    }

    const built = buildBlockTally({
      contestName,
      districtText,
      jurisdictionText,
      electionLabel: meta.electionLabel,
      magnitude: seats,
      columns,
      townRows,
      totalsRow,
    });
    if (built !== null) tallies.push(built);
    i = cursor;
  }
  return tallies;
}

function parseSideBySideCountySheet(
  rows: readonly (readonly XlsxValue[])[],
  bannerRowIndex: number,
  candRowIndex: number,
  meta: {
    readonly county: string | null;
    readonly electionLabel: string | null;
  },
): ContestTally[] {
  const bannerRow = rows[bannerRowIndex] ?? [];
  const candRow = rows[candRowIndex] ?? [];
  const width = Math.max(bannerRow.length, candRow.length);

  // Split candidate columns into side-by-side office groups separated by blank columns or new
  // office banners.
  const groups: { heading: string; startCol: number; endCol: number }[] = [];
  let current: { heading: string; startCol: number; endCol: number } | null = null;
  for (let col = 1; col < width; col += 1) {
    const banner = cellText(bannerRow[col]);
    const cand = cellText(candRow[col]);
    if (banner === '' && cand === '') {
      if (current !== null) {
        groups.push(current);
        current = null;
      }
      continue;
    }
    if (banner !== '' && current !== null && banner !== current.heading) {
      groups.push(current);
      current = { heading: banner, startCol: col, endCol: col };
      continue;
    }
    if (current === null) {
      current = { heading: banner, startCol: col, endCol: col };
    } else {
      if (current.heading === '' && banner !== '') current.heading = banner;
      current.endCol = col;
    }
  }
  if (current !== null) groups.push(current);

  const townRows: (readonly XlsxValue[])[] = [];
  let totalsRow: readonly XlsxValue[] | null = null;
  for (let r = candRowIndex + 1; r < rows.length; r += 1) {
    const row = rows[r] ?? [];
    const label = cellText(row[0]);
    if (TOTALS_ROW_RE.test(label)) {
      totalsRow = row;
      break;
    }
    if (label !== '') townRows.push(row);
  }

  const tallies: ContestTally[] = [];
  for (const group of groups) {
    if (group.heading === '') continue;
    const columns = readColumns(candRow, group.startCol, group.endCol);
    const normalized = normalizeCountyOfficeHeading(group.heading, meta.county);
    const built = buildBlockTally({
      contestName: normalized.contestName,
      districtText: normalized.districtText,
      jurisdictionText: normalized.jurisdictionText,
      electionLabel: meta.electionLabel,
      magnitude: normalized.magnitude,
      columns,
      townRows,
      totalsRow,
    });
    if (built !== null) tallies.push(built);
  }
  return tallies;
}

function parseSingleOfficeSheet(
  rows: readonly (readonly XlsxValue[])[],
  candRowIndex: number,
  sheetName: string,
  meta: {
    readonly officeKind: NhOfficeKind;
    readonly title: string;
    readonly county: string | null;
    readonly electionLabel: string | null;
  },
): ContestTally[] {
  const candRow = rows[candRowIndex] ?? [];
  const columns = readColumns(candRow, 1, candRow.length - 1);
  if (columns.length === 0) return [];

  const townRows: (readonly XlsxValue[])[] = [];
  let totalsRow: readonly XlsxValue[] | null = null;
  for (let r = candRowIndex + 1; r < rows.length; r += 1) {
    const row = rows[r] ?? [];
    const label = cellText(row[0]);
    if (TOTALS_ROW_RE.test(label)) {
      totalsRow = row;
      break;
    }
    if (label !== '') townRows.push(row);
  }

  let contestName = meta.title;
  let districtText: string | null = null;
  const distFromTitleOrSheet =
    /\b(?:district|dist\.?)(?:\s+no\.?)?\s*(\d{1,2})\b/iu.exec(meta.title) ??
    /\b(?:district|dist\.?)(?:\s+no\.?)?\s*(\d{1,2})\b/iu.exec(sheetName);
  if (meta.officeKind === 'governor') {
    contestName = 'Governor';
  } else if (meta.officeKind === 'us-senate') {
    contestName = 'U.S. Senator';
  } else if (meta.officeKind === 'us-house') {
    contestName = 'Representative in Congress';
    if (distFromTitleOrSheet?.[1])
      districtText = `District ${String(Number(distFromTitleOrSheet[1]))}`;
  } else if (meta.officeKind === 'executive-council') {
    contestName = 'Executive Councilor';
    if (distFromTitleOrSheet?.[1])
      districtText = `District ${String(Number(distFromTitleOrSheet[1]))}`;
  } else if (meta.officeKind === 'state-senate') {
    contestName = 'State Senator';
    if (distFromTitleOrSheet?.[1])
      districtText = `District ${String(Number(distFromTitleOrSheet[1]))}`;
  }

  const built = buildBlockTally({
    contestName,
    districtText,
    jurisdictionText: null,
    electionLabel: meta.electionLabel,
    magnitude: 1,
    columns,
    townRows,
    totalsRow,
  });
  return built === null ? [] : [built];
}

function parseNhSheet(
  sheetName: string,
  rows: readonly (readonly XlsxValue[])[],
  expectedDate: string,
): ContestTally[] {
  if (rows.length < 2) return [];
  const headerTexts = rows.slice(0, 5).map((row) =>
    row
      .map((c) => cellText(c))
      .filter((s) => s !== '')
      .join(' '),
  );
  const title = cellText(rows[0]?.[0]) || headerTexts[0] || '';
  const row2Text = cellText(rows[1]?.[0]) || headerTexts[1] || '';
  const row3Text = cellText(rows[2]?.[0]) || headerTexts[2] || '';

  const foundDate = parseNhDate(row3Text) ?? parseNhDate(row2Text) ?? parseNhDate(title) ?? null;
  if (foundDate !== null && expectedDate !== '' && foundDate !== expectedDate) {
    fail(`workbook date ${foundDate} does not match expected ${expectedDate}`);
  }

  const county = extractCounty(row2Text) ?? extractCounty(title) ?? extractCounty(sheetName);
  const officeKind = classifyTitleOffice(title || sheetName);
  const electionLabel = electionLabelFromHeader(title, foundDate !== null ? row3Text : '');

  // 1. Check for vertical "District No. N (seats)" blocks.
  const firstDistrictRow = rows.findIndex((row) => DISTRICT_HEADER_RE.test(cellText(row[0])));
  if (firstDistrictRow >= 0) {
    return parseDistrictBlocks(rows, firstDistrictRow, {
      officeKind,
      title,
      county,
      electionLabel,
    });
  }

  // 2. Check for county multi-office side-by-side layout (office banner row above candidate header).
  for (let r = 1; r < Math.min(rows.length - 1, 10); r += 1) {
    const bannerRow = rows[r] ?? [];
    const nextRow = rows[r + 1] ?? [];
    const officeCells = bannerRow
      .slice(1)
      .map((cell) => cellText(cell))
      .filter((text) => text !== '' && COUNTY_OFFICE_HEADER_RE.test(text));
    if (
      (officeCells.length >= 2 || (officeKind === 'county-offices' && officeCells.length >= 1)) &&
      isCandidateHeaderRow(nextRow, 1)
    ) {
      return parseSideBySideCountySheet(rows, r, r + 1, { county, electionLabel });
    }
  }

  // 3. Single-office table (Governor, U.S. Senator, or single-district sheet).
  for (let r = 1; r < Math.min(rows.length, 10); r += 1) {
    if (isCandidateHeaderRow(rows[r] ?? [], 1)) {
      return parseSingleOfficeSheet(rows, r, sheetName, {
        officeKind,
        title,
        county,
        electionLabel,
      });
    }
  }

  return [];
}

/** Parses one New Hampshire SOS `.xlsx` workbook into normalized contest tallies. */
export async function parseNhWorkbook(
  raw: Uint8Array,
  date: string,
): Promise<readonly ContestTally[]> {
  if (raw.byteLength < 4 || !ZIP_SIGNATURE.every((byte, idx) => raw[idx] === byte)) {
    fail('the export is not a valid XLSX workbook');
  }
  const rowsBySheet = new Map<string, (readonly XlsxValue[])[]>();
  try {
    for await (const { sheet, values } of readXlsxSheets(Readable.from([Buffer.from(raw)]), {})) {
      let list = rowsBySheet.get(sheet);
      if (list === undefined) {
        list = [];
        rowsBySheet.set(sheet, list);
      }
      list.push(values);
    }
  } catch (error) {
    if (error instanceof ResultsFormatError) throw error;
    if (error instanceof XlsxFormatError) {
      fail('the workbook is not a readable XLSX file');
    }
    throw error;
  }
  const tallies: ContestTally[] = [];
  for (const [sheetName, rows] of rowsBySheet) {
    tallies.push(...parseNhSheet(sheetName, rows, date));
  }
  if (tallies.length === 0) {
    fail('the workbook held no recognized New Hampshire result blocks');
  }
  return sortTallies(tallies);
}

/**
 * Parses either a single NH SOS `.xlsx` workbook or a `.zip` archive bundling multiple `.xlsx`
 * workbooks (such as the 70 saved general election workbooks).
 */
export async function parseNhExport(
  raw: Uint8Array,
  date: string,
): Promise<readonly ContestTally[]> {
  if (raw.byteLength < 4 || !ZIP_SIGNATURE.every((byte, idx) => raw[idx] === byte)) {
    fail('the export is not a readable NH results workbook or archive');
  }
  const inspected = await withZip(SOURCE_ID, raw, (archive) =>
    Promise.resolve({
      isWorkbook: archive.names.includes('xl/workbook.xml'),
      xlsxEntries: archive.names
        .filter((name) => !name.startsWith('__MACOSX/') && /\.xlsx$/iu.test(name))
        .sort(),
    }),
  );
  if (inspected.isWorkbook) {
    return parseNhWorkbook(raw, date);
  }
  if (inspected.xlsxEntries.length === 0) {
    fail('the archive holds no XLSX workbooks');
  }
  const combined: ContestTally[] = [];
  await withZip(SOURCE_ID, raw, async (archive) => {
    for (const entryName of inspected.xlsxEntries) {
      const entryBytes = await archive.read(entryName);
      const parsed = await parseNhWorkbook(new Uint8Array(entryBytes), date);
      combined.push(...parsed);
    }
  });
  if (combined.length === 0) {
    fail('the archive held no recognized New Hampshire result blocks');
  }
  return sortTallies(combined);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'NH',
  status: 'robots',
  resolver: 'inventory',
  severalPerDate: true,
  certifiedLabel: null,
  parserVersion: 2,

  listDates(): Promise<readonly string[] | null> {
    // The host challenges automated requests: no request is made.
    return Promise.resolve(null);
  },

  fetchDate(): Promise<StoredExport | null> {
    // The host challenges automated requests: no request is made.
    return Promise.resolve(null);
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return parseNhExport(raw, date);
  },
};
