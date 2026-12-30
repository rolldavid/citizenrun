// Oregon Secretary of State certified Official Abstract of Votes PDF reader.
// The Elections Division archives each primary and general election's certified Abstract of Votes
// in the Oregon Records Management Solution (records.sos.state.or.us). Each PDF presents
// county-by-county tables with right-aligned candidate columns and official totals.
import { getDocumentProxy } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import { ContestAccumulator, cleanCell, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'or-sos-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

const OR_DOCUMENT_BASE =
  'https://records.sos.state.or.us/ORSOSCMSearch/Search/DocumentStream.ashx?uri=';

/** Certified Oregon Official Abstract of Votes archives in ORMS by election date. */
export const OR_ABSTRACT_URIS: Readonly<Record<string, string>> = {
  '2018-05-15': '6873849',
  '2018-11-06': '6873825',
  '2020-05-19': '13735448',
  '2020-11-03': '13735450',
  '2022-05-17': '13735452',
  '2022-11-08': '13735454',
  '2024-05-21': '13735456',
  '2024-11-05': '13735458',
};

/** Certified Oregon Official Results PDF URLs published directly on sos.oregon.gov by election date. */
export const OR_ABSTRACT_URLS: Readonly<Record<string, string>> = {
  '2026-11-03':
    'https://sos.oregon.gov/elections/Documents/statistics/2026-November-General-Election-Official-Results.pdf',
};

/** Official list of all 36 Oregon counties. */
const OREGON_COUNTIES: ReadonlySet<string> = new Set([
  'Baker',
  'Benton',
  'Clackamas',
  'Clatsop',
  'Columbia',
  'Coos',
  'Crook',
  'Curry',
  'Deschutes',
  'Douglas',
  'Gilliam',
  'Grant',
  'Harney',
  'Hood River',
  'Jackson',
  'Jefferson',
  'Josephine',
  'Klamath',
  'Lake',
  'Lane',
  'Lincoln',
  'Linn',
  'Malheur',
  'Marion',
  'Morrow',
  'Multnomah',
  'Polk',
  'Sherman',
  'Tillamook',
  'Umatilla',
  'Union',
  'Wallowa',
  'Wasco',
  'Washington',
  'Wheeler',
  'Yamhill',
]);

const OR_PARTIES: Readonly<Record<string, string>> = {
  C: 'Constitution',
  D: 'Democratic',
  I: 'Independent',
  L: 'Libertarian',
  NA: 'Nonaffiliated',
  NAV: 'Nonaffiliated',
  PG: 'Pacific Green',
  P: 'Progressive',
  R: 'Republican',
  WF: 'Working Families',
  WTP: 'We The People',
};

const PRIMARY_PARTY_HEADINGS: Readonly<Record<string, string>> = {
  democrat: 'Democratic',
  democratic: 'Democratic',
  republican: 'Republican',
  independent: 'Independent',
  libertarian: 'Libertarian',
  'pacific green': 'Pacific Green',
  progressive: 'Progressive',
  constitution: 'Constitution',
  'working families': 'Working Families',
};

const KNOWN_OFFICE_HEADINGS: ReadonlySet<string> = new Set([
  'us president',
  'president',
  'us vice president',
  'vice president',
  'us senator',
  'us representative',
  'governor',
  'secretary of state',
  'state treasurer',
  'attorney general',
  'commissioner of the bureau of labor and industries',
  'state senator',
  'state representative',
  'judge of the supreme court',
  'judge of the court of appeals',
  'judge of the oregon tax court',
  'judge of the circuit court',
  'district attorney',
  'county judge',
]);

export type PdfTextItem = {
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
};

type TextLine = {
  readonly y: number;
  readonly items: readonly PdfTextItem[];
};

const INTEGER_CELL = /^\d{1,3}(?:,\d{3})*$|^\d+$/u;

function parseCount(text: string): number | null {
  const trimmed = text.trim();
  if (!INTEGER_CELL.test(trimmed)) return null;
  return Number(trimmed.replaceAll(',', ''));
}

function groupIntoLines(items: readonly PdfTextItem[]): readonly TextLine[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; items: PdfTextItem[] }[] = [];
  for (const item of sorted) {
    const prev = lines[lines.length - 1];
    if (prev !== undefined && Math.abs(prev.y - item.y) <= 2.5) {
      prev.items.push(item);
    } else {
      lines.push({ y: item.y, items: [item] });
    }
  }
  // Re-attach superscript ordinal suffixes ("st", "nd", "rd", "th") that sit slightly above
  // a district heading line (e.g. "3" + superscript "rd" + "District" -> "3rd District").
  const merged: { y: number; items: PdfTextItem[] }[] = [];
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    if (line === undefined) continue;
    const only = line.items.length === 1 ? line.items[0] : undefined;
    const next = lines[idx + 1];
    if (
      only !== undefined &&
      /^(?:st|nd|rd|th)$/u.test(only.str) &&
      only.x < 120 &&
      next !== undefined &&
      line.y - next.y > 0 &&
      line.y - next.y <= 8
    ) {
      next.items.push(only);
      continue;
    }
    merged.push(line);
  }
  return merged.map((line) => ({
    y: line.y,
    items: [...line.items].sort((a, b) => a.x - b.x),
  }));
}

function lineText(line: TextLine): string {
  const raw = line.items
    .map((item) => item.str)
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return raw.replace(/\b(\d+)\s+(st|nd|rd|th)\b/gu, '$1$2');
}

function isLegendOrPageFooter(text: string): boolean {
  return (
    /Abstract of Votes$/iu.test(text) ||
    /^\*{1,2}\s*(?:Elected|Nominee)/iu.test(text) ||
    /^Key\s*\|/iu.test(text) ||
    /^\|?\s*\((?:C|D|I|L|NAV|PG|P|R|WF|WTP)\)/u.test(text) ||
    /^WI\s*=\s*Write/iu.test(text) ||
    /^Page\s+\d+/iu.test(text) ||
    /^\d+$/u.test(text)
  );
}

function isCountyRow(
  line: TextLine,
): { readonly county: string; readonly values: readonly PdfTextItem[] } | null {
  const first = line.items[0];
  if (first === undefined) return null;
  if (!OREGON_COUNTIES.has(first.str)) return null;
  const rest = line.items.slice(1);
  if (rest.length === 0 || !rest.every((item) => parseCount(item.str) !== null)) return null;
  return { county: first.str, values: rest };
}

function isTotalRow(line: TextLine): boolean {
  const first = line.items[0];
  if (first === undefined || !/^total$/iu.test(first.str)) return false;
  const rest = line.items.slice(1);
  return rest.length > 0 && rest.every((item) => parseCount(item.str) !== null);
}

function isCountyHeaderLine(line: TextLine): boolean {
  const first = line.items[0];
  return first !== undefined && first.str === 'County' && first.x < 110;
}

function isMeasureHeading(text: string): boolean {
  return /^(?:State\s+)?Measure\s+\d+/iu.test(text);
}

function isOfficeHeading(line: TextLine, text: string): boolean {
  if (isMeasureHeading(text)) return true;
  if (KNOWN_OFFICE_HEADINGS.has(text.toLowerCase())) return true;
  // Centered section heading near the top of the page.
  return (
    line.items.length === 1 &&
    (line.items[0]?.x ?? 0) >= 120 &&
    line.y >= 680 &&
    line.y < 730 &&
    !/^\(/.test(text)
  );
}

function isPrimaryPartyLine(text: string): string | null {
  const base = text.replace(/\s*\(cont\.?\)\s*$/iu, '').trim();
  return PRIMARY_PARTY_HEADINGS[base.toLowerCase()] ?? null;
}

const SUBHEADING_DISTRICT = /^(?:\d+(?:st|nd|rd|th)\s+District|District\s+\d+)/iu;
const SUBHEADING_POSITION = /^(?:Position|Zone|Subdistrict)\s+\d+/iu;

function stripContinuation(text: string): string {
  return text.replace(/\s*\(cont\.?\)\s*$/iu, '').trim();
}

function isSubheadingLine(line: TextLine, text: string): boolean {
  if ((line.items[0]?.x ?? 999) >= 110) return false;
  const base = stripContinuation(text);
  if (
    SUBHEADING_DISTRICT.test(base) ||
    SUBHEADING_POSITION.test(base) ||
    /^.+?\s+County$/iu.test(base) ||
    isPrimaryPartyLine(base) !== null ||
    /^Nonpartisan$/iu.test(base)
  ) {
    return true;
  }
  return false;
}

type ParsedColumn = {
  readonly isMisc: boolean;
  readonly isQuestion: boolean;
  readonly name: string;
  readonly partyText: string | null;
  readonly writeIn: boolean;
};

/** Reconstructs candidate name, party, and write-in flag from stacked column header tokens. */
function parseColumnHeader(tokens: readonly string[]): ParsedColumn {
  const joined = tokens.join(' ').replace(/\s+/gu, ' ').trim();
  const stripped = joined.replace(/^\*+\s*/u, '').trim();
  if (/^Misc\.?$/iu.test(stripped)) {
    return { isMisc: true, isQuestion: false, name: 'Misc.', partyText: null, writeIn: false };
  }
  if (/^(?:Yes|No)$/iu.test(stripped)) {
    return { isMisc: false, isQuestion: true, name: stripped, partyText: null, writeIn: false };
  }

  let writeIn = false;
  let partyText: string | null = null;

  // Separate tokens into top lines (last name) and bottom lines (first/middle + party tags).
  // Oregon prints last name on the upper line(s) and given name + (PARTY) on the lower line(s).
  const cleanedLines: string[] = [];
  for (const rawTok of tokens) {
    let tok = rawTok.replace(/^\*+\s*/u, '').trim();
    if (tok === '') continue;
    // Extract trailing or standalone (PARTY) / (WI) tags.
    tok = tok
      .replace(/\(([^)]+)\)/gu, (_, inner: string) => {
        const code = inner.trim().toUpperCase();
        if (code === 'WI') {
          writeIn = true;
          return '';
        }
        if (code in OR_PARTIES) {
          partyText = OR_PARTIES[code] ?? null;
          return '';
        }
        // Multiple parties like "D, WF" or "R, I"
        const parts = code
          .split(/[,/]/u)
          .map((p) => p.trim())
          .filter(Boolean);
        if (parts.length > 0 && parts.every((p) => p in OR_PARTIES || p === 'WI')) {
          if (parts.includes('WI')) writeIn = true;
          const mapped = parts.filter((p) => p !== 'WI').map((p) => OR_PARTIES[p] ?? p);
          if (mapped.length > 0) partyText = mapped.join(', ');
          return '';
        }
        return `(${inner})`;
      })
      .replace(/\s+/gu, ' ')
      .trim();
    if (tok !== '') cleanedLines.push(tok);
  }

  if (cleanedLines.length === 0) {
    return { isMisc: false, isQuestion: false, name: stripped, partyText, writeIn };
  }

  // Merge hyphenated wrap lines (e.g. ["Kittson-", "MaQatish", "Rachel"] -> ["Kittson-MaQatish", "Rachel"]).
  const merged: string[] = [];
  for (const part of cleanedLines) {
    const prev = merged[merged.length - 1];
    if (prev !== undefined && prev.endsWith('-')) {
      merged[merged.length - 1] = `${prev}${part}`;
    } else {
      merged.push(part);
    }
  }

  // Standard Oregon format: line 0 = Last Name (possibly with suffix like "Kennedy Jr"),
  // line 1+ = First / Middle Name ("Robert F"). Combine as "First Middle Last".
  const name =
    merged.length >= 2
      ? `${merged.slice(1).join(' ')} ${merged[0] ?? ''}`.replace(/\s+/gu, ' ').trim()
      : (merged[0] ?? '').trim();

  return { isMisc: false, isQuestion: false, name, partyText, writeIn };
}

function splitMergedPartyHeader(text: string): readonly string[] {
  const parts: string[] = [];
  const pattern = /.*?\((?:[A-Z]{1,3}|WI)(?:[,/]\s*(?:[A-Z]{1,3}|WI))*\)/gu;
  let lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    const chunk = match[0].trim();
    if (chunk !== '') parts.push(chunk);
    lastIndex = match.index + match[0].length;
  }
  const tail = text.slice(lastIndex).trim();
  if (tail !== '') parts.push(tail);
  return parts;
}

function assignColumns(
  headerItems: readonly { readonly y: number; readonly item: PdfTextItem }[],
  colAnchors: readonly number[],
): readonly ParsedColumn[] {
  const buckets: { y: number; x: number; str: string }[][] = colAnchors.map(() => []);
  for (const entry of headerItems) {
    const leftEdge = entry.item.x;
    const rightEdge = entry.item.x + entry.item.width;
    const spannedCols: number[] = [];
    for (let i = 0; i < colAnchors.length; i++) {
      const anchor = colAnchors[i] ?? 0;
      if (anchor >= leftEdge - 6 && anchor <= rightEdge + 6) {
        spannedCols.push(i);
      }
    }
    if (spannedCols.length >= 2) {
      const chunks = splitMergedPartyHeader(entry.item.str);
      if (chunks.length === spannedCols.length) {
        for (let k = 0; k < spannedCols.length; k++) {
          const colIdx = spannedCols[k];
          const chunk = chunks[k];
          if (colIdx !== undefined && chunk !== undefined) {
            buckets[colIdx]?.push({ y: entry.y, x: leftEdge + k, str: chunk });
          }
        }
        continue;
      }
    }
    let bestIndex = 0;
    let bestDist = Infinity;
    for (let i = 0; i < colAnchors.length; i++) {
      const anchor = colAnchors[i] ?? 0;
      const dist = Math.abs(rightEdge - anchor);
      if (dist < bestDist) {
        bestDist = dist;
        bestIndex = i;
      }
    }
    buckets[bestIndex]?.push({ y: entry.y, x: entry.item.x, str: entry.item.str });
  }
  return buckets.map((bucket) => {
    // Sort top-to-bottom (descending y), then left-to-right within same y line.
    bucket.sort((a, b) => (Math.abs(a.y - b.y) <= 2.5 ? a.x - b.x : b.y - a.y));
    const lines: string[] = [];
    let lastY: number | null = null;
    for (const tok of bucket) {
      if (lastY !== null && Math.abs(lastY - tok.y) <= 2.5) {
        lines[lines.length - 1] = `${lines[lines.length - 1] ?? ''} ${tok.str}`;
      } else {
        lines.push(tok.str);
        lastY = tok.y;
      }
    }
    return parseColumnHeader(lines);
  });
}

function normalizeOfficeName(raw: string): string {
  const trimmed = cleanCell(raw);
  if (/^President$/iu.test(trimmed)) return 'US President';
  return trimmed;
}

/**
 * Parses extracted per-page PDF text items from an Oregon Official Abstract of Votes into
 * statewide ContestTally records. Ballot measures (Yes/No) are excluded.
 */
export function parseOrPages(pages: readonly (readonly PdfTextItem[])[]): readonly ContestTally[] {
  if (pages.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'the PDF has no pages');
  }

  let foundAbstractBanner = false;
  let electionLabel: string | null = null;
  let currentOffice: string | null = null;
  let currentBaseDistrict: string | null = null;
  let currentDistrict: string | null = null;
  let currentCountySubheading: string | null = null;
  let currentParty: string | null = null;

  const contests = new Map<string, ContestAccumulator>();

  for (const pageItems of pages) {
    const lines = groupIntoLines(pageItems);
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (line === undefined) break;
      const text = lineText(line);

      const banner = /(?<kind>General|Primary|Special)\s+Election\s+Abstract\s+of\s+Votes/iu.exec(
        text,
      );
      if (banner !== null) {
        foundAbstractBanner = true;
        electionLabel = `${banner.groups?.['kind'] ?? ''} Election`;
        i += 1;
        continue;
      }

      if (isLegendOrPageFooter(text)) {
        i += 1;
        continue;
      }

      if (isOfficeHeading(line, text)) {
        currentOffice = normalizeOfficeName(text);
        currentBaseDistrict = null;
        currentDistrict = null;
        currentCountySubheading = null;
        currentParty = null;
        i += 1;
        continue;
      }

      // Skip modifier lines like "(2 year term)" or "(Unexpired Term)" right below an office heading.
      if (/^\((?:(?:\d+[- ]year|unexpired|partial|full)\s+term)\)$/iu.test(text)) {
        i += 1;
        continue;
      }

      if (isSubheadingLine(line, text)) {
        const cleanSub = stripContinuation(text);
        const party = isPrimaryPartyLine(cleanSub);
        if (party !== null) {
          currentParty = party;
        } else if (/^Nonpartisan$/iu.test(cleanSub)) {
          currentParty = null;
        } else if (/^.+?\s+County$/iu.test(cleanSub)) {
          currentCountySubheading = cleanSub.replace(/\s+County$/iu, '').trim();
          currentBaseDistrict = null;
          currentDistrict = null;
          currentParty = null;
        } else if (SUBHEADING_DISTRICT.test(cleanSub)) {
          currentBaseDistrict = cleanSub;
          currentDistrict = cleanSub;
          currentCountySubheading = null;
          currentParty = null;
        } else if (SUBHEADING_POSITION.test(cleanSub)) {
          currentDistrict =
            currentBaseDistrict !== null ? `${currentBaseDistrict}, ${cleanSub}` : cleanSub;
          currentCountySubheading = null;
          currentParty = null;
        } else {
          currentBaseDistrict = null;
          currentDistrict = cleanSub;
          currentCountySubheading = null;
          currentParty = null;
        }
        i += 1;
        continue;
      }

      // Look ahead for a `County` header line (candidate last-name headers appear 1..3 lines above `County`).
      let countyHeaderIndex = -1;
      if (isCountyHeaderLine(line)) {
        countyHeaderIndex = i;
      } else {
        for (let look = 1; look <= 3 && i + look < lines.length; look++) {
          const candidateLine = lines[i + look];
          if (candidateLine === undefined) break;
          const candidateText = lineText(candidateLine);
          if (
            isOfficeHeading(candidateLine, candidateText) ||
            isSubheadingLine(candidateLine, candidateText) ||
            isLegendOrPageFooter(candidateText)
          ) {
            break;
          }
          if (isCountyHeaderLine(candidateLine)) {
            countyHeaderIndex = i + look;
            break;
          }
        }
      }

      if (countyHeaderIndex === -1) {
        i += 1;
        continue;
      }

      // Collect header items above and on the `County` line, plus any wrapped party tag line below `County`.
      const headerEntries: { y: number; item: PdfTextItem }[] = [];
      for (let h = i; h <= countyHeaderIndex; h++) {
        const hLine = lines[h];
        if (hLine === undefined) continue;
        for (const item of hLine.items) {
          if (h === countyHeaderIndex && item.str === 'County' && item.x < 110) continue;
          headerEntries.push({ y: hLine.y, item });
        }
      }

      let rowIdx = countyHeaderIndex + 1;
      // Optional wrapped party/write-in line between `County` and the first county row.
      while (rowIdx < lines.length) {
        const nextLine = lines[rowIdx];
        if (nextLine === undefined) break;
        if (isCountyRow(nextLine) !== null || isTotalRow(nextLine)) break;
        const nextText = lineText(nextLine);
        if (
          isOfficeHeading(nextLine, nextText) ||
          isSubheadingLine(nextLine, nextText) ||
          isLegendOrPageFooter(nextText)
        ) {
          break;
        }
        for (const item of nextLine.items) {
          headerEntries.push({ y: nextLine.y, item });
        }
        rowIdx += 1;
      }

      // Read county data rows and optional Total row.
      const countyRows: { readonly county: string; readonly values: readonly PdfTextItem[] }[] = [];
      let totalRowItems: readonly PdfTextItem[] | null = null;
      while (rowIdx < lines.length) {
        const dataLine = lines[rowIdx];
        if (dataLine === undefined) break;
        const countyRow = isCountyRow(dataLine);
        if (countyRow !== null) {
          countyRows.push(countyRow);
          rowIdx += 1;
          continue;
        }
        if (isTotalRow(dataLine)) {
          totalRowItems = dataLine.items.slice(1);
          rowIdx += 1;
          break;
        }
        break;
      }

      i = rowIdx;

      if (currentOffice === null || isMeasureHeading(currentOffice) || countyRows.length === 0) {
        continue;
      }

      // Column anchors from the Total row if present, else the first county row (using right edges).
      const anchorItems = totalRowItems ?? countyRows[0]?.values ?? [];
      if (anchorItems.length === 0) continue;
      const colAnchors = anchorItems.map((item) => item.x + item.width);
      const columns = assignColumns(headerEntries, colAnchors);

      // Skip Yes/No ballot measures.
      if (columns.every((col) => col.isQuestion || col.isMisc)) continue;

      const isPrimary = electionLabel === 'Primary Election';
      const contestParty = isPrimary ? currentParty : null;
      const key = `${currentOffice}\u0000${currentDistrict ?? ''}\u0000${currentCountySubheading ?? ''}\u0000${contestParty ?? ''}`;
      let contest = contests.get(key);
      if (contest === undefined) {
        contest = new ContestAccumulator(currentOffice, {
          districtText: currentDistrict,
          partyText: contestParty,
          electionLabel,
        });
        contests.set(key, contest);
      }

      for (const row of countyRows) {
        if (row.values.length !== columns.length) {
          // Align each value cell by nearest column right-edge when a row has missing/extra spacing.
          for (const valItem of row.values) {
            const votes = parseCount(valItem.str);
            if (votes === null) continue;
            const rightEdge = valItem.x + valItem.width;
            let bestIdx = 0;
            let bestDist = Infinity;
            for (let c = 0; c < colAnchors.length; c++) {
              const dist = Math.abs(rightEdge - (colAnchors[c] ?? 0));
              if (dist < bestDist) {
                bestDist = dist;
                bestIdx = c;
              }
            }
            const col = columns[bestIdx];
            if (col === undefined || col.isQuestion) continue;
            if (col.isMisc) {
              contest.writeInTotal += votes;
              contest.places.add(row.county);
            } else {
              contest.add({
                choice: col.name,
                namedWriteIn: col.writeIn ? col.name : null,
                partyText: col.partyText ?? contestParty,
                votes,
                place: row.county,
                magnitude: null,
              });
            }
          }
          continue;
        }

        for (let c = 0; c < columns.length; c++) {
          const col = columns[c];
          const valItem = row.values[c];
          if (col === undefined || valItem === undefined || col.isQuestion) continue;
          const votes = parseCount(valItem.str);
          if (votes === null) continue;
          if (col.isMisc) {
            contest.writeInTotal += votes;
            contest.places.add(row.county);
          } else {
            contest.add({
              choice: col.name,
              namedWriteIn: col.writeIn ? col.name : null,
              partyText: col.partyText ?? contestParty,
              votes,
              place: row.county,
              magnitude: null,
            });
          }
        }
      }
    }
  }

  if (!foundAbstractBanner || contests.size === 0) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'the file is not an Oregon Official Abstract of Votes PDF',
    );
  }

  const tallies: ContestTally[] = [];
  for (const [key, contest] of contests) {
    const countySub = key.split('\u0000')[2] ?? '';
    if (contest.candidates.size === 0 && contest.writeInTotal === 0) continue;
    tallies.push(contest.tally(SOURCE_ID, countySub !== '' ? countySub : undefined));
  }
  return sortTallies(tallies);
}

async function extractPdfPages(raw: Uint8Array): Promise<readonly (readonly PdfTextItem[])[]> {
  if (raw.length < 5 || raw[0] !== 0x25 || raw[1] !== 0x50 || raw[2] !== 0x44 || raw[3] !== 0x46) {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a PDF document');
  }
  let pdf;
  try {
    pdf = await getDocumentProxy(new Uint8Array(raw));
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the PDF document could not be opened');
  }
  const pages: PdfTextItem[][] = [];
  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const items: PdfTextItem[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const str = item.str.trim();
      if (str === '') continue;
      const transform = item.transform as readonly number[];
      items.push({
        str,
        x: transform[4] ?? 0,
        y: transform[5] ?? 0,
        width: item.width,
      });
    }
    pages.push(items);
  }
  return pages;
}

export function orAbstractUrl(date: string): string | null {
  const direct = OR_ABSTRACT_URLS[date];
  if (direct !== undefined) return direct;
  const uri = OR_ABSTRACT_URIS[date];
  return uri === undefined ? null : `${OR_DOCUMENT_BASE}${uri}`;
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'OR',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  // 2: preserve Circuit Court judicial district across Position subheadings and strip (cont.).
  parserVersion: 2,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(
      [...new Set([...Object.keys(OR_ABSTRACT_URIS), ...Object.keys(OR_ABSTRACT_URLS)])].sort(),
    );
  },

  fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const url = orAbstractUrl(date);
    if (url === null) return Promise.resolve(null);
    return downloadExport(ctx, SOURCE, {
      date,
      url,
      fileName: `or-abstract-${date}.pdf`,
      previous,
    });
  },

  async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    const pages = await extractPdfPages(raw);
    return parseOrPages(pages);
  },

  async certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      if (
        raw.length < 5 ||
        raw[0] !== 0x25 ||
        raw[1] !== 0x50 ||
        raw[2] !== 0x44 ||
        raw[3] !== 0x46
      ) {
        return false;
      }
      const pdf = await getDocumentProxy(new Uint8Array(raw));
      if (pdf.numPages < 1) return false;
      const page = await pdf.getPage(1);
      const content = await page.getTextContent();
      const text = content.items.map((item) => ('str' in item ? item.str : '')).join(' ');
      return (
        /Election\s+Abstract\s+of\s+Votes/iu.test(text) &&
        /(?:\*\*\s*Elected|\*\s*Nominee)/iu.test(text)
      );
    } catch {
      return false;
    }
  },
};

export const orResults: StateResultsSource = SOURCE;
