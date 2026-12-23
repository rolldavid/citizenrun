// Kentucky State Board of Elections official certified results (`ky-sbe-results`): each year's
// results page on `elect.ky.gov/results/2020-2029/Pages/<year>.aspx` links the Official General
// and Official Primary Certification PDFs. Each PDF groups contests by office cover pages followed
// by county-by-county tables ending in a `Total Votes` row. Candidate names (horizontal or rotated
// vertically on wide ballots) and party labels are aligned to vote columns by x-coordinate center.
import { novemberElectionDay } from '@citizenrun/rules';
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import { ContestAccumulator, cleanCell, decodeText, fetchPage, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'ky-sbe-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const KY_RESULTS_BASE = 'https://elect.ky.gov/results/2020-2029/Pages';
const KY_HOST = 'elect.ky.gov';

/** Years published under `elect.ky.gov/results/2020-2029/Pages/<year>.aspx`. */
const KY_YEARS = [2020, 2022, 2023, 2024, 2026] as const;

/** Exact statutory Kentucky primary dates (2020 shifted to June 23 by executive order). */
const KY_PRIMARY_OVERRIDES: Readonly<Record<number, string>> = Object.freeze({
  2020: '2020-06-23',
});

/** First Tuesday after the third Monday in May, unless overridden. */
export function kyPrimaryDay(year: number): string {
  const override = KY_PRIMARY_OVERRIDES[year];
  if (override !== undefined) return override;
  const may1 = new Date(Date.UTC(year, 4, 1));
  const firstMondayOffset = (1 - may1.getUTCDay() + 7) % 7;
  const thirdMonday = 1 + firstMondayOffset + 14;
  return `${String(year)}-05-${String(thirdMonday + 1).padStart(2, '0')}`;
}

export function kyYearPageUrl(year: number): string {
  return `${KY_RESULTS_BASE}/${String(year)}.aspx`;
}

/**
 * Extracts official statewide General and Primary certification PDF URLs from an `elect.ky.gov`
 * year page, keyed by ISO election date. Audit/RLA reports and single-district special PDFs are
 * skipped.
 */
export function parseKyYearPageLinks(
  html: string,
  pageUrl: string,
  year: number,
): ReadonlyMap<string, string> {
  const $ = load(html);
  const byDate = new Map<string, string>();
  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== KY_HOST) return;
    if (!/\.pdf$/iu.test(resolved.pathname)) return;
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    const combined = `${text} ${decodeURIComponent(resolved.pathname)}`;
    // Exclude audit/RLA reports and single-district special-election documents.
    if (/\b(rla|audit|special|district|distict|recap)\b/iu.test(combined)) return;
    const isGeneral = /\bgeneral\b/iu.test(combined);
    const isPrimary = /\bprimary\b/iu.test(combined);
    if (isGeneral === isPrimary) return;
    const date = isGeneral ? novemberElectionDay(year) : kyPrimaryDay(year);
    if (!byDate.has(date)) {
      byDate.set(date, resolved.toString());
    }
  });
  return byDate;
}

type PdfGlyph = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly centerX: number;
  readonly rotated: boolean;
  readonly text: string;
};

async function extractKyPages(raw: Uint8Array): Promise<readonly (readonly PdfGlyph[])[]> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a readable PDF');
  }
  const pages: PdfGlyph[][] = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const content = await (await doc.getPage(n)).getTextContent();
    const glyphs: PdfGlyph[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const a: unknown = item.transform[0];
      const b: unknown = item.transform[1];
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (
        item.str.trim() === '' ||
        typeof a !== 'number' ||
        typeof b !== 'number' ||
        typeof x !== 'number' ||
        typeof y !== 'number'
      ) {
        continue;
      }
      const rotated = Math.abs(b) > Math.abs(a) * 0.5;
      const width = rotated ? 0 : item.width;
      glyphs.push({
        x,
        y,
        width,
        centerX: x + width / 2,
        rotated,
        text: item.str.replace(/\s+/gu, ' ').trim(),
      });
    }
    pages.push(glyphs);
  }
  return pages;
}

const VOTE_NUMBER = /^\d{1,3}(?:,\d{3})*$/u;
const PARTY_LABEL =
  /^(?:Republican Party|Democratic Party|Libertarian Party|Kentucky Party|Independent|Write-In|Non-?Partisan|Green Party|Constitution Party)$/iu;
const DISTRICT_LINE =
  /^(?:\d+(?:st|nd|rd|th)\s+(?:Congressional|Senatorial|Representative|Judicial|Supreme Court|Appellate)\s+District\b|Division\s+\d+|District\s+\d+)/iu;
const BALLOT_MEASURE_OFFICE =
  /\b(?:constitutional\s+amendment|ballot\s+(?:question|measure|issue)|referendum|proposition)\b/iu;
const MAX_CANDIDATE_NAME_CHARS = 240;

function groupHorizontalLines(glyphs: readonly PdfGlyph[]): PdfGlyph[][] {
  const sorted = [...glyphs].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: PdfGlyph[][] = [];
  for (const g of sorted) {
    const last = lines.at(-1);
    const top = last?.[0];
    if (last !== undefined && top !== undefined && Math.abs(top.y - g.y) <= 2.5) {
      last.push(g);
    } else {
      lines.push([g]);
    }
  }
  return lines.map((line) => [...line].sort((a, b) => a.x - b.x));
}

function isBannerLine(line: readonly PdfGlyph[]): boolean {
  const joined = line.map((g) => g.text).join(' ');
  return (
    /^Commonwealth of Kentucky\b/iu.test(joined) ||
    /\bSecretary of State\b/iu.test(joined) ||
    /\bElection Results$/iu.test(joined)
  );
}

/** A table row: left county label (or `Total Votes`) followed by 1+ comma-formatted vote counts. */
function parseTableRow(line: readonly PdfGlyph[]): {
  readonly label: string;
  readonly isTotal: boolean;
  readonly values: readonly {
    readonly x: number;
    readonly centerX: number;
    readonly votes: number;
  }[];
} | null {
  if (line.length < 2) return null;
  // Find where numeric vote cells begin (all trailing cells must be vote integers).
  let firstNumIdx = -1;
  for (let i = 1; i < line.length; i += 1) {
    if (VOTE_NUMBER.test(line[i]?.text ?? '')) {
      firstNumIdx = i;
      break;
    }
  }
  if (firstNumIdx === -1) return null;
  const label = line
    .slice(0, firstNumIdx)
    .map((g) => g.text)
    .join(' ')
    .trim();
  if (label === '' || /^\d+$/.test(label)) return null;
  const values: { readonly x: number; readonly centerX: number; readonly votes: number }[] = [];
  for (let i = firstNumIdx; i < line.length; i += 1) {
    const cell = line[i];
    if (cell === undefined || !VOTE_NUMBER.test(cell.text)) return null;
    values.push({
      x: cell.x,
      centerX: cell.centerX,
      votes: Number(cell.text.replaceAll(',', '')),
    });
  }
  return {
    label,
    isTotal: /^Total Votes$/iu.test(label),
    values,
  };
}

function nearestColumn(targetX: number, colXs: readonly number[]): number {
  let bestIdx = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < colXs.length; i += 1) {
    const dist = Math.abs(targetX - (colXs[i] ?? 0));
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

type ColumnHeader = {
  readonly party: string | null;
  readonly name: string;
  readonly writeIn: boolean;
};

/**
 * Extracts column candidate headers (party + multi-line candidate name) from the glyphs sitting
 * directly above a table's first county/Total row, aligning each glyph to its nearest column
 * center. Works for both horizontal and 90-degree rotated candidate headers.
 */
function buildColumnHeaders(
  headerGlyphs: readonly PdfGlyph[],
  colXs: readonly number[],
  inheritedPrimaryParty: string | null,
): readonly ColumnHeader[] {
  const numCols = colXs.length;
  const parties: (string | null)[] = Array.from({ length: numCols }, () => inheritedPrimaryParty);
  const nameBuckets: PdfGlyph[][] = Array.from({ length: numCols }, () => []);

  for (const g of headerGlyphs) {
    const idx = nearestColumn(g.centerX, colXs);
    if (PARTY_LABEL.test(g.text)) {
      parties[idx] = g.text;
    } else {
      nameBuckets[idx]?.push(g);
    }
  }

  return Array.from({ length: numCols }, (_, i) => {
    const bucket = nameBuckets[i] ?? [];
    // For rotated (vertical) headers, right-to-left x is reading order of wrapped lines, then bottom-to-top y.
    const anyRotated = bucket.some((g) => g.rotated);
    const ordered = [...bucket].sort((a, b) =>
      anyRotated ? b.x - a.x || a.y - b.y : b.y - a.y || a.x - b.x,
    );
    const rawName = ordered
      .map((g) => g.text)
      .join(' ')
      .replace(/\s+/gu, ' ')
      .trim();
    const party = parties[i] ?? null;
    const isWriteIn = party !== null && /^Write-In$/iu.test(party);
    return {
      party: isWriteIn ? null : party,
      name: rawName,
      writeIn: isWriteIn,
    };
  });
}

export type KyParsedPdf = {
  readonly official: boolean;
  readonly tallies: readonly ContestTally[];
};

/**
 * Parses a Kentucky State Board of Elections Official Certification PDF into `ContestTally` rows.
 * Handles multi-page statewide contests, multiple contests sharing one page, primary party
 * headings, and rotated multi-candidate headers.
 */
export async function parseKyPdf(raw: Uint8Array): Promise<KyParsedPdf> {
  const pages = await extractKyPages(raw);
  if (pages.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'the PDF has no pages');
  }

  let official = false;
  let electionLabel: string | null = null;
  let isPrimary = false;
  let currentOffice: string | null = null;

  // Active contest state spanning page breaks until its `Total Votes` row closes it.
  let active: {
    office: string;
    district: string | null;
    primaryParty: string | null;
    headers: readonly ColumnHeader[];
    counties: Set<string>;
    colSums: number[];
    totals: number[] | null;
  } | null = null;

  const tallies: ContestTally[] = [];

  const flushActive = (): void => {
    if (active === null) return;
    if (BALLOT_MEASURE_OFFICE.test(active.office)) {
      active = null;
      return;
    }
    const votesList = active.totals ?? active.colSums;
    const acc = new ContestAccumulator(active.office, {
      districtText: active.district,
      partyText: active.primaryParty,
      electionLabel,
    });
    const singleCounty = active.counties.size === 1 ? ([...active.counties][0] ?? null) : null;
    for (let i = 0; i < active.headers.length; i += 1) {
      const hdr = active.headers[i];
      if (hdr === undefined) continue;
      const name = cleanCell(hdr.name);
      if (name === '' || name.length > MAX_CANDIDATE_NAME_CHARS) continue;
      const votes = votesList[i] ?? 0;
      acc.add({
        choice: name,
        namedWriteIn: hdr.writeIn ? name : null,
        partyText: active.primaryParty !== null ? null : hdr.party,
        votes,
        place: singleCounty,
        magnitude: null,
      });
    }
    const built = acc.tally(SOURCE_ID, singleCounty);
    if (built.candidates.length > 0 || built.writeInTotal > 0) {
      tallies.push(built);
    }
    active = null;
  };

  for (const glyphs of pages) {
    const lines = groupHorizontalLines(glyphs);
    const pageText = lines.map((l) => l.map((g) => g.text).join(' ')).join('\n');

    if (/\bOfficial\s+\d{4}\s+(?:General|Primary)\s+Election\s+Results\b/iu.test(pageText)) {
      official = true;
    }
    if (electionLabel === null) {
      const labelMatch = /\b(\d{4}\s+(?:General|Primary)\s+Election\s+Results)\b/iu.exec(pageText);
      if (labelMatch !== null) {
        electionLabel = (labelMatch[1] ?? '').replace(/\s+Results$/iu, '').trim();
        isPrimary = /\bPrimary\b/iu.test(electionLabel);
      }
    }

    // Cover page ("For the office of" -> next non-empty line names the office group).
    const coverIdx = lines.findIndex((l) =>
      /^For the office of$/iu.test(l.map((g) => g.text).join(' ')),
    );
    if (coverIdx !== -1) {
      flushActive();
      const nextOffice = lines
        .slice(coverIdx + 1)
        .map((l) =>
          l
            .map((g) => g.text)
            .join(' ')
            .trim(),
        )
        .filter((t) => t !== '');
      if (nextOffice.length > 0) {
        currentOffice = nextOffice.join(' ');
      }
      continue;
    }

    // Identify contiguous table blocks on this page (a page may hold 1 or 2+ contests).
    type RowRef = {
      readonly lineIndex: number;
      readonly row: NonNullable<ReturnType<typeof parseTableRow>>;
    };
    const tableRows: RowRef[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? [];
      if (isBannerLine(line)) continue;
      const parsed = parseTableRow(line);
      if (parsed !== null) {
        tableRows.push({ lineIndex: i, row: parsed });
      }
    }
    if (tableRows.length === 0) continue;

    // Split tableRows into segments separated by non-table header lines (multiple contests on one page).
    const segments: { readonly headerStartLine: number; readonly rows: RowRef[] }[] = [];
    let segStartHeader = 0;
    let segRows: RowRef[] = [];
    for (const ref of tableRows) {
      const prev = segRows.at(-1);
      if (prev !== undefined && (prev.row.isTotal || ref.lineIndex - prev.lineIndex > 1)) {
        segments.push({ headerStartLine: segStartHeader, rows: segRows });
        segStartHeader = prev.lineIndex + 1;
        segRows = [ref];
      } else {
        segRows.push(ref);
      }
    }
    if (segRows.length > 0) {
      segments.push({ headerStartLine: segStartHeader, rows: segRows });
    }

    for (const seg of segments) {
      const firstRowLine = seg.rows[0]?.lineIndex ?? 0;
      const colXs = seg.rows[0]?.row.values.map((v) => v.centerX) ?? [];
      if (colXs.length === 0) continue;

      // Inspect header lines between seg.headerStartLine and firstRowLine (excluding top banner).
      const preLines = lines
        .slice(seg.headerStartLine, firstRowLine)
        .filter((l) => !isBannerLine(l));

      // Detect whether this segment starts a NEW contest (has title/district or no active contest
      // or column count changed).
      let titleOffice: string | null = null;
      let titleDistrict: string | null = null;
      let titlePrimaryParty: string | null = null;
      const headerCandidateGlyphs: PdfGlyph[] = [];

      for (const l of preLines) {
        const joined = l
          .map((g) => g.text)
          .join(' ')
          .trim();
        if (joined === '') continue;
        // Skip wide horizontal prose lines (e.g., constitutional amendment ballot text) so they
        // never concatenate into column candidate headers.
        if (joined.length > 90 && !l.some((g) => g.rotated)) continue;
        // Single centered title/district/primary-party line before candidate columns.
        if (l.length === 1 && !(l[0]?.rotated ?? false)) {
          if (DISTRICT_LINE.test(joined)) {
            titleDistrict = joined;
            continue;
          }
          if (isPrimary && PARTY_LABEL.test(joined) && colXs.length > 1) {
            titlePrimaryParty = joined;
            continue;
          }
          if (
            !PARTY_LABEL.test(joined) &&
            headerCandidateGlyphs.length === 0 &&
            titleOffice === null &&
            colXs.length > 1
          ) {
            titleOffice = joined;
            continue;
          }
          // Single-candidate contest: distinguish office heading from party and candidate name.
          if (
            colXs.length === 1 &&
            !PARTY_LABEL.test(joined) &&
            headerCandidateGlyphs.length === 0
          ) {
            if (
              titleOffice === null &&
              currentOffice !== null &&
              joined.toLowerCase() === currentOffice.toLowerCase()
            ) {
              titleOffice = joined;
              continue;
            }
          }
        }
        headerCandidateGlyphs.push(...l);
      }

      const startsNew =
        active === null ||
        titleDistrict !== null ||
        titlePrimaryParty !== null ||
        titleOffice !== null ||
        active.headers.length !== colXs.length;

      if (startsNew) {
        flushActive();
        const office = titleOffice ?? currentOffice ?? 'Unknown Office';
        // For single-candidate contests where preLines had [Office, District, Party, First, Last],
        // keep any leading office text before PARTY_LABEL cleanly out of candidate name.
        let filteredGlyphs = headerCandidateGlyphs;
        let resolvedOffice = office;
        if (colXs.length === 1 && titleOffice === null && filteredGlyphs.length >= 2) {
          const partyIdx = filteredGlyphs.findIndex((g) => PARTY_LABEL.test(g.text));
          if (partyIdx > 0) {
            const before = filteredGlyphs.slice(0, partyIdx);
            const nonDist = before.filter((g) => !DISTRICT_LINE.test(g.text));
            if (nonDist.length > 0) {
              resolvedOffice = nonDist.map((g) => g.text).join(' ');
            }
            const dist = before.find((g) => DISTRICT_LINE.test(g.text));
            if (dist !== undefined && titleDistrict === null) titleDistrict = dist.text;
            filteredGlyphs = filteredGlyphs.slice(partyIdx);
          }
        }
        const headers = buildColumnHeaders(filteredGlyphs, colXs, titlePrimaryParty);
        const primaryParty = isPrimary
          ? (titlePrimaryParty ??
            (headers.length > 0 &&
            headers.every((h) => h.party !== null && h.party === headers[0]?.party)
              ? (headers[0]?.party ?? null)
              : null))
          : null;
        active = {
          office: resolvedOffice,
          district: titleDistrict,
          primaryParty,
          headers,
          counties: new Set(),
          colSums: Array.from({ length: colXs.length }, () => 0),
          totals: null,
        };
      }

      for (const { row } of seg.rows) {
        if (active === null || row.values.length !== active.headers.length) continue;
        if (row.isTotal) {
          active.totals = row.values.map((v) => v.votes);
          flushActive();
        } else {
          active.counties.add(row.label);
          for (let i = 0; i < row.values.length; i += 1) {
            active.colSums[i] = (active.colSums[i] ?? 0) + (row.values[i]?.votes ?? 0);
          }
        }
      }
    }
  }
  flushActive();

  const sorted = sortTallies(tallies);
  if (sorted.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'no certified contests were parsed from the KY PDF');
  }
  return { official, tallies: sorted };
}

function yearsToScan(today: string): readonly number[] {
  const currentYear = Number(today.slice(0, 4));
  const years = new Set<number>(KY_YEARS);
  if (Number.isInteger(currentYear) && currentYear >= 2020 && currentYear <= 2050) {
    years.add(currentYear);
  }
  return [...years].sort((a, b) => a - b);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'KY',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'Official',
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const dates = new Set<string>();
    for (const year of yearsToScan(ctx.today)) {
      const page = await fetchPage(ctx, SOURCE, kyYearPageUrl(year));
      if (page === null) continue;
      for (const date of parseKyYearPageLinks(decodeText(page.bytes), page.finalUrl, year).keys()) {
        dates.add(date);
      }
    }
    return dates.size === 0 ? null : [...dates].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const year = Number(date.slice(0, 4));
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
    const page = await fetchPage(ctx, SOURCE, kyYearPageUrl(year));
    if (page === null) return null;
    const files = parseKyYearPageLinks(decodeText(page.bytes), page.finalUrl, year);
    const url = files.get(date);
    if (url === undefined) {
      throw new ResultsFetchError(SOURCE_ID, 'no_certification_pdf_for_date');
    }
    const fileName = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? `${date}.pdf`);
    return downloadExport(ctx, SOURCE, { date, url, fileName, previous });
  },

  async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return (await parseKyPdf(raw)).tallies;
  },

  async certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return (await parseKyPdf(raw)).official;
  },
};
