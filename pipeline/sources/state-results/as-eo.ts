// American Samoa Election Office 2026 Midterm Election official results PDF parsers:
// - House of Representatives (`American_Samoa_2026_Midterm_Election_Results.pdf`, 17 districts,
//   20 elected members marked `ELECTED`)
// - Delegate to the U.S. Congress (`territorial_summary_delegate_to_congress.pdf`, 1 winner)
//
// Published on `https://www.aselectionoffice.gov/2026-election-results` with linked Google Drive
// PDF exports. Extracts only contest names, candidate names, vote counts, vote share percentages,
// and election status; zero contact details are read or retained.
import { getDocumentProxy } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import { downloadExport } from './store.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['as-eo'] as const;

export const AS_EO_RESULTS_PAGE_URL = 'https://www.aselectionoffice.gov/2026-election-results';
export const AS_EO_HOUSE_2026_PDF_URL =
  'https://drive.google.com/uc?export=download&id=11xv31UVxjX4z__MLK6RnCxThMiToQVDU';
export const AS_EO_DELEGATE_2026_PDF_URL =
  'https://drive.google.com/uc?export=download&id=1p36clDJ1IO8jYBD_nM_b3xdED5xz3mdi';

export type AsHouseCandidateResult = {
  readonly name: string;
  readonly votes: number;
  readonly sharePercent: number;
  readonly elected: boolean;
};

export type AsHouseDistrictResult = {
  readonly districtNumber: number;
  readonly districtName: string;
  readonly totalVotes: number;
  readonly seats: number;
  readonly candidates: readonly AsHouseCandidateResult[];
};

export type AsDelegateCandidateResult = {
  readonly name: string;
  readonly votes: number;
  readonly sharePercent: number | null;
  readonly elected: boolean;
};

export type AsDelegateResult = {
  readonly contestName: string;
  readonly totalVotes: number;
  readonly candidates: readonly AsDelegateCandidateResult[];
};

const DISTRICT_HEADER_RE =
  /^District\s+No\.?\s*(\d+)\s*[–—-]\s*(.+?)\s+Total\s+Votes:\s*([\d,]+)$/iu;
const CANDIDATE_LINE_RE = /^(.+?)\s+([\d,]+)\s+(\d+(?:\.\d+)?)%\s+(ELECTED|[—–-]+)$/iu;
const TOTAL_ROW_RE = /^Total\s+([\d,\s]+)$/iu;
const PERCENT_ROW_RE = /^Percent\s+([\d.%\s]+)$/iu;

function cleanLine(raw: string): string {
  return raw
    .replace(/\u00a0/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function parseVotes(raw: string): number {
  return Number(raw.replace(/,/gu, ''));
}

/**
 * Parses extracted text from the American Samoa House of Representatives official results PDF
 * (one district block per table, `ELECTED` status column marking winners).
 */
export function parseAsHouseResultsText(text: string): readonly AsHouseDistrictResult[] {
  const lines = text
    .split(/\r?\n/u)
    .map(cleanLine)
    .filter((l) => l !== '');

  const districts: {
    districtNumber: number;
    districtName: string;
    totalVotes: number;
    candidates: AsHouseCandidateResult[];
  }[] = [];

  let current: (typeof districts)[number] | null = null;

  for (const line of lines) {
    const header = DISTRICT_HEADER_RE.exec(line);
    if (header?.[1] !== undefined && header[2] !== undefined && header[3] !== undefined) {
      const districtNumber = Number(header[1]);
      const totalVotes = parseVotes(header[3]);
      if (Number.isSafeInteger(districtNumber) && Number.isSafeInteger(totalVotes)) {
        current = {
          districtNumber,
          districtName: cleanLine(header[2]),
          totalVotes,
          candidates: [],
        };
        districts.push(current);
      }
      continue;
    }

    if (current === null) continue;
    if (/^CANDIDATE\s+VOTES\s+SHARE\s+STATUS$/iu.test(line)) continue;
    if (/^Source:/iu.test(line)) continue;

    const cand = CANDIDATE_LINE_RE.exec(line);
    if (
      cand?.[1] !== undefined &&
      cand[2] !== undefined &&
      cand[3] !== undefined &&
      cand[4] !== undefined
    ) {
      const name = cleanLine(cand[1]);
      const votes = parseVotes(cand[2]);
      const sharePercent = Number(cand[3]);
      const elected = cand[4].toUpperCase() === 'ELECTED';
      if (name !== '' && Number.isSafeInteger(votes) && Number.isFinite(sharePercent)) {
        current.candidates.push({ name, votes, sharePercent, elected });
      }
    }
  }

  return districts.map((d) => ({
    ...d,
    seats: d.candidates.filter((c) => c.elected).length,
  }));
}

/**
 * Parses extracted text (line-grouped or column-aware) from the American Samoa Delegate to the
 * U.S. Congress territorial summary PDF.
 */
export function parseAsDelegateResultsText(
  text: string,
  candidateNames: readonly string[],
): AsDelegateResult | null {
  if (candidateNames.length === 0) return null;
  const lines = text
    .split(/\r?\n/u)
    .map(cleanLine)
    .filter((l) => l !== '');

  let totals: number[] | null = null;
  let percents: number[] | null = null;

  for (const line of lines) {
    const totalMatch = TOTAL_ROW_RE.exec(line);
    if (totalMatch?.[1] !== undefined) {
      const nums = totalMatch[1]
        .trim()
        .split(/\s+/u)
        .map(parseVotes)
        .filter((n) => Number.isSafeInteger(n));
      if (nums.length === candidateNames.length + 1) {
        totals = nums;
      }
      continue;
    }
    const pctMatch = PERCENT_ROW_RE.exec(line);
    if (pctMatch?.[1] !== undefined) {
      const vals = pctMatch[1]
        .trim()
        .split(/\s+/u)
        .map((token) => Number(token.replace(/%$/u, '')))
        .filter((n) => Number.isFinite(n));
      if (vals.length === candidateNames.length + 1) {
        percents = vals;
      }
    }
  }

  if (totals === null) return null;
  const candidateTotals = totals.slice(0, candidateNames.length);
  const totalVotes = totals[candidateNames.length] ?? 0;
  const sum = candidateTotals.reduce((acc, n) => acc + n, 0);
  if (totalVotes <= 0 || sum !== totalVotes) return null;

  const maxVotes = Math.max(...candidateTotals);
  const maxCount = candidateTotals.filter((v) => v === maxVotes).length;

  const candidates: AsDelegateCandidateResult[] = candidateNames.map((name, idx) => {
    const votes = candidateTotals[idx] ?? 0;
    const sharePercent = percents !== null ? (percents[idx] ?? null) : null;
    return {
      name: cleanLine(name),
      votes,
      sharePercent,
      elected: maxCount === 1 && votes === maxVotes,
    };
  });

  candidates.sort((a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  return {
    contestName: 'Delegate to the U.S. Congress',
    totalVotes,
    candidates,
  };
}

type RawPdfItem = { readonly x: number; readonly y: number; readonly str: string };

/**
 * Extracts layout-ordered text lines from an American Samoa Election Office PDF byte buffer using
 * `unpdf`, and reconstructs multi-line table column headers for the Delegate summary PDF.
 */
export async function extractAsPdfLines(raw: Uint8Array): Promise<readonly string[]> {
  const doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  const lines: string[] = [];
  for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
    const content = await (await doc.getPage(pageNum)).getTextContent();
    const items: RawPdfItem[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (item.str.trim() === '' || typeof x !== 'number' || typeof y !== 'number') continue;
      items.push({ x, y, str: item.str });
    }
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const grouped: RawPdfItem[][] = [];
    for (const item of items) {
      const row = grouped.at(-1);
      const anchor = row?.[0];
      if (row !== undefined && anchor !== undefined && Math.abs(anchor.y - item.y) <= 2.5) {
        row.push(item);
      } else {
        grouped.push([item]);
      }
    }
    for (const row of grouped) {
      row.sort((a, b) => a.x - b.x);
      const line = cleanLine(row.map((r) => r.str).join(' '));
      if (line !== '') lines.push(line);
    }
  }
  return lines;
}

/**
 * Parses the American Samoa Delegate summary PDF directly from bytes by clustering header tokens
 * by x-coordinate above the first precinct row, then reading the `Total` and `Percent` rows.
 */
export async function parseAsDelegateResultsPdf(raw: Uint8Array): Promise<AsDelegateResult | null> {
  const doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  if (doc.numPages === 0) return null;
  const content = await (await doc.getPage(1)).getTextContent();
  const items: RawPdfItem[] = [];
  for (const item of content.items) {
    if (!('str' in item)) continue;
    const x: unknown = item.transform[4];
    const y: unknown = item.transform[5];
    if (item.str.trim() === '' || typeof x !== 'number' || typeof y !== 'number') continue;
    items.push({ x, y, str: cleanLine(item.str) });
  }

  const titleAnchor = items.find((it) =>
    /Delegate\s+to\s+the\s+U\.?S\.?\s+Congress/iu.test(it.str),
  );
  const boothAnchor = items.find((it) => /Individual\s+Polling\s+Booth/iu.test(it.str));
  const firstDataRow = items.find((it) => /^Central\s+Office|^Dist\s*#1/iu.test(it.str));
  const totalHeader = items.find(
    (it) =>
      it.str === 'Total' &&
      boothAnchor !== undefined &&
      firstDataRow !== undefined &&
      it.y <= boothAnchor.y + 30 &&
      it.y > firstDataRow.y + 2,
  );
  if (boothAnchor === undefined || firstDataRow === undefined || totalHeader === undefined) {
    return null;
  }

  const maxHeaderY =
    titleAnchor !== undefined && titleAnchor.y > boothAnchor.y
      ? titleAnchor.y - 5
      : boothAnchor.y + 35;

  const headerTokens = items
    .filter(
      (it) =>
        it.y <= maxHeaderY &&
        it.y > firstDataRow.y + 2 &&
        it.x > boothAnchor.x + 80 &&
        it.x < totalHeader.x - 10,
    )
    .sort((a, b) => a.x - b.x || b.y - a.y);

  // Cluster header tokens into candidate columns by horizontal proximity.
  const columns: RawPdfItem[][] = [];
  for (const token of headerTokens) {
    const prev = columns.at(-1);
    const prevMaxX = prev === undefined ? -Infinity : Math.max(...prev.map((p) => p.x));
    if (prev !== undefined && token.x - prevMaxX <= 28) {
      prev.push(token);
    } else {
      columns.push([token]);
    }
  }

  const candidateNames = columns
    .map((col) =>
      cleanLine(
        [...col]
          .sort((a, b) => b.y - a.y || a.x - b.x)
          .map((t) => t.str)
          .join(' '),
      ),
    )
    .filter((name) => name !== '');

  const lines = await extractAsPdfLines(raw);
  return parseAsDelegateResultsText(lines.join('\n'), candidateNames);
}

/** Parses the American Samoa House results PDF directly from bytes. */
export async function parseAsHouseResultsPdf(
  raw: Uint8Array,
): Promise<readonly AsHouseDistrictResult[]> {
  const lines = await extractAsPdfLines(raw);
  return parseAsHouseResultsText(lines.join('\n'));
}

const AS_EO_DATES = ['2026-11-03'] as const;
const MAX_AS_PDF_BYTES = 20_000_000;

function asHouseDistrictsToTallies(
  districts: readonly AsHouseDistrictResult[],
): readonly ContestTally[] {
  return districts.map((district) => ({
    contestName: `House of Representatives District ${String(district.districtNumber)} - ${district.districtName}`,
    jurisdictionText: null,
    districtText: `District ${String(district.districtNumber)}`,
    partyText: null,
    electionLabel: '2026 General Election',
    magnitude: district.seats,
    candidates: district.candidates.map((cand) => ({
      name: cand.name,
      partyText: null,
      votes: cand.votes,
      writeIn: false,
      isWinner: cand.elected,
    })),
    writeInTotal: 0,
  }));
}

function asDelegateToTallies(result: AsDelegateResult | null): readonly ContestTally[] {
  if (result === null || result.candidates.length === 0) return [];
  return [
    {
      contestName: result.contestName,
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: 1,
      candidates: result.candidates.map((cand) => ({
        name: cand.name,
        partyText: null,
        votes: cand.votes,
        writeIn: false,
        isWinner: cand.elected,
      })),
      writeInTotal: 0,
    },
  ];
}

/** Registered American Samoa Election Office results source (`as-eo`). */
export const asEoResults: StateResultsSource = {
  id: 'as-eo',
  state: 'AS',
  status: 'export',
  resolver: 'inventory',
  severalPerDate: true,
  certifiedLabel: 'Official',
  parserVersion: 1,

  expectedExportUrls(date: string): readonly string[] {
    if (date !== '2026-11-03') return [];
    return [AS_EO_HOUSE_2026_PDF_URL, AS_EO_DELEGATE_2026_PDF_URL];
  },

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(AS_EO_DATES);
  },

  async fetchDate(ctx: RunContext, date: string): Promise<StoredExport | null> {
    if (date !== '2026-11-03') return null;
    const targets = [
      { url: AS_EO_HOUSE_2026_PDF_URL, fileName: 'as-house-2026.pdf' },
      { url: AS_EO_DELEGATE_2026_PDF_URL, fileName: 'as-delegate-2026.pdf' },
    ];
    let lastStored: StoredExport | null = null;
    for (const target of targets) {
      const stored = await downloadExport(ctx, asEoResults, {
        date,
        url: target.url,
        fileName: target.fileName,
        previous: null,
        maxBytes: MAX_AS_PDF_BYTES,
      });
      if (stored !== null) lastStored = stored;
    }
    return lastStored;
  },

  async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    const house = await parseAsHouseResultsPdf(raw);
    if (house.length > 0) return asHouseDistrictsToTallies(house);
    const delegate = await parseAsDelegateResultsPdf(raw);
    return asDelegateToTallies(delegate);
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    if (stored.objectKey.includes('delegate') || stored.url === AS_EO_DELEGATE_2026_PDF_URL) {
      return asDelegateToTallies(await parseAsDelegateResultsPdf(raw));
    }
    const house = await parseAsHouseResultsPdf(raw);
    if (house.length > 0) return asHouseDistrictsToTallies(house);
    return asDelegateToTallies(await parseAsDelegateResultsPdf(raw));
  },
};
