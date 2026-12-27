// District of Columbia certified results (`dc-boe-certified-results`): the DC Board of Elections
// results portal lists every election via `/electionResults/getElectionResultsId` and serves each
// election's metadata (`ElectionResultsTypeName`, `CsvLink`, `WriteInCandidateFileName`, `IsRCV`,
// `RCVPublishedDisplayNames`) via `/electionResults/getElectionInfo/<UrlText>`. Each certified CSV
// holds precinct-level first-choice vote rows across federal, citywide, ward, State Board of
// Education, and ANC contests. For elections with write-in winners, ranked-choice voting (RCV),
// or recount notices, the reader also reads `/Downloads/Reports/<WriteInCandidateFileName>`,
// `/RCV/GetContestStats/<slug>?displayName=<Certified...>` plus each contest's `DetailedReportUrl`,
// and Board recount notices so the final RCV `Winner(s)` line, certified write-in winners, and
// recount ties beat the first-round CSV count.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  fetchPage,
  sortTallies,
} from './read.ts';
import { ExportSidecarSchema, downloadExport, exportKey, storedFileName } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'dc-boe-certified-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const DC_HOST = 'https://electionresults.dcboe.org';
export const DC_ELECTIONS_URL = `${DC_HOST}/electionResults/getElectionResultsId`;
export const DC_RECOUNT_NOTICES_URL = 'https://dcboe.org/about-us/notices-agendas-and-minutes';
export const DC_CERTIFIED_LABEL = 'Certified Results';
const HISTORY_FROM = '2018-01-01';

/**
 * Certified elections with a documented post-recount tie awaiting a published draw by lot, where
 * the certified first-count CSV still shows the pre-recount leader. Cleared automatically if a
 * recount notice publishes the lot winner.
 */
const KNOWN_RECOUNT_TIES: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({
  '2026-11-03': new Set(['7E02']),
});

export const DC_CSV_COLUMNS: readonly string[] = [
  'ElectionDate',
  'ElectionName',
  'ContestNumber',
  'ContestName',
  'PrecinctNumber',
  'WardNumber',
  'Candidate',
  'Party',
  'Votes',
];

const DcElectionListEntrySchema = z.object({
  ElectionResultsId: z.number().int(),
  ElectionName: z.string().nullable().optional(),
  ElectionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/u),
  UrlText: z.string().min(1),
});

const DcElectionInfoSchema = z.object({
  ElectionName: z.string().nullable().optional(),
  ElectionDate: z.string().nullable().optional(),
  ElectionResultsTypeName: z.string().nullable().optional(),
  CsvLink: z.string().nullable().optional(),
  WriteInCandidateFileName: z.string().nullable().optional(),
  IsRCV: z.boolean().nullable().optional(),
  RCVPublishedDisplayNames: z
    .union([z.array(z.string()), z.string()])
    .nullable()
    .optional(),
  LastUpdated: z.string().nullable().optional(),
});

const DcRcvContestStatEntrySchema = z.looseObject({
  ContestName: z.string().nullable().optional(),
  contestName: z.string().nullable().optional(),
  Title: z.string().nullable().optional(),
  Name: z.string().nullable().optional(),
  ContestNumber: z.union([z.number().int(), z.string()]).nullable().optional(),
  DetailedReportUrl: z.string().nullable().optional(),
  detailedReportUrl: z.string().nullable().optional(),
  NumberOfRounds: z.number().int().nullable().optional(),
  Rounds: z.number().int().nullable().optional(),
  Winners: z
    .union([z.array(z.string()), z.string()])
    .nullable()
    .optional(),
  Winner: z.string().nullable().optional(),
});

const DcBundleRcvContestSchema = z.object({
  contestName: z.string().min(1),
  detailedReportUrl: z.string().nullable().optional(),
  reportText: z.string().nullable().optional(),
  reportPdfBase64: z.string().nullable().optional(),
  rounds: z.number().int().nullable().optional(),
  winnerLine: z.string().nullable().optional(),
});

const DcResultsBundleSchema = z.object({
  version: z.literal(1),
  csvText: z.string().min(1),
  resultsType: z.string().nullable().optional(),
  isRcv: z.boolean().optional(),
  writeInText: z.string().nullable().optional(),
  writeInPdfBase64: z.string().nullable().optional(),
  rcvContests: z.array(DcBundleRcvContestSchema).optional(),
  recountHtml: z.string().nullable().optional(),
});

export type DcResultsBundle = z.infer<typeof DcResultsBundleSchema>;

export type DcElection = {
  readonly id: number;
  readonly date: string;
  readonly urlText: string;
  readonly name: string | null;
};

export type DcElectionInfo = {
  readonly csvUrl: string | null;
  readonly resultsType: string | null;
  readonly writeInUrl: string | null;
  readonly isRcv: boolean;
  readonly rcvDisplayNames: readonly string[];
  readonly rcvCertifiedDisplayName: string | null;
};

export type DcRcvContestStat = {
  readonly contestName: string;
  readonly contestNumber: number | null;
  readonly detailedReportUrl: string | null;
  readonly rounds: number | null;
  readonly winnerLine: string | null;
};

export type DcRcvReportResult = {
  readonly winners: readonly string[];
  readonly rawWinnerLine: string | null;
  readonly rounds: number | null;
};

export type DcWriteInOutcome = {
  readonly smd: string | null;
  readonly contestName: string;
  readonly candidateName: string;
  readonly votes: number | null;
  readonly qualified: boolean;
};

export type DcRecountDisposition = {
  readonly smd: string | null;
  readonly contestText: string;
  readonly status: 'tied' | 'resolved';
  readonly winnerLine: string | null;
};

/** The metadata endpoint for one DCBOE election slug (`2026-General-Election`). */
export function dcElectionInfoUrl(urlText: string): string {
  return `${DC_HOST}/electionResults/getElectionInfo/${encodeURIComponent(urlText)}`;
}

/** The official write-in results PDF URL built from `WriteInCandidateFileName`. */
export function dcWriteInReportUrl(fileName: string): string {
  const cleaned = cleanCell(fileName);
  try {
    return new URL(cleaned, `${DC_HOST}/Downloads/Reports/`).toString();
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the write-in file name is not a valid URL');
  }
}

/** The RCV contest stats endpoint for one election slug and certified display name. */
export function dcRcvContestStatsUrl(urlText: string, displayName: string): string {
  return `${DC_HOST}/RCV/GetContestStats/${encodeURIComponent(urlText)}?displayName=${encodeURIComponent(displayName)}`;
}

/** Parses `/electionResults/getElectionResultsId` into elections from 2018 onward. */
export function parseDcElectionList(raw: Uint8Array): readonly DcElection[] {
  let json: unknown;
  try {
    json = JSON.parse(decodeText(raw)) as unknown;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the election listing is not valid JSON');
  }
  const parsed = z.array(DcElectionListEntrySchema).safeParse(json);
  if (!parsed.success) {
    throw new ResultsFormatError(SOURCE_ID, 'the election listing has an unknown layout');
  }
  const byDate = new Map<string, DcElection>();
  for (const entry of parsed.data) {
    const date = entry.ElectionDate.slice(0, 10);
    if (date < HISTORY_FROM || byDate.has(date)) continue;
    byDate.set(date, {
      id: entry.ElectionResultsId,
      date,
      urlText: entry.UrlText.trim(),
      name: cleanCell(entry.ElectionName ?? undefined) || null,
    });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function parseRcvDisplayNames(raw: string | readonly string[] | null | undefined): string[] {
  if (raw === null || raw === undefined) return [];
  const items: readonly string[] = typeof raw === 'string' ? [raw] : raw;
  return items.map((entry) => cleanCell(entry)).filter((entry) => entry !== '');
}

/** Parses `/electionResults/getElectionInfo/<slug>` for CSV, write-in, and RCV metadata. */
export function parseDcElectionInfo(raw: Uint8Array): DcElectionInfo {
  let json: unknown;
  try {
    json = JSON.parse(decodeText(raw)) as unknown;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the election metadata is not valid JSON');
  }
  const parsed = DcElectionInfoSchema.safeParse(json);
  if (!parsed.success) {
    throw new ResultsFormatError(SOURCE_ID, 'the election metadata has an unknown layout');
  }
  const rawLink = cleanCell(parsed.data.CsvLink ?? undefined);
  let csvUrl: string | null = null;
  if (rawLink !== '') {
    try {
      csvUrl = new URL(rawLink, DC_HOST).toString();
    } catch {
      throw new ResultsFormatError(SOURCE_ID, 'the election CSV link is not a valid URL');
    }
  }
  const rawWriteIn = cleanCell(parsed.data.WriteInCandidateFileName ?? undefined);
  const writeInUrl = rawWriteIn !== '' ? dcWriteInReportUrl(rawWriteIn) : null;
  const rcvDisplayNames = parseRcvDisplayNames(parsed.data.RCVPublishedDisplayNames);
  const certifiedNames = rcvDisplayNames.filter((name) => /^Certified\b/iu.test(name));
  const rcvCertifiedDisplayName = certifiedNames.at(-1) ?? null;
  return {
    csvUrl,
    resultsType: cleanCell(parsed.data.ElectionResultsTypeName ?? undefined) || null,
    writeInUrl,
    isRcv: parsed.data.IsRCV === true,
    rcvDisplayNames,
    rcvCertifiedDisplayName,
  };
}

/** Parses `/RCV/GetContestStats/<slug>?displayName=...` into per-contest RCV stats and report URLs. */
export function parseDcRcvContestStats(raw: Uint8Array | string): readonly DcRcvContestStat[] {
  const text = typeof raw === 'string' ? raw : decodeText(raw);
  let json: unknown;
  try {
    json = JSON.parse(text) as unknown;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the RCV contest stats payload is not valid JSON');
  }
  let list: unknown;
  if (Array.isArray(json)) {
    list = json;
  } else if (json !== null && typeof json === 'object') {
    const obj = json as Record<string, unknown>;
    list = obj['Contests'] ?? obj['contests'] ?? obj['Data'] ?? obj['data'] ?? obj['Results'];
  }
  const parsed = z.array(DcRcvContestStatEntrySchema).safeParse(list);
  if (!parsed.success) {
    throw new ResultsFormatError(SOURCE_ID, 'the RCV contest stats payload has an unknown layout');
  }
  const out: DcRcvContestStat[] = [];
  for (const item of parsed.data) {
    const contestName = cleanCell(
      item.ContestName ?? item.contestName ?? item.Title ?? item.Name ?? undefined,
    ).replace(/\s+/gu, ' ');
    if (contestName === '') continue;
    const rawReport = cleanCell(item.DetailedReportUrl ?? item.detailedReportUrl ?? undefined);
    let detailedReportUrl: string | null = null;
    if (rawReport !== '') {
      try {
        detailedReportUrl = new URL(rawReport, DC_HOST).toString();
      } catch {
        detailedReportUrl = null;
      }
    }
    let contestNumber: number | null = null;
    if (typeof item.ContestNumber === 'number') {
      contestNumber = item.ContestNumber;
    } else if (
      typeof item.ContestNumber === 'string' &&
      /^-?\d+$/u.test(item.ContestNumber.trim())
    ) {
      contestNumber = Number(item.ContestNumber.trim());
    }
    const rawWinners = item.Winners ?? item.Winner ?? null;
    const winnerLine = Array.isArray(rawWinners)
      ? rawWinners
          .map((w) => cleanCell(w))
          .filter((w) => w !== '')
          .join(' | ') || null
      : cleanCell(rawWinners ?? undefined) || null;
    out.push({
      contestName,
      contestNumber,
      detailedReportUrl,
      rounds: item.NumberOfRounds ?? item.Rounds ?? null,
      winnerLine,
    });
  }
  return out;
}

/** Party codes that prefix contest names in DC primaries and candidate names in DC generals. */
const PARTY_PREFIX = /^(DEM|REP|STG|LIB|IND|GRN)\s+(.+)$/u;
const PRIMARY_ELECTION = /\bprimary\b/iu;
const NONPARTISAN_CODES: ReadonlySet<string> = new Set(['NPN', 'NON', 'NOP']);
const SMD_CODE = /\b([1-8](?:\/[1-8])?[A-Z]\d{2})\b/iu;
const ANC_CONTEST =
  /\b(?:advisory\s+neighborhood\s+commission(?:er)?|anc|single\s+member\s+district|smd)\b/iu;

/** Extracts a normalized ANC Single Member District code (`5E02`, `7E02`, `6/8F01`) from text, or null. */
export function extractDcSmd(text: string): string | null {
  const match = SMD_CODE.exec(text);
  return match?.[1] ? match[1].toUpperCase() : null;
}

/** Strips a leading party prefix from a candidate name when it matches the row's party code. */
export function dcCandidateName(rawName: string, partyCode: string | null): string {
  const trimmed = cleanCell(rawName);
  if (partyCode === null) return trimmed;
  const prefix = `${partyCode} `;
  return trimmed.startsWith(prefix) ? trimmed.slice(prefix.length).trim() : trimmed;
}

function normaliseCompare(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/^(?:DEM|REP|STG|LIB|IND|GRN)\s+/iu, '')
    .toLowerCase();
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/**
 * Matches an RCV `Winner(s)` line against the contest's known candidate names WITHOUT splitting on
 * commas (preserving suffixes such as `, Jr.` and `, III`).
 */
export function matchDcWinnerLine(
  winnerLine: string,
  knownCandidates: readonly string[],
): readonly string[] {
  const cleanedLine = cleanCell(winnerLine)
    .replace(/^winner(?:\(s\)|s)?\s*[:\t|-]?\s*/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleanedLine === '' || knownCandidates.length === 0) return [];
  const normLine = normaliseCompare(cleanedLine);
  // First check exact whole-line match so names with commas (`John Smith, Jr.`) match immediately.
  for (const candidate of knownCandidates) {
    if (normaliseCompare(candidate) === normLine) {
      return [candidate];
    }
  }
  // Multi-winner or embellished winner lines: scan longest candidate name first using whole-token
  // boundaries, never splitting the winner line on commas.
  const sorted = [...knownCandidates].sort(
    (a, b) => normaliseCompare(b).length - normaliseCompare(a).length,
  );
  let remaining = normLine;
  const matched: string[] = [];
  for (const candidate of sorted) {
    const normCand = normaliseCompare(candidate);
    if (normCand === '') continue;
    const rx = new RegExp(
      `(?:^|[^\\p{L}\\p{N}])${escapeRegExp(normCand)}(?:$|[^\\p{L}\\p{N}])`,
      'u',
    );
    const hit = rx.exec(remaining);
    if (hit !== null) {
      matched.push(candidate);
      const start = hit.index;
      const end = start + hit[0].length;
      remaining = `${remaining.slice(0, start)} ${remaining.slice(end)}`;
    }
  }
  return matched;
}

// --- PDF text extraction (shared by write-in PDF and PDF RCV detailed reports) -------------------

type RawPdfItem = { readonly x: number; readonly y: number; readonly width: number; raw: string };

const PDF_RUN_GAP = 0.5;

function joinPdfLine(items: readonly RawPdfItem[]): string {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const runs: RawPdfItem[] = [];
  for (const item of sorted) {
    const last = runs.at(-1);
    if (last !== undefined && Math.abs(item.x - (last.x + last.width)) <= PDF_RUN_GAP) {
      runs[runs.length - 1] = {
        ...last,
        width: item.x + item.width - last.x,
        raw: last.raw + item.raw,
      };
    } else {
      runs.push({ ...item });
    }
  }
  return runs
    .map((run) => run.raw.replace(/\s+/gu, ' ').trim())
    .filter((segment) => segment !== '')
    .join(' ');
}

async function extractPdfLines(raw: Uint8Array): Promise<readonly string[]> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the DC report is not a readable PDF');
  }
  const allLines: string[] = [];
  for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
    const content = await (await doc.getPage(pageNum)).getTextContent();
    const items: RawPdfItem[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (item.str.trim() === '' || typeof x !== 'number' || typeof y !== 'number') continue;
      items.push({ x, y, width: item.width, raw: item.str });
    }
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const grouped: RawPdfItem[][] = [];
    for (const item of items) {
      const line = grouped.at(-1);
      const top = line?.[0];
      if (line !== undefined && top !== undefined && Math.abs(top.y - item.y) <= 2.5) {
        line.push(item);
      } else {
        grouped.push([item]);
      }
    }
    for (const line of grouped) {
      const joined = joinPdfLine(line);
      if (joined !== '') allLines.push(joined);
    }
  }
  return allLines;
}

function isPdfBytes(raw: Uint8Array): boolean {
  return (
    raw.length >= 4 && raw[0] === 0x25 && raw[1] === 0x50 && raw[2] === 0x44 && raw[3] === 0x46
  );
}

// --- Official Write-In Results parser ------------------------------------------------------------

const GREATEST_VOTES_PHRASE =
  /received\s+the\s+greatest\s+number\s+of\s+votes\s+for\s+this\s+contest/iu;
const DID_NOT_QUALIFY_PHRASE =
  /\bdid\s+not\s+qualify\b|\bnot\s+qualif(?:y|ied)\b|\bdisqualified\b/iu;
const WRITEIN_ROW_START =
  /^(?:(?:ADVISORY\s+NEIGHBORHOOD\s+COMMISSION(?:ER)?|ANC|SINGLE\s+MEMBER\s+DISTRICT|SMD)\b|[1-8](?:\/[1-8])?[A-Z]\d{2}\b|(?:WARD\s+(?:\d|ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT)|AT-LARGE|MAYOR|DELEGATE|ATTORNEY\s+GENERAL|CHAIRMAN)\b)/iu;
const WRITEIN_BOILERPLATE =
  /^(?:DISTRICT\s+OF\s+COLUMBIA\s+BOARD\s+OF\s+ELECTIONS|OFFICIAL\s+WRITE[- ]?IN\s+RESULTS|GENERAL\s+ELECTION|NOVEMBER\s+\d{1,2},\s+\d{4}|CONTEST\s+NAME\b|PAGE\s+\d+)/iu;
const TRAILING_VOTE_COUNT = /\b(\d{1,6})\s+votes?\b/iu;

function cleanWriteInCandidateName(raw: string): string {
  return raw
    .replace(
      /^(?:(?:ADVISORY\s+NEIGHBORHOOD\s+COMMISSION(?:ER)?|ANC|SINGLE\s+MEMBER\s+DISTRICT|SMD)[\s:-]*)+/iu,
      '',
    )
    .replace(/^[1-8](?:\/[1-8])?[A-Z]\d{2}\b[\s:–—-]*/iu, '')
    .replace(/^(?:write[- ]?in(?:\s+winner|\s+candidate)?)\s*[:–—-]\s*/iu, '')
    .replace(/\s*\(\s*write[- ]?in\s*\)\s*$/iu, '')
    .replace(/\s*\(\s*\d{1,6}\s*(?:votes?)?\s*\)\s*$/iu, '')
    .replace(/\s+\d{1,6}\s+votes?\s*$/iu, '')
    .replace(/\s+\d{1,6}\s*$/u, '')
    .replace(/^[\s:–—-]+|[\s:–—,-]+$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Parses the text of DCBOE's Official Write-In Results report (joining multi-line wrapped rows).
 * Accepts a winner ONLY when the row states `received the greatest number of votes for this
 * contest` and does NOT continue with `did not qualify`.
 */
export function parseDcWriteInText(text: string): readonly DcWriteInOutcome[] {
  const rawLines = text
    .split(/\r?\n/u)
    .map((line) => cleanCell(line).replace(/\s+/gu, ' '))
    .filter((line) => line !== '' && !WRITEIN_BOILERPLATE.test(line));

  // Join wrapped rows (the official write-in PDF breaks one row across 2-3 lines).
  const blocks: string[] = [];
  for (const line of rawLines) {
    if (WRITEIN_ROW_START.test(line) || blocks.length === 0) {
      blocks.push(line);
    } else {
      blocks[blocks.length - 1] = `${blocks[blocks.length - 1] ?? ''} ${line}`;
    }
  }

  const outcomes: DcWriteInOutcome[] = [];
  for (const block of blocks) {
    const match = GREATEST_VOTES_PHRASE.exec(block);
    if (match === null) continue;
    const smd = extractDcSmd(block);
    const qualified = !DID_NOT_QUALIFY_PHRASE.test(block);
    const beforePhrase = block.slice(0, match.index).trim();
    const afterPhrase = block.slice(match.index + match[0].length);
    const votesMatch =
      TRAILING_VOTE_COUNT.exec(beforePhrase) ?? TRAILING_VOTE_COUNT.exec(afterPhrase);
    let votes: number | null = votesMatch?.[1] ? Number(votesMatch[1]) : null;
    if (votes === null) {
      const bareCount = /\s(\d{1,6})$/u.exec(beforePhrase);
      if (bareCount?.[1]) votes = Number(bareCount[1]);
    }

    let contestName = smd !== null ? `ANC - ${smd}` : '';
    let candidateSegment = beforePhrase;
    if (smd !== null) {
      const smdPos = beforePhrase.toUpperCase().indexOf(smd);
      if (smdPos >= 0) {
        contestName = beforePhrase.slice(0, smdPos + smd.length).trim() || `ANC - ${smd}`;
        candidateSegment = beforePhrase.slice(smdPos + smd.length);
      }
    } else if (beforePhrase.includes(' - ')) {
      const parts = beforePhrase.split(' - ');
      contestName = parts.slice(0, -1).join(' - ').trim();
      candidateSegment = parts.at(-1) ?? '';
    } else if (beforePhrase.includes(':')) {
      const colonIdx = beforePhrase.indexOf(':');
      contestName = beforePhrase.slice(0, colonIdx).trim();
      candidateSegment = beforePhrase.slice(colonIdx + 1);
    }

    // Handle repeated name form: `ANC - 1A04 Jane Smith Jane Smith received the greatest...`
    const candidateName = cleanWriteInCandidateName(candidateSegment);
    if (candidateName === '') continue;
    const words = candidateName.split(' ');
    const half = words.length / 2;
    const dedupedName =
      words.length >= 2 &&
      words.length % 2 === 0 &&
      words.slice(0, half).join(' ').toLowerCase() === words.slice(half).join(' ').toLowerCase()
        ? words.slice(0, half).join(' ')
        : candidateName;

    outcomes.push({
      smd,
      contestName: contestName || (smd !== null ? `ANC - ${smd}` : ''),
      candidateName: dedupedName,
      votes,
      qualified,
    });
  }
  return outcomes;
}

/** Extracts and parses DCBOE's Official Write-In Results PDF bytes. */
export async function parseDcWriteInPdf(raw: Uint8Array): Promise<readonly DcWriteInOutcome[]> {
  if (isPdfBytes(raw)) {
    const lines = await extractPdfLines(raw);
    return parseDcWriteInText(lines.join('\n'));
  }
  return parseDcWriteInText(decodeText(raw));
}

// --- RCV Detailed Report parser ------------------------------------------------------------------

const WINNER_LINE_RE = /^Winner(?:\(s\)|s)?\s*[:\t|-]\s*(.+)$/iu;
const WINNER_LABEL_ONLY_RE = /^Winner(?:\(s\)|s)?\s*:?$/iu;
const ROUND_NUMBER_RE = /\bRound\s+(\d{1,2})\b/giu;

function extractWinnerFromLines(lines: readonly string[]): {
  readonly rawWinnerLine: string | null;
  readonly rounds: number | null;
} {
  let rawWinnerLine: string | null = null;
  let maxRound = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = cleanCell(lines[i]).replace(/\s+/gu, ' ');
    if (line === '') continue;
    for (const m of line.matchAll(ROUND_NUMBER_RE)) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n > maxRound) maxRound = n;
    }
    if (rawWinnerLine === null) {
      const direct = WINNER_LINE_RE.exec(line);
      if (direct?.[1]) {
        rawWinnerLine = direct[1].trim();
      } else if (WINNER_LABEL_ONLY_RE.test(line)) {
        const next = cleanCell(lines[i + 1]).replace(/\s+/gu, ' ');
        if (next !== '') rawWinnerLine = next;
      }
    }
  }
  return { rawWinnerLine, rounds: maxRound > 0 ? maxRound : null };
}

function extractWinnerFromHtml(html: string): {
  readonly rawWinnerLine: string | null;
  readonly rounds: number | null;
} {
  const $ = load(html);
  const lines: string[] = [];
  $('tr').each((_, tr) => {
    const cells = $(tr)
      .children('th,td')
      .toArray()
      .map((cell) => cleanCell($(cell).text()).replace(/\s+/gu, ' '))
      .filter((text) => text !== '');
    if (cells.length >= 2 && WINNER_LABEL_ONLY_RE.test(cells[0] ?? '')) {
      lines.push(`Winner(s): ${cells.slice(1).join(' ')}`);
    } else if (cells.length > 0) {
      lines.push(cells.join(' '));
    }
  });
  const bodyLines = $('body')
    .text()
    .split(/\r?\n/u)
    .map((line) => cleanCell(line).replace(/\s+/gu, ' '))
    .filter((line) => line !== '');
  return extractWinnerFromLines([...lines, ...bodyLines]);
}

function extractWinnerFromJson(text: string): {
  readonly rawWinnerLine: string | null;
  readonly rounds: number | null;
} | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;
  const winnersRaw =
    obj['Winner(s)'] ?? obj['Winners'] ?? obj['winners'] ?? obj['Winner'] ?? obj['winner'];
  let rawWinnerLine: string | null = null;
  if (Array.isArray(winnersRaw)) {
    rawWinnerLine =
      winnersRaw
        .map((item) => (typeof item === 'string' ? cleanCell(item) : ''))
        .filter((item) => item !== '')
        .join(' | ') || null;
  } else if (typeof winnersRaw === 'string') {
    rawWinnerLine = cleanCell(winnersRaw) || null;
  }
  const roundsRaw = obj['Rounds'] ?? obj['rounds'] ?? obj['NumberOfRounds'];
  const rounds = Array.isArray(roundsRaw)
    ? roundsRaw.length
    : typeof roundsRaw === 'number' && Number.isInteger(roundsRaw)
      ? roundsRaw
      : null;
  return { rawWinnerLine, rounds };
}

/**
 * Parses one DCBOE RCV Detailed Report (PDF, HTML, JSON, or plain text) and matches the
 * `Winner(s)` line against `knownCandidates` without splitting on commas.
 */
export async function parseDcRcvDetailedReport(
  raw: Uint8Array | string,
  knownCandidates: readonly string[],
): Promise<DcRcvReportResult> {
  let extracted: { readonly rawWinnerLine: string | null; readonly rounds: number | null };
  if (typeof raw !== 'string' && isPdfBytes(raw)) {
    const lines = await extractPdfLines(raw);
    extracted = extractWinnerFromLines(lines);
  } else {
    const text = typeof raw === 'string' ? raw : decodeText(raw);
    const trimmed = text.trimStart();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      extracted = extractWinnerFromJson(trimmed) ?? extractWinnerFromLines(text.split(/\r?\n/u));
    } else if (trimmed.startsWith('<') || /<\/(?:table|tr|td|div|p|html)>/iu.test(trimmed)) {
      extracted = extractWinnerFromHtml(text);
    } else {
      extracted = extractWinnerFromLines(text.split(/\r?\n/u));
    }
  }
  const winners =
    extracted.rawWinnerLine !== null
      ? matchDcWinnerLine(extracted.rawWinnerLine, knownCandidates)
      : [];
  return {
    winners,
    rawWinnerLine: extracted.rawWinnerLine,
    rounds: extracted.rounds,
  };
}

// --- Recount Notices parser ----------------------------------------------------------------------

const RECOUNT_TIE_SIGNAL =
  /\b(?:tie(?:d)?\s+(?:after|following)\s+(?:a\s+)?recount|recount\b.*\btie(?:d)?|decided\s+by\s+lot|draw(?:ing)?\s+(?:of\s+)?lots?|recount\s+(?:pending|in\s+progress|ordered))\b/iu;
const RECOUNT_RESOLVED_SIGNAL =
  /\b(?:(?:recount|draw|lot)\s+winner|winner\s+(?:by|of\s+the)\s+(?:lot|draw|recount)|declared\s+(?:the\s+)?winner)\s*[:–—-]?\s*([^\n.;]+)/iu;

/**
 * Parses DCBOE Notices, Agendas and Minutes HTML or plain text for recount ties / draws by lot
 * (such as the December 21 meeting for tied ANC seat `7E02`).
 */
export function parseDcRecountNotices(htmlOrText: string): readonly DcRecountDisposition[] {
  const blocks: string[] = [];
  if (/<\/(?:p|li|tr|div|td|h\d|article)>/iu.test(htmlOrText)) {
    const $ = load(htmlOrText);
    $('tr, li, p, article, .notice, .agenda-item').each((_, el) => {
      const text = cleanCell($(el).text()).replace(/\s+/gu, ' ');
      if (text !== '') blocks.push(text);
    });
  } else {
    for (const line of htmlOrText.split(/\r?\n/u)) {
      const text = cleanCell(line).replace(/\s+/gu, ' ');
      if (text !== '') blocks.push(text);
    }
  }

  const byKey = new Map<string, DcRecountDisposition>();
  for (const block of blocks) {
    const smd = extractDcSmd(block);
    const resolvedMatch = RECOUNT_RESOLVED_SIGNAL.exec(block);
    if (resolvedMatch?.[1] && (smd !== null || /\brecount\b|\blot\b|\bdraw\b/iu.test(block))) {
      const key = smd ?? normaliseCompare(block);
      byKey.set(key, {
        smd,
        contestText: block,
        status: 'resolved',
        winnerLine: resolvedMatch[1].trim(),
      });
      continue;
    }
    if (RECOUNT_TIE_SIGNAL.test(block) && smd !== null) {
      const existing = byKey.get(smd);
      if (existing?.status !== 'resolved') {
        byKey.set(smd, {
          smd,
          contestText: block,
          status: 'tied',
          winnerLine: null,
        });
      }
    }
  }
  return [...byKey.values()];
}

// --- Core CSV parser + Supplement merger ---------------------------------------------------------

/** Parses one DCBOE certified summary CSV into aggregated contest tallies across precincts. */
export function parseDcCsv(text: string): readonly ContestTally[] {
  let records: string[][];
  try {
    records = parseCsv(text, {
      delimiter: ',',
      relax_column_count: false,
      skip_empty_lines: true,
    });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a well-formed CSV file');
  }
  const [header, ...body] = records;
  if (
    header === undefined ||
    header.length !== DC_CSV_COLUMNS.length ||
    header.some((col, i) => cleanCell(col) !== DC_CSV_COLUMNS[i])
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'the export has a header the reader does not know');
  }
  const contests = new Map<string, ContestAccumulator>();
  for (const row of body) {
    const electionName = cleanCell(row[1]);
    const contestNumber = countCell(SOURCE_ID, row[2]);
    if (contestNumber === null) {
      throw new ResultsFormatError(SOURCE_ID, 'a row has no contest number');
    }
    // Negative contest numbers are turnout metadata (REGISTERED VOTERS, BALLOTS CAST).
    if (contestNumber < 0) continue;
    const contestName = cleanCell(row[3]).replace(/\s+/gu, ' ');
    if (contestName === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no contest');
    }
    const rawCandidate = cleanCell(row[6]);
    const rawParty = cleanCell(row[7]);
    const votes = countCell(SOURCE_ID, row[8]) ?? 0;
    const isPrimary = PRIMARY_ELECTION.test(electionName);
    const partyMatch = isPrimary ? PARTY_PREFIX.exec(contestName) : null;
    const contestParty = partyMatch?.[1] ?? null;
    const key = `${String(contestNumber)}\u0000${contestName}`;
    let contest = contests.get(key);
    if (contest === undefined) {
      contest = new ContestAccumulator(contestName, {
        districtText: null,
        partyText: contestParty,
        electionLabel: electionName || null,
      });
      contests.set(key, contest);
    }
    const candidateParty =
      rawParty === '' || NONPARTISAN_CODES.has(rawParty.toUpperCase()) ? null : rawParty;
    const choice = dcCandidateName(rawCandidate, candidateParty);
    contest.add({
      choice,
      namedWriteIn: null,
      partyText: candidateParty,
      votes,
      place: null,
      magnitude: null,
    });
  }
  return sortTallies([...contests.values()].map((contest) => contest.tally(SOURCE_ID, null)));
}

export type DcSupplementInputs = {
  readonly date?: string | undefined;
  readonly isRcv?: boolean | undefined;
  readonly writeInOutcomes?: readonly DcWriteInOutcome[] | undefined;
  readonly rcvResults?: ReadonlyMap<string, DcRcvReportResult> | undefined;
  readonly recountDispositions?: readonly DcRecountDisposition[] | undefined;
};

function contestLookupKey(contestName: string): string {
  return extractDcSmd(contestName) ?? normaliseCompare(contestName);
}

/**
 * Applies DCBOE official write-in winners, RCV final-round `Winner(s)` outcomes, and recount tie
 * holds on top of first-choice CSV tallies.
 *
 * Precedence:
 * 1. Recount notices (ties hold the seat; resolved draws set the certified winner).
 * 2. RCV `Winner(s)` line beats the first-round count; if an RCV contest needed more than one
 *    round (`leader <= 50%`) and no RCV winner report is available, holds the winner.
 * 3. Certified write-in winners populate seats with no ballot candidate (while disqualified
 *    write-in leaders leave the seat open).
 */
export function applyDcSupplements(
  tallies: readonly ContestTally[],
  supplements: DcSupplementInputs,
): readonly ContestTally[] {
  const writeInsByKey = new Map<string, DcWriteInOutcome>();
  for (const outcome of supplements.writeInOutcomes ?? []) {
    const key = outcome.smd ?? normaliseCompare(outcome.contestName);
    if (key !== '') writeInsByKey.set(key, outcome);
  }

  const rcvByKey = new Map<string, DcRcvReportResult>();
  for (const [contestName, result] of supplements.rcvResults ?? []) {
    rcvByKey.set(contestLookupKey(contestName), result);
    rcvByKey.set(normaliseCompare(contestName), result);
  }

  const recountByKey = new Map<string, DcRecountDisposition>();
  for (const disposition of supplements.recountDispositions ?? []) {
    const key = disposition.smd ?? normaliseCompare(disposition.contestText);
    if (key !== '') recountByKey.set(key, disposition);
  }

  const knownTies =
    supplements.date !== undefined ? (KNOWN_RECOUNT_TIES[supplements.date] ?? null) : null;

  return sortTallies(
    tallies.map((tally): ContestTally => {
      const smd = extractDcSmd(tally.contestName);
      const normName = normaliseCompare(tally.contestName);
      const key = smd ?? normName;

      // 1. Recount notices and documented recount ties take highest precedence.
      const recount = recountByKey.get(key) ?? recountByKey.get(normName);
      if (recount !== undefined) {
        if (recount.status === 'tied') {
          return {
            ...tally,
            candidates: tally.candidates.map((c) => ({ ...c, isWinner: false })),
            holdWinner: true,
          };
        }
        if (recount.winnerLine !== null) {
          const matched = matchDcWinnerLine(
            recount.winnerLine,
            tally.candidates.map((c) => c.name),
          );
          if (matched.length > 0) {
            const winSet = new Set(matched);
            return {
              ...tally,
              candidates: tally.candidates.map((c) => ({ ...c, isWinner: winSet.has(c.name) })),
              certifiedWinners: matched,
            };
          }
        }
      } else if (smd !== null && knownTies?.has(smd) === true) {
        return {
          ...tally,
          candidates: tally.candidates.map((c) => ({ ...c, isWinner: false })),
          holdWinner: true,
        };
      }

      // 2. Official write-in winners (seats with no ballot candidate or write-in winner).
      const writeIn = writeInsByKey.get(key) ?? writeInsByKey.get(normName);
      if (writeIn !== undefined && tally.candidates.length === 0) {
        if (!writeIn.qualified) {
          // Disqualified write-in leader: leave the seat open with no candidate/winner.
          return tally;
        }
        const winnerVotes = writeIn.votes ?? tally.writeInTotal;
        const remainingWriteIn =
          writeIn.votes !== null ? Math.max(0, tally.writeInTotal - writeIn.votes) : 0;
        return {
          ...tally,
          candidates: [
            {
              name: writeIn.candidateName,
              partyText: null,
              votes: winnerVotes,
              writeIn: true,
              isWinner: true,
            },
          ],
          writeInTotal: remainingWriteIn,
          certifiedWinners: [writeIn.candidateName],
        };
      }

      // 3. RCV final-round Winner(s) line beats the first-round count.
      const rcv = rcvByKey.get(key) ?? rcvByKey.get(normName);
      if (rcv !== undefined && rcv.winners.length > 0) {
        const winSet = new Set(rcv.winners);
        return {
          ...tally,
          candidates: tally.candidates.map((c) => ({ ...c, isWinner: winSet.has(c.name) })),
          certifiedWinners: rcv.winners,
        };
      }

      // RCV on_failure: if an election uses RCV (or an RCV contest report had no resolved winner)
      // and a multi-candidate single-seat contest had no first-round majority (>50%), publish the
      // first-round votes without a winner rather than naming a round-1 plurality leader.
      if ((supplements.isRcv === true || rcv !== undefined) && tally.candidates.length >= 3) {
        const total = tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;
        const lead = tally.candidates.reduce((max, c) => Math.max(max, c.votes), 0);
        if (total <= 0 || lead * 2 <= total) {
          return {
            ...tally,
            candidates: tally.candidates.map((c) => ({ ...c, isWinner: false })),
            holdWinner: true,
          };
        }
      }

      return tally;
    }),
  );
}

/**
 * Returns the sorted ANC Single Member District codes that ended with no ballot candidate and no
 * qualifying write-in winner (open seats to feed `vacantOffices` in `stages/derive/holders.ts`).
 */
export function dcOpenAncSmds(tallies: readonly ContestTally[]): readonly string[] {
  const open = new Set<string>();
  for (const tally of tallies) {
    if (!ANC_CONTEST.test(tally.contestName)) continue;
    const smd = extractDcSmd(tally.contestName);
    if (smd === null) continue;
    if (tally.candidates.length === 0) {
      open.add(smd);
    }
  }
  return [...open].sort();
}

/** Parses a DC results bundle JSON (CSV + write-in + RCV detailed reports + recount notices). */
export async function parseDcBundle(
  bundle: DcResultsBundle,
  date: string,
): Promise<readonly ContestTally[]> {
  const baseTallies = parseDcCsv(bundle.csvText);
  const byKey = new Map<string, ContestTally>();
  for (const tally of baseTallies) {
    byKey.set(contestLookupKey(tally.contestName), tally);
    byKey.set(normaliseCompare(tally.contestName), tally);
  }

  let writeInOutcomes: readonly DcWriteInOutcome[] = [];
  if (bundle.writeInPdfBase64) {
    const pdfBytes = new Uint8Array(Buffer.from(bundle.writeInPdfBase64, 'base64'));
    writeInOutcomes = await parseDcWriteInPdf(pdfBytes);
  } else if (bundle.writeInText) {
    writeInOutcomes = parseDcWriteInText(bundle.writeInText);
  }

  const rcvResults = new Map<string, DcRcvReportResult>();
  for (const entry of bundle.rcvContests ?? []) {
    const matchedTally =
      byKey.get(contestLookupKey(entry.contestName)) ??
      byKey.get(normaliseCompare(entry.contestName));
    const knownCandidates = matchedTally?.candidates.map((c) => c.name) ?? [];
    if (entry.reportPdfBase64) {
      const pdfBytes = new Uint8Array(Buffer.from(entry.reportPdfBase64, 'base64'));
      rcvResults.set(entry.contestName, await parseDcRcvDetailedReport(pdfBytes, knownCandidates));
    } else if (entry.reportText) {
      rcvResults.set(
        entry.contestName,
        await parseDcRcvDetailedReport(entry.reportText, knownCandidates),
      );
    } else if (entry.winnerLine) {
      rcvResults.set(entry.contestName, {
        winners: matchDcWinnerLine(entry.winnerLine, knownCandidates),
        rawWinnerLine: entry.winnerLine,
        rounds: entry.rounds ?? null,
      });
    } else {
      rcvResults.set(entry.contestName, {
        winners: [],
        rawWinnerLine: null,
        rounds: entry.rounds ?? null,
      });
    }
  }

  const recountDispositions = bundle.recountHtml ? parseDcRecountNotices(bundle.recountHtml) : [];
  return applyDcSupplements(baseTallies, {
    date,
    isRcv: bundle.isRcv === true,
    writeInOutcomes,
    rcvResults,
    recountDispositions,
  });
}

const electionsByRun = new WeakMap<RunContext, Promise<readonly DcElection[] | null>>();

function runElections(ctx: RunContext): Promise<readonly DcElection[] | null> {
  let promise = electionsByRun.get(ctx);
  if (promise === undefined) {
    promise = fetchPage(ctx, SOURCE, DC_ELECTIONS_URL).then((page) =>
      page === null ? null : parseDcElectionList(page.bytes),
    );
    electionsByRun.set(ctx, promise);
  }
  return promise;
}

async function fetchOptionalPage(
  ctx: RunContext,
  url: string,
): Promise<{ readonly bytes: Uint8Array; readonly finalUrl: string } | null> {
  try {
    return await fetchPage(ctx, SOURCE, url);
  } catch (error) {
    if (error instanceof ResultsFetchError) {
      ctx.log.warn('results_export.dc_supplement_failed', {
        state: 'DC',
        source: SOURCE_ID,
        error: error.reason,
      });
      return null;
    }
    throw error;
  }
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'DC',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: DC_CERTIFIED_LABEL,
  parserVersion: 3,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    try {
      const elections = await runElections(ctx);
      return elections === null ? null : elections.map((entry) => entry.date);
    } catch (error) {
      if (!(error instanceof ResultsFetchError)) throw error;
      ctx.log.warn('results_export.listing_failed', {
        state: 'DC',
        source: SOURCE_ID,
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
    const elections = await runElections(ctx);
    const election = elections?.find((entry) => entry.date === date);
    if (election === undefined) return null;
    const infoPage = await fetchPage(ctx, SOURCE, dcElectionInfoUrl(election.urlText));
    if (infoPage === null) return null;
    const info = parseDcElectionInfo(infoPage.bytes);
    if (info.csvUrl === null) return null;

    const needsBundle = info.writeInUrl !== null || info.isRcv;
    if (!needsBundle) {
      const fileName = decodeURIComponent(
        new URL(info.csvUrl).pathname.split('/').at(-1) ?? `${election.urlText}.csv`,
      );
      return downloadExport(ctx, SOURCE, {
        date,
        url: info.csvUrl,
        fileName,
        previous,
      });
    }

    const csvPage = await fetchPage(ctx, SOURCE, info.csvUrl);
    if (csvPage === null) return null;
    const csvText = decodeText(csvPage.bytes);

    let writeInText: string | null = null;
    let writeInPdfBase64: string | null = null;
    if (info.writeInUrl !== null) {
      const writeInPage = await fetchOptionalPage(ctx, info.writeInUrl);
      if (writeInPage !== null) {
        if (isPdfBytes(writeInPage.bytes)) {
          writeInPdfBase64 = Buffer.from(writeInPage.bytes).toString('base64');
        } else {
          writeInText = decodeText(writeInPage.bytes);
        }
      }
    }

    const rcvContests: DcResultsBundle['rcvContests'] = [];
    if (info.isRcv && info.rcvCertifiedDisplayName !== null) {
      const statsUrl = dcRcvContestStatsUrl(election.urlText, info.rcvCertifiedDisplayName);
      const statsPage = await fetchOptionalPage(ctx, statsUrl);
      if (statsPage !== null) {
        let stats: readonly DcRcvContestStat[] = [];
        try {
          stats = parseDcRcvContestStats(statsPage.bytes);
        } catch {
          stats = [];
        }
        for (const stat of stats) {
          let reportText: string | null = null;
          let reportPdfBase64: string | null = null;
          if (stat.detailedReportUrl !== null) {
            const reportPage = await fetchOptionalPage(ctx, stat.detailedReportUrl);
            if (reportPage !== null) {
              if (isPdfBytes(reportPage.bytes)) {
                reportPdfBase64 = Buffer.from(reportPage.bytes).toString('base64');
              } else {
                reportText = decodeText(reportPage.bytes);
              }
            }
          }
          rcvContests.push({
            contestName: stat.contestName,
            detailedReportUrl: stat.detailedReportUrl,
            reportText,
            reportPdfBase64,
            rounds: stat.rounds,
            winnerLine: stat.winnerLine,
          });
        }
      }
    }

    const recountPage = await fetchOptionalPage(ctx, DC_RECOUNT_NOTICES_URL);
    const recountHtml = recountPage === null ? null : decodeText(recountPage.bytes);

    const bundle: DcResultsBundle = {
      version: 1,
      csvText,
      resultsType: info.resultsType,
      isRcv: info.isRcv,
      writeInText,
      writeInPdfBase64,
      rcvContests,
      recountHtml,
    };
    const bytes = new TextEncoder().encode(JSON.stringify(bundle));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (previous !== null && previous.sha256 === sha256 && previous.url === info.csvUrl) {
      return null;
    }
    const key = exportKey(SOURCE, date, ctx.today, storedFileName(`${election.urlText}.json`));
    const written = await ctx.bucket.putBytes(key, bytes, 'application/json');
    const fetchedAt = ctx.now.toISOString();
    await ctx.bucket.putJson(
      `${key}.json`,
      {
        url: info.csvUrl,
        fetched_at: fetchedAt,
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );
    return {
      date,
      objectKey: key,
      url: info.csvUrl,
      sha256: written.sha256,
      etag: null,
      lastModified: null,
      fetchedAt,
    };
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    const text = decodeText(raw);
    const trimmed = text.trimStart();
    if (trimmed.startsWith('{')) {
      let json: unknown;
      try {
        json = JSON.parse(trimmed) as unknown;
      } catch {
        throw new ResultsFormatError(SOURCE_ID, 'the DC results bundle is not valid JSON');
      }
      const parsed = DcResultsBundleSchema.safeParse(json);
      if (!parsed.success) {
        throw new ResultsFormatError(SOURCE_ID, 'the DC results bundle has an unknown layout');
      }
      return parseDcBundle(parsed.data, date);
    }
    return applyDcSupplements(parseDcCsv(text), { date });
  },

  certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    if (/Certified_Results\.csv$/iu.test(stored.url)) {
      return Promise.resolve(true);
    }
    if (raw.byteLength > 0) {
      const text = decodeText(raw).trimStart();
      if (text.startsWith('{')) {
        try {
          const parsed = DcResultsBundleSchema.safeParse(JSON.parse(text));
          if (parsed.success && parsed.data.resultsType === DC_CERTIFIED_LABEL) {
            return Promise.resolve(true);
          }
        } catch {
          return Promise.resolve(false);
        }
      }
    }
    return Promise.resolve(false);
  },
};

export const dcResults: StateResultsSource = SOURCE;
