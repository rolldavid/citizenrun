// Official county Board of Elections certified results readers for Oswego, Schoharie, and Seneca
// counties in New York (`ny-oswego-results`, `ny-schoharie-results`, `ny-seneca-results`).
//
// Each county is read exclusively from its own Board of Elections website and stored under its
// own county Board of Elections publisher:
// - Oswego County: Election Book PDFs (`Summary --` pages with 4-column letter legends and
//   `GRAND TOTAL` rows, reconciled against `WHOLE NUMBER`), linked from `elections.php`.
// - Schoharie County: `Contest Overview Data` official HTML reports (and certified PDFs),
//   linked from `election_results.php`.
// - Seneca County: `Contest Overview Data` official PDFs (e.g. 2026) and embedded official HTML
//   reports (e.g. 2025), linked from `/165/Election-Results` and its election subpages.
//
// Every parser strictly rejects unofficial, preliminary, election-night, and draft files,
// verifies vote-total arithmetic, preserves Vote-For magnitudes and unexpired/vacancy labels,
// and fuses New York multi-party lines per candidate.
import { novemberElectionDay } from '@citizenrun/rules';
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import { evaluateCanvassCertification, parseCountyCanvassPdf } from './county-canvass-pdf.ts';
import {
  ContestAccumulator,
  cleanCell,
  decodeText,
  fetchPage,
  parseSeatCountFromTitle,
  sortTallies,
} from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

export const OSWEGO_SOURCE_ID = 'ny-oswego-results' as const;
export const SCHOHARIE_SOURCE_ID = 'ny-schoharie-results' as const;
export const SENECA_SOURCE_ID = 'ny-seneca-results' as const;

export const SOURCE_IDS = [OSWEGO_SOURCE_ID, SCHOHARIE_SOURCE_ID, SENECA_SOURCE_ID] as const;

export const OSWEGO_RESULTS_INDEX_URL =
  'https://www.oswegocountyny.gov/government/board_of_elections/elections.php';
export const SCHOHARIE_RESULTS_INDEX_URL =
  'https://www.schohariecounty-ny.gov/departments/board_of_elections/election_results.php';
export const SENECA_RESULTS_INDEX_URL = 'https://www.senecacountyny.gov/165/Election-Results';

const OSWEGO_HOSTS: ReadonlySet<string> = new Set(['www.oswegocountyny.gov', 'cms3.revize.com']);
const SCHOHARIE_HOST = 'www.schohariecounty-ny.gov';
const SENECA_HOST = 'www.senecacountyny.gov';

const OSWEGO_COUNTY = 'Oswego County';
const SCHOHARIE_COUNTY = 'Schoharie County';
const SENECA_COUNTY = 'Seneca County';

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-

const UNOFFICIAL_RE = /\b(?:unofficial|preliminary|election\s+night|draft)\b/iu;
const OFFICIAL_RE = /\b(?:official|certified)\b/iu;
const BALLOT_QUESTION_RE =
  /\b(?:proposals?|propositions?|amendments?|referendums?|ballot\s+(?:questions?|measures?))\b/iu;

const PARTY_CODE_MAP: Readonly<Record<string, string | null>> = {
  DEM: 'DEM',
  DEMOCRATIC: 'DEM',
  D: 'DEM',
  REP: 'REP',
  REPUBLICAN: 'REP',
  R: 'REP',
  CON: 'CON',
  CONSERVATIVE: 'CON',
  C: 'CON',
  WFP: 'WFP',
  WOR: 'WFP',
  'WORKING FAMILIES': 'WFP',
  IND: 'IND',
  INDEPENDENT: 'IND',
  LIB: 'LIB',
  LIBERTARIAN: 'LIB',
  GRN: 'GRN',
  GREEN: 'GRN',
};
const MAJOR_PARTIES: ReadonlySet<string> = new Set(['DEM', 'REP']);

function isPdfBytes(raw: Uint8Array): boolean {
  return raw.length >= PDF_MAGIC.length && PDF_MAGIC.every((b, i) => raw[i] === b);
}

function normalizeParty(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const key = raw.replace(/[().]/gu, '').replace(/\s+/gu, ' ').trim().toUpperCase();
  if (key === '') return null;
  return PARTY_CODE_MAP[key] ?? null;
}

type FusionRow = {
  readonly name: string;
  votes: number;
  readonly partyVotes: Map<string, number>;
  readonly partyOrder: string[];
};

function mergeFusionCandidate(
  map: Map<string, FusionRow>,
  name: string,
  party: string | null,
  votes: number,
): void {
  const key = name.toLowerCase();
  let entry = map.get(key);
  if (entry === undefined) {
    entry = { name, votes: 0, partyVotes: new Map(), partyOrder: [] };
    map.set(key, entry);
  }
  entry.votes += votes;
  if (party !== null) {
    if (!entry.partyVotes.has(party)) entry.partyOrder.push(party);
    entry.partyVotes.set(party, (entry.partyVotes.get(party) ?? 0) + votes);
  }
}

function pickFusionParty(entry: FusionRow): string | null {
  if (entry.partyOrder.length === 0) return null;
  const majors = entry.partyOrder.filter((p) => MAJOR_PARTIES.has(p));
  const pool = majors.length > 0 ? majors : entry.partyOrder;
  let best = pool[0] ?? null;
  let bestVotes = best === null ? -1 : (entry.partyVotes.get(best) ?? 0);
  for (const p of pool.slice(1)) {
    const v = entry.partyVotes.get(p) ?? 0;
    if (v > bestVotes) {
      best = p;
      bestVotes = v;
    }
  }
  return best;
}

/** Converts an ALL-CAPS candidate name to clean title case while preserving initials and suffixes. */
export function formatNyCandidateName(raw: string): string {
  const collapsed = cleanCell(raw).replace(/\s*\/\s*/gu, ' / ');
  if (collapsed === '') return '';
  if (/[a-z]/u.test(collapsed)) return collapsed;
  return collapsed
    .toLowerCase()
    .replace(
      /(^|[\s\-/'(.])([a-z])/gu,
      (_m, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`,
    )
    .replace(/\bMc([a-z])/gu, (_m, ch: string) => `Mc${ch.toUpperCase()}`)
    .replace(/\b(Ii|Iii|Iv|Jr|Sr)\b/gu, (token) => {
      const upper = token.toUpperCase();
      if (upper === 'II' || upper === 'III' || upper === 'IV') return upper;
      return `${upper[0] ?? ''}${upper.slice(1).toLowerCase()}`;
    });
}

function parseIntegerVotes(raw: string): number | null {
  const cleaned = raw.trim().replaceAll(',', '');
  if (!/^\d{1,10}$/u.test(cleaned)) return null;
  return Number(cleaned);
}

function extractYearFromText(text: string): number | null {
  const match = /\b(20\d{2})\b/u.exec(text);
  if (match?.[1] === undefined) return null;
  const year = Number(match[1]);
  return year >= 2018 && year <= 2050 ? year : null;
}

// ---------------------------------------------------------------------------
// Index-page link extractors (one per county Board of Elections host)
// ---------------------------------------------------------------------------

/**
 * Extracts certified General Election PDF links from Oswego County's Board of Elections results
 * page (`elections.php`), keyed by ISO election date. Rejects unofficial/preliminary files,
 * primaries, and non-PDF spreadsheets.
 */
export function parseOswegoResultsLinks(
  html: string,
  pageUrl: string,
): ReadonlyMap<string, string> {
  const $ = load(html);
  const candidates = new Map<string, { readonly url: string; readonly priority: number }>();

  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || !OSWEGO_HOSTS.has(resolved.hostname.toLowerCase())) {
      return;
    }
    if (!/\.pdf$/iu.test(resolved.pathname)) return;
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    const pathText = decodeURIComponent(resolved.pathname);
    const combined = `${text} ${pathText}`;
    if (UNOFFICIAL_RE.test(combined)) return;
    if (!/\bgeneral\b/iu.test(combined) || /\bprimary\b/iu.test(combined)) return;
    if (!OFFICIAL_RE.test(combined)) return;

    const year = extractYearFromText(combined);
    if (year === null) return;

    const date = novemberElectionDay(year);
    const isBook = /\belection\s*book\b/iu.test(combined);
    const priority = isBook ? 2 : 1;
    const prev = candidates.get(date);
    if (prev === undefined || priority > prev.priority) {
      candidates.set(date, { url: resolved.toString(), priority });
    }
  });

  return new Map([...candidates.entries()].map(([date, item]) => [date, item.url]));
}

/**
 * Extracts certified General Election result links from Schoharie County's Board of Elections
 * results page (`election_results.php`), keyed by ISO election date. Prefers official HTML
 * Contest Overview Data pages over PDFs when both exist for a date.
 */
export function parseSchoharieResultsLinks(
  html: string,
  pageUrl: string,
): ReadonlyMap<string, string> {
  const $ = load(html);
  const candidates = new Map<string, { readonly url: string; readonly priority: number }>();

  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== SCHOHARIE_HOST) {
      return;
    }
    if (!/\.(?:html?|pdf)$/iu.test(resolved.pathname)) return;
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    const pathText = decodeURIComponent(resolved.pathname);
    const combined = `${text} ${pathText}`;
    if (UNOFFICIAL_RE.test(combined)) return;
    if (!/\bgeneral\b|\bGE\d{2}\b/iu.test(combined) || /\bprimary\b/iu.test(combined)) return;
    if (!OFFICIAL_RE.test(combined)) return;

    const year = extractYearFromText(combined);
    if (year === null) return;

    const date = novemberElectionDay(year);
    const isHtml = /\.html?$/iu.test(resolved.pathname);
    const isOverview = /\bcontest[\s_]+overview\b/iu.test(combined);
    const priority = (isHtml ? 2 : 0) + (isOverview ? 1 : 0);
    const prev = candidates.get(date);
    if (prev === undefined || priority > prev.priority) {
      candidates.set(date, { url: resolved.toString(), priority });
    }
  });

  return new Map([...candidates.entries()].map(([date, item]) => [date, item.url]));
}

/**
 * Extracts certified General Election result page or PDF links from Seneca County's Board of
 * Elections results index (`/165/Election-Results`), keyed by ISO election date.
 */
export function parseSenecaResultsLinks(
  html: string,
  pageUrl: string,
): ReadonlyMap<string, string> {
  const $ = load(html);
  const candidates = new Map<string, { readonly url: string; readonly priority: number }>();

  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== SENECA_HOST) return;
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    const pathText = decodeURIComponent(resolved.pathname);
    const combined = `${text} ${pathText}`;
    if (UNOFFICIAL_RE.test(combined)) return;
    if (/\b(?:primary|village|special)\b/iu.test(combined)) return;
    if (!/\bgeneral\b/iu.test(combined)) return;
    if (!OFFICIAL_RE.test(combined)) return;

    const year = extractYearFromText(combined);
    if (year === null) return;

    const date = novemberElectionDay(year);
    const isDoc = /\/documentcenter\/view\//iu.test(resolved.pathname);
    const isOverview = /\bcontest[- _]+overview\b/iu.test(combined);
    const priority = (isOverview ? 4 : 0) + (isDoc ? 1 : 2);
    const prev = candidates.get(date);
    if (prev === undefined || priority > prev.priority) {
      candidates.set(date, { url: resolved.toString(), priority });
    }
  });

  return new Map([...candidates.entries()].map(([date, item]) => [date, item.url]));
}

/**
 * Inspects a Seneca County election subpage (e.g. `/466/2026-General-Official-Election-Results`)
 * and returns the official `Contest Overview Data` PDF URL when linked, or `null` when the
 * Contest Overview report is embedded directly in the HTML page (as in 2025).
 */
export function parseSenecaSubpagePdfLink(
  html: string,
  pageUrl: string,
  year: number,
): string | null {
  const $ = load(html);
  const yearStr = String(year);
  let bestUrl: string | null = null;
  let bestPriority = -1;

  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== SENECA_HOST) return;
    if (!/\/documentcenter\/view\//iu.test(resolved.pathname)) return;
    const text = $(anchor).text().replace(/\s+/gu, ' ').trim();
    const pathText = decodeURIComponent(resolved.pathname);
    const combined = `${text} ${pathText}`;
    if (UNOFFICIAL_RE.test(combined)) return;
    if (!combined.includes(yearStr) && !combined.toUpperCase().includes(`GE${yearStr.slice(2)}`)) {
      return;
    }
    const isOverview = /\bcontest[- _]+overview\b/iu.test(combined);
    if (!isOverview) return;
    const priority = 10;
    if (priority > bestPriority) {
      bestPriority = priority;
      bestUrl = resolved.toString();
    }
  });

  return bestUrl;
}

// ---------------------------------------------------------------------------
// Contest Overview Data parser (shared by Schoharie HTML and Seneca HTML/PDF)
// ---------------------------------------------------------------------------

type PdfLineItem = {
  readonly x: number;
  readonly y: number;
  readonly text: string;
};

type PdfLine = {
  readonly y: number;
  readonly parts: PdfLineItem[];
};

async function extractPdfPageLines(
  raw: Uint8Array,
  sourceId: ResultsSourceId,
): Promise<readonly (readonly PdfLine[])[]> {
  if (!isPdfBytes(raw)) {
    throw new ResultsFormatError(sourceId, 'file is not a valid PDF document');
  }
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw));
  } catch (error) {
    throw new ResultsFormatError(
      sourceId,
      `failed to open PDF document: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const pages: PdfLine[][] = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const items: PdfLineItem[] = [];
    for (const item of tc.items) {
      if (!('str' in item)) continue;
      const text = item.str.trim();
      if (text === '') continue;
      const transform = item.transform as readonly number[];
      items.push({
        x: Math.round(transform[4] ?? 0),
        y: Math.round(transform[5] ?? 0),
        text,
      });
    }
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: PdfLine[] = [];
    for (const item of items) {
      const last = lines[lines.length - 1];
      if (last !== undefined && Math.abs(last.y - item.y) <= 2) {
        last.parts.push(item);
      } else {
        lines.push({ y: item.y, parts: [item] });
      }
    }
    for (const line of lines) {
      line.parts.sort((a, b) => a.x - b.x);
    }
    pages.push(lines);
  }
  return pages;
}

type OverviewRow = {
  readonly kind: 'heading' | 'row';
  readonly cells: readonly string[];
  readonly isAffiliation?: boolean;
};

const CONTEST_HEADING_VOTE_FOR_RE = /^(?<title>.+?)\s*\(\s*Vote\s+for\s+(?<mag>\d{1,2})\s*\)$/iu;
const CANDIDATE_PARTIES_RE = /^(?<name>.+?)\s*\((?<parties>[A-Z0-9, /&-]+)\)$/u;
const UNIT_IN_TITLE_RE =
  /(?:[-–—]\s*(?:town|village|city)\b|\b(?:town|village|city)\s+of\s+[a-z])/iu;
const LOCAL_PRECINCT_UNIT_RE = /^(?:Town\s+of\s+.+|Village(?:\s+of)?\s+.+|City\s+of\s+.+)$/iu;

function enrichContestTitleWithUnit(title: string, precinctUnit: string | null): string {
  if (precinctUnit === null || UNIT_IN_TITLE_RE.test(title)) return title;
  if (!LOCAL_PRECINCT_UNIT_RE.test(precinctUnit)) return title;
  return `${title} - ${precinctUnit}`;
}

function parseOverviewCandidate(
  label: string,
): { readonly name: string; readonly rawParties: readonly string[] } | null {
  const cleaned = cleanCell(label);
  const match = CANDIDATE_PARTIES_RE.exec(cleaned);
  if (match?.groups?.['name'] === undefined || match.groups['parties'] === undefined) {
    return null;
  }
  const name = cleanCell(match.groups['name']);
  if (name === '' || /^write[- ]?in$/iu.test(name)) return null;
  const rawParties = match.groups['parties']
    .split(',')
    .map((p) => p.trim().toUpperCase())
    .filter((p) => p !== '');
  if (rawParties.length === 0 || rawParties.some((p) => p === 'WRITE-IN')) return null;
  return { name, rawParties };
}

function parseOverviewRows(
  bannerLines: readonly string[],
  rows: readonly OverviewRow[],
  countyName: string,
  sourceId: ResultsSourceId,
  date?: string,
): { readonly official: boolean; readonly tallies: readonly ContestTally[] } {
  const banner = bannerLines.join('\n');
  if (UNOFFICIAL_RE.test(banner)) {
    throw new ResultsFormatError(sourceId, `${countyName} report banner marks results unofficial`);
  }
  if (!OFFICIAL_RE.test(banner)) {
    throw new ResultsFormatError(
      sourceId,
      `${countyName} report banner lacks an explicit Official/Certified certification mark`,
    );
  }

  const bannerYear = extractYearFromText(banner);
  if (
    date !== undefined &&
    /^\d{4}-\d{2}-\d{2}$/u.test(date) &&
    bannerYear !== null &&
    String(bannerYear) !== date.slice(0, 4)
  ) {
    throw new ResultsFormatError(
      sourceId,
      `${countyName} report year ${String(bannerYear)} does not match election date ${date}`,
    );
  }
  const electionLabel =
    bannerYear !== null
      ? `${String(bannerYear)} General Election`
      : date !== undefined
        ? `${date.slice(0, 4)} General Election`
        : 'General Election';

  type OpenContest = {
    readonly rawTitle: string;
    readonly magnitude: number;
    precinctUnit: string | null;
    readonly candidates: {
      readonly name: string;
      readonly votes: number;
      readonly rawParties: ReadonlySet<string>;
      readonly partyVotes: Map<string, number>;
      readonly partyOrder: string[];
    }[];
    writeInTotal: number;
    printedTotal: number | null;
    closed: boolean;
    ballotQuestion: boolean;
  };

  const contests: OpenContest[] = [];
  let current: OpenContest | null = null;

  for (const row of rows) {
    const c0 = cleanCell(row.cells[0] ?? '');
    if (c0 === '') continue;

    if (row.kind === 'heading' || CONTEST_HEADING_VOTE_FOR_RE.test(c0)) {
      const m = CONTEST_HEADING_VOTE_FOR_RE.exec(c0);
      const rawTitle = cleanCell(m?.groups?.['title'] ?? c0)
        .replace(/\s+/gu, ' ')
        .trim();
      const mag = m?.groups?.['mag'] !== undefined ? Number(m.groups['mag']) : 1;
      current = {
        rawTitle,
        magnitude: Number.isSafeInteger(mag) && mag >= 1 ? mag : 1,
        precinctUnit: null,
        candidates: [],
        writeInTotal: 0,
        printedTotal: null,
        closed: false,
        ballotQuestion: BALLOT_QUESTION_RE.test(rawTitle),
      };
      contests.push(current);
      continue;
    }

    if (current === null || current.closed) continue;

    const precinctMatch = /^(?<unit>.+?):\s*Precincts\s+reported:?$/iu.exec(c0);
    if (precinctMatch?.groups?.['unit'] !== undefined) {
      current.precinctUnit = cleanCell(precinctMatch.groups['unit']);
      continue;
    }

    if (/^(?:Times\s+Cast|Undervotes|Overvotes|Double\s+Votes):?$/iu.test(c0)) {
      continue;
    }

    const votes = parseIntegerVotes(row.cells[1] ?? '');
    if (votes === null) continue;

    if (/^Total$/iu.test(c0)) {
      current.printedTotal = votes;
      current.closed = true;
      continue;
    }

    if (/^(?:Yes|No)$/iu.test(c0)) {
      current.ballotQuestion = true;
      continue;
    }

    if (/^Write[- ]?in$/iu.test(c0)) {
      current.writeInTotal += votes;
      continue;
    }

    // Party-line breakdown sub-row belonging to the immediately preceding candidate.
    const lastCand = current.candidates[current.candidates.length - 1];
    const upperCode = c0.toUpperCase();
    if (
      lastCand !== undefined &&
      (row.isAffiliation === true || lastCand.rawParties.has(upperCode))
    ) {
      const normalized = normalizeParty(upperCode);
      if (normalized !== null) {
        if (!lastCand.partyVotes.has(normalized)) lastCand.partyOrder.push(normalized);
        lastCand.partyVotes.set(normalized, (lastCand.partyVotes.get(normalized) ?? 0) + votes);
      }
      continue;
    }

    const parsedCand = parseOverviewCandidate(c0);
    if (parsedCand !== null) {
      const partyVotes = new Map<string, number>();
      const partyOrder: string[] = [];
      for (const rawParty of parsedCand.rawParties) {
        const norm = normalizeParty(rawParty);
        if (norm !== null && !partyVotes.has(norm)) {
          partyOrder.push(norm);
          partyVotes.set(norm, 0);
        }
      }
      current.candidates.push({
        name: parsedCand.name,
        votes,
        rawParties: new Set(parsedCand.rawParties),
        partyVotes,
        partyOrder,
      });
    }
  }

  const tallies: ContestTally[] = [];
  for (const contest of contests) {
    if (contest.ballotQuestion) continue;
    const computedTotal =
      contest.candidates.reduce((sum, c) => sum + c.votes, 0) + contest.writeInTotal;
    if (contest.printedTotal !== null && computedTotal !== contest.printedTotal) {
      throw new ResultsFormatError(
        sourceId,
        `${countyName} contest "${contest.rawTitle}" vote sum ${String(computedTotal)} does not match printed Total ${String(contest.printedTotal)}`,
      );
    }

    const finalTitle = enrichContestTitleWithUnit(contest.rawTitle, contest.precinctUnit);
    const acc = new ContestAccumulator(finalTitle, {
      districtText: null,
      partyText: null,
      electionLabel,
    });
    for (const cand of contest.candidates) {
      const partyText = pickFusionParty({
        name: cand.name,
        votes: cand.votes,
        partyVotes: cand.partyVotes,
        partyOrder: cand.partyOrder,
      });
      acc.add({
        choice: cand.name,
        namedWriteIn: null,
        partyText,
        votes: cand.votes,
        place: countyName,
        magnitude: contest.magnitude,
      });
    }
    acc.writeInTotal += contest.writeInTotal;
    const built = acc.tally(sourceId, countyName);
    if (built.candidates.length > 0 || built.writeInTotal > 0) {
      tallies.push(built.magnitude === null ? { ...built, magnitude: contest.magnitude } : built);
    }
  }

  if (tallies.length === 0) {
    throw new ResultsFormatError(sourceId, `no certified contests parsed from ${countyName}`);
  }
  return { official: true, tallies: sortTallies(tallies) };
}

/**
 * Parses a Dominion/ClearBallot `Contest Overview Data` HTML report (used by Schoharie County
 * in 2025/2026 and embedded on Seneca County's 2025 results page).
 */
export function parseContestOverviewHtml(
  raw: Uint8Array,
  countyName: string,
  sourceId: ResultsSourceId,
  date?: string,
): { readonly official: boolean; readonly tallies: readonly ContestTally[] } {
  const html = decodeText(raw);
  const $ = load(html);
  const h2Contests = $('h2.contest');

  if (h2Contests.length > 0) {
    // Standalone Contest Overview HTML (Schoharie layout): banner table followed by h2.contest + table pairs.
    const bannerLines: string[] = [];
    const firstTable = $('body > table').first();
    firstTable.find('h1, h2, h3, td').each((_, el) => {
      if ($(el).find('h1, h2, h3').length > 0) return;
      const text = cleanCell($(el).text());
      if (text !== '') bannerLines.push(text);
    });
    const rows: OverviewRow[] = [];
    h2Contests.each((_, h2) => {
      const heading = cleanCell($(h2).text());
      if (heading !== '') {
        rows.push({ kind: 'heading', cells: [heading] });
      }
      const tbl = $(h2).nextAll('table').first();
      tbl.find('tr').each((__, tr) => {
        const tds = $(tr).children('td, th').toArray();
        const cells = tds.map((td) => cleanCell($(td).text()));
        if (cells.every((c) => c === '')) return;
        const firstTd = tds[0];
        const isAffiliation = firstTd !== undefined && $(firstTd).hasClass('affiliation');
        rows.push({ kind: 'row', cells, isAffiliation });
      });
    });
    return parseOverviewRows(bannerLines, rows, countyName, sourceId, date);
  }

  // Embedded single-table Contest Overview HTML (Seneca 2025 CivicPlus layout).
  const bannerLines: string[] = [];
  const rows: OverviewRow[] = [];
  let sawFirstContest = false;

  $('table tr').each((_, tr) => {
    const tds = $(tr).children('td, th').toArray();
    const cells = tds.map((td) => cleanCell($(td).text()));
    if (cells.every((c) => c === '')) return;
    const c0 = cells[0] ?? '';
    if (CONTEST_HEADING_VOTE_FOR_RE.test(c0)) {
      sawFirstContest = true;
      rows.push({ kind: 'heading', cells: [c0] });
      return;
    }
    if (!sawFirstContest) {
      if (c0 !== '') bannerLines.push(c0);
      return;
    }
    rows.push({ kind: 'row', cells });
  });

  if (rows.length === 0) {
    throw new ResultsFormatError(
      sourceId,
      `${countyName} HTML does not contain a Contest Overview Data report`,
    );
  }
  return parseOverviewRows(bannerLines, rows, countyName, sourceId, date);
}

/**
 * Parses a Dominion/ClearBallot `Contest Overview Data` PDF report (used by Seneca County 2026)
 * into verified `ContestTally` rows scoped to `countyName`.
 */
export async function parseContestOverviewPdf(
  raw: Uint8Array,
  countyName: string,
  sourceId: ResultsSourceId,
  date?: string,
): Promise<{ readonly official: boolean; readonly tallies: readonly ContestTally[] }> {
  const pages = await extractPdfPageLines(raw, sourceId);
  const bannerLines: string[] = [];
  const rows: OverviewRow[] = [];
  let sawFirstContest = false;

  for (const pageLines of pages) {
    for (const line of pageLines) {
      const joined = cleanCell(line.parts.map((p) => p.text).join(' '));
      if (joined === '') continue;
      if (CONTEST_HEADING_VOTE_FOR_RE.test(joined)) {
        sawFirstContest = true;
        rows.push({ kind: 'heading', cells: [joined] });
        continue;
      }
      if (!sawFirstContest) {
        bannerLines.push(joined);
        continue;
      }
      const cells = line.parts.map((p) => cleanCell(p.text));
      if (cells.length >= 2) {
        rows.push({ kind: 'row', cells });
        continue;
      }
      // Single-token fallback: split trailing vote + percent when unpdf merged spans.
      const splitMatch =
        /^(?<label>.+?)\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)(?:\s+\d{1,3}(?:\.\d+)?%)?$/u.exec(
          joined,
        );
      if (splitMatch?.groups?.['label'] !== undefined && splitMatch.groups['votes'] !== undefined) {
        rows.push({
          kind: 'row',
          cells: [cleanCell(splitMatch.groups['label']), splitMatch.groups['votes']],
        });
      } else {
        rows.push({ kind: 'row', cells: [joined] });
      }
    }
  }

  return parseOverviewRows(bannerLines, rows, countyName, sourceId, date);
}

// ---------------------------------------------------------------------------
// Oswego County Election Book PDF parser
// ---------------------------------------------------------------------------

const OSWEGO_PRINT_DATE_RE = /\b(?<m>\d{1,2})\/(?<d>\d{1,2})\/(?<y>\d{2})\b/u;
const OSWEGO_SKIP_LEGEND_RE = /^(?:BLANKS|VOIDS)$/iu;
const OSWEGO_WRITE_IN_LEGEND_RE = /^WRITE[- ]?IN(?:\s*\([^)]*\))?$/iu;
const OSWEGO_CAND_PARTY_RE = /^(?<name>.+?)\s*\((?<party>[^()]+)\)$/u;

function legendBucketForX(x: number): 0 | 1 | 2 | 3 {
  if (x < 205) return 0;
  if (x < 395) return 1;
  if (x < 585) return 2;
  return 3;
}

function isLegendKeyPosition(x: number, bucket: 0 | 1 | 2 | 3): boolean {
  if (bucket === 0) return x < 36;
  if (bucket === 1) return x >= 205 && x < 223;
  if (bucket === 2) return x >= 395 && x < 411;
  return x >= 585 && x < 599;
}

function parseUsShortDate(text: string): string | null {
  const m = OSWEGO_PRINT_DATE_RE.exec(text);
  if (
    m?.groups?.['m'] === undefined ||
    m.groups['d'] === undefined ||
    m.groups['y'] === undefined
  ) {
    return null;
  }
  const month = m.groups['m'].padStart(2, '0');
  const day = m.groups['d'].padStart(2, '0');
  const year = `20${m.groups['y']}`;
  return `${year}-${month}-${day}`;
}

/**
 * Parses an official Oswego County Board of Elections Election Book PDF using its `Summary --`
 * pages. Matches the 4-column letter legend (`A`..`Z`) to the `GRAND TOTAL` row, merges
 * multi-page `Columns Continued` contests, reconciles every contest's sum against `WHOLE NUMBER`,
 * fuses NY multi-party lines per candidate, and rejects unofficial or election-night PDFs.
 */
export async function parseOswegoElectionBook(
  raw: Uint8Array,
  date?: string,
): Promise<{ readonly official: boolean; readonly tallies: readonly ContestTally[] }> {
  const pages = await extractPdfPageLines(raw, OSWEGO_SOURCE_ID);
  if (pages.length === 0) {
    throw new ResultsFormatError(OSWEGO_SOURCE_ID, 'Oswego PDF contains no pages');
  }

  let coverText = '';
  let printDate: string | null = null;
  for (let i = 0; i < pages.length; i += 1) {
    const pageLines = pages[i] ?? [];
    const pageText = pageLines.map((l) => l.parts.map((p) => p.text).join(' ')).join('\n');
    if (UNOFFICIAL_RE.test(pageText)) {
      throw new ResultsFormatError(
        OSWEGO_SOURCE_ID,
        'Oswego Election Book rejected: file contains unofficial/preliminary/draft marker',
      );
    }
    if (i === 0) coverText = pageText;
    if (printDate === null) {
      for (const line of pageLines.slice(-3)) {
        const joined = line.parts.map((p) => p.text).join(' ');
        const parsed = parseUsShortDate(joined);
        if (parsed !== null) {
          printDate = parsed;
          break;
        }
      }
    }
  }

  const hasCoverMark =
    /oswego\s+county\s+board\s+of\s+elections/iu.test(coverText) &&
    /(?:the\s+election\s+book|official|certified)/iu.test(coverText);
  if (!hasCoverMark) {
    throw new ResultsFormatError(
      OSWEGO_SOURCE_ID,
      'Oswego PDF cover page does not identify the Oswego County Board of Elections Election Book',
    );
  }

  const coverYear = extractYearFromText(coverText);
  if (
    date !== undefined &&
    /^\d{4}-\d{2}-\d{2}$/u.test(date) &&
    coverYear !== null &&
    String(coverYear) !== date.slice(0, 4)
  ) {
    throw new ResultsFormatError(
      OSWEGO_SOURCE_ID,
      `Oswego Election Book year ${String(coverYear)} does not match election date ${date}`,
    );
  }

  const effectiveYear =
    coverYear ??
    (date !== undefined && /^\d{4}-\d{2}-\d{2}$/u.test(date) ? Number(date.slice(0, 4)) : null);
  const expectedElectionDate =
    date !== undefined && /^\d{4}-\d{2}-\d{2}$/u.test(date)
      ? date
      : effectiveYear !== null
        ? novemberElectionDay(effectiveYear)
        : null;
  // Reject election-night printouts printed on or before election day.
  if (
    printDate !== null &&
    expectedElectionDate !== null &&
    printDate <= expectedElectionDate &&
    !OFFICIAL_RE.test(coverText)
  ) {
    throw new ResultsFormatError(
      OSWEGO_SOURCE_ID,
      `Oswego Election Book print date ${printDate} is not after election day ${expectedElectionDate}`,
    );
  }

  const electionLabel =
    effectiveYear !== null ? `${String(effectiveYear)} General Election` : 'General Election';

  type OswegoContestBucket = {
    readonly title: string;
    wholeNumber: number | null;
    readonly entries: { readonly label: string; readonly votes: number }[];
  };

  const buckets = new Map<string, OswegoContestBucket>();
  const order: string[] = [];

  for (const pageLines of pages) {
    const headerIdx = pageLines.findIndex((line) =>
      line.parts.some((p) => /^Summary\s*--$/iu.test(p.text)),
    );
    if (headerIdx < 0) continue;

    const headerLine = pageLines[headerIdx];
    if (headerLine === undefined) continue;
    const title = cleanCell(
      headerLine.parts
        .filter(
          (p) =>
            !/^Summary\s*--$/iu.test(p.text) &&
            !/^Columns\s+Continued$/iu.test(p.text) &&
            !/^Rows\s+Continued$/iu.test(p.text),
        )
        .map((p) => p.text)
        .join(' '),
    );
    if (title === '') continue;

    const tableHeaderIdx = pageLines.findIndex(
      (line, idx) => idx > headerIdx && line.parts.some((p) => /^Wards\/Towns$/iu.test(p.text)),
    );
    if (tableHeaderIdx < 0) {
      throw new ResultsFormatError(
        OSWEGO_SOURCE_ID,
        `Oswego Summary page "${title}" is missing Wards/Towns table header`,
      );
    }

    // Decode the 4-column legend grid between headerIdx and tableHeaderIdx.
    const activeByBucket: (string | null)[] = [null, null, null, null];
    const legendMap = new Map<string, string[]>();
    for (const line of pageLines.slice(headerIdx + 1, tableHeaderIdx)) {
      const grouped: [PdfLineItem[], PdfLineItem[], PdfLineItem[], PdfLineItem[]] = [
        [],
        [],
        [],
        [],
      ];
      for (const part of line.parts) {
        grouped[legendBucketForX(part.x)].push(part);
      }
      for (let b = 0 as 0 | 1 | 2 | 3; b < 4; b = (b + 1) as 0 | 1 | 2 | 3) {
        const items = grouped[b];
        if (items.length === 0) continue;
        items.sort((a, c) => a.x - c.x);
        const first = items[0];
        if (first !== undefined && /^[A-Z]$/u.test(first.text) && isLegendKeyPosition(first.x, b)) {
          const letter = first.text;
          const rest = items
            .slice(1)
            .map((p) => p.text)
            .join(' ')
            .trim();
          activeByBucket[b] = letter;
          legendMap.set(letter, rest === '' ? [] : [rest]);
        } else {
          const active = activeByBucket[b];
          if (active !== null && active !== undefined) {
            const parts = legendMap.get(active);
            const joined = items
              .map((p) => p.text)
              .join(' ')
              .trim();
            if (parts !== undefined && joined !== '') parts.push(joined);
          }
        }
      }
    }

    const thLine = pageLines[tableHeaderIdx];
    if (thLine === undefined) continue;
    const colLetters = thLine.parts
      .filter((p) => /^[A-Z]$/u.test(p.text))
      .sort((a, b) => a.x - b.x);
    const grandTotalLine = pageLines
      .slice(tableHeaderIdx + 1)
      .find((line) => line.parts.some((p) => /^GRAND\s+TOTAL$/iu.test(p.text)));
    if (grandTotalLine === undefined) {
      throw new ResultsFormatError(
        OSWEGO_SOURCE_ID,
        `Oswego Summary page "${title}" is missing GRAND TOTAL row`,
      );
    }
    const grandNums = grandTotalLine.parts
      .filter((p) => /^[\d,]+$/u.test(p.text))
      .sort((a, b) => a.x - b.x);
    if (grandNums.length !== colLetters.length) {
      throw new ResultsFormatError(
        OSWEGO_SOURCE_ID,
        `Oswego Summary page "${title}" column count mismatch (${String(colLetters.length)} headers vs ${String(grandNums.length)} totals)`,
      );
    }

    let bucket = buckets.get(title);
    if (bucket === undefined) {
      bucket = { title, wholeNumber: null, entries: [] };
      buckets.set(title, bucket);
      order.push(title);
    }

    for (let i = 0; i < colLetters.length; i += 1) {
      const letter = colLetters[i]?.text;
      const numRaw = grandNums[i]?.text;
      if (letter === undefined || numRaw === undefined) continue;
      const label = cleanCell((legendMap.get(letter) ?? []).join(' '));
      const votes = parseIntegerVotes(numRaw);
      if (votes === null) {
        throw new ResultsFormatError(
          OSWEGO_SOURCE_ID,
          `Oswego Summary page "${title}" has non-integer total "${numRaw}"`,
        );
      }
      if (/^WHOLE\s+NUMBER$/iu.test(label)) {
        bucket.wholeNumber = votes;
      } else {
        bucket.entries.push({ label, votes });
      }
    }
  }

  if (order.length === 0) {
    throw new ResultsFormatError(
      OSWEGO_SOURCE_ID,
      'no Summary pages were parsed from Oswego Election Book',
    );
  }

  const tallies: ContestTally[] = [];
  for (const rawTitle of order) {
    const bucket = buckets.get(rawTitle);
    if (bucket === undefined) continue;

    // Self-verifying arithmetic gate: WHOLE NUMBER must equal sum of all columns.
    const columnSum = bucket.entries.reduce((sum, entry) => sum + entry.votes, 0);
    if (bucket.wholeNumber !== null && columnSum !== bucket.wholeNumber) {
      throw new ResultsFormatError(
        OSWEGO_SOURCE_ID,
        `Oswego contest "${rawTitle}" column sum ${String(columnSum)} does not match WHOLE NUMBER ${String(bucket.wholeNumber)}`,
      );
    }

    if (BALLOT_QUESTION_RE.test(rawTitle)) continue;

    const nonMetaLabels = bucket.entries.filter(
      (e) => !OSWEGO_SKIP_LEGEND_RE.test(e.label) && !OSWEGO_WRITE_IN_LEGEND_RE.test(e.label),
    );
    if (
      nonMetaLabels.length > 0 &&
      nonMetaLabels.every((e) => /^(?:YES|NO)$/iu.test(e.label.trim()))
    ) {
      continue;
    }

    const magnitude = parseSeatCountFromTitle(rawTitle) ?? 1;
    const cleanedTitle = rawTitle
      .replace(/\s*[-–—]\s*VOTE\s+FOR\s+\d{1,2}\s*$/iu, '')
      .replace(/\(\s*VOTE\s+FOR\s+\d{1,2}\s*\)/giu, '')
      .replace(/\s+/gu, ' ')
      .trim();

    const fusion = new Map<string, FusionRow>();
    let writeInTotal = 0;

    for (const entry of bucket.entries) {
      if (OSWEGO_SKIP_LEGEND_RE.test(entry.label)) continue;
      if (OSWEGO_WRITE_IN_LEGEND_RE.test(entry.label)) {
        writeInTotal += entry.votes;
        continue;
      }
      const candMatch = OSWEGO_CAND_PARTY_RE.exec(entry.label);
      const rawName = candMatch?.groups?.['name'] ?? entry.label;
      const rawParty = candMatch?.groups?.['party'] ?? null;
      const formattedName = formatNyCandidateName(rawName);
      if (formattedName === '') continue;
      mergeFusionCandidate(fusion, formattedName, normalizeParty(rawParty), entry.votes);
    }

    const acc = new ContestAccumulator(cleanedTitle, {
      districtText: null,
      partyText: null,
      electionLabel,
    });
    for (const row of fusion.values()) {
      acc.add({
        choice: row.name,
        namedWriteIn: null,
        partyText: pickFusionParty(row),
        votes: row.votes,
        place: OSWEGO_COUNTY,
        magnitude,
      });
    }
    acc.writeInTotal += writeInTotal;
    const built = acc.tally(OSWEGO_SOURCE_ID, OSWEGO_COUNTY);
    if (built.candidates.length > 0 || built.writeInTotal > 0) {
      tallies.push(built.magnitude === null ? { ...built, magnitude } : built);
    }
  }

  if (tallies.length === 0) {
    throw new ResultsFormatError(
      OSWEGO_SOURCE_ID,
      'no office contests were parsed from Oswego Election Book',
    );
  }
  return { official: true, tallies: sortTallies(tallies) };
}

// ---------------------------------------------------------------------------
// Unified Schoharie & Seneca parse helpers (HTML or PDF)
// ---------------------------------------------------------------------------

/** Parses an official Schoharie County HTML report or certified PDF export. */
export async function parseSchoharieResults(
  raw: Uint8Array,
  date?: string,
): Promise<{ readonly official: boolean; readonly tallies: readonly ContestTally[] }> {
  if (isPdfBytes(raw)) {
    const parsed = await parseCountyCanvassPdf(raw, {
      sourceId: SCHOHARIE_SOURCE_ID,
      jurisdictionText: SCHOHARIE_COUNTY,
      requireExplicitCertification: true,
    });
    return { official: parsed.certification.certified, tallies: parsed.tallies };
  }
  return parseContestOverviewHtml(raw, SCHOHARIE_COUNTY, SCHOHARIE_SOURCE_ID, date);
}

/** Parses an official Seneca County Contest Overview PDF (2026+) or embedded HTML report (2025). */
export async function parseSenecaResults(
  raw: Uint8Array,
  date?: string,
): Promise<{ readonly official: boolean; readonly tallies: readonly ContestTally[] }> {
  if (isPdfBytes(raw)) {
    const pages = await extractPdfPageLines(raw, SENECA_SOURCE_ID);
    const firstPageText = (pages[0] ?? [])
      .map((l) => l.parts.map((p) => p.text).join(' '))
      .join('\n');
    if (/Contest\s+Overview\s+Data/iu.test(firstPageText)) {
      return parseContestOverviewPdf(raw, SENECA_COUNTY, SENECA_SOURCE_ID, date);
    }
    const cert = evaluateCanvassCertification(firstPageText, {
      requireExplicitCertification: true,
    });
    if (!cert.accepted || !cert.certified) {
      throw new ResultsFormatError(
        SENECA_SOURCE_ID,
        `Seneca PDF rejected by certification guard: ${cert.reason}`,
      );
    }
    const parsed = await parseCountyCanvassPdf(raw, {
      sourceId: SENECA_SOURCE_ID,
      jurisdictionText: SENECA_COUNTY,
      requireExplicitCertification: true,
    });
    return { official: parsed.certification.certified, tallies: parsed.tallies };
  }
  return parseContestOverviewHtml(raw, SENECA_COUNTY, SENECA_SOURCE_ID, date);
}

// ---------------------------------------------------------------------------
// StateResultsSource registrations (one per county Board of Elections)
// ---------------------------------------------------------------------------

export const nyOswegoResults: StateResultsSource = {
  id: OSWEGO_SOURCE_ID,
  state: 'NY',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'Official Results',
  countyScoped: true,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const page = await fetchPage(ctx, nyOswegoResults, OSWEGO_RESULTS_INDEX_URL);
    if (page === null) return null;
    const links = parseOswegoResultsLinks(decodeText(page.bytes), page.finalUrl);
    return links.size === 0 ? null : [...links.keys()].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const page = await fetchPage(ctx, nyOswegoResults, OSWEGO_RESULTS_INDEX_URL);
    if (page === null) return null;
    const url = parseOswegoResultsLinks(decodeText(page.bytes), page.finalUrl).get(date);
    if (url === undefined) {
      throw new ResultsFetchError(OSWEGO_SOURCE_ID, 'no_certified_file_for_date');
    }
    const fileName = decodeURIComponent(
      new URL(url).pathname.split('/').at(-1) ?? `oswego-${date}.pdf`,
    );
    return downloadExport(ctx, nyOswegoResults, { date, url, fileName, previous });
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return (await parseOswegoElectionBook(raw, date)).tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      return (await parseOswegoElectionBook(raw, stored.date)).official;
    } catch {
      return false;
    }
  },
};

export const nySchoharieResults: StateResultsSource = {
  id: SCHOHARIE_SOURCE_ID,
  state: 'NY',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'Official',
  countyScoped: true,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const page = await fetchPage(ctx, nySchoharieResults, SCHOHARIE_RESULTS_INDEX_URL);
    if (page === null) return null;
    const links = parseSchoharieResultsLinks(decodeText(page.bytes), page.finalUrl);
    return links.size === 0 ? null : [...links.keys()].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const page = await fetchPage(ctx, nySchoharieResults, SCHOHARIE_RESULTS_INDEX_URL);
    if (page === null) return null;
    const url = parseSchoharieResultsLinks(decodeText(page.bytes), page.finalUrl).get(date);
    if (url === undefined) {
      throw new ResultsFetchError(SCHOHARIE_SOURCE_ID, 'no_certified_file_for_date');
    }
    const fileName = decodeURIComponent(
      new URL(url).pathname.split('/').at(-1) ?? `schoharie-${date}.html`,
    );
    return downloadExport(ctx, nySchoharieResults, { date, url, fileName, previous });
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return (await parseSchoharieResults(raw, date)).tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      return (await parseSchoharieResults(raw, stored.date)).official;
    } catch {
      return false;
    }
  },
};

export const nySenecaResults: StateResultsSource = {
  id: SENECA_SOURCE_ID,
  state: 'NY',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'OFFICIAL',
  countyScoped: true,
  parserVersion: 1,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const page = await fetchPage(ctx, nySenecaResults, SENECA_RESULTS_INDEX_URL);
    if (page === null) return null;
    const links = parseSenecaResultsLinks(decodeText(page.bytes), page.finalUrl);
    return links.size === 0 ? null : [...links.keys()].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const indexPage = await fetchPage(ctx, nySenecaResults, SENECA_RESULTS_INDEX_URL);
    if (indexPage === null) return null;
    const targetUrl = parseSenecaResultsLinks(decodeText(indexPage.bytes), indexPage.finalUrl).get(
      date,
    );
    if (targetUrl === undefined) {
      throw new ResultsFetchError(SENECA_SOURCE_ID, 'no_certified_file_for_date');
    }
    if (/\/documentcenter\/view\//iu.test(new URL(targetUrl).pathname)) {
      const fileName = decodeURIComponent(
        new URL(targetUrl).pathname.split('/').at(-1) ?? `seneca-${date}.pdf`,
      );
      return downloadExport(ctx, nySenecaResults, { date, url: targetUrl, fileName, previous });
    }
    // Election subpage: resolve linked Contest Overview PDF when present (2026+), else download
    // the official HTML page directly (2025 embedded Contest Overview table).
    const subpage = await fetchPage(ctx, nySenecaResults, targetUrl);
    if (subpage === null) return null;
    const year = Number(date.slice(0, 4));
    const pdfUrl = parseSenecaSubpagePdfLink(decodeText(subpage.bytes), subpage.finalUrl, year);
    const finalUrl = pdfUrl ?? targetUrl;
    const defaultExt = pdfUrl !== null ? 'pdf' : 'html';
    const rawName = decodeURIComponent(
      new URL(finalUrl).pathname.split('/').at(-1) ?? `seneca-${date}.${defaultExt}`,
    );
    const fileName = /\.(?:pdf|html?)$/iu.test(rawName) ? rawName : `${rawName}.${defaultExt}`;
    return downloadExport(ctx, nySenecaResults, { date, url: finalUrl, fileName, previous });
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return (await parseSenecaResults(raw, date)).tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      return (await parseSenecaResults(raw, stored.date)).official;
    } catch {
      return false;
    }
  },
};

export const NY_COUNTY_BOE_SOURCES: readonly StateResultsSource[] = [
  nyOswegoResults,
  nySchoharieResults,
  nySenecaResults,
];
