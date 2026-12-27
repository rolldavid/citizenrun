// Maine's official election results (`me-sos-results`, PIPE-results-state): the Secretary of State
// publishes certified election tabulations by office as `.xlsx` workbooks (and RCTab `.csv`
// ranked-choice summary reports) on `www.maine.gov/sos/elections-voting/election-results-data`.
// Because `www.maine.gov` answers the pipeline's plain client with HTTP 403, the source stays
// `robots` (making no HTTP requests) and parses saved official workbooks, `.zip` bundles of
// workbooks, and RCTab summary CSV files from storage.
//
// Workbook layout (non-ranked-choice and first-choice town-by-town tabulations):
// - Each contest block begins with a header row carrying `BLANK` (case-insensitive) alongside
//   `TBC` and/or `Municipality`, with candidate names standing between the jurisdiction/town
//   columns and `BLANK` (excluding aggregated `Others` / `Write-In` columns, which feed
//   `writeInTotal`).
// - Metadata rows immediately beneath the header hold candidate towns (ignored), party labels, and
//   optional `Declared Write-in` markers or a deferred `COUNTY` / `Municipality` header row.
// - Municipality rows hold district/county codes and integer vote counts, with optional county
//   subtotals (`<CTY> Total`) and a final block total row (`Total`, `Dist N Total`, `Dist N Totals`,
//   `DISTRICT N Total`, `Statewide Total`, or `<CTY> Total`).
import { parse as parseCsv } from 'csv-parse/sync';
import { Readable } from 'node:stream';
import { XlsxFormatError, readXlsxSheets } from '../../lib/xlsx.ts';
import type { XlsxValue } from '../../lib/xlsx.ts';
import { cleanCell, decodeText, sortTallies, withZip } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['me-sos-results'] as const;

const SOURCE_ID = 'me-sos-results' as const;
const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04] as const;

/** Maine's 16 counties keyed by the Secretary of State's 3-letter tabulation code. */
export const ME_COUNTY_CODES: Readonly<Record<string, string>> = Object.freeze({
  AND: 'Androscoggin County',
  ARO: 'Aroostook County',
  CUM: 'Cumberland County',
  FRA: 'Franklin County',
  HAN: 'Hancock County',
  KEN: 'Kennebec County',
  KNO: 'Knox County',
  LIN: 'Lincoln County',
  OXF: 'Oxford County',
  PEN: 'Penobscot County',
  PIS: 'Piscataquis County',
  SAG: 'Sagadahoc County',
  SOM: 'Somerset County',
  WAL: 'Waldo County',
  WAS: 'Washington County',
  YOR: 'York County',
});

const BLANK_COL_RE = /^blanks?$/iu;
const TBC_COL_RE = /^tbc$/iu;
const MUNI_COL_RE = /^(?:municipality|town|city\/town)$/iu;
const CTY_COL_RE = /^(?:cty|county)$/iu;
const DIST_COL_RE = /^(?:dist|dis|district)$/iu;
const WRITEIN_AGG_COL_RE = /^(?:others?|write[- ]?ins?|all\s+others?|scatter(?:ing|ed|s)?)$/iu;
const DECLARED_WRITEIN_SUFFIX_RE = /\s*\(declared\s+write[- ]?in\)\s*$/iu;
const DECLARED_WRITEIN_CELL_RE = /^declared\s+write[- ]?in$/iu;
const TOTAL_LABEL_RE = /\btotals?$/iu;
const COUNTY_SUBTOTAL_LABEL_RE = /^([A-Z]{3})\s+totals?$/iu;
const PARTY_CELL_RE =
  /^(?:democratic|republican|independent|unenrolled|unaffiliated|non[- ]?partisan|green(?:\s+independent)?|libertarian|no\s+labels|write[- ]?in)$/iu;

type OfficeKind =
  | 'us_senate'
  | 'us_house'
  | 'governor'
  | 'state_senate'
  | 'state_house'
  | 'district_attorney'
  | 'county_commissioner'
  | 'county_treasurer'
  | 'judge_of_probate'
  | 'register_of_probate'
  | 'register_of_deeds'
  | 'sheriff'
  | 'knox_budget_committee'
  | 'aroostook_charter_commission';

type OfficeSpec = {
  readonly kind: OfficeKind;
  readonly contestName: string;
  readonly fixedCounty?: string;
  readonly fixedDistrict?: string;
  readonly usesCountyJurisdiction: boolean;
  readonly usesDistrict: boolean;
  readonly rcvFirstChoice?: boolean;
};

type CandidateColumn = {
  readonly col: number;
  readonly name: string;
  readonly aggregateWriteIn: boolean;
  writeIn: boolean;
  partyText: string | null;
};

function fail(message: string): never {
  throw new ResultsFormatError(SOURCE_ID, message);
}

function cellText(value: XlsxValue | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return cleanCell(value).replace(/\s+/gu, ' ');
  if (typeof value === 'number') return String(value);
  return value ? 'TRUE' : 'FALSE';
}

function parseVoteCell(value: XlsxValue | undefined): number | null {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 0) return null;
    return value;
  }
  if (typeof value === 'boolean') return null;
  const text = cleanCell(value).replaceAll(',', '').trim();
  if (text === '' || text === '-' || text === '\u2013' || text === '\u2014') return 0;
  if (!/^\d{1,12}$/u.test(text)) return null;
  return Number(text);
}

function isZipBytes(raw: Uint8Array): boolean {
  return raw.byteLength >= 4 && ZIP_SIGNATURE.every((byte, idx) => raw[idx] === byte);
}

function electionLabelOf(date: string): string {
  const month = date.slice(5, 7);
  if (month === '06') return 'Primary';
  if (month === '11') return 'General';
  return 'Special';
}

function classifyOfficeName(raw: string): OfficeSpec | null {
  const text = raw
    .replace(/\.xlsx$/iu, '')
    .replace(/\.csv$/iu, '')
    .replaceAll('%20', ' ')
    .replaceAll('_', ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (text === '') return null;
  if (/\bu\.?\s*s\.?\s*senat/iu.test(text) || /^us\s+senate\b/iu.test(text)) {
    return {
      kind: 'us_senate',
      contestName: 'US Senate',
      usesCountyJurisdiction: false,
      usesDistrict: false,
    };
  }
  if (/\brep\.?\s+to\s+congress\b|\brepresentative\s+to\s+congress\b|\bcg[12]\b/iu.test(text)) {
    const distMatch = /\b(?:district|dist|dis|cg)\s*([12])\b/iu.exec(text);
    const fixedDistrict = distMatch?.[1] !== undefined ? `District ${distMatch[1]}` : undefined;
    return {
      kind: 'us_house',
      contestName: 'Representative to Congress',
      ...(fixedDistrict !== undefined ? { fixedDistrict } : {}),
      usesCountyJurisdiction: false,
      usesDistrict: true,
      rcvFirstChoice: fixedDistrict === 'District 2' || /\bcg2\b/iu.test(text),
    };
  }
  if (/\bgovernor\b/iu.test(text)) {
    return {
      kind: 'governor',
      contestName: 'Governor',
      usesCountyJurisdiction: false,
      usesDistrict: false,
    };
  }
  if (/\bstate\s+senat/iu.test(text)) {
    return {
      kind: 'state_senate',
      contestName: 'State Senate',
      usesCountyJurisdiction: false,
      usesDistrict: true,
    };
  }
  if (/\brep(?:resentative)?\s+to\s+(?:the\s+)?legislature\b|\bstate\s+house\b/iu.test(text)) {
    return {
      kind: 'state_house',
      contestName: 'Representative to the Legislature',
      usesCountyJurisdiction: false,
      usesDistrict: true,
    };
  }
  if (/\bdistrict\s+attorney\b/iu.test(text)) {
    return {
      kind: 'district_attorney',
      contestName: 'District Attorney',
      usesCountyJurisdiction: false,
      usesDistrict: true,
    };
  }
  if (/\bcounty\s+commissioner\b/iu.test(text)) {
    return {
      kind: 'county_commissioner',
      contestName: 'County Commissioner',
      usesCountyJurisdiction: true,
      usesDistrict: true,
    };
  }
  if (/\bcounty\s+treasurer\b/iu.test(text)) {
    return {
      kind: 'county_treasurer',
      contestName: 'County Treasurer',
      usesCountyJurisdiction: true,
      usesDistrict: false,
    };
  }
  if (/\bjudge\s+of\s+probate\b|\bprobate\s+judge\b/iu.test(text)) {
    return {
      kind: 'judge_of_probate',
      contestName: 'Judge of Probate',
      usesCountyJurisdiction: true,
      usesDistrict: false,
    };
  }
  if (/\bregister\s+of\s+probate\b/iu.test(text)) {
    return {
      kind: 'register_of_probate',
      contestName: 'Register of Probate',
      usesCountyJurisdiction: true,
      usesDistrict: false,
    };
  }
  if (/\bregister\s+of\s+deeds\b/iu.test(text)) {
    return {
      kind: 'register_of_deeds',
      contestName: 'Register of Deeds',
      usesCountyJurisdiction: true,
      usesDistrict: false,
    };
  }
  if (/\bsheriff\b/iu.test(text)) {
    return {
      kind: 'sheriff',
      contestName: 'Sheriff',
      usesCountyJurisdiction: true,
      usesDistrict: false,
    };
  }
  if (/\bknox(?:\s+county)?\s+budget\s+committee\b/iu.test(text)) {
    return {
      kind: 'knox_budget_committee',
      contestName: 'Knox County Budget Committee',
      fixedCounty: 'Knox County',
      usesCountyJurisdiction: true,
      usesDistrict: true,
    };
  }
  if (/\baroostook(?:\s+county)?\s+charter\s+commission\b/iu.test(text)) {
    return {
      kind: 'aroostook_charter_commission',
      contestName: 'Aroostook County Charter Commission',
      fixedCounty: 'Aroostook County',
      usesCountyJurisdiction: true,
      usesDistrict: true,
    };
  }
  return null;
}

function primaryPartyFromHint(hint: string | undefined): string | null {
  if (hint === undefined || hint.trim() === '') return null;
  const text = hint.replaceAll('%20', ' ').replaceAll('_', ' ');
  if (/\b(?:dem|democratic)\b/iu.test(text) && !/\b(?:rep|republican)\b/iu.test(text)) {
    return 'Democratic';
  }
  if (/\b(?:rep|republican)\b/iu.test(text) && !/\b(?:dem|democratic)\b/iu.test(text)) {
    return 'Republican';
  }
  if (/\bgreen(?:\s+independent)?\b/iu.test(text)) {
    return 'Green Independent';
  }
  if (/\blibertarian\b/iu.test(text)) {
    return 'Libertarian';
  }
  return null;
}

function isBlockHeaderRow(row: readonly XlsxValue[]): boolean {
  const texts = row.map(cellText);
  const blankIdx = texts.findIndex((text) => BLANK_COL_RE.test(text));
  if (blankIdx < 2) return false;
  const hasTbc = texts.some((text, idx) => idx > blankIdx && TBC_COL_RE.test(text));
  const hasMuni = texts.some((text, idx) => idx < blankIdx && MUNI_COL_RE.test(text));
  if (!hasTbc && !hasMuni) return false;
  // Require at least one non-empty candidate header before BLANK.
  const metaCols = texts.reduce(
    (max, text, idx) =>
      idx < blankIdx && (DIST_COL_RE.test(text) || CTY_COL_RE.test(text) || MUNI_COL_RE.test(text))
        ? idx
        : max,
    -1,
  );
  for (let c = metaCols + 1; c < blankIdx; c += 1) {
    if ((texts[c] ?? '') !== '') return true;
  }
  return false;
}

function normalizeDistrictText(kind: OfficeKind, raw: string | null): string | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (kind === 'register_of_deeds') {
    if (/^north(?:ern)?(?:\s+district)?$/iu.test(trimmed)) return 'Northern District';
    if (/^south(?:ern)?(?:\s+district)?$/iu.test(trimmed)) return 'Southern District';
    return null;
  }
  const numMatch = /^(?:(?:district|dist|dis)\s*)?0*(\d{1,3})$/iu.exec(trimmed);
  if (numMatch?.[1] !== undefined) {
    return `District ${numMatch[1]}`;
  }
  return trimmed;
}

function dominantCounty(counts: ReadonlyMap<string, number>): string | null {
  let bestCode: string | null = null;
  let bestCount = 0;
  for (const [code, count] of counts) {
    if (count > bestCount || (count === bestCount && bestCode !== null && code < bestCode)) {
      bestCode = code;
      bestCount = count;
    }
  }
  return bestCode !== null ? (ME_COUNTY_CODES[bestCode] ?? null) : null;
}

function inferSheet1Office(
  rows: readonly (readonly XlsxValue[])[],
  blockStarts: readonly number[],
  sheetName: string,
): OfficeSpec | null {
  if (blockStarts.length >= 2) {
    return {
      kind: 'state_house',
      contestName: 'Representative to the Legislature',
      usesCountyJurisdiction: false,
      usesDistrict: true,
    };
  }
  if (blockStarts.length !== 1) return null;
  const start = blockStarts[0] ?? 0;
  const hdr = (rows[start] ?? []).map(cellText);
  const distCol = hdr.findIndex((text) => DIST_COL_RE.test(text));
  const ctyCol = hdr.findIndex((text) => CTY_COL_RE.test(text));
  const muniCol = hdr.findIndex((text) => MUNI_COL_RE.test(text));
  const counties = new Set<string>();
  let districtVal: string | null = null;
  let hasDistrictTotal = false;
  for (let r = start + 1; r < rows.length; r += 1) {
    const row = rows[r] ?? [];
    if (distCol >= 0 && districtVal === null) {
      const d = cellText(row[distCol]);
      if (/^[12]$/u.test(d)) districtVal = d;
    }
    if (ctyCol >= 0) {
      const cc = cellText(row[ctyCol]).toUpperCase();
      if (ME_COUNTY_CODES[cc] !== undefined) counties.add(cc);
    }
    if (muniCol >= 0 && /^district\s+[12]\s+totals?$/iu.test(cellText(row[muniCol]))) {
      hasDistrictTotal = true;
    }
  }
  if (
    (sheetName.toLowerCase() === 'final' || counties.size >= 5 || hasDistrictTotal) &&
    (districtVal === '1' || districtVal === '2')
  ) {
    return {
      kind: 'us_house',
      contestName: 'Representative to Congress',
      fixedDistrict: `District ${districtVal}`,
      usesCountyJurisdiction: false,
      usesDistrict: true,
      rcvFirstChoice: districtVal === '2',
    };
  }
  return null;
}

function parseSheetBlocks(
  sheetName: string,
  rows: readonly (readonly XlsxValue[])[],
  date: string,
  hint?: string,
): ContestTally[] {
  // Refuse Cast Vote Record exports that carry individual ballot rows rather than tabulations.
  const firstRowTexts = (rows[0] ?? []).map(cellText);
  if (
    firstRowTexts.some(
      (text) => /^cast\s+vote\s+record$/iu.test(text) || /^tabulator\s+cvr$/iu.test(text),
    )
  ) {
    fail('cast vote record sheets are not election summary tabulations');
  }

  const blockStarts: number[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (row !== undefined && isBlockHeaderRow(row)) {
      blockStarts.push(i);
    }
  }
  if (blockStarts.length === 0) return [];

  const office =
    classifyOfficeName(sheetName) ??
    (hint !== undefined ? classifyOfficeName(hint) : null) ??
    inferSheet1Office(rows, blockStarts, sheetName);
  if (office === null) {
    fail(`could not identify Maine office for sheet "${sheetName}"`);
  }

  const electionLabel = electionLabelOf(date);
  const primaryParty = electionLabel === 'Primary' ? primaryPartyFromHint(hint) : null;
  const tallies: ContestTally[] = [];

  for (let b = 0; b < blockStarts.length; b += 1) {
    const start = blockStarts[b];
    if (start === undefined) continue;
    const end = blockStarts[b + 1] ?? rows.length;
    const headerRow = rows[start] ?? [];
    const headerTexts = headerRow.map(cellText);
    const blankCol = headerTexts.findIndex((text) => BLANK_COL_RE.test(text));
    if (blankCol < 2) fail(`block at row ${String(start)} has no BLANK column`);

    const distCol = headerTexts.findIndex((text, idx) => idx < blankCol && DIST_COL_RE.test(text));
    let ctyCol = headerTexts.findIndex((text, idx) => idx < blankCol && CTY_COL_RE.test(text));
    let muniCol = headerTexts.findIndex((text, idx) => idx < blankCol && MUNI_COL_RE.test(text));
    const metaEnd = Math.max(distCol, ctyCol, muniCol);

    const columns: CandidateColumn[] = [];
    for (let col = metaEnd + 1; col < blankCol; col += 1) {
      const rawName = headerTexts[col] ?? '';
      if (rawName === '') continue;
      if (WRITEIN_AGG_COL_RE.test(rawName)) {
        columns.push({
          col,
          name: rawName,
          aggregateWriteIn: true,
          writeIn: true,
          partyText: null,
        });
        continue;
      }
      const isDeclaredWriteIn = DECLARED_WRITEIN_SUFFIX_RE.test(rawName);
      const cleanedName = rawName.replace(DECLARED_WRITEIN_SUFFIX_RE, '').trim();
      if (cleanedName === '') continue;
      columns.push({
        col,
        name: cleanedName,
        aggregateWriteIn: false,
        writeIn: isDeclaredWriteIn,
        partyText: null,
      });
    }
    const firstColumn = columns[0];
    if (firstColumn === undefined) {
      fail(`block at row ${String(start)} named no candidate columns`);
    }

    // Read candidate metadata rows immediately after the header (town, party, declared write-in,
    // or a deferred `COUNTY` / `Municipality` row as in `US Senate - FINAL.xlsx`).
    let dataStart = start + 1;
    while (dataStart < end && dataStart <= start + 5) {
      const row = rows[dataStart] ?? [];
      const rowTexts = row.map(cellText);
      const firstColVal = row[firstColumn.col];
      const blankVal = row[blankCol];
      const hasNumericVotes =
        (typeof firstColVal === 'number' || /^\d[\d,]*$/u.test(cellText(firstColVal))) &&
        (typeof blankVal === 'number' || /^\d[\d,]*$/u.test(cellText(blankVal)));
      if (hasNumericVotes) break;

      if (muniCol < 0) {
        const deferredMuni = rowTexts.findIndex(
          (text, idx) => idx < blankCol && MUNI_COL_RE.test(text),
        );
        const deferredCty = rowTexts.findIndex(
          (text, idx) => idx < blankCol && CTY_COL_RE.test(text),
        );
        if (deferredMuni >= 0) {
          muniCol = deferredMuni;
          if (deferredCty >= 0) ctyCol = deferredCty;
          dataStart += 1;
          continue;
        }
      }

      // Check for a Declared Write-In metadata row or a Party metadata row.
      const nonEmptyCandTexts = columns
        .filter((col) => !col.aggregateWriteIn)
        .map((col) => ({ col, text: cellText(row[col.col]) }))
        .filter((item) => item.text !== '');

      if (
        nonEmptyCandTexts.length > 0 &&
        nonEmptyCandTexts.every((item) => DECLARED_WRITEIN_CELL_RE.test(item.text))
      ) {
        for (const item of nonEmptyCandTexts) item.col.writeIn = true;
      } else if (
        nonEmptyCandTexts.length > 0 &&
        nonEmptyCandTexts.every((item) => PARTY_CELL_RE.test(item.text))
      ) {
        for (const item of nonEmptyCandTexts) {
          if (item.col.partyText === null) item.col.partyText = item.text;
        }
      }
      dataStart += 1;
    }

    const labelCol = muniCol >= 0 ? muniCol : ctyCol >= 0 ? ctyCol + 1 : 1;

    // Locate the block's final total row (last row whose label ends with `Total` / `Totals`
    // and carries integer candidate counts).
    let totalRowIdx = -1;
    for (let r = end - 1; r >= dataStart; r -= 1) {
      const row = rows[r] ?? [];
      const label = cellText(row[labelCol]);
      if (!TOTAL_LABEL_RE.test(label)) continue;
      if (parseVoteCell(row[firstColumn.col]) !== null) {
        totalRowIdx = r;
        break;
      }
    }

    const sums = columns.map(() => 0);
    const countyCounts = new Map<string, number>();
    let districtRaw: string | null = null;
    let countedDataRows = 0;

    const scanEnd = totalRowIdx >= 0 ? totalRowIdx : end;
    for (let r = dataStart; r < scanEnd; r += 1) {
      const row = rows[r] ?? [];
      const label = cellText(row[labelCol]);
      if (label === '%' || TOTAL_LABEL_RE.test(label) || COUNTY_SUBTOTAL_LABEL_RE.test(label)) {
        continue;
      }
      const firstText = cellText(row[firstColumn.col]);
      const blankText = cellText(row[blankCol]);
      if (firstText === '' && blankText === '') continue;

      const parsedCounts: number[] = [];
      let rowValid = true;
      for (const col of columns) {
        const count = parseVoteCell(row[col.col]);
        if (count === null) {
          rowValid = false;
          break;
        }
        parsedCounts.push(count);
      }
      if (!rowValid) {
        fail(`non-numeric vote cell in sheet "${sheetName}" at row ${String(r)}`);
      }
      const blankCount = parseVoteCell(row[blankCol]);
      if (blankCount === null) {
        fail(`non-numeric BLANK cell in sheet "${sheetName}" at row ${String(r)}`);
      }

      countedDataRows += 1;
      for (let i = 0; i < columns.length; i += 1) {
        sums[i] = (sums[i] ?? 0) + (parsedCounts[i] ?? 0);
      }
      if (distCol >= 0 && districtRaw === null) {
        const d = cellText(row[distCol]);
        if (d !== '') districtRaw = d;
      }
      if (ctyCol >= 0) {
        const code = cellText(row[ctyCol]).toUpperCase();
        if (ME_COUNTY_CODES[code] !== undefined) {
          countyCounts.set(code, (countyCounts.get(code) ?? 0) + 1);
        }
      }
    }

    if (countedDataRows === 0) {
      fail(`block at row ${String(start)} in sheet "${sheetName}" held no vote rows`);
    }

    // Cross-check the block's total row when present.
    if (totalRowIdx >= 0) {
      const totalRow = rows[totalRowIdx] ?? [];
      for (const [i, col] of columns.entries()) {
        const expected = parseVoteCell(totalRow[col.col]);
        if (expected === null || expected !== sums[i]) {
          fail(
            `total mismatch in sheet "${sheetName}" at row ${String(totalRowIdx)} for "${col.name}": summed ${String(sums[i])}, total row ${String(expected)}`,
          );
        }
      }
      // Recover county code from `<CTY> Total` if every town row lacked a CTY cell.
      if (countyCounts.size === 0) {
        const subtotalMatch = COUNTY_SUBTOTAL_LABEL_RE.exec(cellText(totalRow[labelCol]));
        const code = subtotalMatch?.[1]?.toUpperCase();
        if (code !== undefined && ME_COUNTY_CODES[code] !== undefined) {
          countyCounts.set(code, 1);
        }
      }
    }

    const districtText =
      office.fixedDistrict ??
      (office.usesDistrict || office.kind === 'register_of_deeds'
        ? normalizeDistrictText(office.kind, districtRaw)
        : null);
    const jurisdictionText = office.usesCountyJurisdiction
      ? (office.fixedCounty ?? dominantCounty(countyCounts))
      : null;

    if (office.usesCountyJurisdiction && jurisdictionText === null) {
      fail(`county block at row ${String(start)} in sheet "${sheetName}" named no Maine county`);
    }
    if (office.usesDistrict && districtText === null) {
      fail(`district block at row ${String(start)} in sheet "${sheetName}" named no district`);
    }

    let writeInTotal = 0;
    const rawCandidates: {
      readonly name: string;
      readonly partyText: string | null;
      readonly votes: number;
      readonly writeIn: boolean;
      isWinner?: boolean | undefined;
    }[] = [];

    for (const [i, col] of columns.entries()) {
      const votes = sums[i] ?? 0;
      if (col.aggregateWriteIn) {
        writeInTotal += votes;
      } else {
        rawCandidates.push({
          name: col.name,
          partyText: col.partyText ?? primaryParty,
          votes,
          writeIn: col.writeIn,
        });
      }
    }

    // When every named candidate is a declared write-in (e.g. Aroostook/Waldo County Treasurer,
    // Somerset County Commissioner District 3, Knox County Budget Committee District 8), mark the
    // clear top vote-getter as the official winner so downstream resolution seats the write-in.
    let certifiedWinners: readonly string[] | undefined;
    const allDeclaredWriteIns =
      rawCandidates.length > 0 && rawCandidates.every((candidate) => candidate.writeIn);
    if (allDeclaredWriteIns) {
      const sorted = [...rawCandidates].sort((a, b) => b.votes - a.votes);
      const top = sorted[0];
      const second = sorted[1];
      if (
        top !== undefined &&
        top.votes > 0 &&
        (second === undefined || top.votes > second.votes)
      ) {
        top.isWinner = true;
        certifiedWinners = [top.name];
      }
    }

    // For a first-choice-only RCV workbook with 3+ active choices, withhold winner selection if no
    // candidate achieved an outright majority (>50%) of active votes cast.
    let holdWinner: boolean | undefined;
    if (office.rcvFirstChoice === true) {
      const activeTotal = rawCandidates.reduce((sum, c) => sum + c.votes, 0) + writeInTotal;
      const topVotes = rawCandidates.reduce((max, c) => Math.max(max, c.votes), 0);
      if (rawCandidates.length >= 3 && (activeTotal <= 0 || topVotes * 2 <= activeTotal)) {
        holdWinner = true;
      }
    }

    tallies.push({
      contestName: office.contestName,
      jurisdictionText,
      districtText,
      partyText: primaryParty,
      electionLabel,
      magnitude: 1,
      candidates: rawCandidates,
      writeInTotal,
      ...(certifiedWinners !== undefined ? { certifiedWinners } : {}),
      ...(holdWinner === true ? { holdWinner: true } : {}),
    });
  }

  return tallies;
}

/**
 * Parses an official Maine RCTab RCV Summary Report CSV (such as
 * `Nov26 CG2 RCV Summary Report 20261112_0.csv`) into a single `ContestTally` carrying the final
 * round vote counts and the certified `Winner(s)`.
 */
export function parseMeRcvSummaryCsv(text: string, date: string): readonly ContestTally[] {
  let rows: string[][];
  try {
    rows = parseCsv(text, {
      delimiter: ',',
      relax_column_count: true,
      skip_empty_lines: false,
      record_delimiter: ['\r\n', '\n'],
    });
  } catch {
    fail('the RCV summary report is not a well-formed CSV file');
  }

  const kv = new Map<string, string>();
  let roundsHeaderIdx = -1;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i] ?? [];
    const k = cleanCell(row[0] ?? '').toLowerCase();
    const v = cleanCell(row[1] ?? '');
    if (k === 'rounds') {
      roundsHeaderIdx = i;
      break;
    }
    if (k !== '' && v !== '' && !kv.has(k)) {
      kv.set(k, v);
    }
  }
  if (roundsHeaderIdx < 0) {
    fail('the CSV is not a recognized Maine RCTab RCV summary report');
  }

  const contestRaw = kv.get('contest') ?? '';
  const jurisdictionRaw = kv.get('jurisdiction') ?? '';
  const winnersRaw = kv.get('winner(s)') ?? '';
  const numberToElectRaw = kv.get('number to be elected') ?? '1';
  const office = classifyOfficeName(`${contestRaw} ${jurisdictionRaw}`);
  if (office === null) {
    fail(`unrecognized Maine RCV contest "${contestRaw}" / "${jurisdictionRaw}"`);
  }

  const roundsHeader = (rows[roundsHeaderIdx] ?? []).map((cell) => cleanCell(cell));
  let finalVoteCol = -1;
  for (let c = 1; c < roundsHeader.length; c += 1) {
    if (/^round\s+\d+\s+votes$/iu.test(roundsHeader[c] ?? '')) {
      finalVoteCol = c;
    }
  }
  if (finalVoteCol < 1) {
    fail('the RCV summary report has no Round Votes columns');
  }

  const winnerNames = winnersRaw
    .split(/;/u)
    .map((part) => cleanCell(part))
    .filter((part) => part !== '');
  const winnerKeys = new Set(winnerNames.map((n) => n.toLowerCase()));

  const candidates: {
    readonly name: string;
    readonly partyText: string | null;
    readonly votes: number;
    readonly writeIn: boolean;
    readonly isWinner?: boolean | undefined;
  }[] = [];
  let writeInTotal = 0;

  for (let r = roundsHeaderIdx + 1; r < rows.length; r += 1) {
    const row = rows[r] ?? [];
    const label = cleanCell(row[0] ?? '');
    if (label === '') continue;
    if (/^(?:eliminated|elected)$/iu.test(label)) continue;
    if (/^(?:active\s+ballots|current\s+round\s+threshold|inactive\s+ballots)/iu.test(label)) {
      break;
    }
    const finalVotes = parseVoteCell(row[finalVoteCol]);
    if (finalVotes === null) {
      fail(`invalid final-round vote count for "${label}" in RCV summary report`);
    }
    if (WRITEIN_AGG_COL_RE.test(label)) {
      writeInTotal += finalVotes;
      continue;
    }
    const isWinner = winnerKeys.has(label.toLowerCase());
    candidates.push({
      name: label,
      partyText: null,
      votes: finalVotes,
      writeIn: false,
      ...(isWinner ? { isWinner: true } : {}),
    });
  }

  if (candidates.length === 0) {
    fail('the RCV summary report held no candidates');
  }

  const districtText =
    office.fixedDistrict ??
    (office.usesDistrict ? normalizeDistrictText(office.kind, jurisdictionRaw) : null);
  const magnitude = /^\d+$/u.test(numberToElectRaw) ? Number(numberToElectRaw) : 1;

  return [
    {
      contestName: office.contestName,
      jurisdictionText: null,
      districtText,
      partyText: null,
      electionLabel: electionLabelOf(date),
      magnitude,
      candidates,
      writeInTotal,
      ...(winnerNames.length > 0 ? { certifiedWinners: winnerNames } : { holdWinner: true }),
    },
  ];
}

/** Parses one Maine Secretary of State `.xlsx` tabulation workbook into normalized contest tallies. */
export async function parseMeWorkbook(
  raw: Uint8Array,
  date: string,
  hint?: string,
): Promise<readonly ContestTally[]> {
  if (!isZipBytes(raw)) {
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

  // Some RCV workbooks (e.g. Rep to Congress District 2) include `County`, `Town`, and `Final`
  // sheets for the same race; read only `Final` so the contest is never emitted three times.
  const finalEntry = [...rowsBySheet.entries()].find(([name]) => /^final$/iu.test(name.trim()));
  const sheetsToRead =
    finalEntry !== undefined && rowsBySheet.size > 1 ? [finalEntry] : [...rowsBySheet.entries()];

  const tallies: ContestTally[] = [];
  for (const [sheetName, rows] of sheetsToRead) {
    tallies.push(...parseSheetBlocks(sheetName, rows, date, hint));
  }
  if (tallies.length === 0) {
    fail('the workbook held no recognized Maine result blocks');
  }
  return sortTallies(tallies);
}

function tallyIdentityKey(tally: ContestTally): string {
  return [
    tally.contestName.toLowerCase(),
    (tally.jurisdictionText ?? '').toLowerCase(),
    (tally.districtText ?? '').toLowerCase(),
    (tally.partyText ?? '').toLowerCase(),
  ].join('\u0000');
}

function mergeRcvOverFirstChoice(
  firstChoice: ContestTally,
  rcvSummary: ContestTally,
): ContestTally {
  const partyByName = new Map(
    firstChoice.candidates
      .filter((c) => c.partyText !== null)
      .map((c) => [c.name.toLowerCase(), c.partyText] as const),
  );
  return {
    ...rcvSummary,
    candidates: rcvSummary.candidates.map((candidate) => ({
      ...candidate,
      partyText: candidate.partyText ?? partyByName.get(candidate.name.toLowerCase()) ?? null,
    })),
  };
}

function deduplicateRcvTallies(tallies: readonly ContestTally[]): readonly ContestTally[] {
  const byKey = new Map<string, ContestTally[]>();
  for (const tally of tallies) {
    const key = tallyIdentityKey(tally);
    const list = byKey.get(key) ?? [];
    list.push(tally);
    byKey.set(key, list);
  }
  const merged: ContestTally[] = [];
  for (const group of byKey.values()) {
    if (group.length === 2) {
      const rcv = group.find((t) => (t.certifiedWinners?.length ?? 0) > 0);
      const first = group.find((t) => t !== rcv);
      if (
        rcv !== undefined &&
        first !== undefined &&
        rcv.contestName === 'Representative to Congress'
      ) {
        merged.push(mergeRcvOverFirstChoice(first, rcv));
        continue;
      }
    }
    merged.push(...group);
  }
  return sortTallies(merged);
}

/**
 * Parses a saved Maine results export: a single `.xlsx` workbook, an RCTab RCV summary `.csv`, or
 * a `.zip` archive bundling multiple `.xlsx` workbooks and/or `.csv` reports.
 */
export async function parseMeExport(
  raw: Uint8Array,
  date: string,
  hint?: string,
): Promise<readonly ContestTally[]> {
  if (!isZipBytes(raw)) {
    const text = decodeText(raw, SOURCE_ID);
    return parseMeRcvSummaryCsv(text, date);
  }
  const inspected = await withZip(SOURCE_ID, raw, (archive) =>
    Promise.resolve({
      isWorkbook: archive.names.includes('xl/workbook.xml'),
      entries: archive.names
        .filter((name) => !name.startsWith('__MACOSX/') && /\.(?:xlsx|csv)$/iu.test(name))
        .sort(),
    }),
  );
  if (inspected.isWorkbook) {
    return parseMeWorkbook(raw, date, hint);
  }
  if (inspected.entries.length === 0) {
    fail('the archive holds no XLSX workbooks or CSV reports');
  }
  const combined: ContestTally[] = [];
  await withZip(SOURCE_ID, raw, async (archive) => {
    for (const entryName of inspected.entries) {
      const entryBytes = new Uint8Array(await archive.read(entryName));
      const baseName = entryName.split('/').at(-1) ?? entryName;
      if (/\.csv$/iu.test(baseName)) {
        combined.push(...parseMeRcvSummaryCsv(decodeText(entryBytes, SOURCE_ID), date));
      } else {
        combined.push(...(await parseMeWorkbook(entryBytes, date, baseName)));
      }
    }
  });
  if (combined.length === 0) {
    fail('the archive held no recognized Maine result blocks');
  }
  return deduplicateRcvTallies(combined);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'ME',
  // The host answered automated requests with 403: no request is made.
  status: 'robots',
  resolver: 'inventory',
  severalPerDate: true,
  certifiedLabel: null,
  parserVersion: 2,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(null);
  },

  fetchDate(): Promise<StoredExport | null> {
    return Promise.resolve(null);
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return parseMeExport(raw, date);
  },

  parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const urlTail = decodeURIComponent((stored.url.split('?')[0] ?? '').split('/').at(-1) ?? '');
    const keyTail = stored.objectKey.split('/').at(-1) ?? '';
    return parseMeExport(raw, stored.date, urlTail || keyTail || undefined);
  },

  aggregateDateExports(exports) {
    // When both a first-choice workbook and an official RCTab RCV summary report exist for the
    // same congressional race on one date, enrich the RCV summary with candidate parties and drop
    // the duplicate first-choice tally so both copies do not collide.
    const rcvKeys = new Map<string, ContestTally>();
    const firstChoiceByKey = new Map<string, ContestTally>();
    for (const item of exports) {
      for (const tally of item.tallies) {
        if (tally.contestName !== 'Representative to Congress') continue;
        const key = tallyIdentityKey(tally);
        if ((tally.certifiedWinners?.length ?? 0) > 0) {
          rcvKeys.set(key, tally);
        } else {
          firstChoiceByKey.set(key, tally);
        }
      }
    }
    if (rcvKeys.size === 0 || firstChoiceByKey.size === 0) return exports;
    return exports
      .map((item) => ({
        ...item,
        tallies: item.tallies
          .filter((tally) => {
            if (tally.contestName !== 'Representative to Congress') return true;
            const key = tallyIdentityKey(tally);
            return !rcvKeys.has(key) || (tally.certifiedWinners?.length ?? 0) > 0;
          })
          .map((tally) => {
            if (tally.contestName !== 'Representative to Congress') return tally;
            const key = tallyIdentityKey(tally);
            const firstChoice = firstChoiceByKey.get(key);
            if (firstChoice !== undefined && (tally.certifiedWinners?.length ?? 0) > 0) {
              return mergeRcvOverFirstChoice(firstChoice, tally);
            }
            return tally;
          }),
      }))
      .filter((item) => item.tallies.length > 0);
  },
};
